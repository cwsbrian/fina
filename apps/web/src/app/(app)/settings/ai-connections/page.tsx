"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  isApiError,
  McpConnectionAccessBody,
  type McpConnectedClientDTO,
  type McpConnectionsDTO,
  type McpWorkspaceChange,
  type WorkspaceSummary,
} from "@fina/shared";
import { McpWorkspacePicker } from "../../../../components/McpWorkspacePicker";
import { apiFetch } from "../../../../lib/api";
import styles from "../settings.module.css";
import connectionStyles from "./connections.module.css";
import { ApiKeys } from "./ApiKeys";

function ConnectionForm({
  client,
  workspaces,
  reload,
}: {
  client: McpConnectedClientDTO;
  workspaces: WorkspaceSummary[];
  reload: () => void;
}) {
  const [access, setAccess] = useState(client.access);
  const [selection, setSelection] = useState(access.selection);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<"saved" | "failed" | "conflict" | null>(null);
  const dirty = JSON.stringify(selection) !== JSON.stringify(access.selection);
  const canSave = dirty && (selection.mode !== "selected" || selection.workspaceIds.length > 0);

  async function save() {
    if (busy || !canSave) return;
    setBusy(true);
    setNotice(null);
    try {
      const change = McpConnectionAccessBody.parse({
        clientId: client.clientId,
        access: { version: access.version, selection },
      });
      const saved = await apiFetch<McpWorkspaceChange>("/mcp/connections", {
        method: "PUT",
        body: JSON.stringify(change),
      });
      setAccess(saved);
      setSelection(saved.selection);
      setNotice("saved");
    } catch (error) {
      setNotice(isApiError(error) && error.status === 409 ? "conflict" : "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.card} ${styles.cardGap} ${connectionStyles.card}`}>
      <h3 className={styles.sectionTitle}><bdi>{client.clientName?.trim() || "Unnamed client"}</bdi></h3>
      <p className={styles.cardText}>Client ID <bdi dir="ltr">{client.clientId}</bdi></p>
      {!!client.unavailableWorkspaceCount && access.version === client.access.version && (
        <p className={styles.cardText}>Some approved workspaces are unavailable. Saving a new selection removes those approvals.</p>
      )}
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <McpWorkspacePicker workspaces={workspaces} selection={selection}
          onChange={(next) => { setSelection(next); setNotice(null); }} disabled={busy || notice === "conflict"} allowPause />
        {notice === "saved" && <p role="status" className={styles.fieldHelper}>Workspace access saved.</p>}
        {notice === "failed" && <p role="alert" className={styles.fieldError}>Could not save workspace access. Try again.</p>}
        {notice === "conflict" && <p role="alert" className={styles.fieldError}>Access changed in another tab. Reload this page to see the latest selection.</p>}
        <div className={styles.formActions}>
          {notice === "conflict" ? (
            <button className="fi-btn" type="button" onClick={reload}>Reload connections</button>
          ) : (
            <button className="fi-btn fi-btn--primary" type="submit" disabled={busy || !canSave}>
              {busy ? "Saving…" : "Save access"}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

export default function AiConnectionsPage() {
  const [data, setData] = useState<McpConnectionsDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setData(null);
    setFailed(false);
    apiFetch<McpConnectionsDTO>("/mcp/connections").then(setData).catch(() => setFailed(true));
  }, []);

  useEffect(load, [load]);

  return (
    <div className={styles.container}>
      <header className={styles.head}>
        <Link className={`fi-link ${connectionStyles.back}`} href="/settings/account">Back to Account</Link>
        <h1 className={styles.title}>AI connections</h1>
        <p className={styles.sub}>
          Choose the workspaces each client can access. Saved changes apply to its next request, even if it’s already connected.
        </p>
      </header>
      {failed ? (
        <p className={styles.loadError} role="alert">
          Could not load AI connections. <button className="fi-link" type="button" onClick={load}>Try again</button>
        </p>
      ) : !data ? (
        <p role="status">Loading AI connections…</p>
      ) : (
        <>
          <ApiKeys workspaces={data.workspaces} />
          <section className={styles.section} aria-labelledby="oauth-connections-title">
            <h2 id="oauth-connections-title" className={styles.sectionTitle}>OAuth connections</h2>
            {data.clients.length === 0 && <p>You haven’t connected any OAuth clients yet.</p>}
            {data.clients.map((client) => (
              <ConnectionForm key={client.clientId} client={client} workspaces={data.workspaces} reload={load} />
            ))}
          </section>
        </>
      )}
    </div>
  );
}
