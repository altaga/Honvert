import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Image, Modal, PixelRatio, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { colors, radius, space, type } from "../core/theme";
import { prefs } from "../core/prefs";
import { fileUri } from "../engine/jobs";
import { useT } from "../i18n";

const tap = () => {
  if (prefs.haptics) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
};

const RISE = { duration: 380, easing: Easing.out(Easing.cubic) };
const RISE_STEP_MS = 60;
const SPRING = { damping: 18, stiffness: 420, mass: 0.6 };

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function iconFor(mime = "") {
  if (mime.startsWith("image/")) return "image-outline";
  if (mime.startsWith("video/")) return "videocam-outline";
  if (mime.startsWith("audio/")) return "musical-notes-outline";
  if (mime === "application/pdf") return "document-text-outline";
  return "document-outline";
}

// Entrance: content rises 10px and fades in, staggered by index. Skipped when reduce-motion is on.
// It animates opacity and a transform only. Reanimated's layout "entering" animations can keep a view at the
// position it had when the animation started, so a section above that grew (a format list wrapping onto a
// second line on a narrow phone) left the next section drawn on top of it.
export function Reveal({ index = 0, style, children }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) return;
    progress.value = withDelay(Math.min(index, 11) * RISE_STEP_MS, withTiming(1, RISE));
  }, [index, progress, reduced]);
  const rise = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 10 }],
  }));
  return <Animated.View style={[style, rise]}>{children}</Animated.View>;
}

// A press target with a spring scale. The outer view takes layout styles; the inner Pressable handles touches.
// `dimDisabled` fades a disabled control; controls with their own disabled look turn it off.
export function Tappable({ onPress, disabled, dimDisabled = true, label, role = "button", state, style, innerStyle, pressedStyle, children }) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={[animated, style]}>
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={label}
        accessibilityState={state}
        disabled={disabled}
        onPressIn={() => {
          // Reanimated shared values are written in event handlers by design.
          // eslint-disable-next-line react-hooks/immutability
          if (!disabled) scale.value = withSpring(0.97, SPRING);
        }}
        onPressOut={() => {
          // eslint-disable-next-line react-hooks/immutability
          scale.value = withSpring(1, SPRING);
        }}
        onPress={() => {
          tap();
          onPress?.();
        }}
        style={({ pressed }) => [innerStyle, pressed && !disabled && pressedStyle, disabled && dimDisabled && { opacity: 0.35 }]}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

export function Mono({ children, color, style, ...rest }) {
  const { noCase } = useT();
  return (
    <Text style={[type.mono, color && { color }, noCase && styles.noCase, style]} {...rest}>
      {children}
    </Text>
  );
}

export function Hairline({ strong, style }) {
  return <View style={[styles.hairline, { backgroundColor: strong ? colors.lineStrong : colors.line }, style]} />;
}

// index is only passed where the sections are real steps (conversion), never for menus.
export function SectionHeader({ index, title, trailing }) {
  return (
    <View style={styles.sectionHeader}>
      {index ? <Mono color={colors.accent}>{index}</Mono> : null}
      <Mono color={colors.text} style={styles.flex} accessibilityRole="header">
        {title}
      </Mono>
      {trailing}
    </View>
  );
}

export function Button({ label, onPress, variant = "primary", icon, disabled, style }) {
  const { noCase } = useT();
  const primary = variant === "primary";
  // A disabled primary button turns neutral with readable text, instead of a faded blue nobody can read.
  const off = primary && disabled;
  const ink = off ? colors.muted : primary ? colors.accentInk : colors.text;

  return (
    <Tappable
      label={label}
      onPress={onPress}
      disabled={disabled}
      dimDisabled={!primary}
      state={{ disabled: !!disabled }}
      style={style}
      innerStyle={[styles.button, off ? styles.buttonOff : primary ? { backgroundColor: colors.accent } : styles.buttonGhost]}
      pressedStyle={{ opacity: 0.9 }}
    >
      {icon ? <Ionicons name={icon} size={18} color={ink} /> : null}
      <Text style={[styles.buttonLabel, noCase && styles.buttonLabelNoCase, { color: ink }]} numberOfLines={1}>
        {label}
      </Text>
    </Tappable>
  );
}

