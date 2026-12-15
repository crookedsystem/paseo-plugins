import type { PluginTheme, PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import {
  useHosts,
  usePaseo,
  useWorkspace,
  useWorkspaces,
  type Group,
  type PluginClientContext,
  type PluginHostSummary,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { defaults, DisplayMenu, projectGroup, useDisplay, WorkspaceMenu, type Preferences } from "./client/menus";

const styles = {
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  body: { flex: 1, minWidth: 0 },
  row: { paddingLeft: 8, paddingRight: 12, paddingVertical: 8, marginBottom: 2, borderRadius: 8 },
  avatar: { height: 20, justifyContent: "center", alignItems: "center" },
  dot: { position: "absolute", right: -2, bottom: -2, padding: 2, borderRadius: 8 },
  meta: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 3, alignItems: "flex-start" },
  host: { flexDirection: "row", gap: 3, maxWidth: "100%" },
  chip: { maxWidth: "100%", paddingHorizontal: 6, borderRadius: 8 },
} as const;

const indicators = {
  needs_input: ["CircleAlert", "statusWarning", "Needs input"],
  failed: ["CircleX", "statusDanger", "Failed"],
  attention: ["CircleCheck", "statusSuccess", "Ready for review"],
  running: ["Contrast", "running", "Working"],
  waiting: ["CircleDashed", "running", "Waiting"],
  done: ["CircleCheck", "foregroundMuted", "Done"],
} as const;
const statusOrder = Object.keys(indicators);

// The SDK omits the sidebar's running blue and each label's assigned color.
// Use Paseo's running and sky tones for the current surface.
function sidebarColors({ colors }: PluginTheme) {
  const rgb = parseInt(colors.surface0.slice(1, 7), 16);
  const dark = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255) < 128;
  return {
    ...colors,
    running: dark ? "#5caaf6" : "#268ae0",
    label: dark ? "#6aa6ce" : "#3d6985",
    tint: dark ? "#6aa6ce29" : "#3d69851f",
  };
}

function hostName(hosts: readonly PluginHostSummary[], hostId: string) {
  const name = hosts.find((host) => host.serverId === hostId)?.label.trim();
  if (!name) return hostId;
  const duplicate = hosts.some((host) => host.serverId !== hostId && host.label.trim() === name);
  return duplicate ? `${name} · ${hostId}` : name;
}

type TreeProps = Pick<PluginSidebarViewProps, "active" | "navigation" | "theme"> & {
  touch: boolean;
  hosts: readonly PluginHostSummary[];
  prefs: Preferences;
};

// The sidebar snapshot omits waitingOn. Only waiting rows need the full descriptor.
function WaitingCount({ reference, theme }: { reference: WorkspaceRef; theme: PluginTheme }) {
  const paseo = usePaseo();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let acceptInitial = true;
    let handle;
    try {
      handle = paseo.workspaces.ref(reference);
    } catch {
      // The host can disconnect before its rows leave the list.
      return;
    }
    const stop = handle.subscribe((update) => {
      acceptInitial = false;
      setCount(update.kind === "upsert" ? update.workspace.waitingOn ?? 0 : 0);
    });
    void handle.refresh().then((item) => {
      if (acceptInitial) setCount(item?.waitingOn ?? 0);
    }).catch(() => {
      // Keep the waiting icon if the host cannot provide a count.
    });
    return () => { acceptInitial = false; stop(); };
  }, [paseo, reference]);
  if (!count) return null;
  const { running } = sidebarColors(theme);
  return (
    <View style={[styles.line, { gap: 3 }]}>
      <Icon name="CircleDashed" size={12} color={running} />
      <Text style={{ color: running, fontSize: theme.fontSize?.sm }}>{count}</Text>
    </View>
  );
}

