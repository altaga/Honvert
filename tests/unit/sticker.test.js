import { LIMITS, OUTLINE_PX, outlineGraph, outlineWidth, parseEmojis, SHAPE_NAMES, shapeFilter, soundStickerArgs, stickerFrameArgs, stickerShape, stickerSpan, telegramVideoArgs, videoKbps } from "../../src/engine/sticker";

jest.mock("../../modules/honvert-engine", () => ({ probe: jest.fn(), getEncoders: jest.fn() }));

const valueAfter = (args, flag) => args[args.indexOf(flag) + 1];

describe("limits", () => {
  it("stay under what the apps reject", () => {
    expect(LIMITS.whatsapp.stillBytes).toBeLessThan(100000);
    expect(LIMITS.whatsapp.animatedBytes).toBeLessThanOrEqual(450 * 1024);
    expect(LIMITS.whatsapp.maxMs).toBe(10000);
    expect(LIMITS.telegram.videoBytes).toBeLessThanOrEqual(256 * 1024);
    expect(LIMITS.telegram.maxMs).toBe(3000);
    expect(LIMITS.sound.maxMs).toBe(5000);
  });
});

describe("stickerSpan", () => {
  it("uses the trim and never passes the app's maximum", () => {
    expect(stickerSpan(20000, 0, 0, 10000)).toBe(10000);
    expect(stickerSpan(4000, 0, 0, 10000)).toBe(4000);
    expect(stickerSpan(20000, 2000, 5000, 3000)).toBe(3000);
    expect(stickerSpan(20000, 2000, 4000, 3000)).toBe(2000);
    expect(stickerSpan(3000, 1000, 9000, 10000)).toBe(2000);
    expect(stickerSpan(0, 0, 0, 10000)).toBe(0);
  });
});

describe("stickerShape", () => {
  it("fits the whole picture on a transparent 512 x 512 canvas", () => {
    expect(stickerShape({})).toEqual([
      "format=rgba",
      "scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos",
      "pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
    ]);
  });

  it("fills the square, leaves margins and room for the outline", () => {
    expect(stickerShape({ fit: "cover", margin: 16 })).toContain("crop=480:480");
    expect(stickerShape({ margin: 16, outline: true })[1]).toBe(`scale=${512 - 2 * (16 + OUTLINE_PX)}:${512 - 2 * (16 + OUTLINE_PX)}:force_original_aspect_ratio=decrease:flags=lanczos`);
    expect(stickerShape({ margin: 999 })[1]).toContain("scale=384:384");
  });

  it("uses a black, opaque canvas for video", () => {
    expect(stickerShape({ background: "black", outline: true }).at(-1)).toContain("color=black");
    expect(stickerShape({ background: "black" })[0]).toBe("format=yuv420p");
  });
});

describe("outlineGraph", () => {
  it("grows the alpha by the outline width and lays the art on top", () => {
    const graph = outlineGraph(["format=rgba"]);
    expect(graph.match(/dilation/g)).toHaveLength(OUTLINE_PX);
    expect(graph).toContain(",format=rgba,split=3[art][shape][paint]");
    expect(graph.endsWith("[out]")).toBe(true);
  });
});

describe("command builders", () => {
  it("writes one PNG for a still and numbered frames for a clip", () => {
    const still = stickerFrameArgs({ input: "a.jpg", output: "f.png", still: true });
    expect(valueAfter(still, "-frames:v")).toBe("1");
    expect(still).not.toContain("-ss");
    const clip = stickerFrameArgs({ input: "a.mp4", output: "f_%04d.png", still: false, fps: 15, startMs: 1000, spanMs: 2500 });
    expect(valueAfter(clip, "-ss")).toBe("1.000");
    expect(valueAfter(clip, "-t")).toBe("2.500");
    expect(valueAfter(clip, "-vf")).toContain("fps=15");
    expect(clip.at(-1)).toBe("f_%04d.png");
  });

  it("uses a filter graph when the outline is on", () => {
    const args = stickerFrameArgs({ input: "a.png", output: "f.png", still: true, outline: true });
    expect(args).toContain("-filter_complex");
    expect(valueAfter(args, "-map")).toBe("[out]");
    expect(args).not.toContain("-vf");
  });

  it("makes Telegram video stickers as silent VP9 with alpha, at most 30 fps", () => {
    const args = telegramVideoArgs({ input: "a.mp4", output: "s.webm", fps: 60, spanMs: 3000, kbps: 600 });
    expect(valueAfter(args, "-c:v")).toBe("libvpx-vp9");
    expect(valueAfter(args, "-pix_fmt")).toBe("yuva420p");
    expect(valueAfter(args, "-auto-alt-ref")).toBe("0");
    expect(args).toContain("-an");
    expect(valueAfter(args, "-vf")).toContain("fps=30");
    expect(valueAfter(args, "-t")).toBe("3.000");
  });

  it("makes the sound sticker video square with the clip's or another file's sound", () => {
    const own = soundStickerArgs({ input: "a.mp4", output: "s.mp4", spanMs: 5000 });
    expect(own.filter((arg) => arg === "-map").length).toBe(2);
    expect(own).toContain("0:a:0");
    expect(valueAfter(own, "-af")).toContain("loudnorm");
    const other = soundStickerArgs({ input: "a.mp4", output: "s.mp4", audio: "b.mp3", spanMs: 5000, normalize: false });
    expect(other).toContain("1:a:0");
    expect(other).not.toContain("-af");
    expect(valueAfter(other, "-vf")).toContain("pad=512:512");
  });
});

