import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import {
  isApiError,
  McpConnectionAccessBody,
  type McpConnectedClientDTO,
  type McpConnectionsDTO,
  type McpWorkspaceChange,
} from "@fina/shared";
import { apiFetch } from "../src/api/client";
import { useSession } from "../src/auth/client";
import { HeaderIconButton } from "../src/design/HeaderIconButton";
import { colors, radius, space, type as type$ } from "../src/design/tokens";

type Selection = McpWorkspaceChange["selection"];
type Workspaces = McpConnectionsDTO["workspaces"];
type Notice = "saved" | "saveFailed" | "conflict" | "unavailable" | "reloadFailed";

const CONNECTIONS_PATH = "/mcp/connections";
const MODE_OPTIONS = [
  {
    mode: "all",
    label: "All workspaces",
    description: "Includes workspaces you join or create later.",
  },
  {
    mode: "selected",
    label: "Select workspaces",
    description: "Access stays limited to the workspaces you select.",
  },
  {
    mode: "paused",
    label: "Pause access",
    description: "This client cannot use Fina until you restore access.",
  },
] as const;

const STATUS_TEXT = {
  saved: "Workspace access saved.",
  saveFailed: "Could not save workspace access. Try again.",
  conflict: "Access changed elsewhere. Reload to see the latest settings.",
  unavailable: "This connection or its available workspaces changed. Reload to continue.",
  reloadFailed: "Could not reload this connection. Try again.",
} satisfies Record<Notice, string>;

const WORKSPACE_ROLES = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

function accessSummary(selection: Selection, workspaces: Workspaces) {
  switch (selection.mode) {
    case "all":
      return "All workspaces, including future workspaces";
    case "selected": {
      const names = workspaces
        .filter(({ id }) => selection.workspaceIds.includes(id))
        .map(({ name }) => name);
      return names.length ? names.join(", ") : "No workspaces";
    }
    case "paused":
      return "Paused";
  }
}

function sameSelection(a: Selection, b: Selection) {
  if (a.mode !== b.mode) return false;
  if (a.mode !== "selected" || b.mode !== "selected") return true;
  return (
    a.workspaceIds.length === b.workspaceIds.length &&
    a.workspaceIds.every((id) => b.workspaceIds.includes(id))
  );
}

function Choice({
  label,
  description,
  checked,
  disabled,
  role,
  onPress,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  role: "radio" | "checkbox";
  onPress: () => void;
}) {
  const icon =
    role === "radio"
      ? checked
        ? "radio-button-on"
        : "radio-button-off"
      : checked
        ? "checkbox"
        : "square-outline";
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={description ? `${label}. ${description}` : label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, pressed && styles.choicePressed]}
    >
      <Ionicons name={icon} size={22} color={checked ? colors.up : colors.muted} />
      <View style={styles.choiceCopy}>
        <Text style={styles.choiceLabel}>{label}</Text>
        {description && <Text style={styles.detail}>{description}</Text>}
      </View>
    </Pressable>
  );
}

function Action({
  label,
  disabled = false,
  busy = false,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        pressed && styles.buttonPressed,
        disabled && styles.buttonDisabled,
      ]}
    >
      <Text style={[styles.buttonText, disabled && styles.buttonTextDisabled]}>{label}</Text>
    </Pressable>
  );
}

