-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRole" ADD VALUE 'CUSTOMER_SUPPORT';
ALTER TYPE "UserRole" ADD VALUE 'SUPERVISOR';

-- CreateTable
CREATE TABLE "SupportPaymentDuty" (
    "userId" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportPaymentDuty_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AccessEvent" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupObservation" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "resolution" TEXT,

    CONSTRAINT "GroupObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompletionDraft" (
    "enrollmentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "preparedBy" TEXT NOT NULL,
    "suggestion" "CompletionOutcome" NOT NULL,
    "note" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompletionDraft_pkey" PRIMARY KEY ("enrollmentId")
);

-- CreateIndex
CREATE INDEX "AccessEvent_targetId_createdAt_idx" ON "AccessEvent"("targetId", "createdAt");

-- CreateIndex
CREATE INDEX "GroupObservation_reporterId_createdAt_idx" ON "GroupObservation"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "GroupObservation_reviewedAt_createdAt_idx" ON "GroupObservation"("reviewedAt", "createdAt");

-- CreateIndex
CREATE INDEX "CompletionDraft_classId_idx" ON "CompletionDraft"("classId");

-- AddForeignKey
ALTER TABLE "SupportPaymentDuty" ADD CONSTRAINT "SupportPaymentDuty_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- New staff workspaces inherit any existing two-step deadline at cutover.
-- Keep existing users and assignments intact until individually reviewed.
INSERT INTO "Role" ("slug", "label", "updatedAt", "mfaRequiredAt")
SELECT slug, label, CURRENT_TIMESTAMP, (SELECT "mfaRequiredAt" FROM "Role" WHERE slug = 'staff')
FROM (VALUES ('customer_support', 'Customer Support'), ('supervisor', 'Supervisor')) AS roles(slug, label)
ON CONFLICT ("slug") DO NOTHING;
