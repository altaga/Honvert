import { Ionicons } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import { Redirect, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Button,
  DisclosureRow,
  FileDrop,
  Hairline,
  Mono,
  Notice,
  OptionGroup,
  OutputRow,
  ProgressBar,
  Reveal,
  SectionHeader,
  Stat,
  TextField,
  TimeRange,
  formatBytes,
} from "../../components/ui";
import { prefs } from "../../core/prefs";
import { colors, radius, space, type } from "../../core/theme";
import { CropBox } from "../../components/CropBox";
import { StickerActions } from "../../components/StickerActions";
import { initialRect, normalizedAspect } from "../../engine/crop";
import { cancelControl, fileUri, newControl, runConversion, toPath } from "../../engine/jobs";
import { EngineError, JobCancelled } from "../../engine/errors";
import { fileNameFor, withoutExtension } from "../../engine/names";
import { requestNotificationPermission } from "../../engine/background";
import { setEngineLabels } from "../../engine/labels";
import { openFile, saveToDevice, saveToFolder, videoFrame } from "../../../modules/honvert-engine";
import { BITRATE_AUDIO, estimateBytes, probeFile } from "../../engine/media";
import { CATEGORIES, PDF_MODES, formatTime, parseTime } from "../../engine/options";
import { pick, takeRestoredPick } from "../../engine/picker";
import { startEdit, takeEdit } from "../../engine/editor";
import { clearPackTarget, packTarget } from "../../engine/packTarget";
import { useOpen } from "../../core/navigation";
import { parseEmojis } from "../../engine/sticker";
import { useT } from "../../i18n";

const CROPPABLE = new Set(["image", "gif", "video", "sticker"]);
// Audio bitrate each video container is encoded with (see buildVideoArgs), for the size estimate.
const VIDEO_AUDIO_KBPS = { webm: 96, avi: 192 };

export default function ConvertRoute() {
  const { kind } = useLocalSearchParams();
  const category = CATEGORIES[kind];
  if (!category) return <Redirect href="/" />;
  return <Converter key={kind} kind={kind} category={category} />;
}

// "1280×720 · 12.4 s · VIDEO + AUDIO". Still images are reported as video streams by ffprobe,
// so for the image category only the dimensions are shown.
function describeMedia(info, kind, t) {
  if (!info) return "";
  const parts = [];
  if (info.width) parts.push(`${info.width}×${info.height}`);
  if (kind === "image") return parts.join(" · ");
  if (info.durationMs) parts.push(`${(info.durationMs / 1000).toFixed(1)} ${t("media.seconds")}`);
  if (info.hasVideo && info.hasAudio) parts.push(t("media.videoAudio"));
  else if (info.hasVideo) parts.push(t("media.video"));
  else if (info.hasAudio) parts.push(t("media.audio"));
  return parts.join(" · ");
}

