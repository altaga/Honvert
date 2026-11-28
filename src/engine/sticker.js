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

// WhatsApp's design guide recommends an 8 px white outline around the art, so it reads on any chat background.
export const OUTLINE_PX = 8;
export const OUTLINE_WIDTHS = [0, 4, 8, 12];
const OUTLINE_RGB = { white: [255, 255, 255], black: [0, 0, 0], yellow: [255, 214, 0], pink: [255, 105, 180] };
// The drop shadow: how far it falls (down and right) and how soft it is.
const SHADOW = { x: 5, y: 7, blur: 5, opacity: 0.45 };

// The part of the source that is used, in milliseconds, never longer than the target app allows.
export function stickerSpan(durationMs, startMs = 0, endMs = 0, maxMs = Infinity) {
  const start = Math.max(0, startMs || 0);
  const end = endMs > start ? Math.min(endMs, durationMs || endMs) : durationMs;
  return Math.max(0, Math.min(end - start, maxMs));
}

// Width of the outline in pixels: a number, or true for the recommended 8 px.
export const outlineWidth = (outline) => (outline === true ? OUTLINE_PX : Math.max(0, Math.min(16, Number(outline) || 0)));

// A cut-out shape as an alpha mask (geq), on the picture before it goes on the canvas. W and H are its size.
// Quotes keep the commas inside each expression from splitting the filter chain.
const S = "min(W\,H)";
const SHAPES = {
  circle: `lte(hypot(X-W/2\,Y-H/2)\,${S}/2)`,
  rounded: `lte(hypot(max(abs(X-W/2)-(W/2-${S}*0.18)\,0)\,max(abs(Y-H/2)-(H/2-${S}*0.18)\,0))\,${S}*0.18)`,
  // The heart curve (x^2 + y^2 - 1)^3 - x^2 y^3 <= 0, scaled to the picture.
  heart:
    `lte(pow(pow((X-W/2)/(${S}*0.4)\,2)+pow((H/2-Y)/(${S}*0.4)+0.25\,2)-1\,3)` +
    `-pow((X-W/2)/(${S}*0.4)\,2)*pow((H/2-Y)/(${S}*0.4)+0.25\,3)\,0)`,
};
export const SHAPE_NAMES = Object.keys(SHAPES);

export function shapeFilter(shape) {
  const inside = SHAPES[shape];
  return inside ? `geq=r='r(X\,Y)':g='g(X\,Y)':b='b(X\,Y)':a='if(${inside}\,alpha(X\,Y)\,0)'` : null;
}

// Filters that put the picture on the square canvas. "contain" keeps the whole picture with transparent bands;
// "cover" fills the square and cuts what sticks out. `margin` leaves an empty border on every side, and room is
// left for the outline and the shadow so they never touch the edges.
export function stickerShape({ fit = "contain", margin = 0, crop = null, fps = 0, background = "transparent", outline = 0, shadow = false, shape = "none" }) {
  const transparent = background === "transparent";
  const room = transparent ? outlineWidth(outline) + (shadow ? SHADOW.y + 1 : 0) : 0;
  const inner = STICKER_SIZE - 2 * (Math.max(0, Math.min(64, margin || 0)) + room);
  const filters = [];
  if (crop) filters.push(crop);
  if (fps) filters.push(`fps=${fps}`);
  filters.push(transparent ? "format=rgba" : "format=yuv420p");
  if (fit === "cover") {
    filters.push(`scale=${inner}:${inner}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${inner}:${inner}`);
  } else {
    filters.push(`scale=${inner}:${inner}:force_original_aspect_ratio=decrease:flags=lanczos`);
  }
  if (transparent && shapeFilter(shape)) filters.push(shapeFilter(shape));
  const color = transparent ? "0x00000000" : "black";
  filters.push(`pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=${color}`);
  return filters;
}

// Outline and shadow as a filter graph ending in "[out]". The outline: the art's alpha grown one pixel per
// dilation pass, filled with the outline colour, the art laid on top. The shadow: the result's alpha, blurred,
// darkened, moved down and right, under everything.
export function outlineGraph(filters, decor = {}) {
  return `${decorGraph(filters, decor)}[out]`;
}

