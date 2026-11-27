// Sticker commands and limits. Every number comes from the apps' own docs; see docs/stickers.md.
// The files are made square (512 x 512, transparent around the picture), which every sticker app accepts:
// WhatsApp needs exactly 512 x 512, Telegram one side of 512, Signal and sticker makers 512 x 512.
import { trimArgs } from "./media";

export const STICKER_SIZE = 512;

// Byte limits are aimed below the published ones: WhatsApp counts 500 KB as 500,000 bytes, and stickers near
// 494 KB have been rejected, so animated ones aim at 450 KB and still ones stay under 100,000 bytes.
export const LIMITS = {
  whatsapp: { stillBytes: 99000, animatedBytes: 450 * 1024, maxMs: 10000 },
  telegram: { stillBytes: 512 * 1024, videoBytes: 250 * 1024, maxMs: 3000, maxFps: 30 },
  // Not published by WhatsApp: its beta keeps up to 5 s of sound on a sticker made from a video.
  sound: { maxMs: 5000 },
};

// WhatsApp's design guide: an 8 px white outline around the art, so it reads on any chat background.
export const OUTLINE_PX = 8;

// The part of the source that is used, in milliseconds, never longer than the target app allows.
export function stickerSpan(durationMs, startMs = 0, endMs = 0, maxMs = Infinity) {
  const start = Math.max(0, startMs || 0);
  const end = endMs > start ? Math.min(endMs, durationMs || endMs) : durationMs;
  return Math.max(0, Math.min(end - start, maxMs));
}

// Filters that put the picture on the square canvas. "contain" keeps the whole picture with transparent bands;
// "cover" fills the square and cuts what sticks out. `margin` leaves an empty border on every side.
// With `outline`, the art gets a white border that follows its shape, and room is left for it at the edges.
export function stickerShape({ fit = "contain", margin = 0, crop = null, fps = 0, background = "transparent", outline = false }) {
  const border = outline && background === "transparent" ? OUTLINE_PX : 0;
  const inner = STICKER_SIZE - 2 * (Math.max(0, Math.min(64, margin || 0)) + border);
  const filters = [];
  if (crop) filters.push(crop);
  if (fps) filters.push(`fps=${fps}`);
  filters.push(background === "transparent" ? "format=rgba" : "format=yuv420p");
  if (fit === "cover") {
    filters.push(`scale=${inner}:${inner}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${inner}:${inner}`);
  } else {
    filters.push(`scale=${inner}:${inner}:force_original_aspect_ratio=decrease:flags=lanczos`);
  }
  const color = background === "transparent" ? "0x00000000" : "black";
  filters.push(`pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=${color}`);
  return filters;
}

// The outline as a filter graph from "[in]" to "[out]": the art's alpha is grown by OUTLINE_PX pixels (one pixel
// per dilation pass), filled white, and the art is laid on top of it.
export function outlineGraph(filters) {
  const grow = Array(OUTLINE_PX).fill("dilation").join(",");
  return (
    // format=rgba before the split pins every branch to a format with alpha; without it FFmpeg may pick one
    // without alpha for all three, and alphaextract fails.
    `[0:v]${filters.join(",")},format=rgba,split=3[art][shape][paint];` +
    `[shape]alphaextract,${grow}[mask];` +
    `[paint]lutrgb=r=255:g=255:b=255[white];` +
    `[white][mask]alphamerge[ring];` +
    `[ring][art]overlay=format=auto,format=rgba[out]`
  );
}

// "-vf <chain>" or, with an outline, "-filter_complex <graph> -map [out]".
function shapeArgs(filters, outline) {
  return outline ? ["-filter_complex", outlineGraph(filters), "-map", "[out]"] : ["-vf", filters.join(",")];
}

const seconds = (ms) => (ms / 1000).toFixed(3);

