"use client";

import { useEffect, useState } from "react";
import { authClient } from "../../../auth/client";
import { apiFetch } from "../../../lib/api";
import type { McpConsentInfoDTO } from "@fina/shared";


export default function McpConsentPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<McpConsentInfoDTO | null>(null);

  useEffect(() => {
    apiFetch<McpConsentInfoDTO>(`/mcp/consent-info${window.location.search}`)
      .then(setInfo)
      .catch(() => setError("Could not verify the authorization request."));
  }, []);

  async function decide(accept: boolean) {
    setBusy(true);
    setError(null);
    try {
      // The OAuth client plugin sends the signed authorization query from this URL.
      const response = await authClient.oauth2.consent({ accept });
      if (response.error) setError(response.error.message ?? "Authorization failed");
    } catch {
      setError("Authorization failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 520, margin: "10vh auto", padding: 24, fontFamily: "sans-serif" }}>
      <h1>Connect an AI client to Fina?</h1>
      {info && <p>{info.clientName ? `A client calling itself “${info.clientName}”` : "An AI client"} is requesting access. Client ID: {info.clientId}. Redirect: {info.redirectUri ?? "none"}. Requested permissions: {info.scope ?? "none"}.</p>}
      <p>If the requested permissions include write access, this client can change Fina data in workspaces you can access without asking you again for each action. Fina still checks your workspace role and account permissions on every request.</p>
      <p>Approve only if you started this connection.</p>
      {error && <p role="alert">{error}</p>}
      <div style={{ display: "flex", gap: 12 }}>
        <button type="button" disabled={busy || !info} onClick={() => decide(true)}>Allow access</button>
        <button type="button" disabled={busy} onClick={() => decide(false)}>Deny</button>
      </div>
    </main>
  );
}
