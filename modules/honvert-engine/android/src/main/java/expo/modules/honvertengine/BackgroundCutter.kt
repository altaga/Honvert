package expo.modules.honvertengine

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Removes a plain background: the single colour that fills the picture's border (the grey or white behind a
 * sticker printout, a product photo, a screenshot). Like a paint bucket started from every edge, it only clears
 * pixels connected to the border, so the same colour inside the art stays. No model, works offline.
 *
 * Plain Kotlin on an ARGB pixel array, so the JVM tests can run it.
 */
object BackgroundCutter {
  /** Share of border pixels that must match the background for it to count as plain. */
  private const val PLAIN_SHARE = 0.8

  enum class Result { CUT, ALREADY_TRANSPARENT, NOT_PLAIN }

  /**
   * Clears the background of [pixels] (ARGB, row by row) in place. Changes nothing when the border is already
   * transparent (an edited picture, a PNG sticker) or is not one plain colour (an ordinary photo).
   */
  fun cut(pixels: IntArray, width: Int, height: Int): Result {
    require(pixels.size == width * height && width > 2 && height > 2) { "bad picture" }
    val border = borderIndexes(width, height)
    if (border.count { alpha(pixels[it]) < 128 } > border.size / 2) return Result.ALREADY_TRANSPARENT

    // The background colour: the most common colour on the border, in 16-step buckets.
    val buckets = HashMap<Int, Int>()
    for (index in border) buckets.merge(bucket(pixels[index]), 1, Int::plus)
    val (key) = buckets.maxByOrNull { it.value } ?: return Result.NOT_PLAIN
    val matching = border.filter { bucket(pixels[it]) == key }
    val background = average(pixels, matching)

    // Tolerance from the border's own noise (JPEG artefacts, slight gradients): tight enough to keep a white
    // outline next to a light grey background.
    val distances = border.map { distance(pixels[it], background) }
    val mean = distances.average()
    val spread = sqrt(distances.map { (it - mean) * (it - mean) }.average())
    val tolerance = (3 * spread + 4).coerceIn(6.0, 20.0)
    if (distances.count { it <= tolerance } < border.size * PLAIN_SHARE) return Result.NOT_PLAIN

    // Flood fill from every border pixel that matches.
    val cleared = BooleanArray(pixels.size)
    val queue = IntArray(pixels.size)
    var head = 0
    var tail = 0
    for (index in border) {
      if (!cleared[index] && distance(pixels[index], background) <= tolerance) {
        cleared[index] = true
        queue[tail++] = index
      }
    }
    while (head < tail) {
      val index = queue[head++]
      val x = index % width
      val y = index / width
      fun visit(next: Int) {
        if (!cleared[next] && distance(pixels[next], background) <= tolerance) {
          cleared[next] = true
          queue[tail++] = next
        }
      }
      if (x > 0) visit(index - 1)
      if (x < width - 1) visit(index + 1)
      if (y > 0) visit(index - width)
      if (y < height - 1) visit(index + width)
    }

    // Soft edge: a kept pixel touching the cleared area, and still close to the background colour, becomes
    // partly transparent instead of leaving a light halo.
    val soft = tolerance * 1.6
    val fade = IntArray(pixels.size) { -1 }
    for (index in pixels.indices) {
      if (cleared[index]) continue
      val x = index % width
      val y = index / width
      val touches = (x > 0 && cleared[index - 1]) || (x < width - 1 && cleared[index + 1]) ||
        (y > 0 && cleared[index - width]) || (y < height - 1 && cleared[index + width])
      if (!touches) continue
      val gap = distance(pixels[index], background)
      if (gap < soft) fade[index] = (255 * ((gap - tolerance) / (soft - tolerance)).coerceIn(0.25, 1.0)).toInt()
    }
    for (index in pixels.indices) {
      when {
        cleared[index] -> pixels[index] = 0
        fade[index] >= 0 -> pixels[index] = (pixels[index] and 0x00FFFFFF) or (minOf(fade[index], alpha(pixels[index])) shl 24)
      }
    }
    return Result.CUT
  }

  private fun borderIndexes(width: Int, height: Int): List<Int> {
    val list = ArrayList<Int>(2 * (width + height))
    for (x in 0 until width) {
      list += x
      list += (height - 1) * width + x
    }
    for (y in 1 until height - 1) {
      list += y * width
      list += y * width + width - 1
    }
    return list
  }

  private fun alpha(color: Int) = (color ushr 24) and 0xFF
  private fun red(color: Int) = (color shr 16) and 0xFF
  private fun green(color: Int) = (color shr 8) and 0xFF
  private fun blue(color: Int) = color and 0xFF
  private fun bucket(color: Int) = ((red(color) shr 4) shl 8) or ((green(color) shr 4) shl 4) or (blue(color) shr 4)

  private fun average(pixels: IntArray, indexes: List<Int>): Int {
    var r = 0L
    var g = 0L
    var b = 0L
    for (index in indexes) {
      r += red(pixels[index])
      g += green(pixels[index])
      b += blue(pixels[index])
    }
    val n = max(1, indexes.size)
    return (0xFF shl 24) or ((r / n).toInt() shl 16) or ((g / n).toInt() shl 8) or (b / n).toInt()
  }

  /** Largest difference of the three channels: simple, and strict about colour casts. */
  private fun distance(a: Int, b: Int): Double =
    maxOf(abs(red(a) - red(b)), abs(green(a) - green(b)), abs(blue(a) - blue(b))).toDouble()
}
