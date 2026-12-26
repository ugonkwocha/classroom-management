ALTER TABLE "ProgramEnrollment" ADD COLUMN "requestedCourseId" TEXT,
    ADD COLUMN "originalBatchNumber" INTEGER,
    ADD COLUMN "placementChangedAt" TIMESTAMP(3);

CREATE TABLE "PlacementReview" (
    "enrollmentId" TEXT NOT NULL,
    "requestedClassId" TEXT,
    "reason" TEXT NOT NULL,
    "parentAgreed" BOOLEAN NOT NULL,
    "raisedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlacementReview_pkey" PRIMARY KEY ("enrollmentId"),
    CONSTRAINT "PlacementReview_enrollmentId_fkey" FOREIGN KEY ("enrollmentId")
        REFERENCES "ProgramEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PlacementReview_createdAt_idx" ON "PlacementReview"("createdAt");
CREATE INDEX "EmailLog_enrollmentId_classId_createdAt_idx" ON "EmailLog"("enrollmentId", "classId", "createdAt");