describe("videoKbps", () => {
  it("fills the byte budget with a safety margin and never goes below 40 kbps", () => {
    expect(videoKbps(256 * 1024, 3000)).toBe(Math.floor((256 * 1024 * 8 * 0.88) / 3 / 1000));
    expect(videoKbps(256 * 1024, 3000, 0.5)).toBeLessThan(videoKbps(256 * 1024, 3000));
    expect(videoKbps(1000, 60000)).toBe(40);
  });
});

describe("parseEmojis", () => {
  it("keeps 1 to 3 emoji, with skin tones and joined sequences", () => {
    expect(parseEmojis("😂 👍")).toEqual(["😂", "👍"]);
    expect(parseEmojis("👍🏽 hola 👨‍👩‍👧")).toEqual(["👍🏽", "👨‍👩‍👧"]);
    expect(parseEmojis("😀😃😄😁")).toEqual(["😀", "😃", "😄"]);
    expect(parseEmojis("😂😂")).toEqual(["😂"]);
  });

  it("falls back when nothing usable is typed", () => {
    expect(parseEmojis("")).toEqual(["😀"]);
    expect(parseEmojis("hola")).toEqual(["😀"]);
    expect(parseEmojis(null, "🔥")).toEqual(["🔥"]);
  });
});

describe("outline, shapes, shadow and text", () => {
  it("reads the outline as a width in pixels", () => {
    expect(outlineWidth(true)).toBe(OUTLINE_PX);
    expect(outlineWidth(0)).toBe(0);
    expect(outlineWidth(12)).toBe(12);
    expect(outlineWidth(99)).toBe(16);
    expect(outlineWidth("x")).toBe(0);
  });

  it("grows the mask once per pixel of width, in the chosen colour", () => {
    const graph = outlineGraph(["format=rgba"], { outline: 4, outlineColor: "black" });
    expect(graph.match(/dilation/g)).toHaveLength(4);
    expect(graph).toContain("lutrgb=r=0:g=0:b=0");
    expect(graph.endsWith("[out]")).toBe(true);
  });

  it("masks the picture into each shape before the canvas pad", () => {
    for (const shape of SHAPE_NAMES) {
      const filters = stickerShape({ shape });
      const mask = filters.findIndex((filter) => filter.startsWith("geq="));
      expect(mask).toBeGreaterThan(-1);
      expect(mask).toBeLessThan(filters.findIndex((filter) => filter.startsWith("pad=")));
    }
    expect(shapeFilter("none")).toBeNull();
    expect(stickerShape({ shape: "circle", background: "black" }).some((filter) => filter.startsWith("geq="))).toBe(false);
  });

  it("leaves room for the shadow and draws it under the art", () => {
    const plain = stickerShape({});
    const shaded = stickerShape({ shadow: true });
    expect(shaded.join()).not.toEqual(plain.join());
    const graph = outlineGraph(["format=rgba"], { outline: 0, shadow: true });
    expect(graph).toContain("gblur");
    expect(graph).toContain("[under][top]overlay");
  });

  it("lays the text layer on top as a second input", () => {
    const args = stickerFrameArgs({ input: "a.png", output: "f.png", still: true, overlay: "t.png" });
    expect(args.filter((arg) => arg === "-i")).toHaveLength(2);
    expect(valueAfter(args, "-filter_complex")).toContain("[pre][1:v]overlay=0:0");
    const video = telegramVideoArgs({ input: "a.mp4", output: "s.webm", spanMs: 3000, kbps: 500, outline: 8, overlay: "t.png" });
    expect(valueAfter(video, "-filter_complex")).toContain("dilation");
    expect(valueAfter(video, "-filter_complex")).toContain("[1:v]overlay");
  });

  it("keeps a plain -vf chain when nothing is added", () => {
    const args = stickerFrameArgs({ input: "a.png", output: "f.png", still: true });
    expect(args).toContain("-vf");
    expect(args).not.toContain("-filter_complex");
  });
});
