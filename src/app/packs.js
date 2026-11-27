import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  stickerApps,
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
import { Button, Hairline, Mono, Notice, Tappable } from "../components/ui";
import { colors, radius, space, type } from "../core/theme";
import { startEdit } from "../engine/editor";
import { fileUri } from "../engine/jobs";
import { clearPackTarget, setPackTarget } from "../engine/packTarget";
import { parseEmojis } from "../engine/sticker";
import { useT } from "../i18n";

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
    router.push("/convert/sticker");
  }

  function replaceSticker({ pack, sticker, index }, edit) {
    const input = { name: `sticker-${index + 1}.webp`, path: sticker.path, mime: "image/webp", size: 0 };
    setPackTarget({ kind: "replace", pack: packRef(pack), file: sticker.file, index, input: edit ? input : null });
    setSelected(null);
    router.push("/convert/sticker");
    // Edit: straight on to the editor with the sticker; Stickers then turns the result into the new sticker.
    if (edit) {
      startEdit(input);
      router.push("/sticker-editor");
    }
  }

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
        <Text style={type.small}>{t("packs.howTo")}</Text>
        {!apps.whatsapp && !apps.whatsappBusiness ? <Notice>{t("sticker.whatsappMissing")}</Notice> : null}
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
              </View>

              <Text style={type.small}>{t("packs.tapSticker")}</Text>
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
              <View style={styles.row}>
                <Button variant="ghost" label={t("packs.rename")} style={styles.flex} onPress={() => setRenaming({ pack, name: pack.name })} />
                <Button variant="ghost" label={t("packs.delete")} style={styles.flex} onPress={() => setDeleting(pack)} />
              </View>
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

              {!selected.pack.animated ? (
                <Button variant="ghost" label={t("packs.editImage")} icon="brush-outline" onPress={() => replaceSticker(selected, true)} />
              ) : null}
              <Button variant="ghost" label={t("packs.replace")} icon="swap-horizontal" onPress={() => replaceSticker(selected, false)} />
              <Button
                variant="ghost"
                label={t("packs.setIcon")}
                icon="image-outline"
                onPress={() => change(() => stickerPackTray(selected.pack.id, selected.sticker.file))}
              />
              <Button
                variant="ghost"
                label={t("packs.moveToPack")}
                icon="albums-outline"
                onPress={() => {
                  setMoving({ pack: selected.pack, sticker: selected.sticker });
                  setSelected(null);
                }}
              />
              <Button
                variant="ghost"
                label={t("packs.remove")}
                icon="trash-outline"
                onPress={() => change(() => stickerPackRemove(selected.pack.id, selected.sticker.file))}
              />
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
