-- CreateTable
CREATE TABLE "RegistrationFollowUpPolicy" (
    "programId" TEXT NOT NULL,
    "intervalHours" INTEGER NOT NULL,
    "maxAttempts" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "RegistrationFollowUpPolicy_pkey" PRIMARY KEY ("programId")
);

-- CreateTable
CREATE TABLE "RegistrationFollowUp" (
    "registrationId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "anchorAt" TIMESTAMP(3),
    "nextAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "resumedAt" TIMESTAMP(3),

    CONSTRAINT "RegistrationFollowUp_pkey" PRIMARY KEY ("registrationId","programId")
);

-- CreateTable
CREATE TABLE "RegistrationContactEvent" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "staffName" TEXT NOT NULL,
    "channel" TEXT,
    "outcome" TEXT NOT NULL,
    "note" TEXT,
    "selectionIds" TEXT[],
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL,
    "closedReason" TEXT,

    CONSTRAINT "RegistrationContactEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationContactStop" (
    "email" TEXT NOT NULL,
    "stoppedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RegistrationContactStop_pkey" PRIMARY KEY ("email")
);

-- CreateIndex
CREATE INDEX "RegistrationFollowUp_programId_closedReason_attempts_idx" ON "RegistrationFollowUp"("programId", "closedReason", "attempts");

-- CreateIndex
CREATE INDEX "RegistrationContactEvent_registrationId_programId_recordedA_idx" ON "RegistrationContactEvent"("registrationId", "programId", "recordedAt");

-- AddForeignKey
ALTER TABLE "RegistrationFollowUpPolicy" ADD CONSTRAINT "RegistrationFollowUpPolicy_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationFollowUp" ADD CONSTRAINT "RegistrationFollowUp_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "AdmissionRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationContactEvent" ADD CONSTRAINT "RegistrationContactEvent_registrationId_programId_fkey" FOREIGN KEY ("registrationId", "programId") REFERENCES "RegistrationFollowUp"("registrationId", "programId") ON DELETE CASCADE ON UPDATE CASCADE;
