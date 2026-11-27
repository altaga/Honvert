package expo.modules.honvertengine

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Sticker packs WhatsApp can read through [StickerProvider]. Each pack is a folder in app storage with its
 * stickers, a tray icon and a pack.json. WhatsApp's rules (docs/stickers.md): 3 to 30 stickers, all still or all
 * animated, 1 to 3 emoji each, at most 10 packs per app. Honvert keeps packs of 1 or 2 stickers too, so they can
 * grow over time; they can only be added to WhatsApp once they reach 3.
 */
object StickerPacks {
  const val MIN_STICKERS = 3
  const val MAX_STICKERS = 30
  const val MAX_PACKS = 10
  const val TRAY_FILE = "tray.png"
  const val PUBLISHER = "Honvert"

  class Sticker(val file: String, val emojis: List<String>)
  class Pack(
    val identifier: String,
    val name: String,
    val animated: Boolean,
    val version: String,
    val stickers: List<Sticker>,
    val trayFrom: String? = null,
  )

  fun root(context: Context) = File(context.filesDir, "sticker-packs").apply { mkdirs() }

  fun folder(context: Context, identifier: String) = File(root(context), identifier)

  /** Every pack, newest first. Broken folders are skipped. */
  fun all(context: Context): List<Pack> =
    (root(context).listFiles()?.toList() ?: emptyList())
      .mapNotNull { dir -> read(dir) }
      .sortedByDescending { it.identifier }

  fun find(context: Context, identifier: String): Pack? =
    if (safeId(identifier)) read(folder(context, identifier)) else null

  /** The file of a pack's sticker or tray icon, only when it belongs to that pack. */
  fun asset(context: Context, identifier: String, fileName: String): File? {
    val pack = find(context, identifier) ?: return null
    val allowed = fileName == TRAY_FILE || pack.stickers.any { it.file == fileName }
    val file = File(folder(context, identifier), fileName)
    return if (allowed && file.isFile) file else null
  }

  private fun cleanEmojis(emojis: List<String>) =
    emojis.map { it.trim() }.filter { it.isNotEmpty() }.take(3).ifEmpty { listOf("😀") }

  /** A new pack from finished stickers (all WebP, all still or all animated). Throws "too many packs" at 10. */
  fun create(context: Context, name: String, stickerPaths: List<String>, emojis: List<String>, animated: Boolean): Pack {
    require(stickerPaths.size in 1..MAX_STICKERS) { "pack size" }
    if (all(context).size >= MAX_PACKS) throw IllegalStateException("too many packs")
    val identifier = "honvert_${System.currentTimeMillis()}"
    folder(context, identifier).mkdirs()
    val pack = Pack(identifier, name.trim().take(128).ifEmpty { "Honvert" }, animated, "1", emptyList())
    return add(context, pack, stickerPaths, emojis)
  }

