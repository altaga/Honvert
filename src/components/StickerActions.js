import { router } from "expo-router";
import { useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  stickerApps,
  stickerPackAdd,
  stickerPackCreate,
  stickerPackReplace,
  stickerPacks,
  stickerPackToWhatsApp,
  stickerSendToTelegram,
} from "../../modules/honvert-engine";
import { colors, radius, space, type } from "../core/theme";
import { fileUri } from "../engine/jobs";
import { clearPackTarget, fitsTarget, packTarget } from "../engine/packTarget";
import { useT } from "../i18n";
import { Button, Mono, Notice, Tappable } from "./ui";

// WhatsApp's pack rules (docs/stickers.md).
export const PACK_MIN = 3;
export const PACK_MAX = 30;

// The finished WhatsApp stickers of a run, if they can go into one pack (all still or all animated).
export function whatsappStickers(outputs) {
  const stickers = outputs.filter((output) => output.sticker?.target === "whatsapp");
  if (!stickers.length) return { ok: false, reason: "none" };
  const animated = stickers[0].sticker.animated;
  if (stickers.some((output) => output.sticker.animated !== animated)) return { ok: false, reason: "mixed" };
  if (stickers.length > PACK_MAX) return { ok: false, reason: "size" };
  return { ok: true, animated, paths: stickers.map((output) => output.path) };
}

function safe(read, fallback) {
  try {
    return read();
  } catch {
    return fallback;
  }
}

// Turns a native error into the sentence shown to the user.
export function packErrorKey(error) {
  const text = String(error?.message ?? error);
  if (text.includes("too many packs")) return "packs.tooMany";
  if (text.includes("full")) return "packs.full";
  if (text.includes("mixed")) return "packs.mixed";
  if (text.includes("last sticker")) return "packs.lastSticker";
  return "error.generic";
}

// Opens WhatsApp's "Add" dialog for a pack and says how it went.
export async function sendPackToWhatsApp(pack, t, onMessage) {
  const result = await stickerPackToWhatsApp(pack.id);
  if (result.status === "added") onMessage(t("sticker.added"), false);
  else if (result.status === "missing") onMessage(t("sticker.whatsappMissing"), true);
  else if (result.status === "rejected") onMessage(t("sticker.rejected", { reason: result.error }), true);
}

// After a pack changes: add it to WhatsApp once it has enough stickers, or say what is still missing.
async function afterSave(pack, t, onMessage, apps) {
  const missing = PACK_MIN - pack.stickers.length;
  if (missing > 0) {
    onMessage(t("packs.saved", { name: pack.name, count: missing }), false);
  } else if (pack.inWhatsApp) {
    onMessage(t("packs.updated"), false);
  } else if (apps.whatsapp || apps.whatsappBusiness) {
    await sendPackToWhatsApp(pack, t, onMessage);
  } else {
    onMessage(t("sticker.whatsappMissing"), true);
  }
}