// The graph of outlineGraph without its output label, so more can be added after it.
function decorGraph(filters, { outline = OUTLINE_PX, outlineColor = "white", shadow = false } = {}) {
  const width = outlineWidth(outline);
  const [r, g, b] = OUTLINE_RGB[outlineColor] ?? OUTLINE_RGB.white;
  // format=rgba before each split pins every branch to a format with alpha; without it FFmpeg may pick one
  // without alpha for all branches, and alphaextract fails.
  let graph = `[0:v]${filters.join(",")},format=rgba`;
  if (width) {
    const grow = Array(width).fill("dilation").join(",");
    graph +=
      `,split=3[art][shape][paint];` +
      `[shape]alphaextract,${grow}[mask];` +
      `[paint]lutrgb=r=${r}:g=${g}:b=${b}[ink];` +
      `[ink][mask]alphamerge[ring];` +
      `[ring][art]overlay=format=auto,format=rgba`;
  }
  if (shadow) {
    graph +=
      `,split=3[top][fall][dark];` +
      `[fall]alphaextract,gblur=sigma=${SHADOW.blur / 2},lut=c0='val*${SHADOW.opacity}'[shade];` +
      `[dark]lutrgb=r=0:g=0:b=0[black];` +
      `[black][shade]alphamerge,pad=iw+${SHADOW.x}:ih+${SHADOW.y}:${SHADOW.x}:${SHADOW.y}:color=0x00000000,` +
      `crop=${STICKER_SIZE}:${STICKER_SIZE}:0:0[under];` +
      `[under][top]overlay=format=auto,format=rgba`;
  }
  return graph;
}

// "-vf <chain>" or, with an outline, a shadow or a text layer, "-filter_complex <graph> -map [out]". The text
// layer (a transparent 512 x 512 PNG, the second input) goes on top of everything.
function shapeArgs(filters, decor, overlay = null) {
  const plain = !outlineWidth(decor.outline) && !decor.shadow;
  if (plain && !overlay) return ["-vf", filters.join(",")];
  const body = plain ? `[0:v]${filters.join(",")},format=rgba` : decorGraph(filters, decor);
  const graph = overlay ? `${body}[pre];[pre][1:v]overlay=0:0:format=auto,format=rgba[out]` : `${body}[out]`;
  return ["-filter_complex", graph, "-map", "[out]"];
}

// The text layer as a second input, when there is one.
const overlayInput = (overlay) => (overlay ? ["-i", overlay] : []);

const seconds = (ms) => (ms / 1000).toFixed(3);

// PNG frames for the WebP encoder: one file for a still sticker, a numbered series for an animated one.
export function stickerFrameArgs({ input, output, still, fit, margin, crop, outline = 0, outlineColor, shadow = false, shape, overlay = null, fps = 15, startMs = 0, endMs = 0, spanMs = 0 }) {
  const decor = { outline, outlineColor, shadow };
  const filters = stickerShape({ fit, margin, crop, outline, shadow, shape, fps: still ? 0 : fps });
  return [
    "-y",
    ...(still ? [] : trimArgs(startMs, 0)),
    "-i", input,
    ...overlayInput(overlay),
    ...shapeArgs(filters, decor, overlay),
    "-an",
    ...(still ? ["-frames:v", "1"] : ["-t", seconds(spanMs || Math.max(0, endMs - startMs))]),
    ...(still ? [] : ["-start_number", "0"]),
    output,
  ];
}

// A Telegram video sticker: WEBM, VP9 with transparency, no sound, at most 3 s and 30 frames per second.
export function telegramVideoArgs({ input, output, fit, margin, crop, outline = 0, outlineColor, shadow = false, shape, overlay = null, fps = 30, startMs = 0, spanMs, kbps }) {
  const decor = { outline, outlineColor, shadow };
  const filters = stickerShape({ fit, margin, crop, outline, shadow, shape, fps: Math.min(fps || 30, LIMITS.telegram.maxFps) });
  return [
    "-y",
    ...trimArgs(startMs, 0),
    "-i", input,
    ...overlayInput(overlay),
    ...shapeArgs(filters, decor, overlay),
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
