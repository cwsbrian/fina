"use client";

import { useEffect, useRef, useState } from "react";
import {
  MCP_API_KEY_DEFAULT_EXPIRATION,
  MCP_API_KEY_EXPIRATIONS,
  MCP_API_KEY_EXPIRATION_LABELS,
  McpApiKeyCreateBody,
  MCP_API_KEYS_PATH as PATH,
  mcpApiKeySaveError,
  submitMcpApiKey,
  McpApiKeyUpdateBody,
  isApiError,
  type McpApiKeyDTO,
  type McpApiKeyExpiration,
  type McpApiKeyPermission,
  type McpWorkspaceSelection,
  type WorkspaceSummary,
} from "@fina/shared";
import { McpWorkspacePicker } from "../../../../components/McpWorkspacePicker";
import { apiFetch } from "../../../../lib/api";
import styles from "../settings.module.css";
import connectionStyles from "./connections.module.css";

function KeyForm({
  apiKey,
  workspaces,
  onSaved,
  onRecovered,
  onCancel,
}: {
  apiKey?: McpApiKeyDTO;
  workspaces: WorkspaceSummary[];
  onSaved: (key: McpApiKeyDTO, secret?: string) => void;
  onRecovered?: (key: McpApiKeyDTO | null) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(apiKey?.name ?? "");
  const [permission, setPermission] = useState<McpApiKeyPermission>(apiKey?.permission ?? "read");
  const [selection, setSelection] = useState<McpWorkspaceSelection>(apiKey?.selection ?? { mode: "selected", workspaceIds: [] });
  const [expiration, setExpiration] = useState<McpApiKeyExpiration>(MCP_API_KEY_DEFAULT_EXPIRATION);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [replaceSelection, setReplaceSelection] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const requestId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);

  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (unconfirmed && !busy && document.activeElement === document.body) {
      submitRef.current?.focus({ preventScroll: true });
    }
  }, [busy, unconfirmed]);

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
        const saved = await apiFetch<McpApiKeyDTO>(`${PATH}/${apiKey.id}`, { method: "PATCH", body });
        onSaved(saved);
      } else {
        requestId.current ??= crypto.randomUUID();
        const body = McpApiKeyCreateBody.parse({ ...creatable, requestId: requestId.current });
        const result = await submitMcpApiKey(apiFetch, body, unconfirmed);
        if (!result) {
          setUnconfirmed(true);
        } else if ("secret" in result) {
          onSaved(result.key, result.secret);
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
    <form className={connectionStyles.keyForm} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Key name</span>
        <input ref={inputRef} className={styles.input} value={name} onChange={(event) => setName(event.target.value)} disabled={lockFields}
          required maxLength={80} placeholder="Weekly spending agent" />
      </label>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Permission</span>
        <select className={styles.select} value={permission} disabled={lockFields}
          onChange={(event) => setPermission(event.target.value as McpApiKeyPermission)}>
          <option value="read">Read only</option>
          <option value="read_write">Read and write</option>
        </select>
      </label>
      {!apiKey && (
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Expiration</span>
          <select className={styles.select} value={expiration} disabled={lockFields}
            onChange={(event) => setExpiration(event.target.value as McpApiKeyExpiration)}>
            {MCP_API_KEY_EXPIRATIONS.map((option) => <option key={option} value={option}>{MCP_API_KEY_EXPIRATION_LABELS[option]}</option>)}
          </select>
          {expiration === "never" && <span className={styles.fieldHelper}>This key stays active until you pause or revoke it.</span>}
        </label>
      )}
      {apiKey && (
        <label>
          <input type="checkbox" checked={replaceSelection} disabled={lockFields}
            onChange={(event) => setReplaceSelection(event.target.checked)} /> Replace workspace selection
        </label>
      )}
      {(!apiKey || replaceSelection) && (
        <McpWorkspacePicker workspaces={workspaces} selection={selection} disabled={lockFields}
          onChange={(next) => { if (next.mode !== "paused") setSelection(next); }} />
      )}
      {unconfirmed && (
        <p role="alert" className={styles.fieldError}>
          Fina couldn’t confirm whether the key was created. Retry the same request to check without creating a duplicate.
        </p>
      )}
      {error && <p className={styles.fieldError} role="alert">{error}</p>}
      <div className={styles.formActions}>
        <button className="fi-btn" type="button" onClick={onCancel} disabled={lockFields}>Cancel</button>
        <button ref={submitRef} className="fi-btn fi-btn--primary" type="submit" disabled={busy || !canSave}>
          {busy ? "Saving…" : unconfirmed ? "Retry same request" : apiKey ? "Save changes" : "Create key"}
        </button>
      </div>
    </form>
  );
}

