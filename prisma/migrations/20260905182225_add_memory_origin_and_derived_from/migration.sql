-- CreateEnum
CREATE TYPE "MemoryOrigin" AS ENUM ('USER_STATED', 'LLM_DERIVED');

-- AlterEnum
ALTER TYPE "MemoryRelationshipType" ADD VALUE 'DERIVED_FROM';

-- AlterTable
ALTER TABLE "memories" ADD COLUMN     "origin" "MemoryOrigin" NOT NULL DEFAULT 'USER_STATED';
