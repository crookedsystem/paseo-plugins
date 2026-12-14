import { type PluginScreenProps, useSettings } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, findNodeHandle, Platform, Pressable, Text, View } from "react-native";
import { layoutSettings } from "../shared/layout-settings";

type Pane = "Files" | "Code" | "Review";
type Colors = PluginScreenProps["theme"]["colors"];

export type ReviewAction = {
  label: string;
  run(): void;
};

type ReviewLayoutProps = {
  theme: PluginScreenProps["theme"];
  hostCompact: boolean;
  title: string;
  subtitle: string;
  number?: string;
  primary?: ReviewAction & { disabled?: boolean };
  overflow: ReviewAction[];
  preferences: ReactNode;
  files: ReactNode;
  openCodeSignal?: number;
  openReviewSignal?: number;
  children: ReactNode;
  review: ReactNode;
};

export function ReviewLayout({
  theme, hostCompact, title, subtitle, number, primary, overflow, preferences, files, openCodeSignal, openReviewSignal, children, review,
}: ReviewLayoutProps) {
  const { colors } = theme;
  const settings = useSettings(layoutSettings);
  const [width, setWidth] = useState<number>();
  const [pane, setPane] = useState<Pane>("Code");
  const [openedReviewOnce, setOpenedReviewOnce] = useState(false);
  const [toolbar, setToolbar] = useState<"overflow" | "settings">();
  const codeTab = useRef<View>(null);
  useEffect(() => {
    if (openCodeSignal) setPane("Code");
  }, [openCodeSignal]);
  useEffect(() => {
    if (openReviewSignal) {
      setPane("Review");
      setOpenedReviewOnce(true);
    }
  }, [openReviewSignal]);
  const compact = hostCompact || (width !== undefined && width < 900);
  const showFiles = settings.status !== "ready" || settings.values.showFiles;
  const showReview = openedReviewOnce || settings.status !== "ready" || settings.values.showReview;

  function togglePanel(key: "showFiles" | "showReview") {
    if (key === "showReview" && openedReviewOnce) {
      setOpenedReviewOnce(false);
      if (settings.status === "ready" && !settings.values.showReview) return;
    }
    if (settings.status !== "ready" || settings.saving) return;
    void settings.save({ ...settings.values, [key]: !settings.values[key] }, settings.revision);
  }

  function selectCode() {
    setPane("Code");
    codeTab.current?.focus();
    if (Platform.OS !== "web") {
      const handle = findNodeHandle(codeTab.current);
      if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
    }
  }

  const toolbarButton = (label: string, icon: string, run: () => void, selected?: boolean) => (
    <ReviewButton {...{ label, icon, colors, selected }} run={run} iconOnly />
  );

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flex: 1, minWidth: 0, backgroundColor: colors.surface0 }}>
      <View style={{
        paddingHorizontal: compact ? 10 : 20, paddingVertical: 8, gap: 8,
        borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1,
        flexDirection: compact ? "column" : "row-reverse", alignItems: compact ? "stretch" : "center",
      }}>
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "flex-end" }}>
          {primary && <ReviewButton colors={colors} label={primary.label} run={primary.run} disabled={primary.disabled} primary />}
          {toolbarButton("More review actions", "Ellipsis", () => setToolbar(toolbar === "overflow" ? undefined : "overflow"), toolbar === "overflow")}
          {toolbarButton("Review settings", "SlidersHorizontal", () => setToolbar(toolbar === "settings" ? undefined : "settings"), toolbar === "settings")}
        </View>
        <View style={{ flex: compact ? undefined : 1, gap: 4, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: compact ? 18 : 24, fontWeight: "700" }}>
            {title}{number && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>  #{number}</Text>}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{subtitle}</Text>
        </View>
      </View>

      {toolbar && (
        <View style={{ padding: 8, flexDirection: "row", flexWrap: "wrap", gap: 8, borderBottomWidth: 1, borderColor: colors.border }}>
          {toolbar === "overflow" && overflow.map(({ label, run }) => (
            <ReviewButton key={label} colors={colors} label={label} run={() => { setToolbar(undefined); run(); }} />
          ))}
          {toolbar === "settings" && preferences}
        </View>
      )}
      {settings.saveError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning, padding: 8 }}>Could not save the panel preference.</Text>}

      <View accessibilityRole={compact ? "tablist" : undefined} style={{ flexDirection: "row", gap: 6, padding: 6, borderBottomWidth: 1, borderColor: colors.border }}>
        {compact ? (["Files", "Code", "Review"] as const).map((item) => (
          <ReviewButton
            key={item} colors={colors} label={item}
            buttonRef={item === "Code" ? codeTab : undefined}
            icon={item === "Files" ? "Files" : item === "Code" ? "Code" : "MessageSquare"}
            selected={pane === item} grow tab
            run={() => setPane(pane === item ? "Code" : item)}
          />
        )) : (
          <>
            <ReviewButton colors={colors} label="Files panel" icon="PanelLeft" selected={showFiles} run={() => togglePanel("showFiles")} />
            <ReviewButton colors={colors} label="Review panel" icon="PanelRight" selected={showReview} run={() => togglePanel("showReview")} />
          </>
        )}
      </View>

      <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "row" }}>
        {(compact ? pane === "Files" : showFiles) && (
          <ReviewPane colors={colors} title="Changed files" side="left" compact={compact} close={selectCode}>{files}</ReviewPane>
        )}
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, display: compact && pane !== "Code" ? "none" : "flex" }}>
          {children}
        </View>
        {(compact ? pane === "Review" : showReview) && (
          <ReviewPane colors={colors} title="Review" side="right" compact={compact} close={selectCode}>{review}</ReviewPane>
        )}
      </View>
    </View>
  );
}

