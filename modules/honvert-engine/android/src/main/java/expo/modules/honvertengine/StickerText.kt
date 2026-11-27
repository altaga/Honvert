package expo.modules.honvertengine

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import java.io.File

/**
 * The text of a sticker as a transparent PNG layer, laid over the picture by FFmpeg. Android's own text engine
 * draws it, so emoji, Arabic, Hindi and every script shape correctly, with the phone's fonts (nothing bundled).
 * The text gets a thick outline in a contrasting colour so it reads over any picture, like meme captions.
 */
object StickerText {
  private val COLORS = mapOf(
    "white" to Color.WHITE,
    "black" to Color.BLACK,
    "yellow" to Color.rgb(255, 214, 0),
    "pink" to Color.rgb(255, 105, 180),
  )

  private fun typeface(font: String): Typeface = when (font) {
    "condensed" -> Typeface.create("sans-serif-condensed", Typeface.BOLD)
    "serif" -> Typeface.create(Typeface.SERIF, Typeface.BOLD)
    "mono" -> Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
    else -> Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
  }

  private fun layout(text: String, paint: TextPaint, width: Int): StaticLayout =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      StaticLayout.Builder.obtain(text, 0, text.length, paint, width).setAlignment(Layout.Alignment.ALIGN_CENTER).build()
    } else {
      @Suppress("DEPRECATION")
      StaticLayout(text, paint, width, Layout.Alignment.ALIGN_CENTER, 1f, 0f, false)
    }

  /** Writes a [size] x [size] PNG with [text] at "top", "center" or "bottom". Long text shrinks to fit 3 lines. */
  fun layer(outPath: String, text: String, position: String, color: String, font: String, size: Int = 512) {
    val clean = text.trim().take(120)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val fill = COLORS[color] ?: Color.WHITE
    val stroke = if (Color.luminance(fill) > 0.5f) Color.BLACK else Color.WHITE
    val width = size - size / 8
    val maxHeight = size * 0.42f

    var textSize = size / 7f
    var fillLayout: StaticLayout
    var strokeLayout: StaticLayout
    while (true) {
      val fillPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = fill
        this.textSize = textSize
        typeface = typeface(font)
      }
      val strokePaint = TextPaint(fillPaint).apply {
        this.color = stroke
        style = Paint.Style.STROKE
        strokeWidth = textSize / 6f
        strokeJoin = Paint.Join.ROUND
      }
      fillLayout = layout(clean, fillPaint, width)
      strokeLayout = layout(clean, strokePaint, width)
      if ((fillLayout.lineCount <= 3 && fillLayout.height <= maxHeight) || textSize <= size / 20f) break
      textSize *= 0.9f
    }

    val margin = size / 20f
    val top = when (position) {
      "top" -> margin
      "center" -> (size - fillLayout.height) / 2f
      else -> size - margin - fillLayout.height
    }
    canvas.save()
    canvas.translate((size - width) / 2f, top)
    strokeLayout.draw(canvas)
    fillLayout.draw(canvas)
    canvas.restore()
    File(outPath).outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    bitmap.recycle()
  }
}