function ConnectionCard({
  initialClient,
  initialWorkspaces,
  onRemoved,
}: {
  initialClient: McpConnectedClientDTO;
  initialWorkspaces: Workspaces;
  onRemoved: () => void;
}) {
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [client, setClient] = useState(initialClient);
  const { access } = client;
  const [mode, setMode] = useState(access.selection.mode);
  const [selectedIds, setSelectedIds] = useState(
    access.selection.mode === "selected" ? access.selection.workspaceIds : [],
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<"save" | "reload" | null>(null);
  const requestInProgress = useRef(false);
  const selection: Selection = mode === "selected" ? { mode, workspaceIds: selectedIds } : { mode };
  const needsReload =
    notice === "conflict" || notice === "unavailable" || notice === "reloadFailed";
  const disabled = pending !== null || needsReload;
  const canSave =
    !disabled &&
    !sameSelection(selection, access.selection) &&
    (selection.mode !== "selected" || selection.workspaceIds.length > 0);

  useEffect(() => {
    if (Platform.OS === "ios" && notice) {
      AccessibilityInfo.announceForAccessibility(STATUS_TEXT[notice]);
    }
  }, [notice]);

  async function save() {
    if (requestInProgress.current || !canSave) return;
    requestInProgress.current = true;
    setPending("save");
    setNotice(null);
    try {
      const body = McpConnectionAccessBody.parse({
        clientId: client.clientId,
        access: { version: access.version, selection },
      });
      const saved = await apiFetch<McpWorkspaceChange>(CONNECTIONS_PATH, {
        method: "PUT",
        body: JSON.stringify(body),
      });
      setClient({ ...client, access: saved });
      setMode(saved.selection.mode);
      if (saved.selection.mode === "selected") setSelectedIds(saved.selection.workspaceIds);
      setNotice("saved");
    } catch (err) {
      if (isApiError(err) && err.status === 409) setNotice("conflict");
      else if (
        isApiError(err) &&
        (err.code === "connection_not_found" || err.code === "invalid_workspace_selection")
      ) {
        setNotice("unavailable");
      } else setNotice("saveFailed");
    } finally {
      requestInProgress.current = false;
      setPending(null);
    }
  }

  async function reload() {
    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setPending("reload");
    try {
      const latest = await apiFetch<McpConnectionsDTO>(CONNECTIONS_PATH);
      const current = latest.clients.find(({ clientId }) => clientId === client.clientId);
      if (!current) {
        onRemoved();
        return;
      }
      setWorkspaces(latest.workspaces);
      setClient(current);
      setMode(current.access.selection.mode);
      setSelectedIds(
        current.access.selection.mode === "selected" ? current.access.selection.workspaceIds : [],
      );
      setNotice(null);
    } catch {
      setNotice("reloadFailed");
    } finally {
      requestInProgress.current = false;
      setPending(null);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.identity}>
        <Text accessibilityRole="header" style={styles.clientName}>
          {client.clientName?.trim() || "Unnamed client"}
        </Text>
        <Text selectable style={styles.detail}>
          Client ID {client.clientId}
        </Text>
        <Text style={styles.currentAccess}>
          Current access: {accessSummary(access.selection, workspaces)}
        </Text>
      </View>
      <Text accessibilityRole="header" style={styles.groupLabel}>
        Workspace access
      </Text>
      <View style={styles.options}>
        {MODE_OPTIONS.map((option) => (
          <View key={option.mode}>
            <Choice
              label={option.label}
              description={option.description}
              checked={mode === option.mode}
              disabled={disabled}
              role="radio"
              onPress={() => {
                setMode(option.mode);
                setNotice(null);
              }}
            />
            {option.mode === "selected" && mode === "selected" && (
              <View style={styles.workspaces}>
                {workspaces.length === 0 && (
                  <Text style={styles.detail}>You don’t have any workspaces to select.</Text>
                )}
                {workspaces.map(({ id, name, role }) => (
                  <Choice
                    key={id}
                    label={name}
                    description={WORKSPACE_ROLES[role]}
                    checked={selectedIds.includes(id)}
                    disabled={disabled}
                    role="checkbox"
                    onPress={() => {
                      setSelectedIds((ids) =>
                        ids.includes(id)
                          ? ids.filter((selectedId) => selectedId !== id)
                          : [...ids, id],
                      );
                      setNotice(null);
                    }}
                  />
                ))}
                {workspaces.length > 0 && selectedIds.length === 0 && (
                  <Text style={styles.detail}>Select at least one workspace to save access.</Text>
                )}
              </View>
            )}
          </View>
        ))}
      </View>
      {notice && (
        <Text
          accessibilityRole={notice === "saved" ? "text" : "alert"}
          accessibilityLiveRegion="polite"
          style={notice === "saved" ? styles.success : styles.error}
        >
          {STATUS_TEXT[notice]}
        </Text>
      )}
      {needsReload ? (
        <Action
          label={pending === "reload" ? "Reloading…" : "Reload connection"}
          busy={pending === "reload"}
          disabled={pending !== null}
          onPress={reload}
        />
      ) : (
        <Action
          label={pending === "save" ? "Saving…" : "Save access"}
          busy={pending === "save"}
          disabled={!canSave}
          onPress={save}
        />
      )}
    </View>
  );
}

function ConnectionsList() {
  const [data, setData] = useState<McpConnectionsDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<McpConnectionsDTO>(CONNECTIONS_PATH).then(
      (result) => {
        if (active) setData(result);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  if (failed) {
    return (
      <View style={styles.status}>
        <Text accessibilityRole="alert" style={styles.error}>
          Could not load AI connections.
        </Text>
        <Action
          label="Try again"
          onPress={() => {
            setFailed(false);
            setAttempt((count) => count + 1);
          }}
        />
      </View>
    );
  }
  if (!data) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.primary} />
        <Text accessibilityLiveRegion="polite" style={styles.detail}>
          Loading AI connections…
        </Text>
      </View>
    );
  }
  if (!data.clients.length) {
    return <Text style={styles.detail}>You haven’t connected any AI clients yet.</Text>;
  }
  return data.clients.map((client) => (
    <ConnectionCard
      key={client.clientId}
      initialClient={client}
      initialWorkspaces={data.workspaces}
      onRemoved={() =>
        setData(
          (current) =>
            current && {
              ...current,
              clients: current.clients.filter(({ clientId }) => clientId !== client.clientId),
            },
        )
      }
    />
  ));
}

