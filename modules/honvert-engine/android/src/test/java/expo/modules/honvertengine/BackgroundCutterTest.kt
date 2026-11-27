package expo.modules.honvertengine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class BackgroundCutterTest {
  private fun rgb(r: Int, g: Int, b: Int) = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
  private val grey = rgb(244, 244, 244)
  private val white = rgb(255, 255, 255)
  private val pink = rgb(240, 160, 170)

  // A sticker printout: light grey background, a white die-cut border, pink art, and a grey spot inside the art.
  private fun printout(width: Int = 60, height: Int = 40, noise: Int = 0): IntArray {
    val random = Random(7)
    val pixels = IntArray(width * height) {
      val n = if (noise > 0) random.nextInt(-noise, noise + 1) else 0
      rgb(244 + n, 244 + n, 244 + n)
    }
    for (y in 8 until 32) for (x in 15 until 45) pixels[y * width + x] = white
    for (y in 10 until 30) for (x in 17 until 43) pixels[y * width + x] = pink
    for (y in 18 until 22) for (x in 28 until 32) pixels[y * width + x] = grey
    return pixels
  }

  private fun alpha(color: Int) = (color ushr 24) and 0xFF

  @Test
  fun clearsThePlainBackgroundAndKeepsTheArt() {
    val pixels = printout()
    assertEquals(BackgroundCutter.Result.CUT, BackgroundCutter.cut(pixels, 60, 40))
    assertEquals(0, alpha(pixels[0]))
    assertEquals(0, alpha(pixels[39 * 60 + 59]))
    assertEquals(0, alpha(pixels[20 * 60 + 5]))
    // The white border next to the grey background stays (only its outer edge may soften).
    assertEquals(255, alpha(pixels[20 * 60 + 16]))
    assertTrue(alpha(pixels[20 * 60 + 15]) > 0)
    // The art, and the background colour inside it, stay opaque.
    assertEquals(255, alpha(pixels[15 * 60 + 20]))
    assertEquals(255, alpha(pixels[20 * 60 + 30]))
  }

  @Test
  fun copesWithJpegNoise() {
    val pixels = printout(noise = 3)
    assertEquals(BackgroundCutter.Result.CUT, BackgroundCutter.cut(pixels, 60, 40))
    val cleared = (0 until 60).count { alpha(pixels[it]) == 0 }
    assertEquals(60, cleared)
    assertEquals(255, alpha(pixels[15 * 60 + 20]))
  }

  @Test
  fun leavesBusyOrTransparentPicturesAlone() {
    val random = Random(3)
    val photo = IntArray(50 * 50) { rgb(random.nextInt(256), random.nextInt(256), random.nextInt(256)) }
    val before = photo.copyOf()
    assertEquals(BackgroundCutter.Result.NOT_PLAIN, BackgroundCutter.cut(photo, 50, 50))
    assertTrue(before.contentEquals(photo))

    val transparent = IntArray(20 * 20) { 0 }
    assertEquals(BackgroundCutter.Result.ALREADY_TRANSPARENT, BackgroundCutter.cut(transparent, 20, 20))
  }
}
