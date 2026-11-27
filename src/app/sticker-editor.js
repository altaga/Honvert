import { Ionicons } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StickerEditorCanvas } from "../../modules/honvert-engine";
import { Button, Mono, Notice, OptionGroup } from "../components/ui";
import { colors, space, type } from "../core/theme";
import { editOutputPath, fileUri, prepareStickerEdit } from "../engine/jobs";
import { editTarget, editedName, finishEdit } from "../engine/editor";
import { useT } from "../i18n";

const TOOLS = [
  { value: "erase", labelKey: "editor.erase" },
  { value: "restore", labelKey: "editor.restore" },
  { value: "draw", labelKey: "editor.draw" },
];
const BRUSHES = [
  { value: 14, labelKey: "editor.small" },
  { value: 28, labelKey: "editor.medium" },
  { value: 52, labelKey: "editor.large" },
];
// The same colours as the outline and the text (sticker.js, StickerText.kt).
const INKS = [
  { value: "#FFFFFF", labelKey: "ch.white" },
  { value: "#000000", labelKey: "ch.black" },
  { value: "#FFD600", labelKey: "ch.yellow" },
  { value: "#FF69B4", labelKey: "ch.pink" },
];

// The sticker editor: rub out what should not be on the sticker, paint back what the background cut took,
// or draw on it. Opens with the plain background already cleared; Done hands the picture back to Stickers.
export default function StickerEditor() {
  const { t } = useT();
  const canvas = useRef(null);
  const [file] = useState(editTarget);
  const [pictures, setPictures] = useState(null);
  const [failed, setFailed] = useState(!file);
  const [tool, setTool] = useState("erase");
  const [brush, setBrush] = useState(28);
  const [ink, setInk] = useState(INKS[0].value);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [saving, setSaving] = useState(false);
  const [cutting, setCutting] = useState(false);
  const [noSubject, setNoSubject] = useState(false);

  useEffect(() => {
    if (!file) return;
    let active = true;
    prepareStickerEdit(file)
      .then((ready) => active && setPictures(ready))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [file]);

  // The bundled model finds the main subject; the result is one step that undo takes back.
  async function cutSubject() {
    setCutting(true);
    setNoSubject(false);
    try {
      setNoSubject(!(await canvas.current.cutSubject()));
    } catch {
      setNoSubject(true);
    }
    setCutting(false);
  }

  async function done() {
    setSaving(true);
    try {
      const path = await canvas.current.save(editOutputPath());
      const info = await FileSystem.getInfoAsync(fileUri(path));
      finishEdit({ name: editedName(file.name), path, mime: "image/png", size: info.exists ? info.size : 0 });
      router.back();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("screen.back")} hitSlop={12} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={[type.bodyStrong, styles.flex]} accessibilityRole="header" numberOfLines={1}>
          {t("editor.title")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("editor.undo")}
          accessibilityState={{ disabled: !history.canUndo }}
          disabled={!history.canUndo}
          hitSlop={8}
          style={styles.icon}
          onPress={() => canvas.current?.undo()}
        >
          <Ionicons name="arrow-undo" size={24} color={history.canUndo ? colors.text : colors.line} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("editor.redo")}
          accessibilityState={{ disabled: !history.canRedo }}
          disabled={!history.canRedo}
          hitSlop={8}
          style={styles.icon}
          onPress={() => canvas.current?.redo()}
        >
          <Ionicons name="arrow-redo" size={24} color={history.canRedo ? colors.text : colors.line} />
        </Pressable>
      </View>

      <View style={styles.stage}>
        {failed ? (
          <View style={styles.center}>
            <Notice tone="danger">{t("editor.failed")}</Notice>
          </View>
        ) : pictures ? (
          <StickerEditorCanvas
            ref={canvas}
            style={styles.flex}
            source={pictures.source}
            original={pictures.original}
            tool={tool}
            brush={brush}
            color={ink}
            onHistory={(event) => setHistory(event.nativeEvent)}
          />
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
          </View>
        )}
      </View>

      <View style={styles.tools}>
        {noSubject ? <Notice>{t("sticker.noSubject")}</Notice> : <Mono>{t("editor.hint")}</Mono>}
        <Button
          variant="ghost"
          label={t("editor.subject")}
          icon="person-outline"
          disabled={!pictures || failed || cutting || saving}
          onPress={cutSubject}
        />
        <OptionGroup label={t("editor.tool")} choices={TOOLS} value={tool} onChange={setTool} />
        <OptionGroup label={t("editor.brush")} choices={BRUSHES} value={brush} onChange={setBrush} />
        {tool === "draw" ? <OptionGroup label={t("opt.textColor")} choices={INKS} value={ink} onChange={setInk} /> : null}
        <Button label={t("editor.done")} icon="checkmark" disabled={!pictures || failed || saving} onPress={done} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  icon: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  flex: { flex: 1 },
  stage: { flex: 1, backgroundColor: colors.surface },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
  tools: {
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    paddingBottom: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
});
