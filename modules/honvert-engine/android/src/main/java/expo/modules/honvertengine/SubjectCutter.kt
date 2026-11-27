package expo.modules.honvertengine

import android.content.Context
import org.tensorflow.lite.Interpreter
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Finds the main subject of a picture and clears everything else, for stickers from photos with a busy
 * background. The model is U²-Netp (salient object detection, Apache-2.0, © 2020 Xuebin Qin), bundled in the app
 * as assets/u2netp.tflite and run by LiteRT on the phone. Nothing is downloaded and nothing leaves the phone.
 *
 * The model works at 320 x 320; its mask is scaled back up to the picture. The parts after the model (scaling the
 * mask, deciding whether a subject was found, applying it) are plain Kotlin so the JVM tests can run them.
 */
object SubjectCutter {
  const val SIDE = 320
  private const val MODEL = "u2netp.tflite"
  private val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)
  private val STD = floatArrayOf(0.229f, 0.224f, 0.225f)

  enum class Result { CUT, NO_SUBJECT }

  @Volatile private var interpreter: Interpreter? = null

  private fun interpreter(context: Context): Interpreter = interpreter ?: synchronized(this) {
    interpreter ?: run {
      val bytes = context.assets.open(MODEL).use { it.readBytes() }
      val model = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).put(bytes).also { it.rewind() }
      Interpreter(model, Interpreter.Options().setNumThreads(min(4, Runtime.getRuntime().availableProcessors())))
        .also { interpreter = it }
    }
  }

  /** The model's subject mask for a SIDE x SIDE picture (ARGB), as SIDE x SIDE values from 0 to 1. */
  fun mask(context: Context, small: IntArray): FloatArray {
    require(small.size == SIDE * SIDE) { "picture must be $SIDE x $SIDE" }
    // As in the model's training: divide by the picture's brightest channel value, then ImageNet mean and std.
    var brightest = 1
    for (color in small) brightest = max(brightest, max((color shr 16) and 0xFF, max((color shr 8) and 0xFF, color and 0xFF)))
    val input = ByteBuffer.allocateDirect(SIDE * SIDE * 3 * 4).order(ByteOrder.nativeOrder())
    for (color in small) {
      input.putFloat((((color shr 16) and 0xFF) / brightest.toFloat() - MEAN[0]) / STD[0])
      input.putFloat((((color shr 8) and 0xFF) / brightest.toFloat() - MEAN[1]) / STD[1])
      input.putFloat(((color and 0xFF) / brightest.toFloat() - MEAN[2]) / STD[2])
    }
    input.rewind()
    val model = interpreter(context)
    // The model has seven outputs (the fused mask first, then six side outputs); all need a buffer.
    val outputs = HashMap<Int, Any>()
    for (index in 0 until model.outputTensorCount) {
      outputs[index] = ByteBuffer.allocateDirect(model.getOutputTensor(index).numBytes()).order(ByteOrder.nativeOrder())
    }
    synchronized(model) { model.runForMultipleInputsOutputs(arrayOf(input), outputs) }
    val fused = (outputs[0] as ByteBuffer).also { it.rewind() }.asFloatBuffer()
    val mask = FloatArray(SIDE * SIDE) { fused.get() }
    return normalize(mask)
  }

  /** Stretches the mask to 0..1, as the model's authors do. */
  fun normalize(mask: FloatArray): FloatArray {
    var low = Float.MAX_VALUE
    var high = -Float.MAX_VALUE
    for (value in mask) {
      low = min(low, value)
      high = max(high, value)
    }
    val span = high - low
    if (span < 1e-6f) return FloatArray(mask.size)
    return FloatArray(mask.size) { (mask[it] - low) / span }
  }

  /** Bilinear scaling of a SIDE x SIDE mask to [width] x [height]. */
  fun scale(mask: FloatArray, width: Int, height: Int): FloatArray {
    val out = FloatArray(width * height)
    for (y in 0 until height) {
      val fy = ((y + 0.5f) * SIDE / height - 0.5f).coerceIn(0f, SIDE - 1f)
      val y0 = floor(fy).toInt()
      val y1 = min(y0 + 1, SIDE - 1)
      val ty = fy - y0
      for (x in 0 until width) {
        val fx = ((x + 0.5f) * SIDE / width - 0.5f).coerceIn(0f, SIDE - 1f)
        val x0 = floor(fx).toInt()
        val x1 = min(x0 + 1, SIDE - 1)
        val tx = fx - x0
        val top = mask[y0 * SIDE + x0] * (1 - tx) + mask[y0 * SIDE + x1] * tx
        val bottom = mask[y1 * SIDE + x0] * (1 - tx) + mask[y1 * SIDE + x1] * tx
        out[y * width + x] = top * (1 - ty) + bottom * ty
      }
    }
    return out
  }

  /**
   * True when the mask holds a subject worth keeping: at least 2% of the picture and not (nearly) all of it.
   * A landscape or a texture gives a faint, scattered mask, and the picture is better left whole.
   */
  fun hasSubject(mask: FloatArray): Boolean {
    val inside = mask.count { it >= 0.5f }
    return inside >= mask.size * 0.02 && inside <= mask.size * 0.97
  }

  /**
   * Multiplies the picture's alpha by the mask, in place. The model's mask is soft at 320 px; scaled up it would
   * leave a haze around the subject and see-through patches inside it, so only its middle band (0.25 to 0.75)
   * becomes the edge: below is cleared, above is kept whole.
   */
  fun apply(pixels: IntArray, mask: FloatArray) {
    require(pixels.size == mask.size) { "mask size" }
    for (i in pixels.indices) {
      val keep = ((mask[i] - 0.25f) / 0.5f).coerceIn(0f, 1f)
      val alpha = ((pixels[i] ushr 24) * keep + 0.5f).toInt()
      pixels[i] = (pixels[i] and 0x00FFFFFF) or (alpha shl 24)
    }
  }

  /**
   * Cuts the subject out of [pixels] ([width] x [height] ARGB) in place. [small] is the same picture at SIDE x SIDE.
   * Leaves the pixels alone and returns NO_SUBJECT when the model finds nothing clear.
   */
  fun cut(context: Context, pixels: IntArray, width: Int, height: Int, small: IntArray): Result {
    val mask = mask(context, small)
    if (!hasSubject(mask)) return Result.NO_SUBJECT
    apply(pixels, scale(mask, width, height))
    return Result.CUT
  }
}
