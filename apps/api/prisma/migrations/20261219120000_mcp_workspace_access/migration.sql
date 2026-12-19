CREATE TYPE "McpWorkspaceMode" AS ENUM ('all', 'selected', 'paused');

CREATE TABLE "mcp_workspace_access" (
    "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "clientId" TEXT NOT NULL REFERENCES "oauthClient"("clientId") ON DELETE CASCADE ON UPDATE CASCADE,
    "mode" "McpWorkspaceMode" NOT NULL,
    "workspaceIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "version" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "mcp_workspace_access_pkey" PRIMARY KEY ("userId", "clientId"),
    CONSTRAINT "mcp_workspace_access_selection_check"
      CHECK (("mode" = 'selected') = (cardinality("workspaceIds") > 0))
);

CREATE INDEX "mcp_workspace_access_clientId_idx" ON "mcp_workspace_access"("clientId");

-- Only consents already recorded when the migration runs inherit All.
INSERT INTO "mcp_workspace_access" ("userId", "clientId", "mode")
SELECT DISTINCT "userId", "clientId", 'all'::"McpWorkspaceMode"
FROM "oauthConsent"
WHERE "userId" IS NOT NULL AND "scopes" && ARRAY['mcp:read', 'mcp:write']::TEXT[];

-- Older briefs covered all of a user's workspaces. An unbound thread could
-- later be bound to one workspace, and subsequent replies could quote the
-- brief. Exclude the whole history from MCP when its scope is ambiguous.
ALTER TABLE "chat_threads" ADD COLUMN "mcpScopeAmbiguous" BOOLEAN NOT NULL DEFAULT false;

UPDATE "chat_threads" AS thread
SET "mcpScopeAmbiguous" = true
FROM "chat_messages" AS message
JOIN "briefs" AS brief ON brief."messageId" = message.id
WHERE message."threadId" = thread.id
  AND (
    brief."workspaceId" IS DISTINCT FROM thread."workspaceId"
    OR brief."workspaceId" IS NULL
    OR brief."createdAt" < COALESCE((
      SELECT MAX(finished_at)::timestamp
      FROM "_prisma_migrations"
      WHERE migration_name = '20260727120000_workspace_canonical_chat'
        AND finished_at IS NOT NULL
        AND rolled_back_at IS NULL
    ), 'infinity')
  );
