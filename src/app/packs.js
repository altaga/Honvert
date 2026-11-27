import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  saveToDevice,
  stickerApps,
  stickerPackAdd,
  stickerPackCreate,
  stickerPackDelete,
  stickerPackEmojis,
  stickerPackMoveTo,
  stickerPackRemove,
  stickerPackRename,
  stickerPacks,
  stickerPackTransfer,
  stickerPackTray,
} from "../../modules/honvert-engine";
import { PACK_MAX, PACK_MIN, packErrorKey, sendPackToWhatsApp } from "../components/StickerActions";
import { Button, FieldLabel, Hairline, Mono, Notice, Tappable } from "../components/ui";
import { colors, radius, space, type } from "../core/theme";
import { startEdit } from "../engine/editor";
import { fileUri, importStickerFiles } from "../engine/jobs";
import { pick } from "../engine/picker";
import { clearPackTarget, setPackTarget } from "../engine/packTarget";
import { parseEmojis } from "../engine/sticker";
import { useOpen } from "../core/navigation";
import { useT } from "../i18n";

// One light row of an action list: icon and label, the whole row tappable.
function ActionRow({ icon, label, onPress, danger = false, disabled = false }) {
  const color = danger ? colors.danger : colors.text;
  return (
    <Tappable label={label} onPress={onPress} disabled={disabled} innerStyle={styles.actionRow} pressedStyle={{ backgroundColor: colors.surface }}>
      <Ionicons name={icon} size={20} color={color} />
      <Text style={[type.body, { color }]}>{label}</Text>
    </Tappable>
  );
}

function readPacks() {
  try {
    return stickerPacks();
  } catch {
    return [];
  }
}

const packRef = (pack) => ({ id: pack.id, name: pack.name, animated: pack.animated });

