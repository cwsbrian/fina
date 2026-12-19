import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  findNodeHandle,
  Alert,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { randomUUID } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import {
  isApiError,
  McpConnectionAccessBody,
  MCP_API_KEY_DEFAULT_EXPIRATION,
  MCP_API_KEY_EXPIRATIONS,
  MCP_API_KEY_EXPIRATION_LABELS,
  McpApiKeyCreateBody,
  MCP_API_KEYS_PATH as API_KEYS_PATH,
  mcpApiKeySaveError,
  submitMcpApiKey,
  McpApiKeyUpdateBody,
  type McpApiKeyDTO,
  type McpApiKeyExpiration,
  type McpApiKeyPermission,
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
  restoreFocus = false,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  busy?: boolean;
  restoreFocus?: boolean;
  onPress: () => void;
}) {
  const target = useRef<View>(null);
  useEffect(() => {
    if (restoreFocus) focusAccessibility(target.current);
  }, [restoreFocus]);
  return (
    <Pressable
      ref={target}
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

function WorkspaceChoices({ mode, workspaces, selectedIds, disabled, allowPause, onModeChange, onSelectionChange }: {
  mode: Selection["mode"];
  workspaces: Workspaces;
  selectedIds: string[];
  disabled: boolean;
  allowPause?: boolean;
  onModeChange: (mode: Selection["mode"]) => void;
  onSelectionChange: (ids: string[]) => void;
}) {
  return (
    <>
      <Text accessibilityRole="header" style={styles.groupLabel}>
        Workspace access
      </Text>
      <View style={styles.options}>
        {MODE_OPTIONS.filter(({ mode }) => allowPause || mode !== "paused").map((option) => (
          <View key={option.mode}>
            <Choice
              label={option.label}
              description={option.description}
              checked={mode === option.mode}
              disabled={disabled}
              role="radio"
              onPress={() => onModeChange(option.mode)}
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
                    onPress={() => onSelectionChange(selectedIds.includes(id)
                      ? selectedIds.filter((selectedId) => selectedId !== id)
                      : [...selectedIds, id])}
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
    </>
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
      setClient({ ...client, access: saved, unavailableWorkspaceCount: 0 });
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
        {!!client.unavailableWorkspaceCount && (
          <Text style={styles.detail}>Some approved workspaces are unavailable. Saving a new selection removes those approvals.</Text>
        )}
      </View>
      <WorkspaceChoices
        mode={mode}
        workspaces={workspaces}
        selectedIds={selectedIds}
        disabled={disabled}
        allowPause
        onModeChange={(next) => { setMode(next); setNotice(null); }}
        onSelectionChange={(next) => { setSelectedIds(next); setNotice(null); }}
      />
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

function focusAccessibility(target: View | Text | null) {
  const handle = findNodeHandle(target);
  if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle);
}

function ApiKeyForm({ apiKey, workspaces, onSave, onRecovered, onCancel }: {
  apiKey?: McpApiKeyDTO;
  workspaces: Workspaces;
  onSave: (key: McpApiKeyDTO, secret?: string) => void;
  onRecovered?: (key: McpApiKeyDTO | null) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(apiKey?.name ?? "");
  const [permission, setPermission] = useState<McpApiKeyPermission>(apiKey?.permission ?? "read");
  const [mode, setMode] = useState(apiKey?.selection.mode ?? "selected");
  const [selectedIds, setSelectedIds] = useState(apiKey?.selection.mode === "selected" ? apiKey.selection.workspaceIds : []);
  const [expiration, setExpiration] = useState<McpApiKeyExpiration>(MCP_API_KEY_DEFAULT_EXPIRATION);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [replaceSelection, setReplaceSelection] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const requestId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const selection = mode === "all" ? { mode } : { mode, workspaceIds: selectedIds };
  const settings = { name, permission };
  const editable = { ...settings, version: apiKey?.version, ...(replaceSelection ? { selection } : {}) };
  const creatable = { ...settings, selection, expiration };
  const canSave = apiKey
    ? McpApiKeyUpdateBody.safeParse(editable).success
    : McpApiKeyCreateBody.omit({ requestId: true }).safeParse(creatable).success;
  const lockFields = busy || unconfirmed;

  async function save() {
    if (inFlight.current || !canSave) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      if (apiKey) {
        const body = JSON.stringify(McpApiKeyUpdateBody.parse(editable));
        onSave(await apiFetch<McpApiKeyDTO>(`${API_KEYS_PATH}/${apiKey.id}`, { method: "PATCH", body }));
      } else {
        requestId.current ??= randomUUID();
        const body = McpApiKeyCreateBody.parse({ ...creatable, requestId: requestId.current });
        const result = await submitMcpApiKey(apiFetch, body, unconfirmed);
        if (!result) {
          setUnconfirmed(true);
          AccessibilityInfo.announceForAccessibility("Creation outcome unknown. Retry the same request.");
        } else if ("secret" in result) {
          onSave(result.key, result.secret);
        } else {
          onRecovered?.(result.key);
        }
      }
    } catch (err) {
      requestId.current = null;
      setUnconfirmed(false);
      setError(mcpApiKeySaveError(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Text style={styles.groupLabel}>Key name</Text>
      <TextInput autoFocus accessibilityLabel="Key name" value={name} onChangeText={setName} maxLength={80}
        editable={!lockFields} placeholder="Weekly spending agent" placeholderTextColor={colors.muted} style={styles.input} />
      <Text style={styles.groupLabel}>Permission</Text>
      <Choice role="radio" label="Read only" checked={permission === "read"} disabled={lockFields} onPress={() => setPermission("read")} />
      <Choice role="radio" label="Read and write" checked={permission === "read_write"} disabled={lockFields} onPress={() => setPermission("read_write")} />
      {!apiKey && <>
        <Text style={styles.groupLabel}>Expiration</Text>
        {MCP_API_KEY_EXPIRATIONS.map((option) => (
          <Choice key={option} role="radio" label={MCP_API_KEY_EXPIRATION_LABELS[option]}
            checked={expiration === option} disabled={lockFields} onPress={() => setExpiration(option)} />
        ))}
      </>}
      {apiKey && <Choice role="checkbox" label="Replace workspace selection" checked={replaceSelection}
        disabled={lockFields} onPress={() => setReplaceSelection(!replaceSelection)} />}
      {(!apiKey || replaceSelection) && (
        <WorkspaceChoices mode={mode} workspaces={workspaces} selectedIds={selectedIds} disabled={lockFields}
          onModeChange={(next) => { if (next !== "paused") setMode(next); }} onSelectionChange={setSelectedIds} />
      )}
      {unconfirmed && <Text accessibilityRole="alert" style={styles.error}>
        Fina couldn’t confirm whether the key was created. Retry the same request to check without creating a duplicate.
      </Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Action label={busy ? "Saving…" : unconfirmed ? "Retry same request" : apiKey ? "Save changes" : "Create key"} onPress={save} disabled={busy || !canSave} />
      <Action label="Cancel" onPress={onCancel} disabled={lockFields} />
    </>
  );
}

function ApiKeyCard({ apiKey, workspaces, onSave, onRevoke }: {
  apiKey: McpApiKeyDTO;
  workspaces: Workspaces;
  onSave: (key: McpApiKeyDTO) => void;
  onRevoke: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [restoreEditFocus, setRestoreEditFocus] = useState(false);
  function closeEditor() {
    setRestoreEditFocus(true);
    setEditing(false);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const expired = apiKey.expiresAt !== null && new Date(apiKey.expiresAt).getTime() <= Date.now();

  async function changeAccess(revoke: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path = `${API_KEYS_PATH}/${apiKey.id}`;
      if (revoke) {
        await apiFetch(path, { method: "DELETE" });
        onRevoke();
      } else {
        const body = McpApiKeyUpdateBody.parse({ paused: !apiKey.paused, version: apiKey.version });
        onSave(await apiFetch<McpApiKeyDTO>(path, { method: "PATCH", body: JSON.stringify(body) }));
      }
    } catch (err) {
      setError(isApiError(err) && err.status === 409
        ? "This key changed elsewhere. Reopen AI Connections before editing it."
        : "Could not update this key. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.clientName}>{apiKey.name}</Text>
      <Text style={styles.detail}>
        {apiKey.permission === "read" ? "Read only" : "Read and write"} · {expired ? "Expired" : apiKey.paused ? "Paused" : "Active"}
        {" · "}{apiKey.expiresAt ? `Expires ${new Date(apiKey.expiresAt).toLocaleDateString()}` : "No expiration"}
      </Text>
      <Text style={styles.detail}>{accessSummary(apiKey.selection, workspaces)}</Text>
      {apiKey.unavailableWorkspaceCount > 0 && (
        <Text style={styles.detail}>Some approved workspaces are unavailable. Access resumes if you rejoin them. Replacing the selection removes those approvals.</Text>
      )}
      {editing ? (
        <ApiKeyForm apiKey={apiKey} workspaces={workspaces} onCancel={closeEditor}
          onSave={(saved) => { onSave(saved); closeEditor(); }} />
      ) : <>
        {!expired && <>
          <Action label="Edit key" restoreFocus={restoreEditFocus} disabled={busy} onPress={() => setEditing(true)} />
          <Action label={apiKey.paused ? "Resume" : "Pause"} disabled={busy} onPress={() => void changeAccess(false)} />
        </>}
        <Action label="Revoke key" disabled={busy} onPress={() => Alert.alert(
          "Revoke API key?",
          "Clients using this key will lose access permanently.",
          [{ text: "Cancel", style: "cancel" }, { text: "Revoke key", style: "destructive", onPress: () => void changeAccess(true) }],
        )} />
      </>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </View>
  );
}

function ApiKeys({ workspaces }: { workspaces: Workspaces }) {
  const [keys, setKeys] = useState<McpApiKeyDTO[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [restoreNewFocus, setRestoreNewFocus] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const revealHeading = useRef<Text>(null);
  const recoveryNotice = useRef<Text>(null);

  function closeCreate() {
    setRestoreNewFocus(true);
    setCreating(false);
    setSecret(null);
  }

  function rememberKey(key: McpApiKeyDTO) {
    setKeys((current) => [key, ...(current ?? []).filter((entry) => entry.id !== key.id)]);
  }

  useEffect(() => {
    let active = true;
    apiFetch<McpApiKeyDTO[]>(API_KEYS_PATH).then(
      (result) => { if (active) setKeys(result); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [attempt]);

  return (
    <>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.clientName}>MCP API keys</Text>
        {failed ? (
          <>
            <Text accessibilityRole="alert" style={styles.error}>Could not load keys.</Text>
            <Action label="Try again" onPress={() => { setFailed(false); setAttempt(attempt + 1); }} />
          </>
        ) : keys === null ? (
          <ActivityIndicator color={colors.primary} />
        ) : secret ? (
          <>
            <Text ref={revealHeading} accessible accessibilityRole="header" style={styles.groupLabel}
              onLayout={() => focusAccessibility(revealHeading.current)}>Your new API key</Text>
            <Text style={styles.detail}>Press and hold to copy the key. Fina only shows it once. Use it as your MCP Bearer token.</Text>
            <Text selectable style={styles.input}>{secret}</Text>
            <Action label="Done" onPress={closeCreate} />
          </>
        ) : creating ? (
          <ApiKeyForm workspaces={workspaces} onCancel={closeCreate} onRecovered={(key) => {
            if (key) rememberKey(key);
            setRestoreNewFocus(false);
            setRecovery(key
              ? "The key was created and is listed below. Its secret couldn’t be recovered. Revoke it and create a replacement if needed."
              : "This request already created a key that has since been revoked.");
            setCreating(false);
          }} onSave={(saved, newSecret) => {
            rememberKey(saved);
            setSecret(newSecret ?? null);
            setCreating(false);
          }} />
        ) : (
          <Action label="New API key" restoreFocus={restoreNewFocus} onPress={() => { setRecovery(null); setCreating(true); }} />
        )}
      </View>
      {recovery && <Text ref={recoveryNotice} accessible style={styles.detail}
        onLayout={() => focusAccessibility(recoveryNotice.current)}>{recovery}</Text>}
      {keys?.map((apiKey) => (
        <ApiKeyCard key={apiKey.id} apiKey={apiKey} workspaces={workspaces}
          onSave={(saved) => setKeys((current) => current?.map((entry) => entry.id === saved.id ? saved : entry) ?? null)}
          onRevoke={() => setKeys((current) => current?.filter((entry) => entry.id !== apiKey.id) ?? null)} />
      ))}
    </>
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
  return (
    <>
      <ApiKeys workspaces={data.workspaces} />
      <Text accessibilityRole="header" style={styles.clientName}>OAuth connections</Text>
      {!data.clients.length && <Text style={styles.detail}>You haven’t connected any OAuth clients yet.</Text>}
      {data.clients.map((client) => (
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
      ))}
    </>
  );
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
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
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
  input: {
    ...type$.bodyMd,
    color: colors.ink,
    borderColor: colors.hairline,
    borderWidth: 1,
    borderRadius: radius.md,
    minHeight: 48,
    padding: space.sm,
  },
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