function ReviewPane({ colors, title, side, compact, close, children }: {
  colors: Colors;
  title: string;
  side: "left" | "right";
  compact: boolean;
  close(): void;
  children: ReactNode;
}) {
  return (
    <View style={{
      flex: compact ? 1 : undefined, width: compact ? undefined : side === "left" ? 245 : 280,
      borderEndWidth: !compact && side === "left" ? 1 : 0, borderStartWidth: !compact && side === "right" ? 1 : 0,
      borderColor: colors.border, backgroundColor: colors.surface1, minWidth: 0, minHeight: 0,
    }}>
      <View style={{ paddingHorizontal: 12, minHeight: 45, borderBottomWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "700" }}>{title}</Text>
        {compact && <ReviewButton colors={colors} label={`Close ${title.toLowerCase()} panel`} icon="X" run={close} iconOnly />}
      </View>
      {children}
    </View>
  );
}

export function ReviewButton({ label, icon, colors, run, selected, disabled, primary, iconOnly, grow, tab, buttonRef }: {
  label: string;
  icon?: string;
  colors: Colors;
  run(): void;
  selected?: boolean;
  disabled?: boolean;
  primary?: boolean;
  iconOnly?: boolean;
  grow?: boolean;
  tab?: boolean;
  buttonRef?: React.Ref<View>;
}) {
  const foreground = primary ? colors.accentForeground : selected ? colors.accent : colors.foreground;
  return (
    <Pressable
      ref={buttonRef} accessibilityRole={tab ? "tab" : "button"} accessibilityLabel={label}
      aria-selected={tab ? selected : undefined}
      accessibilityState={{ selected, disabled }} disabled={disabled} onPress={run}
      style={({ pressed }) => ({
        flex: grow ? 1 : undefined, minHeight: 36, minWidth: 36, flexDirection: "row", gap: 6, alignItems: "center",
        justifyContent: "center", paddingHorizontal: 8, borderRadius: 6, borderWidth: 1, borderColor: colors.border,
        backgroundColor: primary ? colors.accent : selected ? colors.surface2 : colors.surface0,
        opacity: disabled ? 0.55 : pressed ? 0.75 : 1,
      })}
    >
      {icon && <Icon icon={icon} size={15} color={foreground} />}
      {!iconOnly && <Text style={{ color: foreground, fontSize: 12, fontWeight: "600" }}>{label}</Text>}
    </Pressable>
  );
}
