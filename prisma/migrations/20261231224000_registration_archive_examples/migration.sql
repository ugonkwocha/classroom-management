-- AlterTable
ALTER TABLE "AdmissionRegistration" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "isExample" BOOLEAN NOT NULL DEFAULT false;