export default function AiConnections() {
  const { data: session } = useSession();
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.nav}>
        <HeaderIconButton
          icon="chevron-back"
          variant="plain"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/more"))}
        />
        <Text accessibilityRole="header" style={styles.navTitle}>
          AI Connections
        </Text>
        <View style={styles.navSpacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          Choose the workspaces each AI client can access. Saved changes apply to its next request.
        </Text>
        <ConnectionsList key={session?.user?.id} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  nav: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.base,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.hairlineSoft,
  },
  navTitle: { flex: 1, textAlign: "center", ...type$.titleSm, color: colors.ink },
  navSpacer: { width: 34 },
  content: { padding: space.lg, paddingBottom: space.xl, gap: space.base },
  intro: { ...type$.bodyMd, color: colors.body },
  card: {
    padding: space.base,
    borderColor: colors.hairline,
    borderWidth: 1,
    borderRadius: radius.lg,
    gap: space.sm,
  },
  identity: { gap: space.xxs },
  clientName: { ...type$.titleMd, color: colors.ink },
  detail: { ...type$.bodySm, color: colors.body },
  currentAccess: { ...type$.bodySm, color: colors.ink, marginTop: space.xxs },
  groupLabel: { ...type$.captionStrong, color: colors.muted, marginTop: space.xs },
  options: { borderTopWidth: 1, borderTopColor: colors.hairlineSoft },
  choice: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    paddingVertical: space.xs,
    gap: space.sm,
    borderRadius: radius.sm,
  },
  choicePressed: { backgroundColor: colors.surfaceStrong },
  choiceCopy: { flex: 1 },
  choiceLabel: { ...type$.titleSm, color: colors.ink },
  workspaces: {
    marginStart: space.lg + space.xs,
    padding: space.xs,
    backgroundColor: colors.surfaceSoft,
    borderRadius: radius.md,
  },
  button: {
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    padding: space.sm,
    backgroundColor: colors.navy,
    borderRadius: radius.pill,
  },
  buttonPressed: { opacity: 0.8 },
  buttonDisabled: { backgroundColor: colors.surfaceStrong },
  buttonText: { ...type$.button, color: colors.onDark, textAlign: "center" },
  buttonTextDisabled: { color: colors.body },
  status: { gap: space.sm },
  loading: { flexDirection: "row", alignItems: "center", gap: space.xs },
  success: { ...type$.bodySm, color: colors.up },
  error: { ...type$.bodySm, color: colors.down },
});
