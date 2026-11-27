package expo.modules.honvertengine

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Sticker packs WhatsApp can read through [StickerProvider]. Each pack is a folder in app storage with its
 * stickers, a tray icon and a pack.json. Rules from WhatsApp's sticker docs: 3 to 30 stickers, all still or all
 * animated, 1 to 3 emoji each, at most 10 packs per app (the oldest is removed to make room).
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
  )

  fun root(context: Context) = File(context.filesDir, "sticker-packs").apply { mkdirs() }

  private fun folder(context: Context, identifier: String) = File(root(context), identifier)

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

  /**
   * Makes a pack from finished sticker files (all WebP, all still or all animated). [emojis] holds 1 to 3 emoji
   * for every sticker. Returns the new pack.
   */
  fun create(context: Context, name: String, stickerPaths: List<String>, emojis: List<String>, animated: Boolean): Pack {
    require(stickerPaths.size in MIN_STICKERS..MAX_STICKERS) { "pack size" }
    val clean = emojis.map { it.trim() }.filter { it.isNotEmpty() }.take(3).ifEmpty { listOf("😀") }
    val identifier = "honvert_${System.currentTimeMillis()}"
    val dir = folder(context, identifier).apply { mkdirs() }
    val stickers = stickerPaths.mapIndexed { index, path ->
      val fileName = "${index + 1}.webp"
      File(path).copyTo(File(dir, fileName), overwrite = true)
      Sticker(fileName, clean)
    }
    StickerEncoder.trayIcon(File(dir, stickers.first().file).path, File(dir, TRAY_FILE).path)
    val pack = Pack(identifier, name.trim().take(128).ifEmpty { "Honvert" }, animated, "1", stickers)
    File(dir, "pack.json").writeText(toJson(pack).toString())
    trim(context)
    return pack
  }

  // WhatsApp shows at most 10 packs from one app: drop the oldest beyond that.
  private fun trim(context: Context) {
    all(context).drop(MAX_PACKS).forEach { folder(context, it.identifier).deleteRecursively() }
  }

  // Identifiers are made here, but they also arrive in URIs from other apps: allow only the safe characters.
  private fun safeId(identifier: String) = identifier.matches(Regex("[A-Za-z0-9_.-]{1,127}"))

  private fun toJson(pack: Pack) = JSONObject()
    .put("identifier", pack.identifier)
    .put("name", pack.name)
    .put("animated", pack.animated)
    .put("version", pack.version)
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
    )
  } catch (error: Exception) {
    null
  }
}
