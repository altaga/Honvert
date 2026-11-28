package expo.modules.honvertengine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Encodes sticker frames (PNG files FFmpeg already scaled and padded) into WebP stickers that fit an app's byte
 * limit. A sticker over the limit is rejected by WhatsApp, so the encoder measures every attempt and lowers the
 * quality, then the frame rate, until it fits. The length the user picked is never cut.
 */
object StickerEncoder {
  class Result(val bytes: Int, val quality: Int, val frames: Int, val frameMs: Int)

  // Quality steps tried in order. 100 on the still path means lossless.
  private val STILL_QUALITIES = listOf(100, 92, 85, 78, 70, 60, 50, 40, 30, 20, 10)
  private val ANIMATED_QUALITIES = listOf(80, 70, 60, 50, 40, 30, 20, 10)

  private fun lossy(): Bitmap.CompressFormat =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else @Suppress("DEPRECATION") Bitmap.CompressFormat.WEBP

  private fun lossless(): Bitmap.CompressFormat =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSLESS else @Suppress("DEPRECATION") Bitmap.CompressFormat.WEBP

  private fun encode(bitmap: Bitmap, quality: Int): ByteArray {
    val out = ByteArrayOutputStream()
    if (quality >= 100) bitmap.compress(lossless(), 100, out) else bitmap.compress(lossy(), quality, out)
    return out.toByteArray()
  }

  private fun decode(path: String): Bitmap =
    BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 })
      ?: throw IllegalArgumentException("unreadable frame")

  /** One still sticker no larger than [maxBytes]. Throws "too big" when even the lowest quality is over. */
  fun still(pngPath: String, outPath: String, maxBytes: Int): Result {
    val bitmap = decode(pngPath)
    try {
      for (quality in STILL_QUALITIES) {
        val bytes = encode(bitmap, quality)
        if (bytes.size <= maxBytes) {
          File(outPath).writeBytes(bytes)
          return Result(bytes.size, quality, 1, 0)
        }
      }
    } finally {
      bitmap.recycle()
    }
    throw IllegalStateException("too big")
  }

  /**
   * An animated sticker from the PNG frames in [frameDir] (sorted by name), each shown [frameMs] ms. Tries each
   * quality; if the smallest is still over [maxBytes], keeps every second frame (half the frame rate, same
   * length) and tries again, down to 4 frames per second.
   */
  fun animated(frameDir: String, outPath: String, frameMs: Int, maxBytes: Int, size: Int): Result {
    val all = File(frameDir).listFiles { file -> file.name.endsWith(".png") }?.sortedBy { it.name }
      ?: throw IllegalArgumentException("no frames")
    require(all.isNotEmpty()) { "no frames" }
    var paths = all.map { it.path }
    var duration = frameMs
    while (true) {
      for (quality in ANIMATED_QUALITIES) {
        val frames = paths.map { path ->
          val bitmap = decode(path)
          try {
            WebpAnimator.Frame(encode(bitmap, quality), duration)
          } finally {
            bitmap.recycle()
          }
        }
        val bytes = WebpAnimator.animate(frames, size, size)
        if (bytes.size <= maxBytes) {
          File(outPath).writeBytes(bytes)
          return Result(bytes.size, quality, frames.size, duration)
        }
      }
      // Half the frames, each shown twice as long, so the length stays the same.
      if (paths.size < 2 || duration * 2 > 250) throw IllegalStateException("too big")
      paths = paths.filterIndexed { index, _ -> index % 2 == 0 }
      duration *= 2
    }
  }

  /**
   * The 96 x 96 tray icon WhatsApp shows for a pack, as PNG. WhatsApp's limit is 50 KB; 96 x 96 pixels are at
   * most 36 KB even uncompressed, so a PNG always fits. An animated sticker gives its first frame.
   */
  fun trayIcon(stickerPath: String, outPath: String) {
    val source = decode(stickerPath)
    val icon = Bitmap.createScaledBitmap(source, 96, 96, true)
    source.recycle()
    try {
      File(outPath).outputStream().use { icon.compress(Bitmap.CompressFormat.PNG, 100, it) }
    } finally {
      icon.recycle()
    }
  }
}