// PNG frames for the WebP encoder: one file for a still sticker, a numbered series for an animated one.
export function stickerFrameArgs({ input, output, still, fit, margin, crop, outline = false, fps = 15, startMs = 0, endMs = 0, spanMs = 0 }) {
  const filters = stickerShape({ fit, margin, crop, outline, fps: still ? 0 : fps });
  return [
    "-y",
    ...(still ? [] : trimArgs(startMs, 0)),
    "-i", input,
    ...shapeArgs(filters, outline),
    "-an",
    ...(still ? ["-frames:v", "1"] : ["-t", seconds(spanMs || Math.max(0, endMs - startMs))]),
    ...(still ? [] : ["-start_number", "0"]),
    output,
  ];
}

// A Telegram video sticker: WEBM, VP9 with transparency, no sound, at most 3 s and 30 frames per second.
export function telegramVideoArgs({ input, output, fit, margin, crop, outline = false, fps = 30, startMs = 0, spanMs, kbps }) {
  const filters = stickerShape({ fit, margin, crop, outline, fps: Math.min(fps || 30, LIMITS.telegram.maxFps) });
  return [
    "-y",
    ...trimArgs(startMs, 0),
    "-i", input,
    ...shapeArgs(filters, outline),
    "-c:v", "libvpx-vp9",
    "-pix_fmt", "yuva420p",
    "-b:v", `${kbps}k`,
    "-maxrate", `${kbps}k`,
    "-bufsize", `${kbps * 2}k`,
    // Alt-ref frames drop the alpha channel in libvpx.
    "-auto-alt-ref", "0",
    "-deadline", "good",
    "-cpu-used", "4",
    "-row-mt", "1",
    "-an",
    "-t", seconds(spanMs),
    output,
  ];
}

// The bitrate that fills, but does not pass, `bytes` over `spanMs` — with a 12% margin for the container and
// the encoder overshooting. Each retry asks for `factor` of it.
export function videoKbps(bytes, spanMs, factor = 1) {
  const secondsLong = Math.max(0.5, spanMs / 1000);
  return Math.max(40, Math.floor(((bytes * 8 * 0.88) / secondsLong / 1000) * factor));
}

// The video WhatsApp's own "Create sticker" turns into a sound sticker: square, with sound. The sound is the
// video's own, or `audio` (another file) when given.
export function soundStickerArgs({ input, output, audio = null, fit, margin, crop, startMs = 0, spanMs, normalize = true }) {
  const filters = stickerShape({ fit, margin, crop, background: "black" });
  const audioFilters = normalize ? ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11"] : [];
  return [
    "-y",
    ...trimArgs(startMs, 0),
    "-i", input,
    ...(audio ? ["-i", audio] : []),
    "-map", "0:v:0",
    "-map", audio ? "1:a:0" : "0:a:0",
    "-vf", filters.join(","),
    "-c:v", "libopenh264",
    "-b:v", "1500k",
    ...audioFilters,
    "-c:a", "aac",
    "-b:a", "128k",
    "-t", seconds(spanMs),
    "-movflags", "+faststart",
    output,
  ];
}

// 1 to 3 emoji from what the user typed, for the sticker's search tags. Anything that is not an emoji is
// ignored; nothing usable gives the default.
export function parseEmojis(text, fallback = "\u{1F600}") {
  const found = String(text ?? "").match(EMOJI) ?? [];
  const unique = [...new Set(found)].slice(0, 3);
  return unique.length ? unique : [fallback];
}

// An emoji with its variation selector, skin tone and joined parts (👍🏽, 👨‍👩‍👧). Built at runtime because not
// every JavaScript engine has Unicode property escapes; without them, the common emoji blocks stand in.
const EMOJI = (() => {
  try {
    return new RegExp("\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic}|[\\u{1F3FB}-\\u{1F3FF}])*", "gu");
  } catch {
    return /(?:[☀-➿]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF])(?:️|\uD83C[\uDFFB-\uDFFF]|‍(?:[☀-➿]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF]))*/g;
  }
})();
