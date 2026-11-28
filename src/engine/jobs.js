import * as FileSystem from "expo-file-system/legacy";
import { PDF_QUALITY, parsePageOrder, parsePageRanges } from "./options";
import { runFfmpeg } from "./ffmpeg";
import {
  decodeImage,
  encodeWebp,
  exifOrientation,
  extractH264,
  repairGifTrailer,
  repairJpegEoi,
  repairPdf,
  repairPng,
  repairSniff,
  repairStrip,
  repairZip,
  pdfProtect,
  pdfUnlock,
  stickerAnimated,
  stickerCutBackground,
  stickerImport,
  stickerStill,
  stickerTextLayer,
} from "../../modules/honvert-engine";
import {
  FFMPEG_IMAGE_CODECS,
  buildAudioArgs,
  buildGifArgs,
  buildImageArgs,
  buildVideoArgs,
  cropFor,
  extensionFor,
  hasHardwareH264,
  probeFile,
} from "./media";
import {
  compressPdf,
  extractPages,
  mergePdfs,
  pageCount,
  pdfFromJpegs,
  pdfToImages,
  rotatePdf,
  splitPdf,
  watermarkPdf,
  writeBytes,
} from "./pdf";
import { EngineError, JobCancelled, keyForFfmpeg, keyForPdf } from "./errors";
import { reencodeTarget, repairExtension, stemOf } from "./names";
import { LIMITS, STICKER_SIZE, soundStickerArgs, stickerFrameArgs, stickerSpan, telegramVideoArgs, videoKbps } from "./sticker";