  /** Adds stickers to the end of a pack. Throws "full" past 30 and "mixed" when still and animated would mix. */
  fun addTo(context: Context, identifier: String, stickerPaths: List<String>, emojis: List<String>, animated: Boolean): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    if (pack.animated != animated) throw IllegalStateException("mixed")
    if (pack.stickers.size + stickerPaths.size > MAX_STICKERS) throw IllegalStateException("full")
    return add(context, pack, stickerPaths, emojis)
  }

  private fun add(context: Context, pack: Pack, stickerPaths: List<String>, emojis: List<String>): Pack {
    val dir = folder(context, pack.identifier)
    var next = nextNumber(pack)
    val added = stickerPaths.map { path ->
      val fileName = "${next++}.webp"
      File(path).copyTo(File(dir, fileName), overwrite = true)
      Sticker(fileName, cleanEmojis(emojis))
    }
    return save(context, Pack(pack.identifier, pack.name, pack.animated, bump(pack.version), pack.stickers + added, pack.trayFrom))
  }

  fun remove(context: Context, identifier: String, fileName: String): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    val left = pack.stickers.filter { it.file != fileName }
    if (left.isEmpty()) throw IllegalStateException("last sticker")
    keepForWhatsApp(context, pack, left.size)
    File(folder(context, identifier), fileName).delete()
    val trayFrom = pack.trayFrom.takeIf { it != fileName }
    return save(context, Pack(pack.identifier, pack.name, pack.animated, bump(pack.version), left, trayFrom))
  }

  fun rename(context: Context, identifier: String, name: String): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    val clean = name.trim().take(128).ifEmpty { pack.name }
    return save(context, Pack(pack.identifier, clean, pack.animated, bump(pack.version), pack.stickers, pack.trayFrom))
  }

  /** Moves a sticker [delta] places (-1 left, +1 right). The order is the order WhatsApp shows. */
  fun move(context: Context, identifier: String, fileName: String, delta: Int): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    val from = pack.stickers.indexOfFirst { it.file == fileName }
    if (from < 0) throw IllegalArgumentException("no sticker")
    return moveTo(context, identifier, fileName, from + delta)
  }

  /** Moves a sticker to place [index] (0 is the start; past the end means the end). */
  fun moveTo(context: Context, identifier: String, fileName: String, index: Int): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    val list = pack.stickers.toMutableList()
    val from = list.indexOfFirst { it.file == fileName }
    if (from < 0) throw IllegalArgumentException("no sticker")
    list.add(index.coerceIn(0, list.size - 1), list.removeAt(from))
    return save(context, Pack(pack.identifier, pack.name, pack.animated, bump(pack.version), list, pack.trayFrom))
  }

  /**
   * Puts a new picture in a sticker's place, keeping its position and emoji (and the pack icon, if it was made
   * from it). The new file gets a new name, so WhatsApp cannot show its cached copy of the old one.
   */
  fun replace(context: Context, identifier: String, fileName: String, newPath: String, animated: Boolean): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    if (pack.animated != animated) throw IllegalStateException("mixed")
    val old = pack.stickers.firstOrNull { it.file == fileName } ?: throw IllegalArgumentException("no sticker")
    val dir = folder(context, identifier)
    val next = "${nextNumber(pack)}.webp"
    File(newPath).copyTo(File(dir, next), overwrite = true)
    File(dir, fileName).delete()
    val stickers = pack.stickers.map { if (it === old) Sticker(next, old.emojis) else it }
    val trayFrom = if (pack.trayFrom == fileName) next else pack.trayFrom
    return save(context, Pack(pack.identifier, pack.name, pack.animated, bump(pack.version), stickers, trayFrom))
  }

  /** The 1 to 3 emoji a sticker is filed under in WhatsApp's search. */
  fun setEmojis(context: Context, identifier: String, fileName: String, emojis: List<String>): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    if (pack.stickers.none { it.file == fileName }) throw IllegalArgumentException("no sticker")
    val stickers = pack.stickers.map { if (it.file == fileName) Sticker(it.file, cleanEmojis(emojis)) else it }
    return save(context, Pack(pack.identifier, pack.name, pack.animated, bump(pack.version), stickers, pack.trayFrom))
  }

  /**
   * Moves a sticker into another pack (to its end), with its emoji. Throws "mixed" between still and animated
   * packs, "full" when the other pack has 30, and "last sticker" when it is the only one left in its pack.
   */
  fun transfer(context: Context, identifier: String, fileName: String, targetId: String): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    val target = find(context, targetId) ?: throw IllegalArgumentException("no pack")
    val sticker = pack.stickers.firstOrNull { it.file == fileName } ?: throw IllegalArgumentException("no sticker")
    if (target.identifier == pack.identifier) return pack
    if (target.animated != pack.animated) throw IllegalStateException("mixed")
    if (target.stickers.size >= MAX_STICKERS) throw IllegalStateException("full")
    if (pack.stickers.size <= 1) throw IllegalStateException("last sticker")
    keepForWhatsApp(context, pack, pack.stickers.size - 1)
    add(context, target, listOf(File(folder(context, identifier), fileName).path), sticker.emojis)
    return remove(context, identifier, fileName)
  }

  /** Makes the pack's icon from one of its stickers. */
  fun setTray(context: Context, identifier: String, fileName: String): Pack {
    val pack = find(context, identifier) ?: throw IllegalArgumentException("no pack")
    if (pack.stickers.none { it.file == fileName }) throw IllegalArgumentException("no sticker")
    return save(context, Pack(pack.identifier, pack.name, pack.animated, bump(pack.version), pack.stickers, fileName))
  }

  fun delete(context: Context, identifier: String) {
    if (safeId(identifier)) folder(context, identifier).deleteRecursively()
  }

  /**
   * Whether WhatsApp (or WhatsApp Business) already has the pack, through WhatsApp's own check. Null when
   * WhatsApp is missing or too old to answer.
   */
  fun inWhatsApp(context: Context, identifier: String): Boolean? {
    var answered = false
    for (provider in listOf("com.whatsapp.provider.sticker_whitelist_check", "com.whatsapp.w4b.provider.sticker_whitelist_check")) {
      val uri = Uri.Builder().scheme("content").authority(provider).appendPath("is_whitelisted")
        .appendQueryParameter("authority", StickerProvider.authority(context.packageName))
        .appendQueryParameter("identifier", identifier)
        .build()
      try {
        context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) {
            answered = true
            if (cursor.getInt(cursor.getColumnIndexOrThrow("result")) == 1) return true
          }
        }
      } catch (error: Exception) {
        // That WhatsApp is not installed.
      }
    }
    return if (answered) false else null
  }

  // A pack WhatsApp already has must keep 3 stickers; with fewer, Honvert would stop listing it and WhatsApp
  // would lose it. Throws "whatsapp minimum" instead.
  private fun keepForWhatsApp(context: Context, pack: Pack, left: Int) {
    if (left < MIN_STICKERS && inWhatsApp(context, pack.identifier) == true) throw IllegalStateException("whatsapp minimum")
  }

  // Sticker files are numbered 1.webp, 2.webp, ...; a new one takes the next number, never a reused one.
  private fun nextNumber(pack: Pack) = (pack.stickers.mapNotNull { it.file.substringBefore('.').toIntOrNull() }.maxOrNull() ?: 0) + 1

  // WhatsApp re-reads a pack when this number changes.
  private fun bump(version: String) = ((version.toIntOrNull() ?: 0) + 1).toString()

  private fun save(context: Context, pack: Pack): Pack {
    val dir = folder(context, pack.identifier)
    val trayFile = pack.trayFrom ?: pack.stickers.first().file
    StickerEncoder.trayIcon(File(dir, trayFile).path, File(dir, TRAY_FILE).path)
    File(dir, "pack.json").writeText(toJson(pack).toString())
    return pack
  }

  // Identifiers are made here, but they also arrive in URIs from other apps: allow only the safe characters.
  private fun safeId(identifier: String) = identifier.matches(Regex("[A-Za-z0-9_.-]{1,127}"))

  private fun toJson(pack: Pack) = JSONObject()
    .put("identifier", pack.identifier)
    .put("name", pack.name)
    .put("animated", pack.animated)
    .put("version", pack.version)
    .put("trayFrom", pack.trayFrom ?: JSONObject.NULL)
    .put(
      "stickers",
      JSONArray(pack.stickers.map { JSONObject().put("file", it.file).put("emojis", JSONArray(it.emojis)) }),
    )

  private fun read(dir: File): Pack? = try {
    val json = JSONObject(File(dir, "pack.json").readText())
    val list = json.getJSONArray("stickers")
    Pack(
      identifier = json.getString("identifier"),
      name = json.getString("name"),
      animated = json.optBoolean("animated"),
      version = json.optString("version", "1"),
      stickers = (0 until list.length()).map { index ->
        val item = list.getJSONObject(index)
        val emojis = item.getJSONArray("emojis")
        Sticker(item.getString("file"), (0 until emojis.length()).map { emojis.getString(it) })
      },
      trayFrom = json.optString("trayFrom").takeIf { it.isNotEmpty() && it != "null" },
    )
  } catch (error: Exception) {
    null
  }
}
