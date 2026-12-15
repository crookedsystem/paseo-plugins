import {
  useHosts,
  useWorkspace,
  useWorkspaces,
  type Group,
  type PluginClientContext,
  type PluginHostSummary,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

type TreeProps = Pick<PluginSidebarViewProps, "active" | "navigation" | "theme">;

const styles = {
  row: { flexDirection: "row", gap: 6, minHeight: 28, paddingHorizontal: 12, paddingVertical: 6 },
  icon: { paddingTop: 2 },
  body: { flex: 1, minWidth: 0 },
  title: { fontSize: 12, lineHeight: 16 },
  secondary: { fontSize: 11, lineHeight: 15 },
  labels: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 },
  badge: { maxWidth: "100%", paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5, borderWidth: 1 },
} as const;

const indicators = {
  running: { name: "Play", color: "accent" },
  waiting: { name: "Clock", color: "foregroundMuted" },
  needs_input: { name: "MessageCircle", color: "statusWarning" },
  attention: { name: "Bell", color: "statusWarning" },
  failed: { name: "CircleX", color: "statusDanger" },
  done: { name: "Check", color: "statusSuccess" },
} as const;

function hostName(hosts: readonly PluginHostSummary[], hostId: string) {
  const name = hosts.find((host) => host.serverId === hostId)?.label.trim();
  if (!name) return hostId;
  const duplicate = hosts.some((host) => host.serverId !== hostId && host.label.trim() === name);
  return duplicate ? `${name} · ${hostId}` : name;
}

function WorkspaceRow({ reference, active, navigation, theme }: TreeProps & { reference: WorkspaceRef }) {
  const workspace = useWorkspace(reference);
  if (!workspace) return null;

  const { colors } = theme;
  const selected = active.workspace?.key === reference.key;
  const title = workspace.title?.trim() || workspace.name;
  const status = indicators[workspace.indicator];
  const { labels } = workspace;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, workspace.indicatorLabel ?? workspace.indicator, ...labels].join(", ")}
      accessibilityState={{ selected }}
      onPress={() => navigation.openWorkspace(reference)}
      style={({ pressed }) => [
        styles.row,
        { marginLeft: 12, borderRadius: 6 },
        (selected || pressed) && { backgroundColor: colors.surface2 },
      ]}
    >
      <View style={styles.icon}>
        <Icon name={status.name} size={12} color={colors[status.color]} />
      </View>
      <View style={styles.body}>
        <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
        {labels.length > 0 && (
          <View style={styles.labels}>
            {labels.map((label) => (
              <View
                key={label}
                style={[styles.badge, { borderColor: colors.border, backgroundColor: colors.surface1 }]}
              >
                <Text style={[styles.secondary, { color: colors.foreground }]}>{label}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </Pressable>
  );
}

function Project({ group, host, ...tree }: TreeProps & { group: Group<WorkspaceRef>; host: string }) {
  const [expanded, setExpanded] = useState(true);
  const color = tree.theme.colors.foregroundMuted;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${group.title}, ${host}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={styles.row}
      >
        <View style={styles.icon}>
          <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={12} color={color} />
        </View>
        <View style={styles.body}>
          <Text style={[styles.title, { color, fontWeight: "600" }]}>{group.title}</Text>
          <Text style={[styles.secondary, { color }]}>{host}</Text>
        </View>
      </Pressable>
      {expanded && group.items.map((reference) => (
        <WorkspaceRow key={reference.key} reference={reference} {...tree} />
      ))}
    </View>
  );
}

function WrapTree({ active, navigation, theme }: PluginSidebarViewProps) {
  const hosts = useHosts();
  const groups = useWorkspaces({
    orderBy: "projectDisplayName",
    groupBy: ({ project, projectDisplayName, hostId }) => ({
      key: project?.key ?? `unassigned:${hostId}`,
      title: project ? projectDisplayName || project.id : "No project",
    }),
  });

  return (
    <ScrollView style={{ flex: 1 }}>
      {groups.length === 0 && (
        <Text style={[styles.title, { padding: 12, color: theme.colors.foregroundMuted }]}>No workspaces</Text>
      )}
      {groups.map((group) => (
        <Project
          key={group.key}
          group={group}
          host={hostName(hosts, group.items[0].hostId)}
          active={active}
          navigation={navigation}
          theme={theme}
        />
      ))}
    </ScrollView>
  );
}

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({ id: "tree", title: "Wrap tree", Component: WrapTree });
}