function WorkspaceRow({ reference, active, navigation, theme, hosts, touch, prefs }: TreeProps & { reference: WorkspaceRef }) {
  const workspace = useWorkspace(reference);
  const [menu, setMenu] = useState(false);
  if (!workspace) return null;

  const { project, indicator, indicatorLabel, labels, branch } = workspace;
  const colors = sidebarColors(theme);
  const { fontSize } = theme;
  const selected = active.workspace?.key === reference.key;
  const byProject = prefs.group === "project" && !workspace.pinnedAt;
  const title = (prefs.title === "branch" && branch) || workspace.title?.trim() || workspace.name;
  const contextMenu = Platform.OS === "web" ? {
    onContextMenu(event: { preventDefault(): void; stopPropagation(): void }) {
      event.preventDefault();
      event.stopPropagation();
      setMenu(true);
    },
  } : {};
  const host = hostName(hosts, reference.hostId);
  const color = colors[indicators[indicator][1]];
  const titleSize = fontSize?.base ?? 14;
  const titleStyle = { fontSize: titleSize, lineHeight: Math.max(20, titleSize), opacity: 0.76, color: colors.foreground };
  const secondary = { fontSize: fontSize?.sm ?? 12, lineHeight: Math.max(16, fontSize?.sm ?? 12) };
  const size = touch ? 20 : 16;

  return (
    <View {...contextMenu} style={[styles.row, selected && { backgroundColor: colors.surface2 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, prefs.host && host, ...(prefs.labels ? labels : []), indicatorLabel ?? indicator].filter(Boolean).join(", ")}
        accessibilityState={{ selected }}
        onPress={() => navigation.openWorkspace(reference)}
        onLongPress={() => setMenu(true)}
        style={({ pressed }) => [styles.line, { alignItems: "flex-start", opacity: pressed ? 0.7 : 1 }]}
      >
        <View style={[styles.avatar, { width: size }]}>
          {!byProject && (project
            ? <ProjectIcon project={project} size={size} displayName={workspace.projectDisplayName} />
            : <Icon name="Folder" size={size} color={colors.foregroundMuted} />)}
          {(byProject || indicator !== "done") && (
            <View style={!byProject && [styles.dot, { backgroundColor: selected ? colors.surface2 : colors.surface0 }]}>
              {indicator === "waiting" || indicator === "running" || indicator === "needs_input"
                ? <Icon name={indicators[indicator][0]} size={12} color={color} />
                : <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, opacity: indicator === "done" ? 0.3 : 1 }} />}
            </View>
          )}
        </View>
        <View style={styles.body}>
          <View style={[styles.line, { paddingRight: 24, alignItems: "flex-start" }]}>
            <Text style={[styles.body, titleStyle]}>
              {title}
            </Text>
            {prefs.waiting && indicator === "waiting" && <WaitingCount reference={reference} theme={theme} />}
          </View>
          <View style={styles.meta}>
            {prefs.project && workspace.projectDisplayName &&
              <Text style={[secondary, { color: colors.foregroundMuted }]}>{workspace.projectDisplayName}</Text>}
            {prefs.branch && branch && title !== branch &&
              <Text style={[secondary, { color: colors.foregroundMuted }]}>{branch}</Text>}
            {prefs.diff && workspace.diffStat &&
              <Text style={[secondary, { color: colors.foregroundMuted }]}>+{workspace.diffStat.additions} −{workspace.diffStat.deletions}</Text>}
            {prefs.host && <View style={styles.host}>
              <View style={{ paddingTop: 2 }}><Icon name="Cloud" size={12} color={colors.foregroundMuted} /></View>
              <Text style={[secondary, { flexShrink: 1, color: colors.foregroundMuted }]}>{host}</Text>
            </View>}
            {prefs.labels && labels.map((label) => (
              <View key={label} style={[styles.chip, { backgroundColor: colors.tint }]}>
                <Text style={[secondary, { color: colors.label }]}>{label}</Text>
              </View>
            ))}
          </View>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${title}`}
        onPress={() => setMenu(true)} hitSlop={6} style={{ position: "absolute", right: 12, top: 10 }}>
        <Icon name="EllipsisVertical" size={16} color={colors.foregroundMuted} />
      </Pressable>
      {menu && <WorkspaceMenu workspace={workspace} host={host} theme={theme} close={() => setMenu(false)}
        open={() => navigation.openWorkspace(reference)} />}
    </View>
  );
}

function ProjectTile({ reference, size, color }: { reference: WorkspaceRef; size: number; color: string }) {
  const project = useWorkspace(reference, (item) => item.project);
  return project ? <ProjectIcon project={project} size={size} /> : <Icon name="Folder" size={size} color={color} />;
}

function Section({ group, ...tree }: TreeProps & { group: Group<WorkspaceRef> }) {
  const [expanded, setExpanded] = useState(true);
  const colors = sidebarColors(tree.theme);
  const status = tree.prefs.group === "status" && indicators[group.key as WorkspaceIndicator];
  const size = tree.touch ? 20 : 16;
  return (
    <View style={{ paddingBottom: 14 }}>
      {group.key !== "all" && <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={group.title ?? group.key}
        onPress={() => setExpanded(!expanded)}
        style={[styles.line, styles.row, { minHeight: tree.touch ? 44 : 30, paddingVertical: 4 }]}>
        {group.key === "pinned" ? <Icon name="Pin" size={size} color={colors.foregroundMuted} /> : status
          ? <Icon name={status[0]} size={size} color={colors[status[1]]} />
          : <ProjectTile reference={group.items[0]} size={size} color={colors.foregroundMuted} />}
        <Text style={[styles.body, { fontSize: 13, lineHeight: 16, fontWeight: "500", color: colors.foregroundMuted }]}>
          {group.title}
        </Text>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={16} color={colors.foregroundMuted} />
      </Pressable>}
      {expanded && group.items.map((reference) => (
        <WorkspaceRow key={reference.key} reference={reference} {...tree} />
      ))}
    </View>
  );
}

function compareStatus(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) {
  return statusOrder.indexOf(a.indicator) - statusOrder.indexOf(b.indicator)
    || (b.statusEnteredAt ?? "").localeCompare(a.statusEnteredAt ?? "")
    || (a.projectDisplayName ?? "").localeCompare(b.projectDisplayName ?? "")
    || a.name.localeCompare(b.name);
}

function WrapTree({ active, navigation, theme, layout }: PluginSidebarViewProps) {
  const [expanded, setExpanded] = useState(true);
  const settings = useDisplay();
  const prefs = settings.status === "ready" ? settings.values : defaults;
  const [display, setDisplay] = useState(false);
  const hosts = useHosts();
  const filtered = prefs.hosts.length + prefs.projects.length + prefs.tags.length > 0;
  const groups = useWorkspaces({
    where: (item) => (prefs.background || !item.background)
      && (!prefs.hosts.length || prefs.hosts.includes(item.hostId))
      && (!prefs.projects.length || prefs.projects.includes(projectGroup(item).key))
      && (!prefs.tags.length || item.labels.some((label) => prefs.tags.includes(label))),
    orderBy: (a, b) => {
      if (a.pinnedAt || b.pinnedAt) return (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? "");
      if (prefs.group === "status" || prefs.sort === "status") return compareStatus(a, b);
      if (prefs.group === "project") {
        const order = (a.projectDisplayName ?? "").localeCompare(b.projectDisplayName ?? "");
        if (order) return order;
      }
      return (b[prefs.sort] ?? "").localeCompare(a[prefs.sort] ?? "");
    },
    groupBy: (item) => {
      if (item.pinnedAt) return { key: "pinned", title: "Pinned" };
      if (prefs.group === "none") return "all";
      if (prefs.group === "project") return projectGroup(item);
      return { key: item.indicator, title: item.indicatorLabel ?? indicators[item.indicator][2] };
    },
  });
  const color = theme.colors.foregroundMuted;
  const touch = layout.compact || layout.platform !== "web";

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8 }}>
      <View style={[styles.line, styles.row, { minHeight: touch ? 44 : 36 }]}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)} style={[styles.line, styles.body]}>
          <Text style={{ color, fontSize: theme.fontSize?.sm ?? 12 }}>Workspaces</Text>
          <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={12} color={color} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Display preferences" hitSlop={8} onPress={() => setDisplay(true)}>
          <Icon name={filtered ? "ListFilter" : "Settings2"} size={14} color={color} />
        </Pressable>
      </View>
      {display && <DisplayMenu theme={theme} close={() => setDisplay(false)} settings={settings}
        hostName={(id) => hostName(hosts, id)} />}
      {expanded && groups.length === 0 && <Text style={{ color, padding: 8 }}>{filtered ? "No workspaces match these filters" : "No workspaces"}</Text>}
      {expanded && groups.map((group) => (
        <Section key={group.key} group={group} prefs={prefs} active={active}
          navigation={navigation} theme={theme} hosts={hosts} touch={touch} />
      ))}
    </ScrollView>
  );
}

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({ id: "tree", title: "Wrap tree", Component: WrapTree });
}
