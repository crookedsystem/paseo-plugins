import {
  type PluginActionScope, type PluginClientContext, type PluginScreenProps, useActionHandler, useActionScope,
} from "@getpaseo/plugin/client";
import { Shortcut } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type Ref, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { REVIEW_KEY_ACTIONS, REVIEW_KEY_SCOPE, REVIEW_KEYMAP, type ReviewKeyHandlers } from "../shared/keymap";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];

export function registerReviewKeymap(client: PluginClientContext): () => void {
  const remove = REVIEW_KEY_ACTIONS.flatMap((name) => {
    const { action, label, combo } = REVIEW_KEYMAP[name];
    return [
      client.addAction({ id: action, title: label, context: "global" }),
      client.addKeybinding({ action, combo, when: { scope: REVIEW_KEY_SCOPE } }),
    ];
  });
  return () => remove.reverse().forEach((cleanup) => cleanup());
}

export function ReviewKeyboardRegion({
  enabled, handlers, colors, focusRef, children,
}: {
  enabled: boolean;
  handlers: ReviewKeyHandlers;
  colors: Colors;
  focusRef?: Ref<View>;
  children: ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  const scope = useActionScope(REVIEW_KEY_SCOPE, { active: enabled && focused });
  return (
    <View
      ref={focusRef}
      tabIndex={0}
      focusable
      accessibilityLabel="Review code editor"
      onFocus={(event) => setFocused(event.target === event.currentTarget)}
      onBlur={() => setFocused(false)}
      style={{ flex: 1, minWidth: 0, minHeight: 0, borderWidth: 1, borderColor: focused ? colors.accent : colors.surface0 }}
    >
      {REVIEW_KEY_ACTIONS.map((name) => (
        <ReviewBinding key={name} {...{ scope }} id={REVIEW_KEYMAP[name].action} run={handlers[name]} />
      ))}
      {children}
    </View>
  );
}

function ReviewBinding({ id, scope, run }: {
  id: string;
  scope: PluginActionScope | null;
  run?: () => void | Promise<void>;
}) {
  useActionHandler(id, () => run?.(), { scope, enabled: Boolean(run) });
  return null;
}

export function ReviewShortcutHelp({ colors, handlers, onClose }: {
  colors: Colors;
  handlers: ReviewKeyHandlers;
  onClose(): void;
}) {
  return (
    <View style={{ flex: 1, minHeight: 0, padding: 12, gap: 10, backgroundColor: colors.surface1 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "700" }}>Keyboard shortcuts</Text>
        <ReviewButton colors={colors} label="Close keyboard shortcuts" run={onClose} />
      </View>
      <Text style={{ color: colors.foregroundMuted }}>
        Focus the code editor to use these shortcuts. To change a binding, open Paseo Settings and select Shortcuts.
      </Text>
      <ScrollView keyboardShouldPersistTaps="handled">
        {REVIEW_KEY_ACTIONS.filter((name) => handlers[name]).map((name) => {
          const { action, label } = REVIEW_KEYMAP[name];
          return (
            <View key={action} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 5 }}>
              <Text style={{ flex: 1, color: colors.foreground }}>{label}</Text>
              <Shortcut action={action} />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
