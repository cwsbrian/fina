"use client";

import React, { useEffect, useState } from "react";
import { MCP_WORKSPACE_SCOPES, type McpConsentInfoDTO, type McpWorkspaceChange } from "@fina/shared";
import { authClient } from "../../../auth/client";
import { McpWorkspacePicker } from "../../../components/McpWorkspacePicker";
import { WebIcon, type IconName } from "../../../components/WebIcon";
import authStyles from "../../../components/auth.module.css";
import { apiFetch } from "../../../lib/api";
import styles from "./consent.module.css";

const permissions: {
  scope: string;
  icon: IconName;
  title: string;
  description: string;
}[] = [
  {
    scope: "mcp:read",
    icon: "eye",
    title: "Read Fina data",
    description: "View accounts, transactions, budgets, and more.",
  },
  {
    scope: "mcp:write",
    icon: "sliders",
    title: "Change Fina data",
    description: "Add, edit, or delete data without another approval prompt from Fina.",
  },
  {
    scope: "offline_access",
    icon: "clock",
    title: "Keep access when you’re away",
    description: "Renew its access without asking you to sign in again.",
  },
  {
    scope: "openid",
    icon: "user",
    title: "Identify your Fina account",
    description: "Confirm which Fina account you signed in with.",
  },
  {
    scope: "profile",
    icon: "user",
    title: "Read your Fina profile",
    description: "See basic profile information such as your name.",
  },
];

type RequestState =
  | { status: "loading" | "invalid" }
  | { status: "verified"; info: McpConsentInfoDTO };
type Decision = "allow" | "deny";

export default function McpConsentPage() {
  const [request, setRequest] = useState<RequestState>({ status: "loading" });
  const [decision, setDecision] = useState<Decision | null>(null);
  const [submissionError, setSubmissionError] = useState(false);
  const [selection, setSelection] = useState<McpWorkspaceChange["selection"]>({
    mode: "selected",
    workspaceIds: [],
  });

  useEffect(() => {
    let active = true;
    apiFetch<McpConsentInfoDTO>(`/mcp/consent-info${window.location.search}`)
      .then((info) => {
        if (!active) return;
        const saved = info.access?.selection;
        if (saved && saved.mode !== "paused") setSelection(saved);
        setRequest({ status: "verified", info });
      })
      .catch(() => {
        if (active) setRequest({ status: "invalid" });
      });
    return () => {
      active = false;
    };
  }, []);

  const info = request.status === "verified" ? request.info : null;
  const clientName = info?.clientName?.trim();
  const scopes = new Set(info?.scope?.split(/\s+/));
  const needsWorkspaceAccess = MCP_WORKSPACE_SCOPES.some((scope) => scopes.has(scope));
  const requestedPermissions = permissions.filter(({ scope }) => scopes.has(scope));
  const actionsDisabled = !info || decision !== null;
  const canAllow = !needsWorkspaceAccess || selection.mode === "all" ||
    (selection.mode === "selected" && selection.workspaceIds.length > 0);

  async function decide(choice: Decision) {
    if (request.status !== "verified" || decision || (choice === "allow" && !canAllow)) return;
    setDecision(choice);
    setSubmissionError(false);
    try {
      // Better Auth sends the signed query from this URL and handles the redirect.
      const response = choice === "allow" && needsWorkspaceAccess
        ? await authClient.oauth2.consent({ accept: true }, {
            body: { workspaceAccess: { version: request.info.access?.version ?? null, selection } },
          })
        : await authClient.oauth2.consent({ accept: choice === "allow" });
      if (response.error) throw response.error;
    } catch {
      setSubmissionError(true);
      setDecision(null);
    }
  }

  return (
    <div className={authStyles.page}>
      <main className={`${authStyles.body} ${styles.body}`}>
        <section className={`${authStyles.card} ${authStyles.cardWide} ${styles.card}`} aria-labelledby="consent-title">
          <header>
            <img src="/branding/fina-wordmark.png" alt="Fina" className={`${authStyles.brandLogo} ${styles.logo}`} />
            <h1 id="consent-title" className={authStyles.title}>Connect to Fina</h1>
            {info && (
              <p className={`${authStyles.sub} ${styles.intro}`}>
                {clientName ? (
                  <>A client calling itself <strong>“<bdi>{clientName}</bdi>”</strong> is requesting access to Fina.</>
                ) : (
                  "An unnamed client is requesting access to Fina."
                )}
              </p>
            )}
          </header>

          {request.status === "loading" && (
            <p className={styles.status} role="status">Checking the connection request…</p>
          )}
          {request.status === "invalid" && (
            <div className={`${authStyles.banner} ${authStyles.bannerDanger} ${styles.error}`} role="alert">
              <span className={authStyles.bannerIcon}><WebIcon name="alert" size={18} /></span>
              <div className={authStyles.bannerBody}>
                <p className={authStyles.bannerTitle}>Could not verify this request</p>
                <p className={authStyles.bannerSub}>Start a new connection from the client and try again.</p>
              </div>
            </div>
          )}

          {info && (
            <>
              <h2 className={styles.permissionsTitle}>Requested permissions</h2>
              {requestedPermissions.length > 0 ? (
                <ul className={styles.permissions} role="list">
                  {requestedPermissions.map(({ scope, icon, title, description }) => (
                    <li key={scope} className={styles.permission}>
                      <span className={scope === "mcp:write" ? styles.writeIcon : styles.permissionIcon}>
                        <WebIcon name={icon} size={18} />
                      </span>
                      <div>
                        <p className={styles.permissionTitle}>{title}</p>
                        <p className={styles.permissionDescription}>{description}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.status}>No permissions were listed in the request.</p>
              )}

              {needsWorkspaceAccess && (
                <div className={styles.workspacePicker}>
                  {!!info.unavailableWorkspaceCount && (
                    <p className={styles.guidance}>Some previously approved workspaces are unavailable. This approval replaces the prior selection.</p>
                  )}
                  <McpWorkspacePicker workspaces={info.workspaces} selection={selection}
                    onChange={setSelection} disabled={decision !== null} />
                </div>
              )}

              <details className={styles.details}>
                <summary>
                  Connection details
                  <WebIcon name="chevDown" size={16} />
                </summary>
                <dl>
                  <dt>Client ID</dt>
                  <dd><bdi dir="ltr">{info.clientId}</bdi></dd>
                  <dt>Redirect URL</dt>
                  <dd>{info.redirectUri ? <bdi dir="ltr">{info.redirectUri}</bdi> : "None provided"}</dd>
                </dl>
              </details>

              <p className={styles.guidance}>
                Your workspace roles and account permissions still apply. Allow access only if you started this connection.
              </p>
            </>
          )}

          {submissionError && (
            <p className={styles.submissionError} role="alert">
              Could not send your decision. Try again or start a new connection from the client.
            </p>
          )}
          <div className={styles.actions}>
            <button type="button" className={authStyles.btnOutlineFull} disabled={actionsDisabled} onClick={() => decide("deny")}>
              {decision === "deny" ? "Denying…" : "Deny"}
            </button>
            <button type="button" className={authStyles.btn} disabled={actionsDisabled || !canAllow} onClick={() => decide("allow")}>
              {decision === "allow" ? "Allowing…" : "Allow access"}
            </button>
          </div>
          <p className={styles.announcer} role="status">{decision && "Sending your decision…"}</p>
        </section>
      </main>
    </div>
  );
}
