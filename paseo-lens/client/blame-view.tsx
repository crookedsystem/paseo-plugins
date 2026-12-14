import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import type { BlameResult } from "../shared/blame";
import { ReviewButton } from "./review-layout";

export function BlameView({ result, colors, selectCommit }: {
  result: Extract<BlameResult, { kind: "blame" }>;
  colors: PluginScreenProps["theme"]["colors"];
  selectCommit(sha: string): void;
}) {
  return (
    <View style={{ gap: 5 }}>
      {result.groups.map((group) => (
        <View key={group.startLine} style={{ padding: 8, gap: 4, backgroundColor: colors.surface1, borderRadius: 5 }}>
          <Text style={{ color: colors.foreground }}>
            {group.startLine === group.endLine ? `Line ${group.startLine}` : `Lines ${group.startLine}–${group.endLine}`}
            {` · ${group.author}`}
          </Text>
          <Text style={{ color: colors.foregroundMuted }}>{group.subject}</Text>
          {group.sha && (
            <ReviewButton colors={colors} label={`View commit ${group.sha.slice(0, 8)}`} run={() => { if (group.sha) selectCommit(group.sha); }} />
          )}
        </View>
      ))}
    </View>
  );
}
