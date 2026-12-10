CREATE TABLE "material_documents" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "index_fingerprint" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "material_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "material_documents_key_key" ON "material_documents"("key");
CREATE INDEX "materials_index_document_idx" ON "memories" ((metadata->>'documentId'))
    WHERE metadata->>'corpus' = 'materials-v1';
