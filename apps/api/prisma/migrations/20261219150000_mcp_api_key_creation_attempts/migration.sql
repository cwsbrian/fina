-- CreateTable
CREATE TABLE "mcp_api_key_creations" (
    "userId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "keyId" TEXT,

    CONSTRAINT "mcp_api_key_creations_pkey" PRIMARY KEY ("userId","requestId")
);

-- CreateIndex
CREATE UNIQUE INDEX "mcp_api_key_creations_keyId_key" ON "mcp_api_key_creations"("keyId");

-- AddForeignKey
ALTER TABLE "mcp_api_key_creations" ADD CONSTRAINT "mcp_api_key_creations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_api_key_creations" ADD CONSTRAINT "mcp_api_key_creations_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "mcp_api_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;
