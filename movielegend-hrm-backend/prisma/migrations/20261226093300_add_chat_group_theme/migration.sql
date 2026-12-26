-- AlterTable
ALTER TABLE "chat_groups" ADD COLUMN IF NOT EXISTS "themeKey" TEXT;
ALTER TABLE "chat_groups" ADD COLUMN IF NOT EXISTS "backgroundUrl" TEXT;
