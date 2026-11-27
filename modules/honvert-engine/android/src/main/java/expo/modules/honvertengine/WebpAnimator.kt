package expo.modules.honvertengine

import java.io.ByteArrayOutputStream

/**
 * Builds an animated WebP from still WebP frames. Android can encode a still WebP but not an animated one,
 * so each frame is encoded by Android and then wrapped here following the WebP container spec: a VP8X header
 * with the animation and alpha flags, an ANIM chunk (background, loop count), and one ANMF chunk per frame that
 * carries the frame's own ALPH and VP8/VP8L chunks. Plain Kotlin, no Android types, so it runs in JVM tests.
 */
object WebpAnimator {
  class Frame(val webp: ByteArray, val durationMs: Int)

  private class Chunk(val fourcc: String, val payload: ByteArray)

  /** Chunks of a WebP file, in order. Throws when the bytes are not a RIFF/WEBP file. */
  private fun chunks(webp: ByteArray): List<Chunk> {
    require(webp.size >= 20 && fourcc(webp, 0) == "RIFF" && fourcc(webp, 8) == "WEBP") { "not a WebP file" }
    val end = minOf(webp.size, 8 + u32(webp, 4).toInt())
    val found = mutableListOf<Chunk>()
    var offset = 12
    while (offset + 8 <= end) {
      val size = u32(webp, offset + 4).toInt()
      require(size >= 0 && offset + 8 + size <= end) { "chunk runs past the file" }
      found += Chunk(fourcc(webp, offset), webp.copyOfRange(offset + 8, offset + 8 + size))
      offset += 8 + size + (size and 1)
    }
    return found
  }

  /** The image chunks of one frame: optional ALPH, then VP8 or VP8L. */
  private fun imageChunks(webp: ByteArray): List<Chunk> {
    val all = chunks(webp)
    require(all.none { it.fourcc == "ANIM" || it.fourcc == "ANMF" }) { "frame is already animated" }
    val image = all.filter { it.fourcc == "ALPH" || it.fourcc == "VP8 " || it.fourcc == "VP8L" }
    require(image.any { it.fourcc == "VP8 " || it.fourcc == "VP8L" }) { "frame has no image data" }
    return image
  }

  /**
   * An animated WebP of [width] x [height]. [loops] 0 repeats forever. Every frame covers the whole canvas and
   * replaces the previous one (no blending), so transparent pixels stay transparent.
   */
  fun animate(frames: List<Frame>, width: Int, height: Int, loops: Int = 0): ByteArray {
    require(frames.isNotEmpty()) { "no frames" }
    require(width in 1..16384 && height in 1..16384) { "bad canvas size" }
    val body = ByteArrayOutputStream()
    val anyAlpha = frames.any { frame -> imageChunks(frame.webp).any { it.fourcc == "ALPH" || it.fourcc == "VP8L" } }

    // VP8X: flags (animation 0x02, alpha 0x10), 3 reserved bytes, canvas width-1 and height-1 (24 bit each).
    val vp8x = ByteArray(10)
    vp8x[0] = (0x02 or (if (anyAlpha) 0x10 else 0)).toByte()
    put24(vp8x, 4, width - 1)
    put24(vp8x, 7, height - 1)
    writeChunk(body, "VP8X", vp8x)

    // ANIM: background colour (transparent), loop count.
    val anim = ByteArray(6)
    anim[4] = (loops and 0xFF).toByte()
    anim[5] = ((loops shr 8) and 0xFF).toByte()
    writeChunk(body, "ANIM", anim)

    for (frame in frames) {
      val data = ByteArrayOutputStream()
      val header = ByteArray(16)
      // X and Y offsets are 0; width-1, height-1, duration (24 bit each); flags: bit 1 = do not blend.
      put24(header, 6, width - 1)
      put24(header, 9, height - 1)
      put24(header, 12, frame.durationMs.coerceIn(1, 0xFFFFFF))
      header[15] = 0x02
      data.write(header)
      for (chunk in imageChunks(frame.webp)) writeChunk(data, chunk.fourcc, chunk.payload)
      writeChunk(body, "ANMF", data.toByteArray())
    }

    val out = ByteArrayOutputStream()
    out.write("RIFF".toByteArray(Charsets.US_ASCII))
    val riffSize = 4 + body.size()
    out.write(byteArrayOf((riffSize and 0xFF).toByte(), ((riffSize shr 8) and 0xFF).toByte(), ((riffSize shr 16) and 0xFF).toByte(), ((riffSize shr 24) and 0xFF).toByte()))
    out.write("WEBP".toByteArray(Charsets.US_ASCII))
    body.writeTo(out)
    return out.toByteArray()
  }

  private fun writeChunk(out: ByteArrayOutputStream, fourcc: String, payload: ByteArray) {
    out.write(fourcc.toByteArray(Charsets.US_ASCII))
    val size = payload.size
    out.write(byteArrayOf((size and 0xFF).toByte(), ((size shr 8) and 0xFF).toByte(), ((size shr 16) and 0xFF).toByte(), ((size shr 24) and 0xFF).toByte()))
    out.write(payload)
    if (size and 1 == 1) out.write(0)
  }

  private fun put24(target: ByteArray, at: Int, value: Int) {
    target[at] = (value and 0xFF).toByte()
    target[at + 1] = ((value shr 8) and 0xFF).toByte()
    target[at + 2] = ((value shr 16) and 0xFF).toByte()
  }

  private fun u32(bytes: ByteArray, at: Int): Long =
    (bytes[at].toLong() and 0xFF) or
      ((bytes[at + 1].toLong() and 0xFF) shl 8) or
      ((bytes[at + 2].toLong() and 0xFF) shl 16) or
      ((bytes[at + 3].toLong() and 0xFF) shl 24)

  private fun fourcc(bytes: ByteArray, at: Int) = String(bytes, at, 4, Charsets.US_ASCII)
}
