-- CreateEnum
CREATE TYPE "McpApiKeyPermission" AS ENUM ('read', 'read_write');

-- CreateTable
CREATE TABLE "mcp_api_keys" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permission" "McpApiKeyPermission" NOT NULL,
    "allWorkspaces" BOOLEAN NOT NULL,
    "workspaceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "mcp_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mcp_api_keys_digest_key" ON "mcp_api_keys"("digest");

-- CreateIndex
CREATE INDEX "mcp_api_keys_userId_createdAt_idx" ON "mcp_api_keys"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "mcp_api_keys" ADD CONSTRAINT "mcp_api_keys_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