function OneTimeKey({ secret, onDismiss }: { secret: string; onDismiss: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [copyMessage, setCopyMessage] = useState("");
  useEffect(() => input.current?.focus({ preventScroll: true }), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopyMessage("Key copied.");
    } catch {
      input.current?.select();
      setCopyMessage("Key selected. Use your browser’s copy shortcut.");
    }
  }

  return (
    <div className={connectionStyles.keyForm}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Your new API key</span>
        <input ref={input} className={styles.input} value={secret} readOnly spellCheck={false} autoComplete="off" />
      </label>
      <p className={styles.cardText}>Copy the key now. Fina only shows it once. Use it as the Bearer token for your MCP connection.</p>
      <div className={styles.formActions}>
        <button type="button" className="fi-btn" onClick={onDismiss}>Done</button>
        <button type="button" className="fi-btn fi-btn--primary" onClick={() => void copy()}>Copy key</button>
      </div>
      {copyMessage && <p role="status" className={styles.fieldHelper}>{copyMessage}</p>}
    </div>
  );
}

function KeyCard({
  apiKey,
  workspaces,
  onSaved,
  onRevoked,
}: {
  apiKey: McpApiKeyDTO;
  workspaces: WorkspaceSummary[];
  onSaved: (key: McpApiKeyDTO) => void;
  onRevoked: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const restoreEditFocus = useRef(false);
  function closeEditor() {
    restoreEditFocus.current = true;
    setEditing(false);
  }
  useEffect(() => {
    if (!editing && restoreEditFocus.current) {
      restoreEditFocus.current = false;
      editButton.current?.focus({ preventScroll: true });
    }
  }, [editing]);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { id, name, permission, selection, expiresAt, paused, version } = apiKey;
  const expired = expiresAt !== null && new Date(expiresAt).getTime() <= Date.now();
  const selectedNames = selection.mode === "selected"
    ? workspaces.filter((workspace) => selection.workspaceIds.includes(workspace.id)).map((workspace) => workspace.name)
    : [];

  async function changeAccess(revoke: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (revoke) {
        await apiFetch(`${PATH}/${id}`, { method: "DELETE" });
        onRevoked();
      } else {
        const body = McpApiKeyUpdateBody.parse({ paused: !paused, version });
        onSaved(await apiFetch<McpApiKeyDTO>(`${PATH}/${id}`, { method: "PATCH", body: JSON.stringify(body) }));
      }
    } catch (err) {
      setError(isApiError(err) && err.status === 409
        ? "This key changed elsewhere. Reload the page before editing it."
        : "Could not update this key. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.card} ${styles.cardGap} ${connectionStyles.card}`}>
      <h3 className={styles.sectionTitle}><bdi>{name}</bdi></h3>
      <p className={styles.cardText}>
        {permission === "read" ? "Read only" : "Read and write"} · {expired ? "Expired" : paused ? "Paused" : "Active"}
        {" · "}{expiresAt ? `Expires ${new Date(expiresAt).toLocaleDateString()}` : "No expiration"}
      </p>
      <p className={styles.cardText}>{selection.mode === "all" ? "All workspaces, including future workspaces" : selectedNames.join(", ") || "No current workspaces"}</p>
      {apiKey.unavailableWorkspaceCount > 0 && (
        <p className={styles.cardText}>Some approved workspaces are unavailable. Access resumes if you rejoin them. Replacing the selection removes those approvals.</p>
      )}
      {editing ? (
        <KeyForm apiKey={apiKey} workspaces={workspaces} onCancel={closeEditor}
          onSaved={(saved) => { onSaved(saved); closeEditor(); }} />
      ) : confirmRevoke ? (
        <div className={connectionStyles.keyForm}>
          <p className={styles.cardText}>Revoke this key permanently? Clients using it will lose access.</p>
          <div className={styles.formActions}>
            <button type="button" className="fi-btn" onClick={() => setConfirmRevoke(false)} disabled={busy}>Cancel</button>
            <button type="button" className="fi-btn fi-btn--danger" onClick={() => void changeAccess(true)} disabled={busy}>Revoke key</button>
          </div>
        </div>
      ) : (
        <div className={styles.formActions}>
          <button type="button" className="fi-btn" onClick={() => setConfirmRevoke(true)} disabled={busy}>Revoke</button>
          {!expired && <>
            <button type="button" className="fi-btn" onClick={() => void changeAccess(false)} disabled={busy}>{paused ? "Resume" : "Pause"}</button>
            <button ref={editButton} type="button" className="fi-btn" onClick={() => setEditing(true)} disabled={busy}>Edit key</button>
          </>}
        </div>
      )}
      {error && <p className={styles.fieldError} role="alert">{error}</p>}
    </section>
  );
}

export function ApiKeys({ workspaces }: { workspaces: WorkspaceSummary[] }) {
  const [keys, setKeys] = useState<McpApiKeyDTO[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const recoveryNotice = useRef<HTMLParagraphElement>(null);
  const restoreNewFocus = useRef(false);

  function closeCreate() {
    restoreNewFocus.current = true;
    setCreating(false);
    setSecret(null);
  }

  useEffect(() => {
    if (recovery) recoveryNotice.current?.focus({ preventScroll: true });
    else if (!creating && !secret && restoreNewFocus.current) {
      restoreNewFocus.current = false;
      newButton.current?.focus({ preventScroll: true });
    }
  }, [creating, secret, recovery]);

  function rememberKey(key: McpApiKeyDTO) {
    setKeys((current) => [key, ...(current ?? []).filter((entry) => entry.id !== key.id)]);
  }

  useEffect(() => {
    let active = true;
    apiFetch<McpApiKeyDTO[]>(PATH).then(
      (result) => { if (active) setKeys(result); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [attempt]);

  return (
    <section className={styles.section} aria-labelledby="api-keys-title">
      <div className={`${styles.card} ${styles.cardGap} ${connectionStyles.card}`}>
        <h2 id="api-keys-title" className={styles.sectionTitle}>MCP API keys</h2>
        <p className={styles.cardText}>Give an AI client access through an API key. Choose the permissions and workspaces for each key.</p>
        {failed ? (
          <p className={styles.fieldError} role="alert">
            Could not load keys. <button type="button" className="fi-link" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Try again</button>
          </p>
        ) : keys === null ? (
          <p role="status" className={styles.cardText}>Loading keys…</p>
        ) : secret ? (
          <OneTimeKey secret={secret} onDismiss={closeCreate} />
        ) : creating ? (
          <KeyForm workspaces={workspaces} onCancel={closeCreate} onRecovered={(key) => {
            if (key) rememberKey(key);
            setRecovery(key
              ? "The key was created and is listed below. Its secret couldn’t be recovered. Revoke it and create a replacement if needed."
              : "This request already created a key that has since been revoked.");
            setCreating(false);
          }} onSaved={(saved, newSecret) => {
            rememberKey(saved);
            setSecret(newSecret ?? null);
            setCreating(false);
          }} />
        ) : (
          <div className={styles.formActions}>
            <button ref={newButton} type="button" className="fi-btn fi-btn--primary" onClick={() => { setRecovery(null); setCreating(true); }}>New API key</button>
          </div>
        )}
      </div>
      {recovery && <p ref={recoveryNotice} tabIndex={-1} role="status" className={styles.cardText}>{recovery}</p>}
      {keys?.map((apiKey) => (
        <KeyCard key={apiKey.id} apiKey={apiKey} workspaces={workspaces}
          onSaved={(saved) => setKeys((current) => current?.map((entry) => entry.id === saved.id ? saved : entry) ?? null)}
          onRevoked={() => setKeys((current) => current?.filter((entry) => entry.id !== apiKey.id) ?? null)} />
      ))}
    </section>
  );
}
