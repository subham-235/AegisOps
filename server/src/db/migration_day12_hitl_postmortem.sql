-- ============================================================================
-- Day 12 Migration: Closed-Loop AI Postmortem Storage (`postmortem_md`)
-- ============================================================================
-- Stores the LangChain-generated blameless SRE postmortem Markdown document
-- directly on the resolved incident, while individual chunks are embedded and
-- indexed inside `runbook_chunks` (`source_type = 'POSTMORTEM'`).
-- ============================================================================

ALTER TABLE incidents
    ADD COLUMN IF NOT EXISTS postmortem_md TEXT;
