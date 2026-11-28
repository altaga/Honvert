package expo.modules.honvertengine

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.FFprobeKit
import com.arthenica.ffmpegkit.ReturnCode
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch

/**
 * Local-only media engine: FFmpeg (LGPL build), Android PdfRenderer and hardware codec discovery.
 * Nothing in here touches the network.
 */
class HonvertEngineModule : Module() {
  // The "Add to WhatsApp" call waiting for WhatsApp's answer.
  private var pendingStickerPack: Promise? = null

  // A pack as the app shows it: files as paths, plus whether WhatsApp already has it.
  private fun packMap(context: android.content.Context, pack: StickerPacks.Pack): Map<String, Any?> {
    val folder = StickerPacks.folder(context, pack.identifier)
    return mapOf(
      "id" to pack.identifier,
      "name" to pack.name,
      "animated" to pack.animated,
      "version" to pack.version,
      "tray" to File(folder, StickerPacks.TRAY_FILE).path,
      "stickers" to pack.stickers.map { mapOf("file" to it.file, "path" to File(folder, it.file).path, "emojis" to it.emojis) },
      "inWhatsApp" to (if (pack.stickers.size >= StickerPacks.MIN_STICKERS) StickerPacks.inWhatsApp(context, pack.identifier) else false),
    )
  }

  // The picture at the subject model's input size.
  private fun subjectInput(bitmap: Bitmap): IntArray {
    val small = Bitmap.createScaledBitmap(bitmap, SubjectCutter.SIDE, SubjectCutter.SIDE, true)
    val pixels = IntArray(SubjectCutter.SIDE * SubjectCutter.SIDE)
    small.getPixels(pixels, 0, SubjectCutter.SIDE, 0, 0, SubjectCutter.SIDE, SubjectCutter.SIDE)
    if (small !== bitmap) small.recycle()
    return pixels
  }

  private companion object {
    const val ADD_STICKER_PACK = 4202
    // Grinning face, the emoji used when the user gave none.
    const val DEFAULT_EMOJI = "\uD83D\uDE00"
  }

