-- AlterTable
ALTER TABLE "department_documents" ADD COLUMN IF NOT EXISTS "targetScope" TEXT NOT NULL DEFAULT 'DEPARTMENT';

-- CreateTable
CREATE TABLE IF NOT EXISTS "department_document_recipients" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "department_document_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "department_documents_targetScope_idx" ON "department_documents"("targetScope");
CREATE UNIQUE INDEX IF NOT EXISTS "department_document_recipients_documentId_userId_key" ON "department_document_recipients"("documentId", "userId");
CREATE INDEX IF NOT EXISTS "department_document_recipients_userId_idx" ON "department_document_recipients"("userId");

-- AddForeignKey
ALTER TABLE "department_document_recipients" DROP CONSTRAINT IF EXISTS "department_document_recipients_documentId_fkey";
ALTER TABLE "department_document_recipients" ADD CONSTRAINT "department_document_recipients_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "department_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "department_document_recipients" DROP CONSTRAINT IF EXISTS "department_document_recipients_userId_fkey";
ALTER TABLE "department_document_recipients" ADD CONSTRAINT "department_document_recipients_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
