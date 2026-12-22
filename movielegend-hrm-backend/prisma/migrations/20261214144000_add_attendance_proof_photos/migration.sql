-- CreateTable
CREATE TABLE "attendance_proof_photos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "attendanceRecordId" UUID NOT NULL,
    "fileId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_proof_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_proof_photos_attendanceRecordId_idx" ON "attendance_proof_photos"("attendanceRecordId");

-- CreateIndex
CREATE INDEX "attendance_proof_photos_fileId_idx" ON "attendance_proof_photos"("fileId");

-- AddForeignKey
ALTER TABLE "attendance_proof_photos" ADD CONSTRAINT "attendance_proof_photos_attendanceRecordId_fkey" FOREIGN KEY ("attendanceRecordId") REFERENCES "attendance_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_proof_photos" ADD CONSTRAINT "attendance_proof_photos_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "uploaded_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;
