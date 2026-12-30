ALTER TYPE "AiProvider" ADD VALUE IF NOT EXISTS 'CODEX';

ALTER TABLE "Application" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "Document" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "DocumentVersion" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "ChatMessage" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "AgentCandidate" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "PostingScore" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "EmailMessage" ADD COLUMN "generationMetadata" JSONB;
ALTER TABLE "Job" ADD COLUMN "generationMetadata" JSONB;