// "My sticker packs": the packs Honvert keeps for WhatsApp. Stickers can be added, replaced, edited, reordered,
// moved between packs or removed, and each pack renamed or deleted. A pack goes to WhatsApp once it has 3
// stickers; WhatsApp picks up later changes the next time it loads stickers.
export default function Packs() {
  const { t } = useT();
  const [packs, setPacks] = useState(readPacks);
  const [message, setMessage] = useState(null);
  const [selected, setSelected] = useState(null); // { pack, sticker, index, emoji }
  const [moving, setMoving] = useState(null); // { pack, sticker }
  const [renaming, setRenaming] = useState(null); // { pack, name }
  const [deleting, setDeleting] = useState(null);
  const [packMenu, setPackMenu] = useState(null); // the pack whose "more" menu is open
  const [importing, setImporting] = useState(null); // { paths, animated, failed }
  const [busy, setBusy] = useState(false);
  const open = useOpen();
  const openStickers = () => open("convert/[kind]", "/convert/sticker", { kind: "sticker" });
  const [apps] = useState(() => {
    try {
      return stickerApps();
    } catch {
      return {};
    }
  });

  // Packs change from the Stickers screen too, so read them again whenever this screen shows. Coming back here
  // also ends any "add to this pack" or "replace this sticker" errand left unfinished in Stickers.
  useFocusEffect(
    useCallback(() => {
      clearPackTarget();
      setPacks(readPacks());
    }, []),
  );

  const say = (text, failed = false) => setMessage({ text, failed });
  const act = async (work) => {
    try {
      await work();
    } catch (error) {
      say(t(packErrorKey(error)), true);
    }
    setPacks(readPacks());
  };
  // Runs a change to the selected sticker, then closes its sheet.
  const change = (work) => act(work).then(() => setSelected(null));

  function addStickers(pack) {
    setPackTarget({ kind: "add", pack: packRef(pack) });
    openStickers();
  }

  function replaceSticker({ pack, sticker, index }, edit) {
    const input = { name: `sticker-${index + 1}.webp`, path: sticker.path, mime: "image/webp", size: 0 };
    setPackTarget({ kind: "replace", pack: packRef(pack), file: sticker.file, index, input: edit ? input : null });
    setSelected(null);
    openStickers();
    // Edit: straight on to the editor with the sticker; Stickers then turns the result into the new sticker.
    if (edit) {
      startEdit(input);
      router.push("/sticker-editor");
    }
  }

  // Stickers from outside: WhatsApp's own sticker folder, a saved pack, or any picture. They are checked and, if
  // needed, fitted to WhatsApp's rules (StickerImporter.kt); then the user picks the pack they go into.
  async function importStickers() {
    const picked = await pick(["image/webp", "image/png", "image/jpeg"], true, { kind: "sticker", slot: "import" }).catch(() => null);
    if (!picked || picked.canceled) {
      if (!picked || picked.failed) say(t("pick.failed"), true);
      return;
    }
    setBusy(true);
    try {
      const found = await importStickerFiles(picked.files);
      if (found.still.length && found.animated.length) {
        say(t("packs.importMixed"), true);
      } else if (!found.still.length && !found.animated.length) {
        say(t(found.reason?.includes("animated size") ? "packs.importAnimated" : "packs.importNone"), true);
      } else {
        const animated = found.animated.length > 0;
        setImporting({ paths: animated ? found.animated : found.still, animated, failed: found.failed });
      }
    } catch {
      say(t("error.generic"), true);
    }
    setBusy(false);
  }

  function importInto(pack) {
    const job = importing;
    setImporting(null);
    act(async () => {
      const room = pack ? PACK_MAX - pack.stickers.length : PACK_MAX;
      const paths = job.paths.slice(0, room);
      const done = pack
        ? await stickerPackAdd(pack.id, paths, [], job.animated)
        : await stickerPackCreate(t("packs.importedName"), paths, [], job.animated);
      const skipped = job.failed + job.paths.length - paths.length;
      say(
        [t("packs.imported", { count: paths.length, name: done.name }), skipped ? t("packs.importSkipped", { count: skipped }) : ""]
          .filter(Boolean)
          .join(" "),
      );
    });
  }

  // Copies a pack's stickers to DCIM/Honvert/sticker-packs, named after the pack, so they can be kept, shared
  // or imported again later.
  async function savePack(pack) {
    setBusy(true);
    try {
      // Any script is fine in a file name; only the characters file systems refuse are replaced.
      const stem = pack.name.replace(/[\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "pack";
      let folder = "";
      for (const [index, sticker] of pack.stickers.entries()) {
        folder = await saveToDevice(sticker.path, `${stem}-${index + 1}.webp`, "image/webp", "sticker-packs");
      }
      say(t("packs.savedToPhone", { count: pack.stickers.length, folder }));
    } catch {
      say(t("error.generic"), true);
    }
    setBusy(false);
  }

  const importTargets = importing
    ? packs.filter((pack) => pack.animated === importing.animated && pack.stickers.length < PACK_MAX)
    : [];

  const others = moving
    ? packs.filter((pack) => pack.id !== moving.pack.id && pack.animated === moving.pack.animated && pack.stickers.length < PACK_MAX)
    : [];

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("screen.back")} hitSlop={12} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={type.title} accessibilityRole="header">
          {t("packs.title")}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {message ? <Notice tone={message.failed ? "danger" : "success"}>{message.text}</Notice> : null}
        {!apps.whatsapp && !apps.whatsappBusiness ? <Notice>{t("sticker.whatsappMissing")}</Notice> : null}
        {/* The how-to lives behind the (i), so the screen shows the packs and not paragraphs. */}
        <View style={styles.introRow}>
          <FieldLabel label={t("packs.about")} info={[t("packs.howTo"), t("packs.tapSticker"), t("packs.importHint")].join("\n\n")} />
          <Tappable label={t("packs.import")} disabled={busy} onPress={importStickers} innerStyle={styles.importButton} pressedStyle={{ opacity: 0.6 }}>
            <Ionicons name="download-outline" size={18} color={colors.accent} />
            <Mono color={colors.accent}>{t("packs.import")}</Mono>
          </Tappable>
        </View>
        {!packs.length ? <Text style={type.small}>{t("packs.empty")}</Text> : null}

        {packs.map((pack) => {
          const missing = PACK_MIN - pack.stickers.length;
          return (
            <View key={pack.id} style={styles.pack}>
              <View style={styles.packHead}>
                <Image source={{ uri: `${fileUri(pack.tray)}?v=${pack.version}` }} style={styles.tray} accessibilityIgnoresInvertColors />
                <View style={styles.flex}>
                  <Text style={type.bodyStrong} numberOfLines={1}>
                    {pack.name}
                  </Text>
                  <Mono>
                    {`${t(pack.animated ? "packs.animated" : "packs.still")} · ${t("packs.count", { count: pack.stickers.length })}`}
                  </Mono>
                </View>
                {pack.inWhatsApp ? <Mono color={colors.success}>● {t("packs.inWhatsApp")}</Mono> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t("packs.more")} ${pack.name}`}
                  hitSlop={8}
                  style={styles.moreButton}
                  onPress={() => setPackMenu(pack)}
                >
                  <Ionicons name="ellipsis-vertical" size={20} color={colors.text} />
                </Pressable>
              </View>

              <View style={styles.grid}>
                {pack.stickers.map((sticker, index) => (
                  <Tappable
                    key={sticker.file}
                    label={`${t("packs.sticker")} ${index + 1}`}
                    onPress={() => setSelected({ pack, sticker, index, emoji: sticker.emojis.join("") })}
                    innerStyle={styles.cell}
                    pressedStyle={{ borderColor: colors.accent }}
                  >
                    <Image source={{ uri: `${fileUri(sticker.path)}?v=${pack.version}` }} style={styles.thumb} accessibilityIgnoresInvertColors />
                    <Text style={styles.number}>{index + 1}</Text>
                  </Tappable>
                ))}
                {pack.stickers.length < PACK_MAX ? (
                  <Tappable
                    label={t("packs.addStickers")}
                    onPress={() => addStickers(pack)}
                    innerStyle={[styles.cell, styles.addCell]}
                    pressedStyle={{ borderColor: colors.accent }}
                  >
                    <Ionicons name="add" size={28} color={colors.accent} />
                  </Tappable>
                ) : null}
              </View>

              {missing > 0 ? <Mono>{t("packs.needMore", { count: missing })}</Mono> : null}
              {!pack.inWhatsApp && missing <= 0 && (apps.whatsapp || apps.whatsappBusiness) ? (
                <Button label={t("sticker.addWhatsApp")} icon="add-circle-outline" onPress={() => act(() => sendPackToWhatsApp(pack, t, say))} />
              ) : null}
              <Hairline />
            </View>
          );
        })}
      </ScrollView>

      {/* One sticker: its picture, emoji, place in the pack, and what else can be done with it. */}
      <Modal visible={!!selected} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setSelected(null)}>
        <View style={styles.scrim}>
          {selected ? (
            <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheet}>
              <View style={styles.sheetHead}>
                <Mono color={colors.accent}>{`${t("packs.sticker")} ${selected.index + 1} / ${selected.pack.stickers.length}`}</Mono>
                <Pressable accessibilityRole="button" accessibilityLabel={t("info.close")} hitSlop={12} onPress={() => setSelected(null)}>
                  <Ionicons name="close" size={24} color={colors.text} />
                </Pressable>
              </View>
              <Image
                source={{ uri: `${fileUri(selected.sticker.path)}?v=${selected.pack.version}` }}
                style={styles.preview}
                accessibilityIgnoresInvertColors
              />

              <View style={styles.row}>
                {[
                  { icon: "play-skip-back", label: "packs.moveFirst", to: 0, off: selected.index === 0 },
                  { icon: "arrow-back", label: "packs.moveLeft", to: selected.index - 1, off: selected.index === 0 },
                  { icon: "arrow-forward", label: "packs.moveRight", to: selected.index + 1, off: selected.index === selected.pack.stickers.length - 1 },
                  {
                    icon: "play-skip-forward",
                    label: "packs.moveLast",
                    to: selected.pack.stickers.length - 1,
                    off: selected.index === selected.pack.stickers.length - 1,
                  },
                ].map((step) => (
                  <Tappable
                    key={step.label}
                    label={t(step.label)}
                    disabled={step.off}
                    onPress={() => change(() => stickerPackMoveTo(selected.pack.id, selected.sticker.file, step.to))}
                    style={styles.flex}
                    innerStyle={styles.iconButton}
                    pressedStyle={{ borderColor: colors.accent }}
                  >
                    <Ionicons name={step.icon} size={22} color={colors.text} />
                  </Tappable>
                ))}
              </View>

              <View style={styles.emojiRow}>
                <TextInput
                  value={selected.emoji}
                  onChangeText={(emoji) => setSelected({ ...selected, emoji })}
                  placeholder={t("hint.emoji")}
                  placeholderTextColor={colors.muted}
                  maxLength={24}
                  style={[styles.input, styles.flex]}
                  accessibilityLabel={t("packs.emoji")}
                />
                <Button
                  variant="ghost"
                  label={t("packs.save")}
                  disabled={!parseEmojis(selected.emoji, "")[0]}
                  onPress={() => change(() => stickerPackEmojis(selected.pack.id, selected.sticker.file, parseEmojis(selected.emoji)))}
                />
              </View>

              <View>
                {!selected.pack.animated ? (
                  <ActionRow icon="brush-outline" label={t("packs.editImage")} onPress={() => replaceSticker(selected, true)} />
                ) : null}
                <ActionRow icon="swap-horizontal" label={t("packs.replace")} onPress={() => replaceSticker(selected, false)} />
                <ActionRow
                  icon="image-outline"
                  label={t("packs.setIcon")}
                  onPress={() => change(() => stickerPackTray(selected.pack.id, selected.sticker.file))}
                />
                <ActionRow
                  icon="albums-outline"
                  label={t("packs.moveToPack")}
                  onPress={() => {
                    setMoving({ pack: selected.pack, sticker: selected.sticker });
                    setSelected(null);
                  }}
                />
                <ActionRow
                  icon="trash-outline"
                  label={t("packs.remove")}
                  danger
                  onPress={() => change(() => stickerPackRemove(selected.pack.id, selected.sticker.file))}
                />
              </View>
            </ScrollView>
          ) : null}
        </View>
      </Modal>

      {/* Another pack of the same kind (still or animated) with room for one more. */}
      <Modal visible={!!moving} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setMoving(null)}>
        <Pressable style={styles.scrim} onPress={() => setMoving(null)} accessibilityRole="button" accessibilityLabel={t("info.close")}>
          {moving ? (
            <View style={styles.sheet}>
              <Mono color={colors.accent}>{t("packs.moveToPack")}</Mono>
              {others.length ? (
                others.map((pack) => (
                  <Tappable
                    key={pack.id}
                    label={pack.name}
                    innerStyle={styles.packRow}
                    pressedStyle={{ backgroundColor: colors.surface }}
                    onPress={() => {
                      const from = moving;
                      setMoving(null);
                      act(async () => {
                        await stickerPackTransfer(from.pack.id, from.sticker.file, pack.id);
                        say(t("packs.moved", { name: pack.name }));
                      });
                    }}
                  >
                    <Image source={{ uri: `${fileUri(pack.tray)}?v=${pack.version}` }} style={styles.tray} />
                    <View style={styles.flex}>
                      <Text style={type.bodyStrong} numberOfLines={1}>
                        {pack.name}
                      </Text>
                      <Mono>{t("packs.count", { count: pack.stickers.length })}</Mono>
                    </View>
                  </Tappable>
                ))
              ) : (
                <Text style={type.small}>{t("packs.noOtherPack")}</Text>
              )}
            </View>
          ) : null}
        </Pressable>
      </Modal>

      {/* A pack's own actions, out of the way until asked for. Any tap outside closes. */}
      <Modal visible={!!packMenu} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setPackMenu(null)}>
        <Pressable style={styles.scrim} onPress={() => setPackMenu(null)} accessibilityRole="button" accessibilityLabel={t("info.close")}>
          {packMenu ? (
            <View style={styles.sheet}>
              <Mono color={colors.accent}>{packMenu.name}</Mono>
              <View>
                <ActionRow
                  icon="create-outline"
                  label={t("packs.rename")}
                  onPress={() => {
                    setRenaming({ pack: packMenu, name: packMenu.name });
                    setPackMenu(null);
                  }}
                />
                <ActionRow
                  icon="save-outline"
                  label={t("packs.saveToPhone")}
                  disabled={busy}
                  onPress={() => {
                    savePack(packMenu);
                    setPackMenu(null);
                  }}
                />
                <ActionRow
                  icon="trash-outline"
                  label={t("packs.delete")}
                  danger
                  onPress={() => {
                    setDeleting(packMenu);
                    setPackMenu(null);
                  }}
                />
              </View>
            </View>
          ) : null}
        </Pressable>
      </Modal>

      {/* Where imported stickers go: a new pack, or one of the same kind with room. */}
      <Modal visible={!!importing} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setImporting(null)}>
        <Pressable style={styles.scrim} onPress={() => setImporting(null)} accessibilityRole="button" accessibilityLabel={t("info.close")}>
          {importing ? (
            <View style={styles.sheet}>
              <Mono color={colors.accent}>{t("packs.importInto", { count: importing.paths.length })}</Mono>
              <Button label={t("sticker.saveNew")} icon="add-circle-outline" onPress={() => importInto(null)} />
              {importTargets.map((pack) => (
                <Tappable
                  key={pack.id}
                  label={pack.name}
                  innerStyle={styles.packRow}
                  pressedStyle={{ backgroundColor: colors.surface }}
                  onPress={() => importInto(pack)}
                >
                  <Image source={{ uri: `${fileUri(pack.tray)}?v=${pack.version}` }} style={styles.tray} />
                  <View style={styles.flex}>
                    <Text style={type.bodyStrong} numberOfLines={1}>
                      {pack.name}
                    </Text>
                    <Mono>{t("packs.count", { count: pack.stickers.length })}</Mono>
                  </View>
                </Tappable>
              ))}
            </View>
          ) : null}
        </Pressable>
      </Modal>

      <Modal visible={!!renaming} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setRenaming(null)}>
        <View style={styles.scrim}>
          {renaming ? (
            <View style={styles.sheet}>
              <Mono color={colors.accent}>{t("packs.rename")}</Mono>
              <TextInput
                value={renaming.name}
                onChangeText={(name) => setRenaming({ ...renaming, name })}
                placeholder={t("opt.packName")}
                placeholderTextColor={colors.muted}
                maxLength={128}
                autoFocus
                style={styles.input}
                accessibilityLabel={t("opt.packName")}
              />
              <View style={styles.row}>
                <Button variant="ghost" label={t("action.cancel")} style={styles.flex} onPress={() => setRenaming(null)} />
                <Button
                  label={t("packs.save")}
                  style={styles.flex}
                  onPress={() => act(() => stickerPackRename(renaming.pack.id, renaming.name)).then(() => setRenaming(null))}
                />
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      <Modal visible={!!deleting} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setDeleting(null)}>
        <View style={styles.scrim}>
          {deleting ? (
            <View style={styles.sheet}>
              <Text style={type.body}>{t("packs.deleteConfirm", { name: deleting.name })}</Text>
              <View style={styles.row}>
                <Button variant="ghost" label={t("action.cancel")} style={styles.flex} onPress={() => setDeleting(null)} />
                <Button
                  label={t("packs.delete")}
                  style={styles.flex}
                  onPress={() => act(() => stickerPackDelete(deleting.id)).then(() => setDeleting(null))}
                />
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const CELL = 72;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  content: { padding: space.xl, gap: space.xl, paddingBottom: space.xxl },
  pack: { gap: space.md },
  packHead: { flexDirection: "row", alignItems: "center", gap: space.md },
  tray: { width: 48, height: 48 },
  flex: { flex: 1 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: {
    width: CELL,
    height: CELL,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  addCell: { borderStyle: "dashed", borderColor: colors.lineStrong, backgroundColor: "transparent" },
  thumb: { width: CELL - 8, height: CELL - 8 },
  number: {
    position: "absolute",
    insetInlineStart: 3,
    top: 1,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
    color: colors.muted,
  },
  row: { flexDirection: "row", gap: space.md },
  introRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  importButton: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44, paddingHorizontal: space.xs },
  moreButton: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 48,
    paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  scrim: { flex: 1, backgroundColor: colors.scrim, justifyContent: "center", padding: space.xl },
  sheetScroll: { flexGrow: 0, maxHeight: "92%" },
  sheet: {
    gap: space.md,
    padding: space.xl,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  preview: { width: 160, height: 160, alignSelf: "center" },
  iconButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  emojiRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  packRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  input: {
    ...type.body,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
});
