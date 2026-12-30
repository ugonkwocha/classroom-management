-- CreateTable
CREATE TABLE "AdmissionRegistration" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "guardianName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "whatsapp" JSONB,
    "guardianId" TEXT,
    "familyId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "linkHash" TEXT,
    "linkExpiresAt" TIMESTAMP(3),
    "lastSentAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "sessionHash" TEXT,
    "sessionEndsAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdmissionRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationLearner" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "studentId" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "dateOfBirth" DATE,

    CONSTRAINT "RegistrationLearner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationSelection" (
    "id" TEXT NOT NULL,
    "learnerId" TEXT NOT NULL,
    "duplicateKey" TEXT,
    "programId" TEXT NOT NULL,
    "programName" TEXT NOT NULL,
    "batch" INTEGER NOT NULL,
    "courseId" TEXT NOT NULL,
    "courseName" TEXT NOT NULL,
    "preferredTime" TEXT NOT NULL,
    "approvedOffers" JSONB NOT NULL,
    "priceType" TEXT NOT NULL,
    "priceLabel" TEXT NOT NULL,
    "quotedAmount" INTEGER NOT NULL,
    "reportedAt" TIMESTAMP(3),
    "enrollmentId" TEXT,

    CONSTRAINT "RegistrationSelection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdmissionRegistration_requestId_key" ON "AdmissionRegistration"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "AdmissionRegistration_linkHash_key" ON "AdmissionRegistration"("linkHash");

-- CreateIndex
CREATE UNIQUE INDEX "AdmissionRegistration_sessionHash_key" ON "AdmissionRegistration"("sessionHash");

-- CreateIndex
CREATE INDEX "AdmissionRegistration_guardianId_createdAt_idx" ON "AdmissionRegistration"("guardianId", "createdAt");

-- CreateIndex
CREATE INDEX "AdmissionRegistration_email_idx" ON "AdmissionRegistration"("email");

-- CreateIndex
CREATE INDEX "AdmissionRegistration_createdAt_id_idx" ON "AdmissionRegistration"("createdAt", "id");

-- CreateIndex
CREATE INDEX "RegistrationLearner_registrationId_idx" ON "RegistrationLearner"("registrationId");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationSelection_duplicateKey_key" ON "RegistrationSelection"("duplicateKey");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationSelection_enrollmentId_key" ON "RegistrationSelection"("enrollmentId");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationSelection_learnerId_programId_batch_key" ON "RegistrationSelection"("learnerId", "programId", "batch");

-- AddForeignKey
ALTER TABLE "RegistrationLearner" ADD CONSTRAINT "RegistrationLearner_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "AdmissionRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationSelection" ADD CONSTRAINT "RegistrationSelection_learnerId_fkey" FOREIGN KEY ("learnerId") REFERENCES "RegistrationLearner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
