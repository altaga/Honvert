// What "My sticker packs" asked the Stickers tool to make: stickers to add to a pack, or one sticker to replace
// one in a pack. Module state, like the editor hand-off; the packs screen clears it whenever it shows again.
//   { kind: "add", pack: { id, name, animated } }
//   { kind: "replace", pack: { id, name, animated }, file, index, input }  (input: the sticker to start from)
let target = null;

export function setPackTarget(next) {
  target = next;
}

export const packTarget = () => target;

export function clearPackTarget() {
  target = null;
}

// Whether a run's WhatsApp stickers (from whatsappStickers) can go where the target says.
export function fitsTarget(goal, set) {
  if (!goal || !set?.ok) return false;
  if (set.animated !== goal.pack.animated) return false;
  return goal.kind === "replace" ? set.paths.length === 1 : true;
}
