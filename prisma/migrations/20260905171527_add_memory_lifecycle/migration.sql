-- CreateEnum
CREATE TYPE "MemoryStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "memories" ADD COLUMN     "access_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_accessed_at" TIMESTAMPTZ(6),
ADD COLUMN     "status" "MemoryStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "strength" DOUBLE PRECISION NOT NULL DEFAULT 1.0;

-- CreateIndex
CREATE INDEX "memories_status_idx" ON "memories"("status");
