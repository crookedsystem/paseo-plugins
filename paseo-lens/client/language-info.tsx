import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { parseHoverText, parseSignatureHelp } from "../shared/language-info";

type Colors = PluginScreenProps["theme"]["colors"];

interface LanguageInfoProps {
  colors: Pick<Colors, "foreground" | "foregroundMuted" | "border" | "accent">;
  hover?: unknown;
  signature?: unknown;
  codeSize?: number;
}

export function LanguageInfo({ colors, hover, signature, codeSize }: LanguageInfoProps) {
  const hoverText = parseHoverText(hover);
  const help = parseSignatureHelp(signature);

  return (
    <View style={{ gap: 8, minWidth: 0 }}>
      {hoverText.map((text, index) => (
        <Text key={index} selectable style={{ color: colors.foreground }}>{text}</Text>
      ))}
      {help?.signatures.map(({ label, documentation, parameterDocumentation, activeParameter }, index) => (
        <View key={index} style={{ borderLeftWidth: 2, borderLeftColor: index === help.activeSignature ? colors.accent : colors.border, paddingLeft: 8, gap: 4 }}>
          <Text selectable style={{ color: colors.foreground, fontFamily: "monospace", fontSize: codeSize }}>
            {activeParameter ? (
              <>
                {label.slice(0, activeParameter.start)}
                <Text style={{ color: colors.accent, fontWeight: "700" }}>{activeParameter.label}</Text>
                {label.slice(activeParameter.end)}
              </>
            ) : label}
          </Text>
          {activeParameter && (
            <Text style={{ color: colors.foregroundMuted }}>Active parameter · {activeParameter.label}</Text>
          )}
          {documentation && <Text selectable style={{ color: colors.foregroundMuted }}>{documentation}</Text>}
          {parameterDocumentation && <Text selectable style={{ color: colors.foregroundMuted }}>{parameterDocumentation}</Text>}
        </View>
      ))}
      {!hoverText.length && !help && (
        <Text style={{ color: colors.foregroundMuted }}>No documentation or signature at this position.</Text>
      )}
    </View>
  );
}
