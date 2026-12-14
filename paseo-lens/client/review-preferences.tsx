import { type PluginScreenProps, useSettings } from "@getpaseo/plugin/client";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { layoutSettings } from "../shared/layout-settings";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];
const categories = ["Review", "GitHub", "Keyboard shortcuts", "Appearance"] as const;
type Category = typeof categories[number];
type ReviewSettings = ReturnType<typeof useSettings<typeof layoutSettings.schema>>;

export function ReviewPreferences({ colors, settings, github, shortcuts }: {
  colors: Colors;
  settings: ReviewSettings;
  github?: ReactNode;
  shortcuts?: ReactNode;
}) {
  const [category, setCategory] = useState<Category>("Review");
  const ready = settings.status === "ready";
  const disabled = !ready || settings.saving;
  const values = ready ? settings.values : undefined;

  function save(update: Partial<NonNullable<typeof values>>) {
    if (settings.status === "ready") void settings.save({ ...settings.values, ...update }, settings.revision);
  }

  return (
    <View style={{ flex: 1, gap: 10, padding: 8 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
        {categories.map((item) => (
          <ReviewButton key={item} colors={colors} label={item} selected={category === item} tab run={() => setCategory(item)} />
        ))}
      </View>
      {category === "Review" && (
        <>
          <Text style={{ color: colors.foreground }}>Default diff layout</Text>
          <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
            {(["Unified", "Split"] as const).map((mode) => (
              <ReviewButton key={mode} colors={colors} label={mode} disabled={disabled}
                selected={values?.diffMode === mode} run={() => save({ diffMode: mode })} />
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
            <ReviewButton colors={colors} label="Show Files on desktop" selected={values?.showFiles}
              run={() => save({ showFiles: !values?.showFiles })} disabled={disabled} />
            <ReviewButton colors={colors} label="Show Review on desktop" selected={values?.showReview}
              run={() => save({ showReview: !values?.showReview })} disabled={disabled} />
          </View>
        </>
      )}
      {category === "GitHub" && (
        <>
          <Text style={{ color: colors.foreground }}>Pull request Viewed state</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            <ReviewButton colors={colors} label="Browser only" selected={values?.viewedMode === "browser"}
              disabled={disabled} run={() => save({ viewedMode: "browser" })} />
            <ReviewButton colors={colors} label="Share with GitHub" selected={values?.viewedMode === "github"}
              disabled={disabled} run={() => save({ viewedMode: "github" })} />
          </View>
          {github}
        </>
      )}
      {category === "Keyboard shortcuts" && (
        <>
          <ReviewButton colors={colors} label="Vim navigation" selected={values?.vim}
            run={() => save({ vim: !values?.vim })} disabled={disabled} />
          {shortcuts}
        </>
      )}
      {category === "Appearance" && (
        <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
          {(["System", "Light", "Dark"] as const).map((appearance) => (
            <ReviewButton key={appearance} colors={colors} label={appearance} disabled={disabled}
              selected={values?.appearance === appearance} run={() => save({ appearance })} />
          ))}
        </View>
      )}
      {settings.saveError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>Could not save the review preferences.</Text>}
    </View>
  );
}

const light: Colors = {
  surface0: "#fbfcfe", surface1: "#ffffff", surface2: "#e5edf9", border: "#d9e0ea",
  foreground: "#202b3e", foregroundMuted: "#526480", accent: "#145d48", accentForeground: "#ffffff",
  statusSuccess: "#186146", statusWarning: "#77501b", statusDanger: "#972e42",
};
const dark: Colors = {
  surface0: "#131720", surface1: "#151922", surface2: "#222d3c", border: "#2a303d",
  foreground: "#edf0f7", foregroundMuted: "#94a0b5", accent: "#7ce8bc", accentForeground: "#08241a",
  statusSuccess: "#83dfb3", statusWarning: "#f5cb90", statusDanger: "#f8a3af",
};

export function reviewTheme(theme: PluginScreenProps["theme"], appearance: "System" | "Light" | "Dark" | undefined) {
  if (appearance === "Light") return { ...theme, colors: light };
  if (appearance === "Dark") return { ...theme, colors: dark };
  return theme;
}