  override fun definition() = ModuleDefinition {
    Name("HonvertEngine")

    Events("onStart", "onProgress")

    // The sticker editor's canvas (StickerEditorView.kt): erase, restore and draw with a finger, undo and redo.
    View(StickerEditorView::class) {
      Events("onHistory")
      Prop("source") { view: StickerEditorView, path: String -> view.sourcePath = path }
      Prop("original") { view: StickerEditorView, path: String? -> view.originalPath = path }
      OnViewDidUpdateProps { view: StickerEditorView -> view.reload() }
      Prop("tool") { view: StickerEditorView, tool: String -> view.tool = tool }
      Prop("brush") { view: StickerEditorView, size: Double -> view.brushDp = size.toFloat() }
      Prop("color") { view: StickerEditorView, color: String -> view.color = Color.parseColor(color) }
      AsyncFunction("undo") { view: StickerEditorView -> view.undo() }.runOnQueue(Queues.MAIN)
      AsyncFunction("redo") { view: StickerEditorView -> view.redo() }.runOnQueue(Queues.MAIN)
      AsyncFunction("save") { view: StickerEditorView, path: String -> view.save(path) }.runOnQueue(Queues.MAIN)
      // Cuts the main subject out of the original picture, as one step that can be undone. False: none found.
      AsyncFunction("cutSubject") { view: StickerEditorView -> view.cutSubject() }
      OnViewDestroys { view: StickerEditorView -> view.release() }
    }

    // Runs an FFmpeg command. Resolves when the process finishes or is cancelled.
    // durationMs is the expected output length, used for the notification percentage.
    // While it runs, a foreground service keeps the app alive in the background.
    AsyncFunction("execute") { id: String, args: List<String>, durationMs: Double, labels: Map<String, String> ->
      val context = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val latch = CountDownLatch(1)
      var result: Map<String, Any?> = mapOf("success" to false, "cancelled" to false, "output" to "")

      ConversionService.begin(
        context,
        ConversionLabels(
          title = labels["title"] ?: "Honvert",
          processing = labels["processing"] ?: "Processing",
          cancel = labels["cancel"] ?: "Cancel",
          done = labels["done"] ?: "Done",
        ),
      )

      try {
        val session = FFmpegKit.executeWithArgumentsAsync(
          args.toTypedArray(),
          { finished ->
            val code = finished.returnCode
            val success = ReturnCode.isSuccess(code)
            result = mapOf(
              "success" to success,
              "cancelled" to ReturnCode.isCancel(code),
              "output" to (finished.output ?: "").takeLast(4000),
            )
            ConversionService.end(context, success)
            latch.countDown()
          },
          null,
          { stats ->
            if (durationMs > 0) ConversionService.progress(context, stats.time / durationMs)
            sendEvent(
              "onProgress",
              mapOf("id" to id, "sessionId" to stats.sessionId, "timeMs" to stats.time, "size" to stats.size),
            )
          },
        )

        sendEvent("onStart", mapOf("id" to id, "sessionId" to session.sessionId))
        latch.await()
      } catch (error: Exception) {
        if (latch.count > 0) ConversionService.end(context, false)
        throw error
      }
      result
    }

    // Synchronous on purpose: cancelling must not wait behind a running conversion in the async queue.
    Function("cancel") { sessionId: Long ->
      FFmpegKit.cancel(sessionId)
      true
    }

    // Returns ffprobe JSON (streams and format) for a local file path.
    AsyncFunction("probe") { path: String ->
      val session = FFprobeKit.executeWithArguments(
        arrayOf("-v", "error", "-print_format", "json", "-show_format", "-show_streams", path),
      )
      if (ReturnCode.isSuccess(session.returnCode)) session.output ?: "{}" else "{}"
    }

    // Encodes a PNG to WebP with Android's built-in encoder (the FFmpeg build has no libwebp).
    AsyncFunction("encodeWebp") { inPath: String, outPath: String, quality: Int ->
      val (bitmap, reduced) = decodeBounded(inPath)
      val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Bitmap.CompressFormat.WEBP_LOSSY
      } else {
        Bitmap.CompressFormat.WEBP
      }
      FileOutputStream(outPath).use { out -> bitmap.compress(format, quality, out) }
      bitmap.recycle()
      mapOf("path" to outPath, "downscaled" to reduced)
    }

    // EXIF orientation (1 = normal). FFmpeg on some builds ignores it, so the app checks it here.
    Function("exifOrientation") { path: String ->
      try {
        android.media.ExifInterface(path).getAttributeInt(
          android.media.ExifInterface.TAG_ORIENTATION,
          android.media.ExifInterface.ORIENTATION_NORMAL,
        )
      } catch (error: Exception) {
        1
      }
    }

