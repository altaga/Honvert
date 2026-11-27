package expo.modules.honvertengine

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayOutputStream

class WebpAnimatorTest {
  private fun chunk(fourcc: String, payload: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    out.write(fourcc.toByteArray(Charsets.US_ASCII))
    out.write(le32(payload.size))
    out.write(payload)
    if (payload.size % 2 == 1) out.write(0)
    return out.toByteArray()
  }

  private fun le32(value: Int) = byteArrayOf(value.toByte(), (value shr 8).toByte(), (value shr 16).toByte(), (value shr 24).toByte())

  private fun webp(vararg chunks: ByteArray): ByteArray {
    val body = chunks.fold(ByteArray(0)) { all, next -> all + next }
    return "RIFF".toByteArray() + le32(4 + body.size) + "WEBP".toByteArray() + body
  }

  // A still frame as Android writes it with transparency: VP8X, ALPH, VP8 (payloads are stand-ins).
  private fun frame(alpha: ByteArray, image: ByteArray) =
    webp(chunk("VP8X", ByteArray(10)), chunk("ALPH", alpha), chunk("VP8 ", image))

  private class Parsed(val fourcc: String, val payload: ByteArray)

  private fun parse(bytes: ByteArray, from: Int, to: Int): List<Parsed> {
    val list = mutableListOf<Parsed>()
    var at = from
    while (at + 8 <= to) {
      val size = (bytes[at + 4].toInt() and 0xFF) or ((bytes[at + 5].toInt() and 0xFF) shl 8) or
        ((bytes[at + 6].toInt() and 0xFF) shl 16) or ((bytes[at + 7].toInt() and 0xFF) shl 24)
      list += Parsed(String(bytes, at, 4, Charsets.US_ASCII), bytes.copyOfRange(at + 8, at + 8 + size))
      at += 8 + size + (size and 1)
    }
    return list
  }

  private fun u24(bytes: ByteArray, at: Int) =
    (bytes[at].toInt() and 0xFF) or ((bytes[at + 1].toInt() and 0xFF) shl 8) or ((bytes[at + 2].toInt() and 0xFF) shl 16)

  @Test
  fun buildsAValidAnimatedContainer() {
    val alpha1 = byteArrayOf(1, 2, 3)
    val image1 = byteArrayOf(9, 9, 9, 9, 9)
    val alpha2 = byteArrayOf(4, 5)
    val image2 = byteArrayOf(7, 7, 7)
    val out = WebpAnimator.animate(
      listOf(WebpAnimator.Frame(frame(alpha1, image1), 67), WebpAnimator.Frame(frame(alpha2, image2), 133)),
      512,
      512,
    )

    assertEquals("RIFF", String(out, 0, 4, Charsets.US_ASCII))
    assertEquals("WEBP", String(out, 8, 4, Charsets.US_ASCII))
    assertEquals(out.size - 8, u24(out, 4) or ((out[7].toInt() and 0xFF) shl 24))
    assertEquals(0, out.size % 2)

    val top = parse(out, 12, out.size)
    assertEquals(listOf("VP8X", "ANIM", "ANMF", "ANMF"), top.map { it.fourcc })
    val vp8x = top[0].payload
    assertEquals(0x12, vp8x[0].toInt())
    assertEquals(511, u24(vp8x, 4))
    assertEquals(511, u24(vp8x, 7))
    assertEquals(0, top[1].payload[4].toInt())

    val first = top[2].payload
    assertEquals(511, u24(first, 6))
    assertEquals(67, u24(first, 12))
    assertEquals(0x02, first[15].toInt())
    val inner = parse(first, 16, first.size)
    assertEquals(listOf("ALPH", "VP8 "), inner.map { it.fourcc })
    assertArrayEquals(alpha1, inner[0].payload)
    assertArrayEquals(image1, inner[1].payload)
    assertEquals(133, u24(top[3].payload, 12))
  }

  @Test
  fun keepsOpaqueFramesOpaque() {
    val out = WebpAnimator.animate(listOf(WebpAnimator.Frame(webp(chunk("VP8 ", byteArrayOf(1, 2))), 100)), 100, 50)
    val vp8x = parse(out, 12, out.size).first().payload
    assertEquals(0x02, vp8x[0].toInt())
    assertEquals(99, u24(vp8x, 4))
    assertEquals(49, u24(vp8x, 7))
  }

  @Test
  fun rejectsBadInput() {
    assertThrows(IllegalArgumentException::class.java) { WebpAnimator.animate(emptyList(), 512, 512) }
    assertThrows(IllegalArgumentException::class.java) {
      WebpAnimator.animate(listOf(WebpAnimator.Frame(byteArrayOf(1, 2, 3), 100)), 512, 512)
    }
    assertThrows(IllegalArgumentException::class.java) {
      WebpAnimator.animate(listOf(WebpAnimator.Frame(webp(chunk("ALPH", byteArrayOf(1))), 100)), 512, 512)
    }
  }
}