// A setting's label with an optional "i" button. Tapping it shows, under the label, what the setting does.
export function FieldLabel({ label, info }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!info) return <Mono>{label}</Mono>;
  const close = () => setOpen(false);
  return (
    <View style={styles.fieldLabelRow}>
      <Mono>{label}</Mono>
      <Tappable
        label={`${t("info.about")} ${label}`}
        state={{ expanded: open }}
        onPress={() => setOpen(true)}
        innerStyle={styles.infoButton}
        pressedStyle={{ opacity: 0.6 }}
      >
        <Ionicons name="information-circle-outline" size={20} color={colors.accent} />
      </Tappable>
      {/* The explanation floats over the screen; any tap, or Back, closes it. */}
      <Modal visible={open} transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
        <Pressable style={styles.infoScrim} onPress={close} accessibilityRole="button" accessibilityLabel={t("info.close")}>
          <View style={styles.infoCard}>
            <Mono color={colors.accent}>{label}</Mono>
            <Text style={styles.infoText}>{info}</Text>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

export function OptionGroup({ label, info, choices, value, onChange }) {
  const { t } = useT();
  return (
    <View style={styles.group}>
      <FieldLabel label={label} info={info} />
      <View style={styles.optionRow}>
        {choices.map((choice) => {
          const selected = choice.value === value;
          const text = choice.labelKey ? t(choice.labelKey) : choice.label;
          return (
            <Tappable
              key={String(choice.value)}
              label={text}
              role="radio"
              state={{ selected }}
              onPress={() => {
                if (!selected && prefs.haptics) Haptics.selectionAsync();
                onChange(choice.value);
              }}
              innerStyle={[styles.option, selected && styles.optionSelected]}
              pressedStyle={!selected ? { borderColor: colors.accent } : undefined}
            >
              <Text style={[styles.optionLabel, { color: selected ? colors.accentInk : colors.text }]}>{text}</Text>
            </Tappable>
          );
        })}
      </View>
    </View>
  );
}

// One labeled text field. `secure` hides the text (passwords).
export function TextField({ label, info, value, onChange, hint, secure, keyboard }) {
  return (
    <View style={styles.group}>
      <FieldLabel label={label} info={info} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={hint}
        placeholderTextColor={colors.muted}
        secureTextEntry={secure}
        keyboardType={keyboard ?? "default"}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.field}
        accessibilityLabel={label}
      />
    </View>
  );
}

// Start and end times typed as m:ss. Empty start means the beginning; empty end means the end of the file.
export function TimeRange({ label, info, startLabel, endLabel, startMs, endMs, parse, format, onChange }) {
  const [start, setStart] = useState(startMs ? format(startMs) : "");
  const [end, setEnd] = useState(endMs ? format(endMs) : "");
  return (
    <View style={styles.group}>
      <FieldLabel label={label} info={info} />
      <View style={styles.timeRow}>
        <TextInput
          value={start}
          onChangeText={(text) => {
            setStart(text);
            onChange(parse(text), parse(end));
          }}
          placeholder={startLabel}
          placeholderTextColor={colors.muted}
          keyboardType="numbers-and-punctuation"
          style={[styles.field, styles.flex]}
          accessibilityLabel={startLabel}
        />
        <Mono>→</Mono>
        <TextInput
          value={end}
          onChangeText={(text) => {
            setEnd(text);
            onChange(parse(start), parse(text));
          }}
          placeholder={endLabel}
          placeholderTextColor={colors.muted}
          keyboardType="numbers-and-punctuation"
          style={[styles.field, styles.flex]}
          accessibilityLabel={endLabel}
        />
      </View>
    </View>
  );
}

export function DisclosureRow({ label, count, open, onToggle }) {
  return (
    <Tappable label={label} state={{ expanded: open }} onPress={onToggle} innerStyle={styles.disclosure} pressedStyle={{ backgroundColor: colors.surface }}>
      <Mono color={colors.text} style={styles.flex}>
        {label}
      </Mono>
      {count ? <Mono color={colors.accent}>{count}</Mono> : null}
      <Ionicons name={open ? "remove" : "add"} size={20} color={colors.accent} />
    </Tappable>
  );
}

const THUMB_SIZE = 44;