export const toPath = (uri) => decodeURIComponent(uri.replace(/^file:\/\//, ""));
const toUri = (path) => `file://${path}`;

const documentDir = toPath(FileSystem.documentDirectory);
const cacheDir = toPath(FileSystem.cacheDirectory);

// Results live in the cache until the user shares them or saves a copy where they want it. Each new
// conversion clears the previous results, so finished files never pile up on the phone.
export const OUTPUT_DIR = `${cacheDir}honvert-results/`;
export const WORK_DIR = `${cacheDir}honvert-work/`;
// Versions before 0.2.0 kept every result here, in app storage that the system never cleans.
const LEGACY_OUTPUT_DIR = `${documentDir}converted/`;

export const MIME = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  bmp: "image/bmp",
  tiff: "image/tiff",
  ico: "image/x-icon",
  gif: "image/gif",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  opus: "audio/ogg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  flac: "audio/flac",
  alac: "audio/mp4",
  mp4: "video/mp4",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  avi: "video/x-msvideo",
  webm: "video/webm",
  pdf: "application/pdf",
};

// Outputs encoded as H.264, the only codec the phone's hardware encoder is used for.
const H264_FORMATS = new Set(["mp4", "mkv", "mov"]);

async function ensureDirs() {
  for (const dir of [OUTPUT_DIR, WORK_DIR, LEGACY_OUTPUT_DIR]) {
    await FileSystem.deleteAsync(toUri(dir), { idempotent: true }).catch(() => {});
  }
  for (const dir of [OUTPUT_DIR, WORK_DIR]) {
    await FileSystem.makeDirectoryAsync(toUri(dir), { intermediates: true });
  }
}

const outputPath = (input, format) => `${OUTPUT_DIR}${stemOf(input.name)}-honvert-${stamp()}.${extensionFor(format)}`;

// Length of the part that is converted: the trim range when there is one, the whole file otherwise.
function trimmedMs(durationMs, options) {
  const start = options.startMs || 0;
  const end = options.endMs > start ? Math.min(options.endMs, durationMs || options.endMs) : durationMs;
  return Math.max(0, end - start);
}

const stamp = () => Date.now().toString(36);
let counter = 0;
const unique = () => `${stamp()}${(counter++).toString(36)}`;

// A cancelled or failed run must not leave a half-written file behind. Every builder puts the output last.
async function removePartialOutput(args) {
  const output = args[args.length - 1];
  await FileSystem.deleteAsync(toUri(output), { idempotent: true }).catch(() => {});
}

// Runs the first attempt; if it fails, moves on to the next one (for example GPU, then CPU).
// `numbered`: the output is a numbered pattern (f_%04d.png), checked by the caller instead of here.
async function runAttempts(attempts, { outputDurationMs, onFraction, control, numbered = false }) {
  let lastOutput = "";
  for (let index = 0; index < attempts.length; index++) {
    if (control.cancelled) throw new JobCancelled();

    const job = runFfmpeg(attempts[index], { outputDurationMs, onFraction });
    control.cancelCurrent = job.cancel;
    const result = await job.done;
    control.cancelCurrent = null;

    if (result.cancelled) {
      await removePartialOutput(attempts[index]);
      throw new JobCancelled();
    }
    if (result.success) {
      if (numbered) return { usedFallback: index > 0 };
      // Every builder puts the output path last. FFmpeg can report success with an empty file, so check it.
      const output = attempts[index][attempts[index].length - 1];
      const stat = await FileSystem.getInfoAsync(toUri(output));
      if (!stat.exists || !stat.size) throw new EngineError("error.corrupt", "empty output");
      return { usedFallback: index > 0 };
    }
    await removePartialOutput(attempts[index]);
    lastOutput = result.output;
  }
  throw new EngineError(keyForFfmpeg(lastOutput), lastOutput.slice(-600));
}

// Images FFmpeg cannot decode (WEBP, HEIC, ...) are first decoded by Android into a PNG.
async function prepareImage(file, control) {
  if (control.cancelled) throw new JobCancelled();

  const info = await probeFile(file.path).catch(() => ({ width: 0, codec: "" }));
  const rotated = exifOrientation(file.path) > 1;
  if (info.width && FFMPEG_IMAGE_CODECS.has(info.codec) && !rotated) {
    return { path: file.path, info, downscaled: false };
  }

  const decoded = `${WORK_DIR}decoded-${unique()}.png`;
  let downscaled = false;
  try {
    ({ downscaled } = await decodeImage(file.path, decoded));
  } catch (error) {
    throw new EngineError("error.unreadableImage", String(error?.message ?? error));
  }
  const decodedInfo = await probeFile(decoded);
  if (!decodedInfo.width) throw new EngineError("error.unreadableImage");
  return { path: decoded, info: decodedInfo, downscaled };
}

async function runImage(files, options, ctx) {
  const input = files[0];
  const prepared = await prepareImage(input, ctx.control);
  const output = outputPath(input, options.format);
  const shared = {
    input: prepared.path,
    scalePercent: options.scalePercent,
    ratio: options.ratio,
    width: prepared.info.width,
    height: prepared.info.height,
    rotate: options.rotate,
    flip: options.flip,
    cropRect: options.cropRect,
    pixelWidth: options.pixelWidth,
    pixelHeight: options.pixelHeight,
  };

  if (options.format === "webp") {
    // The FFmpeg build has no WebP encoder: crop and scale to a temporary PNG, then encode with Android.
    const intermediate = `${WORK_DIR}${unique()}.png`;
    await runAttempts([buildImageArgs({ ...shared, output: intermediate, format: "png" })], {
      onFraction: ctx.fraction(0, 2),
      control: ctx.control,
    });
    ctx.report(1, 2);
    const { downscaled: encodedDownscaled } = await encodeWebp(intermediate, output, options.quality);
    return {
      outputs: [{ path: output, mime: MIME.webp }],
      note: (prepared.downscaled || encodedDownscaled) ? "result.downscaled" : null,
    };
  }

  await runAttempts(
    [buildImageArgs({ ...shared, output, format: options.format, quality: options.quality })],
    { onFraction: ctx.fraction(0, 1), control: ctx.control },
  );
  return {
    outputs: [{ path: output, mime: MIME[options.format] }],
    note: prepared.downscaled ? "result.downscaled" : null,
  };
}

async function runGif(files, options, ctx) {
  const input = files[0];
  let source = input.path;
  let info = await probeFile(input.path).catch(() => ({ hasVideo: false, durationMs: 0, width: 0, height: 0 }));
  let still = false;

  if (!info.hasVideo) {
    // A still or an animated format FFmpeg cannot read: use its first frame as a one-frame GIF.
    const prepared = await prepareImage(input, ctx.control).catch(() => {
      throw new EngineError("error.noVisual");
    });
    source = prepared.path;
    info = prepared.info;
    still = true;
  } else if (!info.durationMs) {
    still = true;
  }

  const output = outputPath(input, "gif");
  const durationMs = still ? 0 : trimmedMs(info.durationMs, options);
  await runAttempts(
    [
      buildGifArgs({
        input: source,
        output,
        fps: options.fps,
        width: options.width,
        speed: options.speed,
        ratio: options.ratio,
        inputWidth: info.width,
        inputHeight: info.height,
        still,
        playback: options.playback,
        loop: options.loop,
        startMs: options.startMs,
        endMs: options.endMs,
        cropRect: options.cropRect,
        colors: options.colors,
        dither: options.dither,
      }),
    ],
    {
      outputDurationMs: (durationMs * (options.playback === "boomerang" ? 2 : 1)) / options.speed,
      onFraction: ctx.fraction(0, 1),
      control: ctx.control,
    },
  );
  return { outputs: [{ path: output, mime: MIME.gif }], note: null };
}

async function runAudio(files, options, ctx) {
  const input = files[0];
  const info = await probeFile(input.path).catch(() => ({ hasAudio: false, durationMs: 0 }));
  if (!info.hasAudio) throw new EngineError("error.noAudio");

  const output = outputPath(input, options.format);
  await runAttempts(
    [
      buildAudioArgs({
        input: input.path,
        output,
        format: options.format,
        bitrate: options.bitrate,
        speed: options.speed,
        channels: options.channels,
        normalize: options.normalize,
        startMs: options.startMs,
        endMs: options.endMs,
        tags: { title: options.title, artist: options.artist, album: options.album, year: options.year },
      }),
    ],
    {
      outputDurationMs: trimmedMs(info.durationMs, options) / options.speed,
      onFraction: ctx.fraction(0, 1),
      control: ctx.control,
    },
  );
  return { outputs: [{ path: output, mime: MIME[options.format] }], note: null };
}

// Size of a file on disk in bytes, 0 when it is missing.
async function sizeOf(path) {
  const stat = await FileSystem.getInfoAsync(toUri(path));
  return stat.exists ? stat.size : 0;
}

// The native encoders reject with "too big" when a sticker cannot fit its app's byte limit.
async function encodeSticker(encode) {
  try {
    return await encode();
  } catch (error) {
    if (String(error?.message).includes("too big")) throw new EngineError("error.stickerTooBig");
    throw new EngineError("error.generic", String(error?.message ?? error));
  }
}

// One sticker from a picture, GIF or video. Targets and limits: docs/stickers.md.
// - whatsapp: WebP 512 x 512, still <= 100 KB, animated <= 500 KB and <= 10 s (also fits Signal and sticker makers)
// - telegram: PNG 512 x 512 for pictures; WEBM VP9 with alpha <= 256 KB, <= 3 s, no sound for clips
// - sound: square MP4 with sound for WhatsApp's own "Create sticker", which adds the audio badge
async function runSticker(files, options, ctx) {
  const input = files[0];
  let source = input.path;
  let info = await probeFile(input.path).catch(() => ({ hasVideo: false, hasAudio: false, durationMs: 0, width: 0, height: 0 }));
  // A picture is still even when FFprobe gives it a frame's length (a JPG reads as 0.04 s). An image codec
  // inside a real clip (MJPEG in an AVI) is a video, and a GIF always is.
  const picture = info.codec !== "gif" && FFMPEG_IMAGE_CODECS.has(info.codec) && info.durationMs < 1000;
  const still = !info.hasVideo || !info.durationMs || picture;
  if (still) {
    // Pictures go through the same decoder as the image tool: HEIC, AVIF, EXIF rotation, the 24 MP budget.
    const prepared = await prepareImage(input, ctx.control).catch(() => {
      throw new EngineError("error.noVisual");
    });
    source = prepared.path;
    info = prepared.info;
  }
  // A plain background (the grey behind a sticker printout, a product photo) becomes transparent, so the art
  // gets a clean outline. Pictures only; the picture is first brought to at most 1024 px to keep it quick.
  let note = null;
  // "plain" clears a single-colour background; "subject" also finds the subject of a busier picture (a bundled
  // model, SubjectCutter.kt). Older saved settings said true / false.
  const removeBg = options.removeBg === true ? "plain" : options.removeBg === false ? "off" : options.removeBg;
  if (still && removeBg && removeBg !== "off" && options.target !== "sound") {
    const flat = `${WORK_DIR}cut-${unique()}.png`;
    await runAttempts(
      [["-y", "-i", source, "-vf", "scale='min(1024\\,iw)':'min(1024\\,ih)':force_original_aspect_ratio=decrease,format=rgba", "-frames:v", "1", flat]],
      { onFraction: () => {}, control: ctx.control },
    );
    const outcome = await stickerCutBackground(flat, removeBg);
    if (outcome === "cut") {
      source = flat;
      info = await probeFile(flat);
    } else if (outcome === "notPlain") {
      note = "sticker.bgNotPlain";
    } else if (outcome === "noSubject") {
      note = "sticker.noSubject";
    }
  }
  const crop = cropFor(options.cropRect, options.ratio, info.width, info.height);
  const shape = {
    fit: options.fit,
    margin: options.margin,
    crop,
    outline: options.outline,
    outlineColor: options.outlineColor,
    shadow: options.shadow,
    shape: options.shape,
    overlay: null,
  };
  // Words or emoji on the sticker: a transparent layer drawn by Android, laid on top by FFmpeg.
  const caption = String(options.text ?? "").trim();
  if (caption && options.target !== "sound") {
    shape.overlay = `${WORK_DIR}text-${unique()}.png`;
    await stickerTextLayer(shape.overlay, caption, options.textPosition, options.textColor, options.textFont);
  }
  const reference = options.reference?.path ?? null;

  if (options.target === "sound") {
    if (still) throw new EngineError("error.stickerNeedsVideo");
    if (!reference && !info.hasAudio) throw new EngineError("error.noAudio");
    const spanMs = stickerSpan(info.durationMs, options.startMs, options.endMs, LIMITS.sound.maxMs);
    const output = outputPath(input, "mp4");
    await runAttempts(
      [soundStickerArgs({ input: source, output, audio: reference, ...shape, startMs: options.startMs, spanMs, normalize: options.normalize })],
      { outputDurationMs: spanMs, onFraction: ctx.fraction(0, 1), control: ctx.control },
    );
    return { outputs: [{ path: output, mime: MIME.mp4, sticker: { target: "sound", animated: true } }], note: "sticker.soundHowTo" };
  }

  if (options.target === "telegram" && !still) {
    const spanMs = stickerSpan(info.durationMs, options.startMs, options.endMs, LIMITS.telegram.maxMs);
    const output = outputPath(input, "webm");
    // A bitrate is only a target: encode, measure, and ask for less until the file fits 256 KB.
    for (const factor of [1, 0.75, 0.55, 0.4]) {
      const kbps = videoKbps(LIMITS.telegram.videoBytes, spanMs, factor);
      await runAttempts(
        [telegramVideoArgs({ input: source, output, ...shape, fps: options.fps, startMs: options.startMs, spanMs, kbps })],
        { outputDurationMs: spanMs, onFraction: ctx.fraction(0, 1), control: ctx.control },
      );
      if ((await sizeOf(output)) <= LIMITS.telegram.videoBytes) {
        return {
          outputs: [{ path: output, mime: MIME.webm, sticker: { target: "telegram", animated: true } }],
          note: "sticker.telegramVideoHowTo",
        };
      }
    }
    await FileSystem.deleteAsync(toUri(output), { idempotent: true });
    throw new EngineError("error.stickerTooBig");
  }

  if (still) {
    const frame = `${WORK_DIR}sticker-${unique()}.png`;
    await runAttempts([stickerFrameArgs({ input: source, output: frame, still: true, ...shape })], {
      onFraction: ctx.fraction(0, 2),
      control: ctx.control,
    });
    ctx.report(1, 2);
    if (options.target === "telegram" && (await sizeOf(frame)) <= LIMITS.telegram.stillBytes) {
      const output = outputPath(input, "png");
      await FileSystem.moveAsync({ from: toUri(frame), to: toUri(output) });
      return { outputs: [{ path: output, mime: MIME.png, sticker: { target: "telegram", animated: false } }], note };
    }
    const limit = options.target === "telegram" ? LIMITS.telegram.stillBytes : LIMITS.whatsapp.stillBytes;
    const output = outputPath(input, "webp");
    await encodeSticker(() => stickerStill(frame, output, limit));
    return { outputs: [{ path: output, mime: MIME.webp, sticker: { target: options.target, animated: false } }], note };
  }

  // Animated WhatsApp sticker: PNG frames from FFmpeg, then Android encodes each one and Honvert joins them.
  const spanMs = stickerSpan(info.durationMs, options.startMs, options.endMs, LIMITS.whatsapp.maxMs);
  const frames = `${WORK_DIR}sticker-${unique()}/`;
  await FileSystem.makeDirectoryAsync(toUri(frames), { intermediates: true });
  await runAttempts(
    [stickerFrameArgs({ input: source, output: `${frames}f_%04d.png`, still: false, ...shape, fps: options.fps, startMs: options.startMs, spanMs })],
    { outputDurationMs: spanMs, onFraction: ctx.fraction(0, 2), control: ctx.control, numbered: true },
  );
  ctx.report(1, 2);
  if (ctx.control.cancelled) throw new JobCancelled();
  if (!(await FileSystem.readDirectoryAsync(toUri(frames))).length) throw new EngineError("error.corrupt", "no frames");
  const output = outputPath(input, "webp");
  // Frame times are whole milliseconds; rounding down keeps a 10 s clip at 10 s or less (67 ms x 150 is 10.05 s,
  // over WhatsApp's limit), at most 1% faster.
  await encodeSticker(() =>
    stickerAnimated(frames, output, Math.floor(1000 / options.fps), LIMITS.whatsapp.animatedBytes, STICKER_SIZE),
  );
  await FileSystem.deleteAsync(toUri(frames), { idempotent: true });
  return { outputs: [{ path: output, mime: MIME.webp, sticker: { target: "whatsapp", animated: true } }], note: null };
}

async function runVideo(files, options, ctx) {
  const input = files[0];
  const info = await probeFile(input.path).catch(() => ({ hasVideo: false, durationMs: 0, width: 0, height: 0 }));
  if (!info.hasVideo) throw new EngineError("error.noVideo");

  const output = outputPath(input, options.format);
  const base = {
    input: input.path,
    output,
    format: options.format,
    height: options.height,
    bitrate: options.bitrate,
    speed: options.speed,
    ratio: options.ratio,
    inputWidth: info.width,
    inputHeight: info.height,
    keepAudio: options.keepAudio,
    fps: options.fps,
    rotate: options.rotate,
    flip: options.flip,
    normalize: options.normalize,
    metadata: options.metadata,
    startMs: options.startMs,
    endMs: options.endMs,
    cropRect: options.cropRect,
  };

  // GPU (MediaCodec) first when the phone has a hardware H.264 encoder; CPU if it fails.
  const useGpu = H264_FORMATS.has(options.format) && options.gpu && hasHardwareH264();
  const attempts = useGpu
    ? [buildVideoArgs({ ...base, hardware: true }), buildVideoArgs({ ...base, hardware: false })]
    : [buildVideoArgs({ ...base, hardware: false })];

  const { usedFallback } = await runAttempts(attempts, {
    outputDurationMs: trimmedMs(info.durationMs, options) / options.speed,
    onFraction: ctx.fraction(0, 1),
    control: ctx.control,
  });

  let note = null;
  if (useGpu) note = usedFallback ? "result.gpuFallback" : "result.gpuUsed";
  return { outputs: [{ path: output, mime: MIME[options.format] }], note };
}

async function runPdf(files, options, ctx) {
  const quality = PDF_QUALITY[options.quality];
  const stem = stemOf(files[0].name);

  try {
    if (options.mode === "images-to-pdf") {
      const steps = files.length + 1;
      const entries = [];
      for (let index = 0; index < files.length; index++) {
        const prepared = await prepareImage(files[index], ctx.control);
        const tmp = `${WORK_DIR}img-${unique()}.jpg`;
        await runAttempts(
          [buildImageArgs({ input: prepared.path, output: tmp, format: "jpg", quality: quality.jpegQuality, width: prepared.info.width, height: prepared.info.height })],
          { onFraction: ctx.fraction(index, steps), control: ctx.control },
        );
        const info = await probeFile(tmp);
        entries.push({ path: tmp, width: info.width, height: info.height });
      }
      ctx.report(files.length, steps);
      const output = `${OUTPUT_DIR}${stem}-honvert-${stamp()}.pdf`;
      await writeBytes(output, await pdfFromJpegs(entries));
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }

    if (options.mode === "merge") {
      ctx.report(0, 2);
      const output = `${OUTPUT_DIR}${stem}-union-${stamp()}.pdf`;
      await writeBytes(output, await mergePdfs(files.map((file) => file.path)));
      ctx.report(2, 2);
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }

    if (options.mode === "split") {
      const parts = await splitPdf(files[0].path);
      const outputs = [];
      for (const part of parts) {
        const output = `${OUTPUT_DIR}${stem}-p${part.pageNumber}-${stamp()}.pdf`;
        await writeBytes(output, part.bytes);
        outputs.push({ path: output, mime: MIME.pdf });
        ctx.report(part.pageNumber, parts.length);
      }
      return { outputs, note: null };
    }

    if (options.mode === "to-images") {
      const outputs = await pdfToImages(files[0].path, {
        dpi: quality.dpi,
        format: options.format,
        quality: quality.jpegQuality,
        outputDir: OUTPUT_DIR,
        stem: `${stem}-${stamp()}`,
        onPage: (page, total) => ctx.report(page, total),
      });
      return { outputs: outputs.map((path) => ({ path, mime: MIME[options.format] })), note: null };
    }

    if (options.mode === "compress") {
      const bytes = await compressPdf(files[0].path, {
        dpi: quality.dpi,
        quality: quality.jpegQuality,
        workDir: WORK_DIR,
        onPage: (page, total) => ctx.report(page, total),
      });
      const output = `${OUTPUT_DIR}${stem}-comprimido-${stamp()}.pdf`;
      await writeBytes(output, bytes);
      return { outputs: [{ path: output, mime: MIME.pdf }], note: "result.pdfRaster" };
    }

    if (options.mode === "extract") {
      const pages = parsePageRanges(options.pages, await pageCount(files[0].path));
      if (!pages.length) throw new EngineError("error.pdfPages");
      const output = `${OUTPUT_DIR}${stem}-p${pages[0]}-${pages[pages.length - 1]}-${stamp()}.pdf`;
      await writeBytes(output, await extractPages(files[0].path, pages));
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }

    // Pages in the order typed; pages left out are dropped.
    if (options.mode === "organize") {
      const pages = parsePageOrder(options.order, await pageCount(files[0].path));
      if (!pages.length) throw new EngineError("error.pdfPages");
      const output = `${OUTPUT_DIR}${stem}-ordenado-${stamp()}.pdf`;
      await writeBytes(output, await extractPages(files[0].path, pages));
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }

    if (options.mode === "rotate") {
      // Empty pages field turns every page; otherwise only the pages listed.
      const typed = String(options.pages ?? "").trim();
      const pages = typed ? parsePageRanges(typed, await pageCount(files[0].path)) : null;
      if (pages && !pages.length) throw new EngineError("error.pdfPages");
      const output = `${OUTPUT_DIR}${stem}-rot${options.rotate}-${stamp()}.pdf`;
      await writeBytes(output, await rotatePdf(files[0].path, options.rotate, pages));
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }

    if (options.mode === "watermark") {
      const text = String(options.watermark ?? "").trim();
      if (!text) throw new EngineError("error.watermarkEmpty");
      let bytes;
      try {
        bytes = await watermarkPdf(files[0].path, text, options.opacity);
      } catch (error) {
        // The built-in PDF font only covers Latin text.
        if (/cannot encode|WinAnsi/i.test(String(error?.message))) throw new EngineError("error.watermarkScript");
        throw error;
      }
      const output = `${OUTPUT_DIR}${stem}-marca-${stamp()}.pdf`;
      await writeBytes(output, bytes);
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }

    if (options.mode === "protect" || options.mode === "unlock") {
      if (!options.password) throw new EngineError("error.passwordEmpty");
      const output = `${OUTPUT_DIR}${stem}-${options.mode === "protect" ? "protegido" : "abierto"}-${stamp()}.pdf`;
      try {
        if (options.mode === "protect") await pdfProtect(files[0].path, output, options.password);
        else await pdfUnlock(files[0].path, output, options.password);
      } catch (error) {
        if (/wrong password/i.test(String(error?.message))) throw new EngineError("error.pdfPassword");
        throw error;
      }
      return { outputs: [{ path: output, mime: MIME.pdf }], note: null };
    }
  } catch (error) {
    if (error instanceof EngineError || error instanceof JobCancelled) throw error;
    throw new EngineError(keyForPdf(error), String(error?.message ?? error));
  }

  throw new EngineError("error.unknownMode");
}

// Repair keeps whatever can still be read from a damaged file. Native code handles bytes (signatures,
// PNG and ZIP structure, PDF cross-references); FFmpeg handles media. A file that cannot be recovered
// reports an error key instead of leaving junk behind.
const REPAIR_MIME = {
  ...MIME,
  jpeg: "image/jpeg",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  aac: "audio/aac",
  opus: "audio/ogg",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  epub: "application/epub+zip",
};
const REPAIR_VIDEO = ["mp4", "mov", "mkv", "webm", "avi"];
const REPAIR_AUDIO = ["m4a", "mp3", "wav", "ogg", "flac"];

// Native failures carry a technical reason; the user only sees a translated key.
async function nativeStep(step) {
  try {
    return await step();
  } catch (error) {
    throw new EngineError("error.corrupt", String(error?.message ?? error));
  }
}

// A repair that left nothing readable is a failure: the output is removed and reported as corrupt.
async function requireReadable(path, kind) {
  const info = await probeFile(path).catch(() => null);
  const readable = kind === "image" ? (info?.width ?? 0) > 0 : Boolean(info?.hasVideo || info?.hasAudio);
  if (readable) return;
  await FileSystem.deleteAsync(toUri(path), { idempotent: true }).catch(() => {});
  throw new EngineError("error.corrupt", "nothing readable");
}

async function repairMedia(type, source, output, scratch, progress, reference) {
  // 1. Remux: copy the streams that can still be read. This keeps the quality and is fast.
  const remux = [
    "-y", "-err_detect", "ignore_err", "-fflags", "+genpts+discardcorrupt",
    "-i", source, "-map", "0:v?", "-map", "0:a?", "-c", "copy", output,
  ];
  try {
    await runAttempts([remux], progress);
    await requireReadable(output, "media");
    return output;
  } catch (error) {
    if (error instanceof JobCancelled) throw error;
    if (!REPAIR_VIDEO.includes(type)) throw error;
  }

  // 2. MP4 without its index (moov): rebuild the video stream from the media data, then copy it.
  // The stream does not carry the picture parameters (SPS and PPS), so a reference video supplies them.
  let rawStream = null;
  if (type === "mp4" || type === "mov") {
    const raw = `${scratch}-raw.h264`;
    try {
      await nativeStep(() => extractH264(source, raw, reference?.path ?? null));
      rawStream = raw;
      await runAttempts([["-y", "-f", "h264", "-r", "30", "-i", raw, "-c:v", "copy", output]], progress);
      await requireReadable(output, "media");
      return output;
    } catch (error) {
      if (error instanceof JobCancelled) throw error;
    }
  }

  // 3. Re-encode what can still be decoded. Slow, but it survives damaged packets and bad timestamps.
  const target = reencodeTarget(output);
  const inputArgs = rawStream
    ? ["-f", "h264", "-r", "30", "-i", rawStream]
    : ["-err_detect", "ignore_err", "-fflags", "+genpts+discardcorrupt", "-i", source];
  try {
    await runAttempts(
      [[
        "-y", ...inputArgs,
        "-map", "0:v:0?", "-map", "0:a?",
        "-c:v", "libopenh264", "-b:v", "2M", "-c:a", "aac", "-b:a", "128k",
        target,
      ]],
      progress,
    );
    await requireReadable(target, "media");
    return target;
  } catch (error) {
    if (error instanceof JobCancelled) throw error;
    // An MP4 whose index is gone needs a healthy video from the same camera to recover its picture parameters.
    if (rawStream && !reference) throw new EngineError("error.repairNeedsReference", "no SPS/PPS without a reference");
    throw error;
  }
}

// Repairs one file and returns the path of the recovered output.
async function repairFile(input, index, total, ctx, reference) {
  const found = await nativeStep(() => repairSniff(input.path));
  const extension = repairExtension(found.type, input.name);
  if (!extension) throw new EngineError("error.unsupported", input.name);

  const stem = stemOf(input.name);
  const scratch = `${WORK_DIR}${unique()}`;
  const make = (ext) => `${OUTPUT_DIR}${stem}-repaired-${stamp()}.${ext}`;
  const progress = {
    outputDurationMs: 0,
    onFraction: (fraction) => ctx.report(index + fraction, total),
    control: ctx.control,
  };

  // Junk in front of the header is removed first, so every route below sees a clean file.
  let source = input.path;
  if (found.offset > 0) {
    source = `${scratch}-strip`;
    await nativeStep(() => repairStrip(input.path, source, found.offset));
  }

  if (REPAIR_VIDEO.includes(found.type) || REPAIR_AUDIO.includes(found.type)) {
    return repairMedia(found.type, source, make(extension), scratch, progress, reference);
  }

  switch (found.type) {
    case "jpeg": {
      const fixed = `${scratch}-eoi.jpg`;
      await nativeStep(() => repairJpegEoi(source, fixed));
      const output = make("jpg");
      await runAttempts([["-y", "-err_detect", "ignore_err", "-i", fixed, "-frames:v", "1", output]], progress);
      await requireReadable(output, "image");
      return output;
    }
    case "png": {
      const output = make("png");
      await nativeStep(() => repairPng(source, output));
      await requireReadable(output, "image");
      return output;
    }
    case "gif": {
      const fixed = `${scratch}-trailer.gif`;
      await nativeStep(() => repairGifTrailer(source, fixed));
      const output = make("gif");
      await runAttempts([["-y", "-err_detect", "ignore_err", "-i", fixed, output]], progress);
      await requireReadable(output, "image");
      return output;
    }
    case "webp": {
      const output = make("png");
      await nativeStep(() => decodeImage(source, output));
      await requireReadable(output, "image");
      return output;
    }
    case "pdf": {
      const output = make("pdf");
      await nativeStep(() => repairPdf(source, output));
      return output;
    }
    case "zip": {
      const output = make(extension);
      await nativeStep(() => repairZip(source, output));
      return output;
    }
    default:
      throw new EngineError("error.unsupported", input.name);
  }
}

// Repairs every selected file. Files that recover are returned even when others fail.
async function runRepair(files, options, ctx) {
  const outputs = [];
  let firstError = null;
  for (const [index, input] of files.entries()) {
    try {
      const path = await repairFile(input, index, files.length, ctx, options?.reference ?? null);
      const ext = path.split(".").pop().toLowerCase();
      outputs.push({ path, mime: REPAIR_MIME[ext] ?? "application/octet-stream" });
    } catch (error) {
      if (error instanceof JobCancelled) throw error;
      if (!firstError) firstError = error;
    }
  }
  if (!outputs.length) throw firstError ?? new EngineError("error.corrupt", "no files");
  return { outputs, note: "result.repairPartial" };
}

// Runs one conversion. Returns { outputs: [{ path, mime }], note: translationKey | null }.
// Batch: the same settings for every selected file, one after another. Files that fail are skipped and
// reported; the run only fails when none of them could be converted.
async function runEach(run, files, options, ctx) {
  if (files.length === 1) return run(files, options, ctx);
  // A drawn crop box belongs to one picture; a batch uses the centered preset instead.
  const shared = { ...options, cropRect: null };
  const outputs = [];
  let note = null;
  let firstError = null;
  for (const [index, file] of files.entries()) {
    const part = (value) => (index + value) / files.length;
    const sub = {
      control: ctx.control,
      fraction: (step, steps) => (fraction) => ctx.report(part((step + fraction) / steps), 1),
      report: (done, total) => ctx.report(part(total ? done / total : 0), 1),
    };
    try {
      const result = await run([file], shared, sub);
      outputs.push(...result.outputs);
      note = note ?? result.note;
    } catch (error) {
      if (error instanceof JobCancelled) throw error;
      firstError = firstError ?? error;
    }
  }
  if (!outputs.length) throw firstError ?? new EngineError("error.generic", "no files");
  return { outputs, note: firstError ? "result.batchPartial" : note };
}

export async function runConversion(category, files, options, { onProgress, control }) {
  await ensureDirs();

  const ctx = {
    control,
    fraction: (step, steps) => (fraction) => onProgress?.((step + fraction) / steps),
    report: (done, total) => onProgress?.(total ? done / total : 0),
  };

  switch (category) {
    case "image":
      return runEach(runImage, files, options, ctx);
    case "gif":
      return runEach(runGif, files, options, ctx);
    case "audio":
      return runEach(runAudio, files, options, ctx);
    case "video":
      return runEach(runVideo, files, options, ctx);
    case "sticker":
      return runEach(runSticker, files, options, ctx);
    case "pdf":
      return runPdf(files, options, ctx);
    case "repair":
      return runRepair(files, options, ctx);
    default:
      throw new EngineError("error.unknownMode");
  }
}

// The sticker editor's pictures live here, outside the work folder that every conversion empties.
export const EDIT_DIR = `${cacheDir}honvert-edits/`;

// Gets a picture ready for the sticker editor: decoded (HEIC, EXIF rotation), at most 1024 px, and with a plain
// background already cleared, so the editor starts from the automatic cut. Returns { original, source }: the
// restore brush paints back from `original`. Earlier edits are deleted, except the picture being edited.
export async function prepareStickerEdit(file) {
  await FileSystem.makeDirectoryAsync(toUri(EDIT_DIR), { intermediates: true }).catch(() => {});
  await FileSystem.makeDirectoryAsync(toUri(WORK_DIR), { intermediates: true }).catch(() => {});
  const old = await FileSystem.readDirectoryAsync(toUri(EDIT_DIR)).catch(() => []);
  for (const name of old) {
    if (`${EDIT_DIR}${name}` !== file.path) await FileSystem.deleteAsync(toUri(`${EDIT_DIR}${name}`), { idempotent: true }).catch(() => {});
  }
  const control = newControl();
  const prepared = await prepareImage(file, control).catch(() => {
    throw new EngineError("error.noVisual");
  });
  const original = `${EDIT_DIR}original-${unique()}.png`;
  await runAttempts(
    [["-y", "-i", prepared.path, "-vf", "scale='min(1024\\,iw)':'min(1024\\,ih)':force_original_aspect_ratio=decrease,format=rgba", "-frames:v", "1", original]],
    { onFraction: () => {}, control },
  );
  const source = `${EDIT_DIR}start-${unique()}.png`;
  await FileSystem.copyAsync({ from: toUri(original), to: toUri(source) });
  await stickerCutBackground(source, "plain");
  return { original, source };
}

// Turns picked files into WhatsApp-ready stickers for a pack (StickerImporter.kt). Returns the stickers that
// worked, split into still and animated, and how many files could not be used (with the last reason).
export async function importStickerFiles(files) {
  const dir = `${cacheDir}honvert-import/`;
  await FileSystem.deleteAsync(toUri(dir), { idempotent: true }).catch(() => {});
  await FileSystem.makeDirectoryAsync(toUri(dir), { intermediates: true });
  const still = [];
  const animated = [];
  let failed = 0;
  let reason = null;
  for (const file of files) {
    const out = `${dir}${unique()}.webp`;
    try {
      const result = await stickerImport(file.path, out);
      (result.animated ? animated : still).push(out);
    } catch (error) {
      failed += 1;
      reason = String(error?.message ?? error);
    }
  }
  return { still, animated, failed, reason };
}

// A new path for an edited picture.
export const editOutputPath = () => `${EDIT_DIR}edit-${unique()}.png`;

export function newControl() {
  return { cancelled: false, cancelCurrent: null };
}

export function cancelControl(control) {
  control.cancelled = true;
  control.cancelCurrent?.();
}

export const fileUri = (path) => toUri(path);
