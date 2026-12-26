-- AlterTable
ALTER TABLE "EnrollmentPaymentRecord" ADD COLUMN     "admissionPaymentId" TEXT;

-- CreateTable
CREATE TABLE "AdmissionPurchase" (
    "id" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdmissionPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdmissionPayment" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "amountConfirmed" INTEGER NOT NULL,
    "confirmedById" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amountLocked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AdmissionPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdmissionPurchase_familyId_createdAt_idx" ON "AdmissionPurchase"("familyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdmissionPayment_purchaseId_key" ON "AdmissionPayment"("purchaseId");

-- CreateIndex
CREATE INDEX "EnrollmentPaymentRecord_admissionPaymentId_idx" ON "EnrollmentPaymentRecord"("admissionPaymentId");

-- AddForeignKey
ALTER TABLE "AdmissionPurchase" ADD CONSTRAINT "AdmissionPurchase_familyId_fkey" FOREIGN KEY ("familyId") REFERENCES "Family"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissionPayment" ADD CONSTRAINT "AdmissionPayment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "AdmissionPurchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnrollmentPaymentRecord" ADD CONSTRAINT "EnrollmentPaymentRecord_admissionPaymentId_fkey" FOREIGN KEY ("admissionPaymentId") REFERENCES "AdmissionPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Historical allocations have no payment link. They remain untouched, even
-- when an enrollment has multiple records that need manual reconciliation.
CREATE UNIQUE INDEX "EnrollmentPaymentRecord_linked_enrollment_key"
ON "EnrollmentPaymentRecord" ("enrollmentId") WHERE "admissionPaymentId" IS NOT NULL;

ALTER TABLE "AdmissionPayment" ADD CONSTRAINT "AdmissionPayment_positive_amount" CHECK ("amountConfirmed" > 0);
