import { editTarget, editedName, finishEdit, startEdit, takeEdit } from "../../src/engine/editor";

describe("sticker editor hand-off", () => {
  it("passes the picture to the editor and the edit back once", () => {
    const file = { name: "cat.heic", path: "/a/cat.heic", mime: "image/heic", size: 10 };
    startEdit(file);
    expect(editTarget()).toBe(file);
    expect(takeEdit()).toBeNull();
    const edited = { name: "cat.png", path: "/e/edit.png", mime: "image/png", size: 5 };
    finishEdit(edited);
    expect(editTarget()).toBeNull();
    expect(takeEdit()).toBe(edited);
    expect(takeEdit()).toBeNull();
  });

  it("names the edit after the picked file", () => {
    expect(editedName("photo.heic")).toBe("photo.png");
    expect(editedName("my.cat.jpg")).toBe("my.cat.png");
    expect(editedName("noext")).toBe("noext.png");
    expect(editedName("")).toBe("picture.png");
  });
});