// Buttons under a sticker result: save the stickers as a new pack or into one of "My packs" (and on to WhatsApp),
// or send them to Telegram.
export function StickerActions({ outputs, target, emojis, packName, onMessage }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [apps] = useState(() => safe(stickerApps, {}));
  // Set when "My sticker packs" opened this screen to add to a pack or replace a sticker.
  const [goal, setGoal] = useState(packTarget);

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      onMessage(t(packErrorKey(error)), true);
    } finally {
      setBusy(false);
    }
  };

  if (target === "whatsapp") {
    const set = whatsappStickers(outputs);
    if (!set.ok) return <Notice>{t(set.reason === "mixed" ? "sticker.packMixed" : "packs.full")}</Notice>;
    const packs = choosing ? safe(stickerPacks, []) : [];
    const fits = packs.filter((pack) => pack.animated === set.animated && pack.stickers.length + set.paths.length <= PACK_MAX);
    const toGoal = () =>
      run(async () => {
        if (goal.kind === "replace") {
          await stickerPackReplace(goal.pack.id, goal.file, set.paths[0], set.animated);
          clearPackTarget();
          setGoal(null);
          // Back to "My sticker packs", which shows the new picture.
          router.back();
        } else {
          const updated = await stickerPackAdd(goal.pack.id, set.paths, emojis, set.animated);
          clearPackTarget();
          setGoal(null);
          await afterSave(updated, t, onMessage, apps);
        }
      });
    return (
      <View style={styles.actions}>
        {goal && fitsTarget(goal, set) ? (
          <Button
            label={
              goal.kind === "replace"
                ? t("packs.replaceHere", { index: goal.index + 1, name: goal.pack.name })
                : t("packs.addHere", { name: goal.pack.name })
            }
            icon={goal.kind === "replace" ? "swap-horizontal" : "add-circle-outline"}
            disabled={busy}
            onPress={toGoal}
          />
        ) : goal ? (
          <Notice>
            {t(goal.pack.animated !== set.animated ? (goal.pack.animated ? "packs.needAnimated" : "packs.needStill") : "packs.replaceOne")}
          </Notice>
        ) : null}
        <Text style={type.small}>{t("packs.howTo")}</Text>
        <Button
          variant={goal ? "ghost" : "primary"}
          label={t("sticker.saveNew")}
          icon="add-circle-outline"
          disabled={busy}
          onPress={() =>
            run(async () => {
              const pack = await stickerPackCreate(packName || "Honvert", set.paths, emojis, set.animated);
              await afterSave(pack, t, onMessage, apps);
            })
          }
        />
        <Button variant="ghost" label={t("sticker.addToPack")} icon="albums-outline" disabled={busy} onPress={() => setChoosing(true)} />
        <Button variant="ghost" label={t("packs.title")} icon="folder-open-outline" onPress={() => router.push("/packs")} />
        <Modal visible={choosing} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setChoosing(false)}>
          <Pressable style={styles.scrim} onPress={() => setChoosing(false)} accessibilityRole="button" accessibilityLabel={t("info.close")}>
            <View style={styles.sheet}>
              <Mono color={colors.accent}>{t("sticker.choosePack")}</Mono>
              {fits.length ? (
                <ScrollView style={styles.list}>
                  {fits.map((pack) => (
                    <Tappable
                      key={pack.id}
                      label={pack.name}
                      innerStyle={styles.packRow}
                      pressedStyle={{ backgroundColor: colors.surface }}
                      onPress={() => {
                        setChoosing(false);
                        run(async () => {
                          const updated = await stickerPackAdd(pack.id, set.paths, emojis, set.animated);
                          await afterSave(updated, t, onMessage, apps);
                        });
                      }}
                    >
                      <Image source={{ uri: fileUri(pack.tray) }} style={styles.tray} />
                      <View style={styles.flex}>
                        <Text style={type.bodyStrong} numberOfLines={1}>
                          {pack.name}
                        </Text>
                        <Mono>{t("packs.count", { count: pack.stickers.length })}</Mono>
                      </View>
                    </Tappable>
                  ))}
                </ScrollView>
              ) : (
                <Text style={type.small}>{t("packs.noneFit")}</Text>
              )}
            </View>
          </Pressable>
        </Modal>
      </View>
    );
  }

  if (target === "telegram") {
    // Telegram's import takes pictures; its video stickers go through the @Stickers bot (see the note above).
    const pictures = outputs.filter((output) => output.sticker?.target === "telegram" && !output.sticker.animated);
    if (!pictures.length) return null;
    if (!apps.telegram) return <Notice>{t("sticker.telegramMissing")}</Notice>;
    return (
      <View style={styles.actions}>
        <Button
          label={t("sticker.addTelegram")}
          icon="paper-plane-outline"
          disabled={busy}
          onPress={() =>
            run(async () => {
              const opened = await stickerSendToTelegram(
                pictures.map((output) => output.path),
                pictures.map(() => emojis[0]),
              );
              if (!opened) onMessage(t("sticker.telegramMissing"), true);
            })
          }
        />
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  actions: { gap: space.md },
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: colors.scrim, justifyContent: "center", padding: space.xl },
  sheet: {
    gap: space.md,
    padding: space.xl,
    maxHeight: "80%",
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  list: { flexGrow: 0 },
  packRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  tray: { width: 48, height: 48 },
});