function Converter({ kind, category }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const advancedKeys = category.advanced ?? [];

  // Files picked just before Android restarted the app come back here (see engine/picker.js).
  const [restored] = useState(() => takeRestoredPick(kind));
  // Opened from "My sticker packs" to add stickers to a pack or replace one (see engine/packTarget.js).
  const [packGoal, setPackGoal] = useState(() => (kind === "sticker" ? packTarget() : null));
  const appliedGoal = useRef(packGoal);
  const openScreen = useOpen();
  const openPacks = () => openScreen("packs", "/packs");
  const [options, setOptions] = useState(() => {
    if (restored?.tag.mode && category.modes?.[restored.tag.mode]) return { ...category.defaults, mode: restored.tag.mode };
    // A sticker from a pack already has its outline; another one would double it.
    if (packGoal?.input) return { ...category.defaults, outline: 0 };
    return category.defaults;
  });
  const [files, setFiles] = useState(() => {
    if (restored && restored.tag.slot !== "reference") return restored.files;
    return packGoal?.input ? [packGoal.input] : [];
  });
  const [info, setInfo] = useState(null);
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState(() => (restored?.failed ? t("pick.failed") : ""));
  const [control, setControl] = useState(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [reference, setReference] = useState(() => (restored?.tag.slot === "reference" ? restored.files[0] : null));
  const [saving, setSaving] = useState(null);
  // When a conversion ends, the result (or the error) is below the settings, often off screen. The screen
  // scrolls down to it once everything about it is on screen, including the auto-save notice.
  const scrollRef = useRef(null);
  const outcomeY = useRef(0);
  function revealOutcome() {
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, outcomeY.current - space.lg), animated: true }), 150);
  }

  const pdfMode = kind === "pdf" ? PDF_MODES[options.mode] : null;
  const sticker = kind === "sticker";
  const picker = pdfMode ? { types: pdfMode.picker, multiple: pdfMode.multiple } : category.picker;
  const acceptKey = pdfMode ? pdfMode.acceptKey : category.acceptKey;
  const visible = category.controls.filter((control) => !control.visible || control.visible(options));
  const primary = visible.filter((control) => !advancedKeys.includes(control.key));
  const advanced = visible.filter((control) => advancedKeys.includes(control.key));
  const busy = status === "running";

  const inputBytes = files.reduce((sum, file) => sum + (file.size || 0), 0);
  const outputBytes = result ? result.outputs.reduce((sum, output) => sum + (output.size || 0), 0) : 0;
  const savings = inputBytes && outputBytes ? Math.round((1 - outputBytes / inputBytes) * 100) : null;

  // Human summary of the current settings, shown in the bottom bar.
  const summary = [
    pdfMode ? t(pdfMode.labelKey) : null,
    ...primary
      .filter((control) => control.key !== "mode")
      .map((control) => {
        const choice = control.choices?.find((item) => item.value === options[control.key]);
        return choice ? (choice.labelKey ? t(choice.labelKey) : choice.label) : null;
      }),
  ]
    .filter(Boolean)
    .join(" · ");

  // Read media details for single-file categories. The result is tagged with its file, so an old
  // result never shows up for a new file and the effect does not have to clear state up front.
  useEffect(() => {
    let active = true;
    if (kind === "pdf" || files.length !== 1) return;
    const path = files[0].path;
    probeFile(path)
      .then((data) => active && setInfo({ path, data }))
      .catch(() => active && setInfo(null));
    return () => {
      active = false;
    };
  }, [files, kind]);
  const mediaInfo = files.length === 1 && info?.path === files[0].path ? info.data : null;

  // Picture under the crop box: the file itself for images and GIFs, the first frame for videos. The frame
  // is tagged with its source, so a frame from an earlier file never shows.
  const [frame, setFrame] = useState(null);
  const croppable = CROPPABLE.has(kind) && files.length === 1;
  useEffect(() => {
    let active = true;
    if (!croppable || kind !== "video") return;
    const source = files[0].path;
    const folder = `${toPath(FileSystem.cacheDirectory)}honvert-preview/`;
    FileSystem.deleteAsync(fileUri(folder), { idempotent: true })
      .then(() => FileSystem.makeDirectoryAsync(fileUri(folder), { intermediates: true }))
      .then(() => videoFrame(source, `${folder}frame-${Date.now()}.jpg`, 720))
      .then((path) => active && setFrame({ source, path }))
      .catch(() => active && setFrame(null));
    return () => {
      active = false;
    };
  }, [croppable, files, kind]);
  const previewPath = !croppable
    ? null
    : kind !== "video"
      ? files[0].path
      : frame?.source === files[0].path
        ? frame.path
        : null;
  const cropAspect = mediaInfo ? normalizedAspect(options.ratio, mediaInfo.width, mediaInfo.height) : null;
  const showCrop = Boolean(previewPath) && options.ratio !== "original" && mediaInfo?.width > 0;

  // Size estimate for bitrate-based outputs. Images and lossless audio have no reliable estimate.
  const estimate = mediaInfo
    ? estimateBytes({
        durationMs: mediaInfo.durationMs,
        videoKbps: kind === "video" ? options.bitrate : 0,
        audioKbps:
          kind === "audio"
            ? BITRATE_AUDIO.has(options.format) ? options.bitrate : 0
            : kind === "video" && options.keepAudio && mediaInfo.hasAudio ? VIDEO_AUDIO_KBPS[options.format] ?? 128 : 0,
        speed: options.speed,
        startMs: options.startMs,
        endMs: options.endMs,
      })
    : 0;

  function resetResult() {
    setResult(null);
    setMessage("");
    setStatus("idle");
    setSaving(null);
  }

  // Back from the sticker editor: the edited picture takes the picked file's place.
  useFocusEffect(
    useCallback(() => {
      // "My sticker packs" may have sent this screen a new errand (add to a pack, replace a sticker) or ended
      // one; a sticker to replace comes in as the file to start from.
      if (kind === "sticker") {
        const goal = packTarget();
        setPackGoal(goal);
        if (goal && goal !== appliedGoal.current && goal.input) {
          setFiles([goal.input]);
          setOptions((previous) => ({ ...previous, outline: 0, cropRect: null }));
          setResult(null);
          setMessage("");
          setStatus("idle");
        }
        appliedGoal.current = goal;
      }
      const edited = takeEdit();
      if (!edited) return;
      setFiles([edited]);
      setOptions((previous) => ({ ...previous, cropRect: null }));
      setResult(null);
      setMessage("");
      setStatus("idle");
      setSaving(null);
    }, []),
  );
  // One still picture can be touched up in the sticker editor before it becomes a sticker.
  const editable =
    sticker && options.target !== "sound" && files.length === 1 && /^image\//.test(files[0].mime) && files[0].mime !== "image/gif";

  function buzz(type) {
    if (prefs.haptics) Haptics.notificationAsync(type);
  }

  function setOption(key, value) {
    // A new ratio starts from its largest centered box; the user drags it from there.
    if (key === "ratio") {
      const rect = value !== "original" && mediaInfo?.width ? initialRect(value, mediaInfo.width, mediaInfo.height) : null;
      setOptions((previous) => ({ ...previous, ratio: value, cropRect: rect }));
      return;
    }
    setOptions((previous) => ({ ...previous, [key]: value }));
    if (key === "mode") {
      setFiles([]);
      resetResult();
    }
  }

  async function pickFiles() {
    const picked = await pick(picker.types, picker.multiple, { kind, mode: options.mode, slot: "files" }).catch(() => null);
    if (!picked) {
      setMessage(t("pick.failed"));
      setStatus("error");
      return;
    }
    if (picked.canceled) {
      if (picked.failed) {
        setMessage(t("pick.failed"));
        setStatus("error");
      }
      return;
    }
    setFiles(picked.files);
    setOptions((previous) => ({ ...previous, cropRect: null }));
    resetResult();
    if (picked.failed) setMessage(t("pick.failed"));
  }

  // A second, optional file: the repair tool's reference video (a healthy clip from the same camera), or the
  // sound for a sound sticker.
  const second =
    kind === "repair"
      ? { types: ["video/*"], titleKey: "repair.referenceTitle", hintKey: "repair.referenceHint" }
      : kind === "sticker" && options.target === "sound"
        ? { types: ["audio/*", "video/*"], titleKey: "sticker.soundTitle", hintKey: "sticker.soundHint" }
        : null;

  async function pickReference() {
    if (!second) return;
    const picked = await pick(second.types, false, { kind, mode: options.mode, slot: "reference" }).catch(() => null);
    if (!picked || picked.canceled) return;
    setReference(picked.files[0]);
  }

  function startOver() {
    setFiles([]);
    setProgress(0);
    resetResult();
  }

  async function convert() {
    if (!files.length) return;
    // Ask once for notifications, then give the service the strings in the current language.
    await requestNotificationPermission();
    setEngineLabels({ title: "Honvert", processing: t("file.processing"), cancel: t("action.cancel"), done: t("bg.done") });
    const job = newControl();
    resetResult();
    setControl(job);
    setProgress(0);
    setStatus("running");

    try {
      const runOptions = second ? { ...options, reference } : options;
      const output = await runConversion(kind, files, runOptions, { onProgress: setProgress, control: job });
      const outputs = await Promise.all(
        output.outputs.map(async (item) => {
          const stat = await FileSystem.getInfoAsync(fileUri(item.path));
          return { ...item, name: item.path.split("/").pop(), size: stat.exists ? stat.size : 0 };
        }),
      );
      setResult({ note: output.note, outputs });
      setStatus("done");
      if (prefs.autoSave) await autoSave(outputs);
      revealOutcome();
      buzz(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      if (error instanceof JobCancelled) {
        setStatus("idle");
        setMessage(t("error.cancelled"));
      } else {
        setStatus("error");
        setMessage(error instanceof EngineError ? t(error.key) : t("error.generic"));
        revealOutcome();
        if (__DEV__) console.warn("conversion failed", error?.key, error?.detail);
        buzz(Haptics.NotificationFeedbackType.Error);
      }
    } finally {
      setControl(null);
    }
  }

  async function share(output) {
    if (!(await Sharing.isAvailableAsync())) {
      setMessage(t("share.unavailable"));
      setStatus("error");
      return;
    }
    await Sharing.shareAsync(fileUri(output.path), { mimeType: output.mime, dialogTitle: t("action.share") });
  }

  // Saves every result where the phone's own apps find it: DCIM/Honvert/<tool> for pictures and videos,
  // Download/Honvert/<tool> for the rest. Android 9 and older can't do this without a storage permission: the Download icon is left.
  async function autoSave(outputs) {
    const folders = new Set();
    let failed = false;
    for (const output of outputs) {
      try {
        folders.add(await saveToDevice(output.path, output.name, output.mime ?? "", kind));
      } catch (error) {
        if (!String(error?.message).includes("unsupported")) failed = true;
      }
    }
    if (failed) setMessage(t("save.autoFailed"));
    else if (folders.size) setMessage(t("save.auto", { folder: [...folders].join(", ") }));
  }

  // Opens a result in a viewer app the phone already has (photos, video player, PDF viewer).
  async function open(output) {
    try {
      await openFile(output.path, output.mime ?? "");
    } catch {
      setMessage(t("open.noApp"));
      setStatus("error");
    }
  }

  // Saves a copy of one result into a folder the user picks, under the name the user typed.
  async function saveOutput(output) {
    const picked = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!picked.granted) return;
    try {
      await saveToFolder(output.path, picked.directoryUri, fileNameFor(saving?.name, output.name), output.mime);
      setSaving(null);
      setMessage(t("save.done"));
      buzz(Haptics.NotificationFeedbackType.Success);
    } catch {
      setMessage(t("save.failed"));
      setStatus("error");
      buzz(Haptics.NotificationFeedbackType.Error);
    }
  }

  const renderControl = (control) => {
    if (control.type === "time") {
      return (
        <TimeRange
          key={control.key}
          label={t(control.labelKey)}
          info={control.infoKey ? t(control.infoKey) : undefined}
          startLabel={t("trim.start")}
          endLabel={t("trim.end")}
          startMs={options.startMs}
          endMs={options.endMs}
          parse={parseTime}
          format={formatTime}
          onChange={(startMs, endMs) => setOptions((previous) => ({ ...previous, startMs, endMs }))}
        />
      );
    }
    if (control.type === "text") {
      return (
        <TextField
          key={control.key}
          label={t(control.labelKey)}
          info={control.infoKey ? t(control.infoKey) : undefined}
          hint={control.hintKey ? t(control.hintKey) : undefined}
          value={options[control.key]}
          secure={control.secure}
          keyboard={control.keyboard}
          onChange={(value) => setOption(control.key, value)}
        />
      );
    }
    return (
      <OptionGroup
        key={control.key}
        label={t(control.labelKey)}
        info={control.infoKey ? t(control.infoKey) : undefined}
        choices={control.choices}
        value={options[control.key]}
        onChange={(value) => setOption(control.key, value)}
      />
    );
  };

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("screen.back")} hitSlop={12} onPress={() => router.back()}>
            <Ionicons name="arrow-back" size={24} color={colors.text} />
          </Pressable>
          <Mono>Honvert</Mono>
          <View style={styles.headerSpacer} />
        </View>
        <Text style={type.title} accessibilityRole="header">{t(category.titleKey)}</Text>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.content, { paddingBottom: 170 + insets.bottom }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* 01 → 02 → 03 is a real sequence, so these steps are numbered and enter in order. */}
        <Reveal index={0} style={styles.section}>
          <SectionHeader
            index="01"
            title={t("section.file")}
            trailing={files.length ? <Mono color={colors.success}>● {t("file.ready")}</Mono> : null}
          />
          {packGoal ? (
            <Notice>
              {packGoal.kind === "replace"
                ? t("packs.replacing", { index: packGoal.index + 1, name: packGoal.pack.name })
                : t("packs.adding", { name: packGoal.pack.name })}
            </Notice>
          ) : null}
          <FileDrop
            files={files}
            hint={t(acceptKey)}
            meta={describeMedia(mediaInfo, kind, t)}
            multiple={picker.multiple}
            disabled={busy}
            onPress={pickFiles}
          />
          {editable ? (
            <Button
              variant="ghost"
              label={t("editor.open")}
              icon="brush-outline"
              disabled={busy}
              onPress={() => {
                startEdit(files[0]);
                router.push("/sticker-editor");
              }}
            />
          ) : null}
          {sticker ? (
            <Button variant="ghost" label={t("packs.title")} icon="albums-outline" onPress={openPacks} />
          ) : null}
        </Reveal>

        {second && (
          <Reveal index={1} style={styles.section}>
            <SectionHeader index="02" title={t(second.titleKey)} />
            <FileDrop
              files={reference ? [reference] : []}
              hint={t(second.hintKey)}
              multiple={false}
              disabled={busy}
              onPress={pickReference}
            />
          </Reveal>
        )}

        {primary.length > 0 && (
          <Reveal index={1} style={styles.section}>
            <SectionHeader index="02" title={t("section.settings")} />
            {primary.map(renderControl)}
            {advanced.length > 0 && (
              <View style={styles.advanced}>
                <DisclosureRow
                  label={t("settings.advanced")}
                  count={String(advanced.length)}
                  open={showAdvanced}
                  onToggle={() => setShowAdvanced((open) => !open)}
                />
                {showAdvanced && advanced.map(renderControl)}
              </View>
            )}
            {showCrop && (
              <View style={styles.crop}>
                <Mono>{t("crop.hint")}</Mono>
                <CropBox
                  path={previewPath}
                  pictureWidth={mediaInfo.width}
                  pictureHeight={mediaInfo.height}
                  rect={options.cropRect ?? initialRect(options.ratio, mediaInfo.width, mediaInfo.height)}
                  aspect={cropAspect}
                  label={t("opt.crop")}
                  onChange={(cropRect) => setOptions((previous) => ({ ...previous, cropRect }))}
                />
              </View>
            )}
            {estimate > 0 && <Mono>{t("estimate.size", { size: formatBytes(estimate) })}</Mono>}
          </Reveal>
        )}

        {message || result ? (
          <View
            style={styles.outcome}
            onLayout={(event) => {
              outcomeY.current = event.nativeEvent.layout.y;
            }}
          >
            {/* Errors and other notes sit above the result; a finished job's notice (auto-save) sits inside it. */}
            {message && !result ? <Notice tone={status === "error" ? "danger" : "info"}>{message}</Notice> : null}

            {result && (
              <Reveal index={0} style={styles.section}>
                <SectionHeader
                  index="03"
                  title={t("section.result")}
                  trailing={<Mono color={colors.success}>● {t("file.done")}</Mono>}
                />
                {/* A sticker is sized to fit its app, not to save space, so the size comparison is left out. */}
                {!sticker ? (
                  <View style={styles.statsRow}>
                    <Stat label={t("result.original")} value={formatBytes(inputBytes)} />
                    <Stat label={t("output.label")} value={formatBytes(outputBytes)} />
                    {savings !== null && (
                      <Stat
                        label={savings >= 0 ? t("result.saved") : t("result.increase")}
                        value={`${Math.abs(savings)}%`}
                        tone={savings >= 0 ? colors.success : colors.text}
                      />
                    )}
                  </View>
                ) : null}
                {savings !== null && savings < 0 && !sticker ? <Notice>{t("result.grewNote")}</Notice> : null}
                {message ? <Notice tone={status === "error" ? "danger" : "success"}>{message}</Notice> : null}
                {result.note ? <Notice>{t(result.note)}</Notice> : null}
                {kind === "sticker" ? (
                  <StickerActions
                    goal={packGoal}
                    onGoalDone={(replaced) => {
                      clearPackTarget();
                      setPackGoal(null);
                      appliedGoal.current = null;
                      if (replaced) openPacks();
                    }}
                    onOpenPacks={openPacks}
                    outputs={result.outputs}
                    target={options.target}
                    emojis={parseEmojis(options.emoji)}
                    packName={options.packName}
                    onMessage={(text, failed) => {
                      setMessage(text);
                      setStatus(failed ? "error" : "done");
                    }}
                  />
                ) : null}
                <View>
                  {result.outputs.map((output) => (
                    <View key={output.path}>
                      <OutputRow
                        name={output.name}
                        mime={output.mime}
                        path={output.path}
                        size={output.size}
                        label={`${t("action.open")}: ${output.name}`}
                        onPress={() => open(output)}
                        onShare={() => share(output)}
                        onDownload={() => setSaving({ path: output.path, name: withoutExtension(output.name) })}
                      />
                      {saving?.path === output.path ? (
                        <View style={styles.saveEditor}>
                          <Mono>{t("save.nameLabel")}</Mono>
                          <TextInput
                            value={saving.name}
                            onChangeText={(name) => setSaving({ path: output.path, name })}
                            style={styles.nameInput}
                            autoCapitalize="none"
                            autoCorrect={false}
                            accessibilityLabel={t("save.nameLabel")}
                          />
                          <Button label={t("save.choose")} icon="folder-open-outline" onPress={() => saveOutput(output)} />
                          <Button variant="ghost" label={t("action.cancel")} onPress={() => setSaving(null)} />
                        </View>
                      ) : null}
                    </View>
                  ))}
                  <Hairline />
                </View>
              </Reveal>
            )}
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]}>
        {busy ? (
          <View style={styles.bottomStack}>
            <View style={styles.progressHead}>
              <Mono color={colors.text}>{t("file.processing")}</Mono>
              <Mono color={colors.accent}>{Math.round(progress * 100)}%</Mono>
            </View>
            <ProgressBar fraction={progress} />
            <Button variant="ghost" label={t("action.cancel")} icon="close" onPress={() => control && cancelControl(control)} />
          </View>
        ) : (
          <View style={styles.bottomStack}>
            <Mono numberOfLines={1}>{summary ? `${t("output.label")} · ${summary}` : t("output.empty")}</Mono>
            <View style={styles.bottomRow}>
              {result ? (
                <Button variant="ghost" label={t("action.new")} onPress={startOver} style={styles.secondaryAction} />
              ) : null}
              <Button
                label={t("action.convert")}
                icon="arrow-forward"
                disabled={!files.length}
                onPress={convert}
                style={styles.primaryAction}
              />
            </View>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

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
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerSpacer: { width: 24 },
  content: { padding: space.xl, gap: space.xxl },
  section: { gap: space.lg },
  advanced: { gap: space.md },
  crop: { gap: space.sm },
  outcome: { gap: space.xxl },
  statsRow: { flexDirection: "row", flexWrap: "wrap", gap: space.xl },
  bottom: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.lineStrong,
  },
  bottomStack: { gap: space.md },
  bottomRow: { flexDirection: "row", gap: space.md },
  primaryAction: { flex: 1 },
  secondaryAction: { flex: 0.45 },
  saveEditor: { gap: space.md, paddingTop: space.md },
  nameInput: {
    ...type.body,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  progressHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