function Thumbnail({ file }) {
  if (!file?.mime?.startsWith("image/")) {
    return (
      <View style={styles.fileIcon}>
        <Ionicons name={iconFor(file?.mime)} size={22} color={colors.accent} />
      </View>
    );
  }
  // Decode at the size it is drawn, not at full resolution: a full-size camera photo can take tens of MB of memory.
  const pixels = Math.round(PixelRatio.getPixelSizeForLayoutSize(THUMB_SIZE));
  return <Image source={{ uri: fileUri(file.path), width: pixels, height: pixels }} style={styles.thumb} accessibilityIgnoresInvertColors />;
}

// Empty state is a dashed drop zone; filled state is a compact file card with a real preview when possible.
export function FileDrop({ files, hint, meta, multiple, disabled, onPress }) {
  const { t } = useT();

  if (files.length === 0) {
    return (
      <Tappable
        label={multiple ? t("file.chooseMany") : t("file.choose")}
        disabled={disabled}
        onPress={onPress}
        innerStyle={styles.drop}
        pressedStyle={{ backgroundColor: colors.surface }}
      >
        <View style={styles.dropBadge}>
          <Ionicons name="add" size={26} color={colors.accentInk} />
        </View>
        <Text style={type.heading}>{multiple ? t("file.chooseMany") : t("file.choose")}</Text>
        <Mono>{keepSeparators(hint)}</Mono>
      </Tappable>
    );
  }

  const first = files[0];
  const countLabel = files.length === 1 ? t("file.count.one") : t("file.count", { count: files.length });
  const title = multiple ? countLabel : first.name;
  const subtitle = multiple
    ? files
        .slice(0, 2)
        .map((file) => file.name)
        .join(" · ")
    : [formatBytes(first.size), meta].filter(Boolean).join(" · ");

  return (
    <Tappable
      label={t("file.change")}
      disabled={disabled}
      onPress={onPress}
      innerStyle={styles.fileCard}
      pressedStyle={{ backgroundColor: colors.surfaceHigh }}
    >
      <Thumbnail file={first} />
      <View style={[styles.flex, styles.fileText]}>
        <Text style={type.bodyStrong} numberOfLines={1}>
          {title}
        </Text>
        <Mono numberOfLines={1}>{subtitle}</Mono>
      </View>
      <Mono color={colors.accent}>{t("file.change")}</Mono>
    </Tappable>
  );
}

// Driven by a shared value on the UI thread: no React state, no JS-side animation frames.
export function ProgressBar({ fraction }) {
  const value = useSharedValue(0);

  useEffect(() => {
    value.value = withTiming(Math.max(0, Math.min(1, fraction)), { duration: 260, easing: Easing.out(Easing.cubic) });
  }, [fraction, value]);

  const fill = useAnimatedStyle(() => ({ width: `${value.value * 100}%` }));

  return (
    <View style={styles.track}>
      <Animated.View style={[styles.fill, fill]} />
    </View>
  );
}

export function Stat({ label, value, tone }) {
  return (
    <View style={styles.stat}>
      <Mono>{label}</Mono>
      <Text style={[type.stat, tone && { color: tone }]}>{value}</Text>
    </View>
  );
}

export function Notice({ tone = "info", children }) {
  const bar = tone === "danger" ? colors.danger : tone === "success" ? colors.success : colors.accent;
  return (
    <View style={styles.notice}>
      <View style={[styles.noticeBar, { backgroundColor: bar }]} />
      <Text style={[type.small, styles.flex, { color: colors.text }]}>{children}</Text>
    </View>
  );
}

// "JPG · PNG · WEBP" with each dot glued to the word before it, so a wrapped line never starts with a dot.
export const keepSeparators = (text = "") => text.replace(/ · /g, " · ");

export function CategoryRow({ icon, title, subtitle, formats, onPress }) {
  return (
    <Tappable label={title} onPress={onPress} innerStyle={styles.categoryRow} pressedStyle={{ backgroundColor: colors.surface }}>
      <View style={styles.categoryIcon}>
        <Ionicons name={icon} size={22} color={colors.accent} />
      </View>
      <View style={[styles.flex, styles.categoryText]}>
        <Text style={type.title}>{title}</Text>
        <Text style={type.small} numberOfLines={2}>
          {subtitle}
        </Text>
        <Mono>{keepSeparators(formats)}</Mono>
      </View>
      <Ionicons name="arrow-forward" size={22} color={colors.accent} />
    </Tappable>
  );
}

