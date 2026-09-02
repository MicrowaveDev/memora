-- GIN index over the same expression used by the keyword search query
-- (to_tsvector('english', content) @@ plainto_tsquery(...)). Unlike pgvector's
-- approximate indexes, this is exact — no recall trade-off — so it's safe to
-- add now rather than deferring it.
CREATE INDEX "memories_content_fts_idx" ON "memories" USING GIN (to_tsvector('english', content));
