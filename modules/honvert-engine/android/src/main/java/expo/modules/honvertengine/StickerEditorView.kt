package expo.modules.honvertengine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Shader
import android.view.MotionEvent
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * The sticker editor's canvas: one picture on a checkerboard, painted with a finger.
 *   erase   - makes what the brush touches transparent
 *   restore - brings back the original picture under the brush (undoes the background cut or the eraser)
 *   draw    - paints in a colour
 * Two fingers zoom and move the picture; a stroke in progress is dropped when the second finger lands.
 * Each stroke can be undone and redone. Everything stays on the phone; save() writes a PNG.
 */
class StickerEditorView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private companion object {
    const val MAX_SIDE = 1024
    const val MAX_HISTORY = 12
    const val CHECKER = 12f
  }

  private val onHistory by EventDispatcher()

  var tool = "erase"
  var brushDp = 28f
  var color = Color.WHITE

  private var source: String? = null
  private var original: Bitmap? = null
  private var working: Bitmap? = null
  private var paintCanvas: Canvas? = null
  private val undo = ArrayDeque<Bitmap>()
  private val redo = ArrayDeque<Bitmap>()

  // Picture-to-screen transform: fit (computed from the view size) times the user's zoom and pan.
  private val fit = Matrix()
  private var zoom = 1f
  private var panX = 0f
  private var panY = 0f
  private val view = Matrix()
  private val inverse = Matrix()

  private val density = resources.displayMetrics.density
  private val checkerLight = Paint().apply { color = Color.rgb(58, 58, 58) }
  private val checkerDark = Paint().apply { color = Color.rgb(40, 40, 40) }
  private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 1.5f * density
    color = Color.WHITE
    setShadowLayer(2f * density, 0f, 0f, Color.BLACK)
  }

  // Stroke state.
  private var stroking = false
  private var lastX = 0f
  private var lastY = 0f
  private var cursorX = -1f
  private var cursorY = -1f
  private var before: Bitmap? = null

  // Two-finger gesture state.
  private var gesture = false
  private var startSpan = 0f
  private var startZoom = 1f
  private var startMidX = 0f
  private var startMidY = 0f
  private var startPanX = 0f
  private var startPanY = 0f

  init {
    setWillNotDraw(false)
  }

  // Set by props; loaded together once both have arrived (reload()).
  var sourcePath: String? = null
  var originalPath: String? = null
  private var loadedOriginal: String? = null

  // A picture at most MAX_SIDE px, or at exactly [width] x [height] when given.
  private fun decode(path: String, width: Int = 0, height: Int = 0): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / sample > MAX_SIDE * 2) sample *= 2
    val decoded = BitmapFactory.decodeFile(path, BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }) ?: return null
    val scale = min(1f, MAX_SIDE.toFloat() / max(decoded.width, decoded.height))
    val w = if (width > 0) width else (decoded.width * scale).toInt().coerceAtLeast(1)
    val h = if (height > 0) height else (decoded.height * scale).toInt().coerceAtLeast(1)
    if (w == decoded.width && h == decoded.height) return decoded
    return Bitmap.createScaledBitmap(decoded, w, h, true).also { decoded.recycle() }
  }

  /** Loads the picture to edit and the one the restore brush paints back from (the picture itself if none). */
  fun reload() {
    val path = sourcePath ?: return
    if (path == source && originalPath == loadedOriginal) return
    val sized = decode(path) ?: return
    val back = originalPath?.let { decode(it, sized.width, sized.height) } ?: sized.copy(Bitmap.Config.ARGB_8888, false)
    source = path
    loadedOriginal = originalPath
    clearHistory()
    original?.recycle()
    working?.recycle()
    original = back
    working = sized.copy(Bitmap.Config.ARGB_8888, true).also { paintCanvas = Canvas(it) }
    sized.recycle()
    zoom = 1f
    panX = 0f
    panY = 0f
    updateFit()
    invalidate()
    emitHistory()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateFit()
  }

  private fun updateFit() {
    val bitmap = working ?: return
    if (width == 0 || height == 0) return
    val scale = min(width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
    fit.setScale(scale, scale)
    fit.postTranslate((width - bitmap.width * scale) / 2f, (height - bitmap.height * scale) / 2f)
    updateView()
  }

  private fun updateView() {
    view.set(fit)
    view.postScale(zoom, zoom, width / 2f, height / 2f)
    view.postTranslate(panX, panY)
    view.invert(inverse)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val bitmap = working ?: return
    // Checkerboard under the picture's area, so transparency shows.
    val area = RectF(0f, 0f, bitmap.width.toFloat(), bitmap.height.toFloat())
    view.mapRect(area)
    canvas.save()
    canvas.clipRect(area)
    canvas.drawRect(area, checkerDark)
    val step = CHECKER * density
    var y = area.top
    var row = 0
    while (y < area.bottom) {
      var x = area.left + if (row % 2 == 0) 0f else step
      while (x < area.right) {
        canvas.drawRect(x, y, x + step, y + step, checkerLight)
        x += step * 2
      }
      y += step
      row++
    }
    canvas.restore()
    canvas.drawBitmap(bitmap, view, bitmapPaint)
    if (cursorX >= 0) canvas.drawCircle(cursorX, cursorY, brushDp * density / 2f, ring)
  }

  private fun toPicture(x: Float, y: Float): FloatArray = floatArrayOf(x, y).also { inverse.mapPoints(it) }

  // Brush width in picture pixels: the on-screen size divided by the current scale.
  private fun brushInPicture(): Float {
    val values = FloatArray(9)
    view.getValues(values)
    return brushDp * density / values[Matrix.MSCALE_X]
  }

  private fun strokePaint(): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
    strokeWidth = brushInPicture()
    when (tool) {
      "erase" -> xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
      "restore" -> {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC)
        original?.let { shader = BitmapShader(it, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
      }
      else -> color = this@StickerEditorView.color
    }
  }

  private fun segment(x0: Float, y0: Float, x1: Float, y1: Float) {
    val canvas = paintCanvas ?: return
    val a = toPicture(x0, y0)
    val b = toPicture(x1, y1)
    val paint = strokePaint()
    if (a[0] == b[0] && a[1] == b[1]) {
      paint.style = Paint.Style.FILL
      canvas.drawCircle(a[0], a[1], paint.strokeWidth / 2f, paint)
    } else {
      canvas.drawLine(a[0], a[1], b[0], b[1], paint)
    }
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    val bitmap = working ?: return false
    parent?.requestDisallowInterceptTouchEvent(true)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        gesture = false
        stroking = true
        before = bitmap.copy(Bitmap.Config.ARGB_8888, false)
        lastX = event.x
        lastY = event.y
        cursorX = event.x
        cursorY = event.y
        segment(lastX, lastY, lastX, lastY)
      }
      MotionEvent.ACTION_POINTER_DOWN -> {
        // A second finger: drop the stroke and zoom/move instead.
        if (stroking) {
          before?.let { snapshot -> paintCanvas?.let { restoreFrom(it, snapshot) } }
          before?.recycle()
          before = null
          stroking = false
        }
        cursorX = -1f
        gesture = true
        startSpan = span(event)
        startZoom = zoom
        startMidX = midX(event)
        startMidY = midY(event)
        startPanX = panX
        startPanY = panY
      }
      MotionEvent.ACTION_MOVE -> {
        if (gesture && event.pointerCount >= 2) {
          if (startSpan > 0f) zoom = (startZoom * span(event) / startSpan).coerceIn(1f, 8f)
          panX = startPanX + midX(event) - startMidX
          panY = startPanY + midY(event) - startMidY
          updateView()
        } else if (stroking) {
          for (i in 0 until event.historySize) {
            val hx = event.getHistoricalX(i)
            val hy = event.getHistoricalY(i)
            segment(lastX, lastY, hx, hy)
            lastX = hx
            lastY = hy
          }
          segment(lastX, lastY, event.x, event.y)
          lastX = event.x
          lastY = event.y
          cursorX = event.x
          cursorY = event.y
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        if (stroking) {
          before?.let { push(undo, it) }
          before = null
          redo.forEach { it.recycle() }
          redo.clear()
          emitHistory()
        }
        stroking = false
        gesture = false
        cursorX = -1f
      }
    }
    invalidate()
    return true
  }

  private fun span(event: MotionEvent) = hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1))
  private fun midX(event: MotionEvent) = (event.getX(0) + event.getX(1)) / 2f
  private fun midY(event: MotionEvent) = (event.getY(0) + event.getY(1)) / 2f

  private fun restoreFrom(canvas: Canvas, snapshot: Bitmap) {
    canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
    canvas.drawBitmap(snapshot, 0f, 0f, null)
  }

  private fun push(stack: ArrayDeque<Bitmap>, bitmap: Bitmap) {
    stack.addLast(bitmap)
    while (stack.size > MAX_HISTORY) stack.removeFirst().recycle()
  }

  fun undo() = step(undo, redo)

  fun redo() = step(redo, undo)

  private fun step(from: ArrayDeque<Bitmap>, to: ArrayDeque<Bitmap>) {
    val bitmap = working ?: return
    val canvas = paintCanvas ?: return
    val snapshot = from.removeLastOrNull() ?: return
    push(to, bitmap.copy(Bitmap.Config.ARGB_8888, false))
    restoreFrom(canvas, snapshot)
    snapshot.recycle()
    invalidate()
    emitHistory()
  }

  /**
   * Cuts the main subject out of the original picture (SubjectCutter.kt) and makes that the picture, as one step
   * that undo takes back. Runs the model on the calling (background) thread; returns false when it finds nothing.
   */
  fun cutSubject(): Boolean {
    val back = original ?: return false
    val width = back.width
    val height = back.height
    val pixels = IntArray(width * height)
    back.getPixels(pixels, 0, width, 0, 0, width, height)
    val small = Bitmap.createScaledBitmap(back, SubjectCutter.SIDE, SubjectCutter.SIDE, true)
    val smallPixels = IntArray(SubjectCutter.SIDE * SubjectCutter.SIDE)
    small.getPixels(smallPixels, 0, SubjectCutter.SIDE, 0, 0, SubjectCutter.SIDE, SubjectCutter.SIDE)
    if (small !== back) small.recycle()
    if (SubjectCutter.cut(context, pixels, width, height, smallPixels) != SubjectCutter.Result.CUT) return false
    val result = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    post {
      val bitmap = working
      val canvas = paintCanvas
      if (bitmap == null || canvas == null || bitmap.width != width || bitmap.height != height) {
        result.recycle()
        return@post
      }
      push(undo, bitmap.copy(Bitmap.Config.ARGB_8888, false))
      redo.forEach { it.recycle() }
      redo.clear()
      restoreFrom(canvas, result)
      result.recycle()
      invalidate()
      emitHistory()
    }
    return true
  }

  /** Writes the picture as a PNG at [path] and returns the path. */
  fun save(path: String): String {
    val bitmap = working ?: throw IllegalStateException("nothing to save")
    File(path).parentFile?.mkdirs()
    File(path).outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    return path
  }

  private fun emitHistory() {
    onHistory(mapOf("canUndo" to undo.isNotEmpty(), "canRedo" to redo.isNotEmpty()))
  }

  private fun clearHistory() {
    undo.forEach { it.recycle() }
    redo.forEach { it.recycle() }
    undo.clear()
    redo.clear()
  }

  fun release() {
    clearHistory()
    before?.recycle()
    original?.recycle()
    working?.recycle()
    before = null
    original = null
    working = null
    paintCanvas = null
  }
}
