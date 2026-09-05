-- CreateEnum
CREATE TYPE "MemoryRelationshipType" AS ENUM ('SUPERSEDES', 'REFINES', 'COEXISTS', 'CONSOLIDATES');

-- AlterEnum
ALTER TYPE "MemoryStatus" ADD VALUE 'SUPERSEDED';

-- CreateTable
CREATE TABLE "memory_relationships" (
    "id" UUID NOT NULL,
    "source_memory_id" UUID NOT NULL,
    "target_memory_id" UUID NOT NULL,
    "relationship_type" "MemoryRelationshipType" NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memory_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "memory_relationships_source_memory_id_idx" ON "memory_relationships"("source_memory_id");

-- CreateIndex
CREATE INDEX "memory_relationships_target_memory_id_idx" ON "memory_relationships"("target_memory_id");

-- CreateIndex
CREATE UNIQUE INDEX "memory_relationships_source_memory_id_target_memory_id_rela_key" ON "memory_relationships"("source_memory_id", "target_memory_id", "relationship_type");

-- AddForeignKey
ALTER TABLE "memory_relationships" ADD CONSTRAINT "memory_relationships_source_memory_id_fkey" FOREIGN KEY ("source_memory_id") REFERENCES "memories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_relationships" ADD CONSTRAINT "memory_relationships_target_memory_id_fkey" FOREIGN KEY ("target_memory_id") REFERENCES "memories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A memory can never supersede/refine/coexist-with/consolidate itself. This is
-- not expressible in Prisma's schema DSL, so it's hand-added here; the
-- application also validates this before insert for a cleaner error message —
-- this constraint is the database-level backstop.
ALTER TABLE "memory_relationships" ADD CONSTRAINT "memory_relationships_no_self_reference" CHECK ("source_memory_id" != "target_memory_id");
