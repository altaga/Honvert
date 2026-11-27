import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  stickerApps,
  stickerPackDelete,
  stickerPackMove,
  stickerPackRemove,
  stickerPackRename,
  stickerPacks,
  stickerPackTray,
} from "../../modules/honvert-engine";
import { PACK_MIN, packErrorKey, sendPackToWhatsApp } from "../components/StickerActions";
import { Button, Hairline, Mono, Notice, Tappable } from "../components/ui";
import { colors, radius, space, type } from "../core/theme";
import { fileUri } from "../engine/jobs";
import { useT } from "../i18n";

function readPacks() {
  try {
    return stickerPacks();
  } catch {
    return [];
  }
}

// "My sticker packs": the packs Honvert keeps for WhatsApp. Each one can grow, shrink, be renamed and reordered,
// and goes to WhatsApp once it has 3 stickers. WhatsApp picks up changes the next time it loads stickers.
export default function Packs() {
  const { t } = useT();
  const [packs, setPacks] = useState(readPacks);
  const [message, setMessage] = useState(null);
  const [selected, setSelected] = useState(null); // { pack, sticker }
  const [renaming, setRenaming] = useState(null); // { pack, name }
  const [deleting, setDeleting] = useState(null);
  const [apps] = useState(() => {
    try {
      return stickerApps();
    } catch {
      return {};
    }
  });

  // Packs change from the Stickers screen too, so read them again whenever this screen shows.
  useFocusEffect(useCallback(() => setPacks(readPacks()), []));

  const say = (text, failed = false) => setMessage({ text, failed });
  const act = async (work) => {
    try {
      await work();
    } catch (error) {
      say(t(packErrorKey(error)), true);
    }
    setPacks(readPacks());
  };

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

              <View style={styles.grid}>
                {pack.stickers.map((sticker, index) => (
                  <Tappable
                    key={sticker.file}
                    label={`${t("packs.sticker")} ${index + 1}`}
                    onPress={() => setSelected({ pack, sticker, index })}
                    innerStyle={styles.cell}
                    pressedStyle={{ borderColor: colors.accent }}
                  >
                    <Image source={{ uri: `${fileUri(sticker.path)}?v=${pack.version}` }} style={styles.thumb} accessibilityIgnoresInvertColors />
                  </Tappable>
                ))}
              </View>

              {missing > 0 ? <Mono>{t("packs.needMore", { count: missing })}</Mono> : null}
              <View style={styles.row}>
                {!pack.inWhatsApp && missing <= 0 && (apps.whatsapp || apps.whatsappBusiness) ? (
                  <Button
                    label={t("sticker.addWhatsApp")}
                    icon="add-circle-outline"
                    style={styles.flex}
                    onPress={() => act(() => sendPackToWhatsApp(pack, t, say))}
                  />
                ) : null}
                <Button variant="ghost" label={t("packs.rename")} style={styles.flex} onPress={() => setRenaming({ pack, name: pack.name })} />
                <Button variant="ghost" label={t("packs.delete")} style={styles.flex} onPress={() => setDeleting(pack)} />
              </View>
              <Hairline />
            </View>
          );
        })}
      </ScrollView>

      {/* One sticker: move it, make it the pack's icon, or take it out. Any tap outside closes. */}
      <Modal visible={!!selected} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setSelected(null)}>
        <Pressable style={styles.scrim} onPress={() => setSelected(null)} accessibilityRole="button" accessibilityLabel={t("info.close")}>
          {selected ? (
            <View style={styles.sheet}>
              <Image source={{ uri: fileUri(selected.sticker.path) }} style={styles.preview} accessibilityIgnoresInvertColors />
              <View style={styles.row}>
                <Button
                  variant="ghost"
                  label={t("packs.moveLeft")}
                  icon="arrow-back"
                  style={styles.flex}
                  disabled={selected.index === 0}
                  onPress={() => act(() => stickerPackMove(selected.pack.id, selected.sticker.file, -1)).then(() => setSelected(null))}
                />
                <Button
                  variant="ghost"
                  label={t("packs.moveRight")}
                  icon="arrow-forward"
                  style={styles.flex}
                  disabled={selected.index === selected.pack.stickers.length - 1}
                  onPress={() => act(() => stickerPackMove(selected.pack.id, selected.sticker.file, 1)).then(() => setSelected(null))}
                />
              </View>
              <Button
                variant="ghost"
                label={t("packs.setIcon")}
                icon="image-outline"
                onPress={() => act(() => stickerPackTray(selected.pack.id, selected.sticker.file)).then(() => setSelected(null))}
              />
              <Button
                variant="ghost"
                label={t("packs.remove")}
                icon="trash-outline"
                onPress={() => act(() => stickerPackRemove(selected.pack.id, selected.sticker.file)).then(() => setSelected(null))}
              />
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
  thumb: { width: CELL - 8, height: CELL - 8 },
  row: { flexDirection: "row", gap: space.md },
  scrim: { flex: 1, backgroundColor: colors.scrim, justifyContent: "center", padding: space.xl },
  sheet: {
    gap: space.md,
    padding: space.xl,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  preview: { width: 160, height: 160, alignSelf: "center" },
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
