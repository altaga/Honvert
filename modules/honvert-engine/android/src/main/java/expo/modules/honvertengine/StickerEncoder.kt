package expo.modules.honvertengine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Encodes sticker frames (PNG files FFmpeg already scaled and padded) into WebP stickers that fit an app's byte
 * limit. A sticker over the limit is rejected by WhatsApp, so the encoder measures every attempt and lowers the
 * quality, then the frame rate, then the size of the art on the canvas, until it fits. The length is never cut.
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
   * One way to shrink an animated sticker: keep every [stride]-th frame (each shown [stride] times longer, so the
   * length stays the same) and draw the art at [scale] of its size in the middle of the transparent canvas.
   */
  data class Plan(val stride: Int, val scale: Float)

  // Frames are never shown longer than this: 150 ms is about 7 frames per second, 250 ms is 4.
  private const val SMOOTH_FRAME_MS = 150
  private const val SLOWEST_FRAME_MS = 250
  private val SCALES = listOf(0.8f, 0.64f, 0.5f)
  // Only when nothing else fits: at 4 frames per second, 10 s are 40 frames, and 40 frames of 128 x 128 art
  // at the lowest quality are a few KB each, far under the limit, so any video gives a sticker.
  private val LAST_RESORT_SCALES = listOf(0.5f, 0.4f, 0.32f, 0.25f)

  /**
   * The plans tried in order until one fits, from best looking to smallest: all frames at full size, fewer frames
   * (down to about 7 per second), the art smaller, and last the fewest frames (4 per second) with ever smaller art.
   * A busy video (whole frames of moving scenery) cannot fit 450 KB at 512 x 512 even at the lowest quality, so
   * the art has to get smaller; the transparent border around it costs almost nothing.
   */
  fun plans(frameMs: Int): List<Plan> {
    val ms = frameMs.coerceAtLeast(1)
    val smooth = (SMOOTH_FRAME_MS / ms).coerceAtLeast(1)
    val slowest = (SLOWEST_FRAME_MS / ms).coerceAtLeast(1)
    val out = mutableListOf(Plan(1, 1f))
    if (smooth > 1) out += Plan(smooth, 1f)
    SCALES.forEach { out += Plan(smooth, it) }
    LAST_RESORT_SCALES.forEach { out += Plan(slowest, it) }
    return out.distinct()
  }

  /**
   * The frames kept when every [stride]-th of [count] is used, with how long each is shown: the frames it stands
   * for times [frameMs], so the last one is shorter when [count] does not divide evenly and the length never grows.
   */
  fun keptFrames(count: Int, stride: Int, frameMs: Int): List<Pair<Int, Int>> =
    (0 until count step stride).map { index -> index to frameMs * (minOf(index + stride, count) - index) }

  /** The highest quality in [qualities] (best first) that [fits], assuming lower quality is never bigger. */
  fun <T> bestFit(qualities: List<Int>, fits: (Int) -> T?): T? {
    var low = 0
    var high = qualities.size - 1
    val lowest = fits(qualities[high]) ?: return null
    var best: T = lowest
    high -= 1
    while (low <= high) {
      val middle = (low + high) / 2
      val result = fits(qualities[middle])
      if (result != null) {
        best = result
        high = middle - 1
      } else {
        low = middle + 1
      }
    }
    return best
  }

  private fun frame(path: String, size: Int, scale: Float): Bitmap {
    val bitmap = decode(path)
    if (scale >= 1f) return bitmap
    val side = (size * scale).toInt()
    val canvas = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val inset = ((size - side) / 2).toFloat()
    Canvas(canvas).drawBitmap(bitmap, null, RectF(inset, inset, inset + side, inset + side), Paint(Paint.FILTER_BITMAP_FLAG))
    bitmap.recycle()
    return canvas
  }

  /**
   * An animated sticker from the PNG frames in [frameDir] (sorted by name), each shown [frameMs] ms, no larger
   * than [maxBytes]. Goes through [plans]; for each, the lowest quality is tried first, so a plan that cannot fit
   * costs one pass, and the best quality that fits is then searched for. The length the user picked is never cut.
   */
  fun animated(frameDir: String, outPath: String, frameMs: Int, maxBytes: Int, size: Int): Result {
    val all = File(frameDir).listFiles { file -> file.name.endsWith(".png") }?.sortedBy { it.name }
      ?: throw IllegalArgumentException("no frames")
    require(all.isNotEmpty()) { "no frames" }
    for (plan in plans(frameMs)) {
      val kept = keptFrames(all.size, plan.stride, frameMs)
      if (plan.stride > 1 && kept.size < 2) continue
      val found = bestFit(ANIMATED_QUALITIES) { quality ->
        val frames = kept.map { (index, duration) ->
          val bitmap = frame(all[index].path, size, plan.scale)
          try {
            WebpAnimator.Frame(encode(bitmap, quality), duration)
          } finally {
            bitmap.recycle()
          }
        }
        val bytes = WebpAnimator.animate(frames, size, size)
        if (bytes.size <= maxBytes) Pair(bytes, Result(bytes.size, quality, frames.size, frameMs * plan.stride)) else null
      }
      if (found != null) {
        File(outPath).writeBytes(found.first)
        return found.second
      }
    }
    throw IllegalStateException("too big")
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
