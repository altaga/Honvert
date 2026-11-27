import { clearPackTarget, fitsTarget, packTarget, setPackTarget } from "../../src/engine/packTarget";

const still = { id: "p1", name: "Cats", animated: false };
const set = (animated, count) => ({ ok: true, animated, paths: Array.from({ length: count }, (_, i) => `/s/${i}.webp`) });

describe("pack target", () => {
  it("is kept until cleared", () => {
    setPackTarget({ kind: "add", pack: still });
    expect(packTarget().pack.name).toBe("Cats");
    clearPackTarget();
    expect(packTarget()).toBeNull();
  });

  it("takes any number of stickers of the pack's kind to add", () => {
    const goal = { kind: "add", pack: still };
    expect(fitsTarget(goal, set(false, 4))).toBe(true);
    expect(fitsTarget(goal, set(true, 1))).toBe(false);
    expect(fitsTarget(goal, { ok: false })).toBe(false);
    expect(fitsTarget(null, set(false, 1))).toBe(false);
  });

  it("takes exactly one sticker of the pack's kind to replace", () => {
    const goal = { kind: "replace", pack: still, file: "2.webp", index: 1 };
    expect(fitsTarget(goal, set(false, 1))).toBe(true);
    expect(fitsTarget(goal, set(false, 2))).toBe(false);
    expect(fitsTarget(goal, set(true, 1))).toBe(false);
  });
});

jest.mock("expo-router", () => ({ router: {}, useNavigation: () => ({}) }));

describe("isBelow", () => {
  const { isBelow } = require("../../src/core/navigation");
  const state = { routes: [{ name: "index" }, { name: "convert/[kind]", params: { kind: "sticker" } }, { name: "packs" }] };

  it("finds the screen right below", () => {
    expect(isBelow(state, "convert/[kind]", { kind: "sticker" })).toBe(true);
    expect(isBelow(state, "convert/[kind]", { kind: "video" })).toBe(false);
    expect(isBelow(state, "index")).toBe(false);
    expect(isBelow({ routes: [{ name: "packs" }] }, "packs")).toBe(false);
    expect(isBelow(undefined, "packs")).toBe(false);
  });
});