    // Decodes any image Android understands (WEBP, HEIF/HEIC, ...) into a PNG that FFmpeg can read.
    // Android 9+ uses ImageDecoder (applies EXIF orientation); older versions fall back to BitmapFactory.
    // Images bigger than ImageBudget are sampled down, and the result says so.
    AsyncFunction("decodeImage") { inPath: String, outPath: String ->
      var reduced = false
      val bitmap = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val source = ImageDecoder.createSource(File(inPath))
        ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          val sample = ImageBudget.sampleSize(info.size.width, info.size.height)
          if (sample > 1) {
            decoder.setTargetSampleSize(sample)
            reduced = true
          }
        }
      } else {
        val (decoded, wasReduced) = decodeBounded(inPath)
        reduced = wasReduced
        decoded
      }
      FileOutputStream(outPath).use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }
      bitmap.recycle()
      mapOf("path" to outPath, "downscaled" to reduced)
    }

    // Number of pages in a PDF.
    AsyncFunction("pdfPageCount") { pdfPath: String ->
      ParcelFileDescriptor.open(File(pdfPath), ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        PdfRenderer(fd).use { renderer -> renderer.pageCount }
      }
    }

    // Renders one PDF page to an image file. format: "jpg" or "png".
    AsyncFunction("renderPdfPage") { pdfPath: String, pageIndex: Int, dpi: Int, format: String, quality: Int, outPath: String ->
      ParcelFileDescriptor.open(File(pdfPath), ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        PdfRenderer(fd).use { renderer ->
          renderer.openPage(pageIndex).use { page ->
            val scale = dpi / 72f
            val width = (page.width * scale).toInt().coerceAtLeast(1)
            val height = (page.height * scale).toInt().coerceAtLeast(1)
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
            FileOutputStream(outPath).use { out ->
              if (format == "png") {
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
              } else {
                bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
              }
            }
            bitmap.recycle()
          }
        }
      }
      outPath
    }

    // Saves a finished file into a folder the user picked with the system folder picker (SAF). The bytes are
    // streamed, so large videos never sit in memory. Returns the URI of the new document.
    AsyncFunction("saveToFolder") { inPath: String, treeUri: String, fileName: String, mimeType: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      val resolver = context.contentResolver
      val tree = Uri.parse(treeUri)
      val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
      val created = DocumentsContract.createDocument(resolver, parent, mimeType, fileName)
        ?: throw IllegalStateException("could not create the file")
      try {
        val out = resolver.openOutputStream(created) ?: throw IllegalStateException("could not open the file")
        out.use { stream -> File(inPath).inputStream().use { input -> input.copyTo(stream, 1 shl 16) } }
      } catch (error: Exception) {
        // Do not leave a half-written file in the user's folder.
        DocumentsContract.deleteDocument(resolver, created)
        throw error
      }
      created.toString()
    }

    // Saves a finished file where the phone's own apps find it: DCIM/Honvert/<tool> for pictures and videos,
    // Download/Honvert/<tool> for the rest (MediaSaver.kt). No storage permission is needed. Returns the folder.
    // Android 9 and older reject with "unsupported"; the Download icon still works there.
    AsyncFunction("saveToDevice") { inPath: String, fileName: String, mimeType: String, tool: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw IllegalStateException("unsupported")
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      MediaSaver.save(context, File(inPath), fileName, mimeType, tool)
    }

    // Repair: each function writes whatever it can still recover from a damaged file. See RepairTools.
    AsyncFunction("repairSniff") { path: String ->
      val found = RepairTools.sniff(path)
      mapOf("type" to found.type, "offset" to found.offset)
    }
    AsyncFunction("repairStrip") { input: String, output: String, offset: Int ->
      RepairTools.stripPrefix(input, output, offset)
      output
    }
    AsyncFunction("repairJpegEoi") { input: String, output: String ->
      RepairTools.appendJpegEoi(input, output)
      output
    }
    AsyncFunction("repairGifTrailer") { input: String, output: String ->
      RepairTools.appendGifTrailer(input, output)
      output
    }
    AsyncFunction("repairPng") { input: String, output: String ->
      val result = RepairTools.repairPng(input, output)
      mapOf("width" to result.width, "height" to result.height, "rows" to result.rows)
    }
    AsyncFunction("repairZip") { input: String, output: String ->
      RepairTools.repairZip(input, output)
    }
    AsyncFunction("repairPdf") { input: String, output: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      RepairTools.repairPdf(context, input, output)
    }
    AsyncFunction("extractH264") { input: String, output: String, reference: String? ->
      RepairTools.extractH264(input, output, reference)
    }

    // First frame of a video as a small JPEG, upright, for the crop box preview. Some Android versions return
    // the frame unrotated, so it is turned here when its size still matches the stored (unrotated) size.
    AsyncFunction("videoFrame") { inPath: String, outPath: String, maxSide: Int ->
      val retriever = android.media.MediaMetadataRetriever()
      try {
        retriever.setDataSource(inPath)
        val frame = retriever.getFrameAtTime(0, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
          ?: throw IllegalStateException("no frame")
        val rotation = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
        val storedWidth = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: frame.width
        val upright = if (rotation % 360 != 0 && frame.width == storedWidth) {
          val matrix = android.graphics.Matrix().apply { postRotate(rotation.toFloat()) }
          Bitmap.createBitmap(frame, 0, 0, frame.width, frame.height, matrix, true)
        } else {
          frame
        }
        val scale = minOf(1f, maxSide.toFloat() / maxOf(upright.width, upright.height))
        val small = if (scale < 1f) {
          Bitmap.createScaledBitmap(
            upright,
            (upright.width * scale).toInt().coerceAtLeast(1),
            (upright.height * scale).toInt().coerceAtLeast(1),
            true,
          )
        } else {
          upright
        }
        FileOutputStream(outPath).use { out -> small.compress(Bitmap.CompressFormat.JPEG, 85, out) }
        outPath
      } finally {
        retriever.release()
      }
    }

    // File picker (PickerActivity.kt). Resolves with a JSON string: { canceled, tag, files, error }.
    AsyncFunction("pickFiles") { types: List<String>, multiple: Boolean, tag: String, promise: Promise ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("no activity")
      PickerActivity.listener = { json -> promise.resolve(json) }
      val intent = android.content.Intent(activity, PickerActivity::class.java)
        .putExtra(PickerActivity.EXTRA_TYPES, types.toTypedArray())
        .putExtra(PickerActivity.EXTRA_MULTIPLE, multiple)
        .putExtra(PickerActivity.EXTRA_TAG, tag)
      activity.startActivity(intent)
    }

    // Files picked while the app was being restarted, or null. Reading it removes it.
    Function("takePendingPick") {
      val context = appContext.reactContext ?: return@Function null
      val file = PickerActivity.pendingFile(context)
      if (!file.exists()) return@Function null
      val json = file.readText()
      file.delete()
      json
    }

    // Opens a finished file in a viewer app (photos, video player, PDF viewer). Rejects with "no app" when
    // nothing on the phone can open that type.
    AsyncFunction("openFile") { path: String, mime: String ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("no activity")
      val uri = androidx.core.content.FileProvider.getUriForFile(activity, "${activity.packageName}.honvert.fileprovider", File(path))
      val type = mime.ifEmpty { activity.contentResolver.getType(uri) ?: "*/*" }
      val intent = android.content.Intent(android.content.Intent.ACTION_VIEW)
        .setDataAndType(uri, type)
        .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
      try {
        activity.startActivity(intent)
      } catch (error: android.content.ActivityNotFoundException) {
        throw IllegalStateException("no app")
      }
    }

    // Stickers (StickerEncoder.kt, StickerPacks.kt, docs/stickers.md). Both encoders reject with "too big" when a
    // sticker cannot be brought under the byte limit.
    AsyncFunction("stickerStill") { pngPath: String, outPath: String, maxBytes: Int ->
      val result = StickerEncoder.still(pngPath, outPath, maxBytes)
      mapOf("bytes" to result.bytes, "quality" to result.quality)
    }
    AsyncFunction("stickerAnimated") { frameDir: String, outPath: String, frameMs: Int, maxBytes: Int, size: Int ->
      val result = StickerEncoder.animated(frameDir, outPath, frameMs, maxBytes, size)
      mapOf("bytes" to result.bytes, "quality" to result.quality, "frames" to result.frames, "frameMs" to result.frameMs)
    }

    // Makes the background transparent in place. mode "plain": only a plain, single-colour background
    // (BackgroundCutter.kt). mode "subject": a plain background the same way, anything else with the bundled
    // subject model (SubjectCutter.kt). Resolves "cut", or leaves the file as it was and resolves "transparent"
    // (nothing to clear), "notPlain" (plain mode, busy background) or "noSubject" (no clear subject found).
    AsyncFunction("stickerCutBackground") { pngPath: String, mode: String? ->
      val context = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val source = BitmapFactory.decodeFile(pngPath, BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 })
        ?: throw IllegalArgumentException("unreadable picture")
      val width = source.width
      val height = source.height
      val pixels = IntArray(width * height)
      source.getPixels(pixels, 0, width, 0, 0, width, height)
      val outcome = when (BackgroundCutter.cut(pixels, width, height)) {
        BackgroundCutter.Result.ALREADY_TRANSPARENT -> "transparent"
        BackgroundCutter.Result.CUT -> "cut"
        BackgroundCutter.Result.NOT_PLAIN ->
          if (mode != "subject") {
            "notPlain"
          } else if (SubjectCutter.cut(context, pixels, width, height, subjectInput(source)) == SubjectCutter.Result.CUT) {
            "cut"
          } else {
            "noSubject"
          }
      }
      source.recycle()
      if (outcome == "cut") {
        val result = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
        FileOutputStream(pngPath).use { result.compress(Bitmap.CompressFormat.PNG, 100, it) }
        result.recycle()
      }
      outcome
    }

    // The sticker's text as a transparent PNG layer (StickerText.kt).
    AsyncFunction("stickerTextLayer") { outPath: String, text: String, position: String, color: String, font: String ->
      StickerText.layer(outPath, text, position, color, font)
      outPath
    }

    // Which sticker apps are installed: { whatsapp, whatsappBusiness, telegram }.
    Function("stickerApps") {
      val manager = appContext.reactContext?.packageManager ?: return@Function mapOf<String, Boolean>()
      fun installed(name: String) = try {
        manager.getPackageInfo(name, 0)
        true
      } catch (error: Exception) {
        false
      }
      mapOf(
        "whatsapp" to installed("com.whatsapp"),
        "whatsappBusiness" to installed("com.whatsapp.w4b"),
        "telegram" to installed("org.telegram.messenger"),
      )
    }

    // Sticker packs kept by Honvert (StickerPacks.kt). Each call returns the pack as the app shows it.
    Function("stickerPacks") {
      val context = appContext.reactContext ?: return@Function emptyList<Map<String, Any?>>()
      StickerPacks.all(context).map { packMap(context, it) }
    }
    AsyncFunction("stickerPackCreate") { name: String, paths: List<String>, emojis: List<String>, animated: Boolean ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.create(context, name, paths, emojis, animated))
    }
    AsyncFunction("stickerPackAdd") { id: String, paths: List<String>, emojis: List<String>, animated: Boolean ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.addTo(context, id, paths, emojis, animated))
    }
    AsyncFunction("stickerPackRemove") { id: String, file: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.remove(context, id, file))
    }
    AsyncFunction("stickerPackRename") { id: String, name: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.rename(context, id, name))
    }
    AsyncFunction("stickerPackMove") { id: String, file: String, delta: Int ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.move(context, id, file, delta))
    }
    AsyncFunction("stickerPackMoveTo") { id: String, file: String, index: Int ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.moveTo(context, id, file, index))
    }
    AsyncFunction("stickerPackReplace") { id: String, file: String, path: String, animated: Boolean ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.replace(context, id, file, path, animated))
    }
    AsyncFunction("stickerPackEmojis") { id: String, file: String, emojis: List<String> ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.setEmojis(context, id, file, emojis))
    }
    AsyncFunction("stickerPackTransfer") { id: String, file: String, targetId: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.transfer(context, id, file, targetId))
    }
    // A WhatsApp-ready sticker from an outside file (StickerImporter.kt). Resolves { animated }.
    AsyncFunction("stickerImport") { inPath: String, outPath: String ->
      mapOf("animated" to StickerImporter.import(inPath, outPath).animated)
    }
    AsyncFunction("stickerPackTray") { id: String, file: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      packMap(context, StickerPacks.setTray(context, id, file))
    }
    AsyncFunction("stickerPackDelete") { id: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      StickerPacks.delete(context, id)
    }

    // Opens WhatsApp's own "Add" dialog for a pack. Resolves with
    // { status: "added" | "cancelled" | "rejected" | "missing", error }.
    AsyncFunction("stickerPackToWhatsApp") { id: String, promise: Promise ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("no activity")
      val pack = StickerPacks.find(activity, id) ?: throw IllegalArgumentException("no pack")
      val intent = android.content.Intent("com.whatsapp.intent.action.ENABLE_STICKER_PACK")
        .putExtra("sticker_pack_id", pack.identifier)
        .putExtra("sticker_pack_authority", StickerProvider.authority(activity.packageName))
        .putExtra("sticker_pack_name", pack.name)
      pendingStickerPack = promise
      try {
        activity.startActivityForResult(intent, ADD_STICKER_PACK)
      } catch (error: android.content.ActivityNotFoundException) {
        pendingStickerPack = null
        promise.resolve(mapOf("status" to "missing"))
      }
    }

    OnActivityResult { _, (requestCode, resultCode, data) ->
      if (requestCode != ADD_STICKER_PACK) return@OnActivityResult
      val promise = pendingStickerPack ?: return@OnActivityResult
      pendingStickerPack = null
      val error = data?.getStringExtra("validation_error")
      promise.resolve(
        when {
          resultCode == android.app.Activity.RESULT_OK -> mapOf("status" to "added")
          error != null -> mapOf("status" to "rejected", "error" to error)
          else -> mapOf("status" to "cancelled")
        },
      )
    }

    // Sends still stickers to Telegram's importer, which asks the user for a pack name. Telegram's import API
    // takes PNG or WebP files and one emoji per sticker. Resolves false when Telegram is not installed.
    AsyncFunction("stickerSendToTelegram") { paths: List<String>, emojis: List<String> ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("no activity")
      val authority = "${activity.packageName}.honvert.fileprovider"
      val uris = ArrayList(paths.map { androidx.core.content.FileProvider.getUriForFile(activity, authority, File(it)) })
      val fallback = emojis.firstOrNull() ?: DEFAULT_EMOJI
      val intent = android.content.Intent("org.telegram.messenger.CREATE_STICKER_PACK")
        .setType("image/*")
        .putParcelableArrayListExtra(android.content.Intent.EXTRA_STREAM, uris)
        .putStringArrayListExtra("STICKER_EMOJIS", ArrayList(paths.indices.map { emojis.getOrElse(it) { fallback } }))
        .putExtra("IMPORTER", activity.packageName)
        .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
      // A ClipData carries the read grant for every file, not only the first.
      val clip = android.content.ClipData.newRawUri("stickers", uris.first())
      uris.drop(1).forEach { clip.addItem(android.content.ClipData.Item(it)) }
      intent.clipData = clip
      try {
        activity.startActivity(intent)
        true
      } catch (error: android.content.ActivityNotFoundException) {
        false
      }
    }

    // PDF passwords (PdfSecurity.kt).
    AsyncFunction("pdfProtect") { input: String, output: String, password: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      PdfSecurity.protect(context, input, output, password)
      output
    }
    AsyncFunction("pdfUnlock") { input: String, output: String, password: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("app context not ready")
      PdfSecurity.unlock(context, input, output, password)
      output
    }

    // Lists encoders for a MIME type, marking which ones are hardware accelerated.
    Function("getEncoders") { mime: String ->
      MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        .filter { it.isEncoder && it.supportedTypes.any { type -> type.equals(mime, ignoreCase = true) } }
        .map { info -> mapOf("name" to info.name, "hardware" to isHardware(info)) }
    }
  }

  private fun isHardware(info: MediaCodecInfo): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return info.isHardwareAccelerated
    return !info.name.startsWith("OMX.google.") && !info.name.startsWith("c2.android.")
  }

  // Decodes an image with BitmapFactory, sampled down when it is bigger than the budget. Returns the bitmap and
  // whether it was reduced, so the result can say so.
  private fun decodeBounded(path: String): Pair<Bitmap, Boolean> {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    val sample = ImageBudget.sampleSize(bounds.outWidth, bounds.outHeight)
    val bitmap = BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw IllegalStateException("decode failed")
    return Pair(bitmap, sample > 1)
  }
}
