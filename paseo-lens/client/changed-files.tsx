import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useMemo, useState } from "react";
import { ReviewButton } from "./review-layout";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";

type Colors = PluginScreenProps["theme"]["colors"];

export interface ChangedFile {
  path: string;
  previousPath?: string;
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export function ChangedFiles({ files, selected, updated, viewed, onViewed, viewedPending, colors, onSelect }: {
  files: ChangedFile[];
  selected: string | undefined;
  updated: Set<string>;
  viewed: Set<string>;
  onViewed(path: string): void;
  viewedPending?: boolean;
  colors: Colors;
  onSelect(path: string): void;
}) {
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const query = filter.trim().toLowerCase();
  const folders = useMemo(() => {
    const groups = new Map<string, ChangedFile[]>();
    for (const file of files) {
      if (query && !file.path.toLowerCase().includes(query) && !file.previousPath?.toLowerCase().includes(query)) continue;
      const parent = file.path.slice(0, file.path.lastIndexOf("/") + 1).replace(/\/$/, "");
      const group = groups.get(parent) ?? [];
      group.push(file);
      groups.set(parent, group);
    }
    return [...groups].sort(([first], [second]) => first.localeCompare(second));
  }, [files, query]);

  function toggle(folder: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ paddingHorizontal: 9, paddingTop: 8, gap: 5 }}>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          {viewed.size} / {files.length} viewed
        </Text>
        <View style={{ height: 3, backgroundColor: colors.surface2, borderRadius: 3 }}>
          <View style={{ height: 3, borderRadius: 3, backgroundColor: colors.accent, width: `${files.length ? 100 * viewed.size / files.length : 0}%` }} />
        </View>
      </View>
      <TextInput
        accessibilityLabel="Filter changed files" placeholder="Filter files…" placeholderTextColor={colors.foregroundMuted}
        value={filter} onChangeText={setFilter} autoCapitalize="none" autoCorrect={false}
        style={{ margin: 8, padding: 8, borderWidth: 1, borderRadius: 6, color: colors.foreground, borderColor: colors.border, backgroundColor: colors.surface0 }}
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 10, gap: 4 }}>
        {!folders.length && (
          <Text style={{ color: colors.foregroundMuted, padding: 6 }}>{query ? "No matching files." : "No changed files."}</Text>
        )}
        {folders.map(([folder, entries]) => (
          <View key={folder} style={{ gap: 3 }}>
            {folder && (
              <Pressable
                accessibilityRole="button" accessibilityLabel={`Folder ${folder}`}
                accessibilityState={{ expanded: !collapsed.has(folder) }}
                onPress={() => toggle(folder)}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 30, paddingHorizontal: 6 }}
              >
                <Icon icon={collapsed.has(folder) ? "ChevronRight" : "ChevronDown"} color={colors.foregroundMuted} size={13} />
                <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontFamily: "monospace", flex: 1, fontSize: 12 }}>{folder}</Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{entries.length}</Text>
              </Pressable>
            )}
            {!collapsed.has(folder) && entries.map((file) => (
              <View key={file.path} style={{ flexDirection: "row", alignItems: "center", paddingEnd: 3 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <FileEntry {...{ file, colors }} selected={selected === file.path} updated={updated.has(file.path)} onSelect={onSelect} />
                </View>
                <ReviewButton colors={colors} icon={viewed.has(file.path) ? "CircleCheck" : "Circle"}
                  label={`${viewed.has(file.path) ? "Unmark" : "Mark"} ${file.path} as viewed`} iconOnly
                  selected={viewed.has(file.path)} disabled={viewedPending} run={() => onViewed(file.path)} />
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function FileEntry({ file, selected, updated, colors, onSelect }: {
  file: ChangedFile;
  selected: boolean;
  updated: boolean;
  colors: Colors;
  onSelect(path: string): void;
}) {
  const fileName = file.path.slice(file.path.lastIndexOf("/") + 1);
  const status = file.binary ? "binary" : file.status;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${file.path}, ${status}, ${file.additions} additions and ${file.deletions} deletions`}
      accessibilityState={{ selected }} onPress={() => onSelect(file.path)}
      style={{
        flexDirection: "row", alignItems: "center", gap: 6, padding: 7, minHeight: 35, borderRadius: 5,
        backgroundColor: selected ? colors.surface2 : colors.surface1, borderStartWidth: 2,
        borderStartColor: selected ? colors.accent : colors.surface1,
      }}
    >
      <Icon icon={file.binary ? "FileQuestion" : "FileCode"} color={colors.foregroundMuted} size={14} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: colors.foreground, fontFamily: "monospace", fontSize: 12 }}>{fileName}</Text>
        {(updated || status !== "modified") && <Text style={{ color: colors.foregroundMuted, fontSize: 10 }}>{updated ? "Updated" : status}</Text>}
      </View>
      <Text style={{ color: colors.statusSuccess, fontSize: 11 }}>+{file.additions}</Text>
      <Text style={{ color: colors.statusDanger, fontSize: 11 }}>−{file.deletions}</Text>
    </Pressable>
  );
}
