// Hands a picture from the Stickers screen to the sticker editor and the edited picture back. Module state,
// like the picker's restored files: the two screens share nothing else.
let pending = null;
let edited = null;

// The picture the editor opens (a picked file: { name, path, mime, size }).
export function startEdit(file) {
  pending = file;
  edited = null;
}

export const editTarget = () => pending;

// Called by the editor when the user is done: the edited PNG replaces the picked file.
export function finishEdit(file) {
  edited = file;
  pending = null;
}

// The edited picture, once, for the Stickers screen when it shows again.
export function takeEdit() {
  const file = edited;
  edited = null;
  return file;
}

// "photo.heic" -> "photo.png": the edited picture keeps the name the outputs are named after.
export const editedName = (name = "picture") => `${String(name).replace(/\.[^./]+$/, "") || "picture"}.png`;
