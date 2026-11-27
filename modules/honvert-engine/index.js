import { requireNativeModule, requireNativeView } from "expo";

// Local-only native engine. See android/src/main/java/.../HonvertEngineModule.kt
const Native = requireNativeModule("HonvertEngine");

export const execute = (id, args, durationMs, labels) => Native.execute(id, args, durationMs, labels);
export const cancel = (sessionId) => Native.cancel(sessionId);
export const probe = (path) => Native.probe(path);
export const pdfPageCount = (path) => Native.pdfPageCount(path);
export const encodeWebp = (inPath, outPath, quality) => Native.encodeWebp(inPath, outPath, quality);
export const decodeImage = (inPath, outPath) => Native.decodeImage(inPath, outPath);
export const exifOrientation = (path) => Native.exifOrientation(path);
export const renderPdfPage = (pdfPath, pageIndex, dpi, format, quality, outPath) =>
  Native.renderPdfPage(pdfPath, pageIndex, dpi, format, quality, outPath);
export const getEncoders = (mime) => Native.getEncoders(mime);

// Copies a finished file into a folder picked with the system folder picker. Returns the new document URI.
export const saveToFolder = (inPath, treeUri, fileName, mimeType) => Native.saveToFolder(inPath, treeUri, fileName, mimeType);

// Repair (see RepairTools.kt). Each call writes a best-effort output file and returns its path.
export const repairSniff = (path) => Native.repairSniff(path);
export const repairStrip = (inPath, outPath, offset) => Native.repairStrip(inPath, outPath, offset);
export const repairJpegEoi = (inPath, outPath) => Native.repairJpegEoi(inPath, outPath);
export const repairGifTrailer = (inPath, outPath) => Native.repairGifTrailer(inPath, outPath);
export const repairPng = (inPath, outPath) => Native.repairPng(inPath, outPath);
export const repairZip = (inPath, outPath) => Native.repairZip(inPath, outPath);
export const repairPdf = (inPath, outPath) => Native.repairPdf(inPath, outPath);
export const extractH264 = (inPath, outPath, referencePath) => Native.extractH264(inPath, outPath, referencePath ?? null);

// First video frame as an upright JPEG no larger than maxSide, for the crop box preview.
export const videoFrame = (inPath, outPath, maxSide) => Native.videoFrame(inPath, outPath, maxSide);

// System file picker that survives the app being killed while it is open (see PickerActivity.kt).
// Both return JSON: { canceled, tag, files: [{ name, path, mime, size }], error }.
export const pickFiles = (types, multiple, tag) => Native.pickFiles(types, multiple, tag);
export const takePendingPick = () => Native.takePendingPick();

// Saves a finished file into DCIM/Honvert/<tool> (pictures, videos) or Download/Honvert/<tool> (the rest).
// Returns that folder. Rejects with "unsupported" on Android 9 and older.
export const saveToDevice = (inPath, fileName, mimeType, tool) => Native.saveToDevice(inPath, fileName, mimeType, tool);

// Opens a finished file in a viewer app. Rejects with "no app" when nothing can open it.
export const openFile = (path, mime) => Native.openFile(path, mime);

// Stickers (StickerEncoder.kt, StickerPacks.kt, docs/stickers.md).
export const stickerStill = (pngPath, outPath, maxBytes) => Native.stickerStill(pngPath, outPath, maxBytes);
export const stickerAnimated = (frameDir, outPath, frameMs, maxBytes, size) =>
  Native.stickerAnimated(frameDir, outPath, frameMs, maxBytes, size);
// mode "plain" (one plain colour only) or "subject" (also the bundled subject model). Resolves "cut",
// "transparent", "notPlain" or "noSubject".
export const stickerCutBackground = (pngPath, mode = "plain") => Native.stickerCutBackground(pngPath, mode);
export const stickerTextLayer = (outPath, text, position, color, font) =>
  Native.stickerTextLayer(outPath, text, position, color, font);
export const stickerApps = () => Native.stickerApps();
// Sticker packs kept in the app: { id, name, animated, version, tray, stickers: [{ file, path, emojis }], inWhatsApp }.
export const stickerPacks = () => Native.stickerPacks();
export const stickerPackCreate = (name, paths, emojis, animated) => Native.stickerPackCreate(name, paths, emojis, animated);
export const stickerPackAdd = (id, paths, emojis, animated) => Native.stickerPackAdd(id, paths, emojis, animated);
export const stickerPackRemove = (id, file) => Native.stickerPackRemove(id, file);
export const stickerPackRename = (id, name) => Native.stickerPackRename(id, name);
export const stickerPackMove = (id, file, delta) => Native.stickerPackMove(id, file, delta);
export const stickerPackMoveTo = (id, file, index) => Native.stickerPackMoveTo(id, file, index);
// A new picture in a sticker's place (same position and emoji). Throws "mixed" for the wrong kind.
export const stickerPackReplace = (id, file, path, animated) => Native.stickerPackReplace(id, file, path, animated);
export const stickerPackEmojis = (id, file, emojis) => Native.stickerPackEmojis(id, file, emojis);
// Moves a sticker to the end of another pack. Throws "mixed", "full" or "last sticker".
export const stickerPackTransfer = (id, file, targetId) => Native.stickerPackTransfer(id, file, targetId);
export const stickerPackTray = (id, file) => Native.stickerPackTray(id, file);
// A WhatsApp-ready sticker from an outside picture or sticker. Resolves { animated }; throws "unsupported" or
// "animated size".
export const stickerImport = (inPath, outPath) => Native.stickerImport(inPath, outPath);
export const stickerPackDelete = (id) => Native.stickerPackDelete(id);
export const stickerPackToWhatsApp = (id) => Native.stickerPackToWhatsApp(id);
export const stickerSendToTelegram = (paths, emojis) => Native.stickerSendToTelegram(paths, emojis);

// PDF passwords (see PdfSecurity.kt). A wrong password rejects with "wrong password".
export const pdfProtect = (inPath, outPath, password) => Native.pdfProtect(inPath, outPath, password);
export const pdfUnlock = (inPath, outPath, password) => Native.pdfUnlock(inPath, outPath, password);

export const onStart =(listener) => Native.addListener("onStart", listener);
export const onProgress = (listener) => Native.addListener("onProgress", listener);

// The sticker editor canvas (StickerEditorView.kt). Its ref has undo(), redo() and save(path).
export const StickerEditorCanvas = requireNativeView("HonvertEngine");