// A finished file: tapping the row (or its open icon) opens it in a viewer app. The other icons save a copy
// into a folder the user picks, or share it.
export function OutputRow({ name, mime, path, size, onPress, onShare, onDownload, label }) {
  const { t } = useT();
  const ext = name.split(".").pop()?.toUpperCase();
  return (
    <Tappable label={label} onPress={onPress} innerStyle={styles.outputRow} pressedStyle={{ backgroundColor: colors.surface }}>
      <Thumbnail file={{ mime, path }} />
      <View style={[styles.flex, styles.fileText]}>
        <Text style={type.bodyStrong} numberOfLines={1}>
          {name}
        </Text>
        <Mono>{`${ext} · ${formatBytes(size)}`}</Mono>
      </View>
      <Tappable label={`${t("action.open")}: ${name}`} onPress={onPress} innerStyle={styles.rowAction}>
        <Ionicons name="open-outline" size={22} color={colors.accent} />
      </Tappable>
      {onDownload ? (
        <Tappable label={`${t("action.download")}: ${name}`} onPress={onDownload} innerStyle={styles.rowAction}>
          <Ionicons name="download-outline" size={22} color={colors.accent} />
        </Tappable>
      ) : null}
      <Tappable label={`${t("action.share")}: ${name}`} onPress={onShare} innerStyle={styles.rowAction}>
        <Ionicons name="share-social-outline" size={22} color={colors.accent} />
      </Tappable>
    </Tappable>
  );
}

// Android's minimum touch target, and the padding that brings a 20 dp icon up to it.
const MIN_TOUCH = 48;
const TOUCH_PAD = (MIN_TOUCH - 20) / 2;

const styles = StyleSheet.create({
  fieldLabelRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  // 48 dp touch target (Android's minimum) around a 20 dp icon, without pushing the label away.
  infoButton: { padding: TOUCH_PAD, margin: -TOUCH_PAD },
  infoText: { ...type.body, color: colors.text },
  infoScrim: { flex: 1, backgroundColor: colors.scrim, justifyContent: "center", padding: space.xl },
  infoCard: {
    gap: space.md,
    padding: space.xl,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  flex: { flex: 1 },
  rowAction: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: "center", justifyContent: "center" },
  noCase: { letterSpacing: 0, textTransform: "none", fontSize: 16 },
  hairline: { height: StyleSheet.hairlineWidth },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingBottom: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    minHeight: 56,
    paddingHorizontal: space.xl,
    borderRadius: radius,
  },
  buttonGhost: { borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: "transparent" },
  buttonOff: { borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surfaceHigh },
  buttonLabel: {
    fontFamily: type.heading.fontFamily,
    fontWeight: "700",
    fontSize: 19,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  buttonLabelNoCase: { letterSpacing: 0, textTransform: "none", fontSize: 19 },
  group: { gap: space.sm },
  optionRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  option: {
    minHeight: MIN_TOUCH,
    minWidth: 52,
    paddingHorizontal: space.lg,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  optionSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  optionLabel: { fontFamily: type.body.fontFamily, fontWeight: "600", fontSize: 16 },
  field: {
    ...type.body,
    color: colors.text,
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
    paddingHorizontal: space.lg,
  },
  timeRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  disclosure: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  drop: {
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.xxl,
    paddingHorizontal: space.lg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  dropBadge: {
    width: 52,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
    borderRadius: radius,
    marginBottom: space.xs,
  },
  fileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
    backgroundColor: colors.surface,
  },
  fileIcon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceHigh,
  },
  fileText: { gap: space.xxs },
  track: { height: 6, backgroundColor: colors.line, borderRadius: 1, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: colors.accent },
  stat: { gap: space.xs },
  notice: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: space.md,
    backgroundColor: colors.surface,
    paddingRight: space.md,
    paddingVertical: space.md,
  },
  noticeBar: { width: 3 },
  categoryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.xl,
    paddingHorizontal: space.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  categoryIcon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius,
  },
  categoryText: { gap: space.xs },
  outputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
});
