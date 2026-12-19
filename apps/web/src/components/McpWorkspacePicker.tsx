"use client";

import React, { useId, useState } from "react";
import type { McpWorkspaceChange, WorkspaceSummary } from "@fina/shared";
import styles from "./mcp-workspace-picker.module.css";

type Selection = McpWorkspaceChange["selection"];

export function McpWorkspacePicker({
  workspaces,
  selection,
  onChange,
  disabled,
  allowPause = false,
}: {
  workspaces: WorkspaceSummary[];
  selection: Selection;
  onChange: (selection: Selection) => void;
  disabled?: boolean;
  allowPause?: boolean;
}) {
  const group = useId();
  const [lastSelectedIds, setLastSelectedIds] = useState(
    selection.mode === "selected" ? selection.workspaceIds : [],
  );

  return (
    <fieldset className={styles.picker} disabled={disabled}>
      <legend>Workspaces</legend>
      <label className={styles.option}>
        <input type="radio" name={group} checked={selection.mode === "all"} onChange={() => onChange({ mode: "all" })} />
        <span>
          <strong>All workspaces</strong>
          <span className={styles.description}>Includes workspaces you join or create later.</span>
        </span>
      </label>
      <label className={styles.option}>
        <input type="radio" name={group} checked={selection.mode === "selected"}
          onChange={() => onChange({ mode: "selected", workspaceIds: lastSelectedIds })} />
        <span>
          <strong>Select workspaces</strong>
          <span className={styles.description}>Access stays limited to the workspaces you select.</span>
        </span>
      </label>
      {selection.mode === "selected" && (
        workspaces.length === 0 ? (
          <p className={styles.empty}>You don’t have any workspaces to select.</p>
        ) : (
          <ul className={styles.workspaces} role="list">
            {workspaces.map(({ id, name, role }) => (
              <li key={id}>
                <label className={styles.option}>
                  <input type="checkbox" checked={selection.workspaceIds.includes(id)} onChange={(event) => {
                    const workspaceIds = event.target.checked
                      ? [...selection.workspaceIds, id]
                      : selection.workspaceIds.filter((workspaceId) => workspaceId !== id);
                    setLastSelectedIds(workspaceIds);
                    onChange({ mode: "selected", workspaceIds });
                  }} />
                  <span>
                    <bdi>{name}</bdi>
                    <span className={styles.role}>{role}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )
      )}
      {allowPause && (
        <label className={styles.option}>
          <input type="radio" name={group} checked={selection.mode === "paused"} onChange={() => onChange({ mode: "paused" })} />
          <span><strong>Pause access</strong></span>
        </label>
      )}
    </fieldset>
  );
}
