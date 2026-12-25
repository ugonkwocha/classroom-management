CREATE TABLE "AdmissionsRehearsal" (
    "invoiceId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT,
    "event" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdmissionsRehearsal_pkey" PRIMARY KEY ("invoiceId", "revision"),
    CONSTRAINT "AdmissionsRehearsal_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "AdmissionsRehearsal_actorId_idx" ON "AdmissionsRehearsal"("actorId");
