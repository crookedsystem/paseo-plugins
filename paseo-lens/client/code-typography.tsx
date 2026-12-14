/// <reference lib="dom" />

import { Markdown } from "@getpaseo/plugin/client/ui";
import { useLayoutEffect, useRef } from "react";
import { Platform, View } from "react-native";

export type CodeTypography = { fontFamily: string; fontSize: number };

// Paseo's web interface font rule excludes elements marked as code surfaces.
export const codeTextProps = Platform.OS === "web" ? { dataSet: { pmono: "" } } : {};

export function CodeFontSample({ onFontFamily }: { onFontFamily(fontFamily: string): void }) {
  const sample = useRef<View>(null);

  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const container = sample.current as unknown as HTMLElement | null;
    if (!container) return;

    const updateFontFamily = () => {
      const code = container.querySelector('[data-paseo-markdown-tag="code"]');
      if (code) onFontFamily(getComputedStyle(code).fontFamily);
    };

    // Desktop 0.21.3 exposes code size through the plugin theme. A host-rendered
    // Markdown fence lets us read the live code font without reading app settings.
    const observer = new MutationObserver(updateFontFamily);
    observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
    updateFontFamily();
    return () => observer.disconnect();
  }, [onFontFamily]);

  if (Platform.OS !== "web") return null;
  return (
    <View ref={sample} style={{ display: "none" }}>
      <Markdown>{"```\n0123456789\n```"}</Markdown>
    </View>
  );
}
