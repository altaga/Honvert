import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { stickerAddToWhatsApp, stickerApps, stickerSendToTelegram } from "../../modules/honvert-engine";
import { space } from "../core/theme";
import { useT } from "../i18n";
import { Button, Notice } from "./ui";

// WhatsApp only takes packs of 3 to 30 stickers, all still or all animated (docs/stickers.md).
export const PACK_MIN = 3;
export const PACK_MAX = 30;

// Whether a set of finished stickers can become one WhatsApp pack, and why not when it cannot.
export function whatsappPack(outputs) {
  const stickers = outputs.filter((output) => output.sticker?.target === "whatsapp");
  if (stickers.length < PACK_MIN || stickers.length > PACK_MAX) return { ok: false, reason: "size" };
  const animated = stickers[0].sticker.animated;
  if (stickers.some((output) => output.sticker.animated !== animated)) return { ok: false, reason: "mixed" };
  return { ok: true, animated, paths: stickers.map((output) => output.path) };
}

function installedApps() {
  try {
    return stickerApps();
  } catch {
    return {};
  }
}

// Buttons under a sticker result: add the pack to WhatsApp, or the stickers to Telegram.
export function StickerActions({ outputs, target, emojis, packName, onMessage }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [apps] = useState(installedApps);

  if (target === "whatsapp") {
    const pack = whatsappPack(outputs);
    if (!pack.ok) return <Notice>{t(pack.reason === "mixed" ? "sticker.packMixed" : "sticker.packHint")}</Notice>;
    if (!apps.whatsapp && !apps.whatsappBusiness) return <Notice>{t("sticker.whatsappMissing")}</Notice>;
    const add = async () => {
      setBusy(true);
      try {
        const result = await stickerAddToWhatsApp(packName || "Honvert", pack.paths, emojis, pack.animated);
        if (result.status === "added") onMessage(t("sticker.added"), false);
        else if (result.status === "missing") onMessage(t("sticker.whatsappMissing"), true);
        else if (result.status === "rejected") onMessage(t("sticker.rejected", { reason: result.error }), true);
      } catch {
        onMessage(t("error.generic"), true);
      } finally {
        setBusy(false);
      }
    };
    return (
      <View style={styles.actions}>
        <Button label={t("sticker.addWhatsApp")} icon="add-circle-outline" disabled={busy} onPress={add} />
      </View>
    );
  }

  if (target === "telegram") {
    // Telegram's import takes pictures; its video stickers go through the @Stickers bot (see the note above).
    const pictures = outputs.filter((output) => output.sticker?.target === "telegram" && !output.sticker.animated);
    if (!pictures.length) return null;
    if (!apps.telegram) return <Notice>{t("sticker.telegramMissing")}</Notice>;
    const send = async () => {
      setBusy(true);
      try {
        const opened = await stickerSendToTelegram(
          pictures.map((output) => output.path),
          pictures.map(() => emojis[0]),
        );
        if (!opened) onMessage(t("sticker.telegramMissing"), true);
      } catch {
        onMessage(t("error.generic"), true);
      } finally {
        setBusy(false);
      }
    };
    return (
      <View style={styles.actions}>
        <Button label={t("sticker.addTelegram")} icon="paper-plane-outline" disabled={busy} onPress={send} />
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  actions: { gap: space.md },
});
