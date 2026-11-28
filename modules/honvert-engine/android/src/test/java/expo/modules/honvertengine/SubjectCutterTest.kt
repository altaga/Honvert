package expo.modules.honvertengine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// The model itself needs a phone (LiteRT and the asset); these cover what happens to its mask.
class SubjectCutterTest {
  private val side = SubjectCutter.SIDE

  private fun disc(radius: Float): FloatArray = FloatArray(side * side) { i ->
    val x = i % side - side / 2f
    val y = i / side - side / 2f
    if (x * x + y * y <= radius * radius) 1f else 0f
  }

  @Test
  fun stretchesTheMaskToZeroAndOne() {
    val mask = SubjectCutter.normalize(floatArrayOf(0.2f, 0.4f, 0.6f))
    assertEquals(0f, mask[0], 1e-6f)
    assertEquals(0.5f, mask[1], 1e-6f)
    assertEquals(1f, mask[2], 1e-6f)
    // A flat mask means nothing was found.
    assertTrue(SubjectCutter.normalize(FloatArray(4) { 0.3f }).all { it == 0f })
  }

  @Test
  fun keepsAClearSubjectOnly() {
    assertTrue(SubjectCutter.hasSubject(disc(100f)))
    assertFalse(SubjectCutter.hasSubject(disc(10f)))
    assertFalse(SubjectCutter.hasSubject(FloatArray(side * side) { 1f }))
  }

  @Test
  fun scalesTheMaskToThePicture() {
    val big = SubjectCutter.scale(disc(100f), 640, 480)
    assertEquals(640 * 480, big.size)
    assertEquals(1f, big[240 * 640 + 320], 1e-4f)
    assertEquals(0f, big[0], 1e-4f)
  }

  @Test
  fun clearsWhatIsOutsideTheSubject() {
    val pixels = IntArray(4) { 0xFF336699.toInt() }
    SubjectCutter.apply(pixels, floatArrayOf(0.9f, 0f, 0.2f, 0.5f))
    assertEquals(0xFF, pixels[0] ushr 24)
    assertEquals(0, pixels[1] ushr 24)
    assertEquals(0, pixels[2] ushr 24)
    assertTrue((pixels[3] ushr 24) in 120..135)
    assertEquals(0x336699, pixels[3] and 0xFFFFFF)
  }
}
