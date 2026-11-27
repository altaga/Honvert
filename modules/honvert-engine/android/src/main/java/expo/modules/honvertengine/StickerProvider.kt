package expo.modules.honvertengine

import android.content.ContentProvider
import android.content.ContentValues
import android.content.UriMatcher
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor

/**
 * Hands Honvert's sticker packs to WhatsApp. WhatsApp reads it with its own permission
 * (com.whatsapp.sticker.READ), so no other app can. Paths and column names follow WhatsApp's official sample
 * app exactly; WhatsApp depends on them, so they must not change.
 */
class StickerProvider : ContentProvider() {
  companion object {
    fun authority(packageName: String) = "$packageName.stickers"

    private const val METADATA = 1
    private const val METADATA_ONE = 2
    private const val STICKERS = 3
    private const val ASSET = 4

    private val PACK_COLUMNS = arrayOf(
      "sticker_pack_identifier",
      "sticker_pack_name",
      "sticker_pack_publisher",
      "sticker_pack_icon",
      "android_play_store_link",
      "ios_app_download_link",
      "sticker_pack_publisher_email",
      "sticker_pack_publisher_website",
      "sticker_pack_privacy_policy_website",
      "sticker_pack_license_agreement_website",
      "image_data_version",
      "whatsapp_will_not_cache_stickers",
      "animated_sticker_pack",
    )
    private val STICKER_COLUMNS = arrayOf("sticker_file_name", "sticker_emoji", "sticker_accessibility_text")
  }

  private lateinit var matcher: UriMatcher
  private lateinit var authority: String

  override fun onCreate(): Boolean {
    authority = authority(context!!.packageName)
    matcher = UriMatcher(UriMatcher.NO_MATCH).apply {
      addURI(authority, "metadata", METADATA)
      addURI(authority, "metadata/*", METADATA_ONE)
      addURI(authority, "stickers/*", STICKERS)
      addURI(authority, "stickers_asset/*/*", ASSET)
    }
    return true
  }

  override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
    val context = context!!
    return when (matcher.match(uri)) {
      // Packs still being filled (1 or 2 stickers) stay out of WhatsApp's sight: it needs at least 3.
      METADATA -> packCursor(StickerPacks.all(context).filter { it.stickers.size >= StickerPacks.MIN_STICKERS })
      METADATA_ONE -> packCursor(listOfNotNull(StickerPacks.find(context, uri.lastPathSegment ?: "")))
      STICKERS -> MatrixCursor(STICKER_COLUMNS).apply {
        StickerPacks.find(context, uri.lastPathSegment ?: "")?.stickers?.forEach { sticker ->
          addRow(arrayOf(sticker.file, sticker.emojis.joinToString(","), null))
        }
      }
      else -> throw IllegalArgumentException("Unknown URI")
    }
  }

  private fun packCursor(packs: List<StickerPacks.Pack>) = MatrixCursor(PACK_COLUMNS).apply {
    for (pack in packs) {
      addRow(
        arrayOf<Any?>(
          pack.identifier,
          pack.name,
          StickerPacks.PUBLISHER,
          StickerPacks.TRAY_FILE,
          "https://play.google.com/store/apps/details?id=${context!!.packageName}",
          "",
          "",
          "",
          "",
          "",
          pack.version,
          0,
          if (pack.animated) 1 else 0,
        ),
      )
    }
  }

  override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor? {
    if (matcher.match(uri) != ASSET || mode != "r") return null
    val segments = uri.pathSegments
    if (segments.size != 3) return null
    val file = StickerPacks.asset(context!!, segments[1], segments[2]) ?: return null
    return AssetFileDescriptor(
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY),
      0,
      AssetFileDescriptor.UNKNOWN_LENGTH,
    )
  }

  override fun getType(uri: Uri): String = when (matcher.match(uri)) {
    METADATA -> "vnd.android.cursor.dir/vnd.$authority.metadata"
    METADATA_ONE -> "vnd.android.cursor.item/vnd.$authority.metadata"
    STICKERS -> "vnd.android.cursor.dir/vnd.$authority.stickers"
    ASSET -> if (uri.lastPathSegment == StickerPacks.TRAY_FILE) "image/png" else "image/webp"
    else -> throw IllegalArgumentException("Unknown URI")
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("Not supported")
  override fun delete(uri: Uri, selection: String?, args: Array<out String>?): Int = throw UnsupportedOperationException("Not supported")
  override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?): Int =
    throw UnsupportedOperationException("Not supported")
}
