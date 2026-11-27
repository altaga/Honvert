package expo.modules.honvertengine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StickerImporterTest {
  private fun webp(chunk: String, flags: Int = 0, width: Int = 512, height: Int = 512): ByteArray {
    val bytes = ByteArray(40)
    "RIFF".toByteArray().copyInto(bytes, 0)
    "WEBP".toByteArray().copyInto(bytes, 8)
    chunk.toByteArray().copyInto(bytes, 12)
    bytes[20] = flags.toByte()
    fun put24(at: Int, value: Int) {
      bytes[at] = (value and 0xFF).toByte()
      bytes[at + 1] = ((value shr 8) and 0xFF).toByte()
      bytes[at + 2] = ((value shr 16) and 0xFF).toByte()
    }
    put24(24, width - 1)
    put24(27, height - 1)
    return bytes
  }

  @Test
  fun readsAnAnimatedStickerHeader() {
    val head = StickerImporter.header(webp("VP8X", flags = 0x12))
    assertTrue(head.webp)
    assertTrue(head.animated)
    assertEquals(512, head.width)
    assertEquals(512, head.height)
  }

  @Test
  fun readsAStillExtendedHeader() {
    val head = StickerImporter.header(webp("VP8X", flags = 0x10, width = 300, height = 200))
    assertFalse(head.animated)
    assertEquals(300, head.width)
    assertEquals(200, head.height)
  }

  @Test
  fun tellsOtherFilesApart() {
    assertFalse(StickerImporter.header(webp("VP8L")).animated)
    assertTrue(StickerImporter.header(webp("VP8 ")).webp)
    assertFalse(StickerImporter.header("PNG not a webp at all...".toByteArray()).webp)
    assertFalse(StickerImporter.header(ByteArray(3)).webp)
  }
}
