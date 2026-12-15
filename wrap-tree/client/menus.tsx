import { defineSettings, type PluginTheme, type PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { usePaseo, useSettings, useWorkspaces } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";

type MenuProps = { theme: PluginTheme; close: () => void };

function Item({ theme, icon, label, onPress, disabled, checked, radio }: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  checked?: boolean;
  radio?: boolean;
}) {
  return (
    <Pressable accessibilityRole={checked === undefined ? "button" : radio ? "radio" : "checkbox"}
      aria-checked={checked} accessibilityState={{ checked, disabled }} accessibilityLabel={label}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, minHeight: 42,
        borderRadius: 6, backgroundColor: pressed ? theme.colors.surface2 : undefined, opacity: disabled ? 0.5 : 1,
      })}>
      <Icon name={icon} size={16} color={theme.colors.foregroundMuted} />
      <Text style={{ flex: 1, color: theme.colors.foreground }}>{label}</Text>
    </Pressable>
  );
}

export function WorkspaceMenu({ workspace, host, theme, close, open }: MenuProps & {
  workspace: PluginWorkspaceSnapshot;
  host: string;
  open: () => void;
}) {
  const { title, name, branch, pinnedAt, labels, ref, hostId } = workspace;
  const paseo = usePaseo();
  const toast = useToast();
  const [page, setPage] = useState<"actions" | "rename" | "labels" | "archive">("actions");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const choices = useWorkspaces({ hosts: [hostId], groupBy: (item) => item.labels });
  const handle = () => paseo.workspaces.ref(ref);

  async function run(action: () => unknown, stayOpen = false) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      if (!stayOpen) close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update workspace.");
    } finally {
      setBusy(false);
    }
  }

  const rename = page === "rename";
  const headings = { actions: title || name, rename: "Rename workspace", labels: "Labels", archive: "Archive workspace?" };
  const submit = () => rename
    ? run(() => handle().setTitle(value.trim() || null))
    : value.trim() && run(async () => {
        await handle().setLabel(value.trim(), { assigned: true });
        setValue("");
      }, true);
  const common = { theme, disabled: busy };
  return (
    <Modal open title={headings[page]} onOpenChange={close}>
      <Modal.Content contentContainerStyle={{ padding: 12, gap: 2 }}>
        {page === "actions" ? <>
          <Item {...common} icon="FolderOpen" label="Open workspace" onPress={() => run(open)} />
          <Item {...common} icon={pinnedAt ? "PinOff" : "Pin"} label={pinnedAt ? "Unpin" : "Pin to top"}
            onPress={() => run(() => handle().setPinned(!pinnedAt))} />
          <Item {...common} icon="Pencil" label="Rename workspace"
            onPress={() => { setValue(title ?? name); setPage("rename"); }} />
          <Item {...common} icon="Tags" label="Labels" onPress={() => setPage("labels")} />
          <Item {...common} icon="Copy" label="Copy path" onPress={() => run(() => copyText(workspace.directory))} />
          {branch && <Item {...common} icon="GitBranch" label="Copy branch name" onPress={() => run(() => copyText(branch))} />}
          <Item {...common} icon="Archive" label="Archive" onPress={() => setPage("archive")} />
        </> : page === "archive" ? <>
          <Text style={{ padding: 12, color: theme.colors.foreground }}>
            {title || name} · {host}{"\n"}{workspace.directory}
            {"\n\n"}Archiving stops running work. Managed worktrees and their local changes may be removed.
          </Text>
          <Item {...common} icon="X" label="Cancel" onPress={close} />
          <Item {...common} icon="Archive" label="Archive workspace" onPress={() => run(async () => {
            const result = await handle().archive();
            if (result.error) throw new Error(result.error);
          })} />
        </> : <>
          <TextInput autoFocus value={value} onChangeText={setValue} onSubmitEditing={submit} editable={!busy}
            accessibilityLabel={rename ? "Workspace title" : "Label name"}
            placeholder={rename ? "Leave empty to reset the title" : "Label name"}
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{ margin: 6, padding: 10, color: theme.colors.foreground, backgroundColor: theme.colors.surface2, borderRadius: 6 }} />
          <Item theme={theme} icon={rename ? "Check" : "Plus"} label={rename ? "Save" : "Add label"}
            disabled={busy || (!rename && !value.trim())} onPress={submit} />
          {!rename && choices.map(({ key }) => {
            const assigned = labels.includes(key);
            return <Item key={key} {...common} icon={assigned ? "SquareCheck" : "Square"} label={key} checked={assigned}
              onPress={() => run(() => handle().setLabel(key, { assigned: !assigned }), true)} />;
          })}
        </>}
      </Modal.Content>
    </Modal>
  );
}

