package expo.modules.honvertengine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Brings outside stickers into Honvert's packs: the WebP files WhatsApp keeps of the stickers a person received
 * (Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Stickers), stickers saved from a pack, or any picture.
 * A file that already meets WhatsApp's rules is kept byte for byte; a still picture that does not is fitted onto
 * a 512 x 512 transparent square and encoded to fit. Animated WebP cannot be decoded here, so an animated sticker
 * is only taken when it already meets the rules.
 */
object StickerImporter {
  const val SIZE = 512
  const val STILL_BYTES = 99_000
  const val ANIMATED_BYTES = 450 * 1024

  class Header(val webp: Boolean, val animated: Boolean, val width: Int, val height: Int)

  /** Reads a WebP header: whether it is animated and its canvas size. Non-WebP files give webp = false. */
  fun header(bytes: ByteArray): Header {
    fun ascii(at: Int, length: Int) = if (bytes.size >= at + length) String(bytes, at, length, Charsets.US_ASCII) else ""
    fun u24(at: Int) = (bytes[at].toInt() and 0xFF) or ((bytes[at + 1].toInt() and 0xFF) shl 8) or ((bytes[at + 2].toInt() and 0xFF) shl 16)
    if (ascii(0, 4) != "RIFF" || ascii(8, 4) != "WEBP") return Header(false, false, 0, 0)
    return when (ascii(12, 4)) {
      "VP8X" -> if (bytes.size >= 30) {
        Header(true, (bytes[20].toInt() and 0x02) != 0, u24(24) + 1, u24(27) + 1)
      } else {
        Header(true, false, 0, 0)
      }
      // Simple formats: the size is read by decoding the bounds instead.
      else -> Header(true, false, 0, 0)
    }
  }

  class Imported(val animated: Boolean)

  /**
   * Writes a WhatsApp-ready sticker from [inPath] to [outPath]. Throws "unsupported" for a file that is not a
   * picture and "animated size" for an animated sticker that is not 512 x 512 within 450 KB.
   */
  fun import(inPath: String, outPath: String): Imported {
    val file = File(inPath)
    val bytes = file.readBytes()
    val head = header(bytes)
    if (head.animated) {
      if (head.width != SIZE || head.height != SIZE || bytes.size > ANIMATED_BYTES) throw IllegalStateException("animated size")
      file.copyTo(File(outPath), overwrite = true)
      return Imported(true)
    }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IllegalStateException("unsupported")
    if (head.webp && bounds.outWidth == SIZE && bounds.outHeight == SIZE && bytes.size <= STILL_BYTES) {
      file.copyTo(File(outPath), overwrite = true)
      return Imported(false)
    }
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / sample > SIZE * 4) sample *= 2
    val picture = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }) ?: throw IllegalStateException("unsupported")
    // Whole picture, centred on a transparent square, as the Stickers tool's "Whole picture" does.
    val scale = SIZE.toFloat() / max(picture.width, picture.height)
    val width = (picture.width * scale).roundToInt().coerceIn(1, SIZE)
    val height = (picture.height * scale).roundToInt().coerceIn(1, SIZE)
    val square = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    val scaled = Bitmap.createScaledBitmap(picture, width, height, true)
    Canvas(square).drawBitmap(scaled, ((SIZE - width) / 2).toFloat(), ((SIZE - height) / 2).toFloat(), Paint(Paint.FILTER_BITMAP_FLAG))
    if (scaled !== picture) scaled.recycle()
    picture.recycle()
    val png = File("$outPath.png")
    try {
      png.outputStream().use { square.compress(Bitmap.CompressFormat.PNG, 100, it) }
      StickerEncoder.still(png.path, outPath, STILL_BYTES)
    } finally {
      square.recycle()
      png.delete()
    }
    return Imported(false)
  }
}
