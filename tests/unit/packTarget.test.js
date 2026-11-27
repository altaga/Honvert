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