const schema = z.object({
  group: z.enum(["status", "project", "none"]).default("status"),
  sort: z.enum(["createdAt", "lastPromptAt", "statusEnteredAt", "status"]).default("createdAt"),
  title: z.enum(["title", "branch"]).default("title"),
  host: z.boolean().default(true),
  labels: z.boolean().default(true),
  project: z.boolean().default(false),
  branch: z.boolean().default(false),
  diff: z.boolean().default(false),
  waiting: z.boolean().default(true),
  background: z.boolean().default(false),
  hosts: z.array(z.string()).default([]),
  projects: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
});
export type Preferences = z.infer<typeof schema>;
const display = defineSettings({ id: "display", scope: "device", version: 1, schema });
export const defaults = schema.parse({});
export function useDisplay() {
  return useSettings(display);
}

export function projectGroup(item: PluginWorkspaceSnapshot) {
  return { key: item.project?.key ?? `unassigned:${item.hostId}`,
    title: item.project ? item.projectDisplayName || item.project.id : "No project" };
}

export function DisplayMenu({ theme, close, settings, hostName }: MenuProps & {
  settings: ReturnType<typeof useDisplay>;
  hostName: (id: string) => string;
}) {
  const projects = useWorkspaces({ groupBy: projectGroup });
  const hosts = useWorkspaces({ groupBy: (item) => item.hostId });
  const tags = useWorkspaces({ groupBy: (item) => item.labels });
  const prefs = settings.status === "ready" ? settings.values : defaults;
  const common = { theme, disabled: settings.saving || settings.status !== "ready" };
  function update(change: Partial<Preferences>) {
    if (settings.status !== "ready") return;
    const next = { ...prefs, ...change };
    if (next.group === "project" && (next.sort === "status" || next.sort === "statusEnteredAt")) {
      next.sort = "createdAt";
    }
    void settings.save(next, settings.revision);
  }
  function heading(text: string) {
    return <Text style={{ padding: 10, fontWeight: "600", color: theme.colors.foregroundMuted }}>{text}</Text>;
  }
  function choice<K extends "group" | "title" | "sort">(key: K, value: Preferences[K], label: string) {
    const selected = prefs[key] === value;
    return <Item {...common} label={label} icon={selected ? "CircleCheck" : "Circle"}
      radio checked={selected} onPress={() => update({ [key]: value })} />;
  }
  function toggle(key: "host" | "project" | "branch" | "labels" | "diff" | "waiting" | "background", label: string) {
    return <Item {...common} label={label} icon={prefs[key] ? "SquareCheck" : "Square"}
      checked={prefs[key]} onPress={() => update({ [key]: !prefs[key] })} />;
  }
  function filter(key: "hosts" | "projects" | "tags", id: string, label: string) {
    const values = prefs[key];
    const active = values.includes(id);
    return <Item {...common} key={id} label={label} checked={active} icon={active ? "SquareCheck" : "Square"}
      onPress={() => update({ [key]: active ? values.filter((v) => v !== id) : [...values, id] })} />;
  }
  return (
    <Modal open title="Display preferences" onOpenChange={close}>
      <Modal.Content contentContainerStyle={{ padding: 12, gap: 0 }}>
        {settings.status !== "loading" && (settings.status !== "ready" || settings.saveError) &&
          <Text style={{ color: theme.colors.statusDanger }}>{settings.saveError || "Could not load preferences."}</Text>}
        {prefs.hosts.length + prefs.projects.length + prefs.tags.length > 0 &&
          <Item {...common} icon="FilterX" label="Clear filters" onPress={() => update({ hosts: [], projects: [], tags: [] })} />}
        {heading("Group by")}
        {choice("group", "status", "Status")}
        {choice("group", "project", "Project")}
        {choice("group", "none", "None")}
        {prefs.group !== "status" && <>
          {heading("Sort by")}
          {choice("sort", "createdAt", "Created")}
          {choice("sort", "lastPromptAt", "Last prompt")}
          {prefs.group === "none" && <>
            {choice("sort", "status", "Status")}
            {choice("sort", "statusEnteredAt", "Status change")}
          </>}
        </>}
        {heading("Title")}
        {choice("title", "title", "Workspace title")}
        {choice("title", "branch", "Branch name")}
        {heading("Show")}
        {toggle("host", "Host")}
        {toggle("project", "Project name")}
        {toggle("labels", "Labels")}
        {toggle("branch", "Branch")}
        {toggle("diff", "Diff stats")}
        {toggle("waiting", "Waiting count")}
        {toggle("background", "Background workspaces")}
        {heading("Filter by host")}
        {hosts.map(({ key }) => filter("hosts", key, hostName(key)))}
        {heading("Filter by project")}
        {projects.map(({ key, items, title }) => filter("projects", key, `${title} · ${hostName(items[0].hostId)}`))}
        {tags.length > 0 && heading("Filter by label")}
        {tags.map(({ key }) => filter("tags", key, key))}
        <Item theme={theme} disabled={settings.saving} icon="RotateCcw" label="Reset display preferences" onPress={() => void settings.reset()} />
      </Modal.Content>
    </Modal>
  );
}
