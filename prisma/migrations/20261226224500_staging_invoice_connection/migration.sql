-- CreateTable
CREATE TABLE "AdmissionsInvoiceConnection" (
    "id" TEXT NOT NULL DEFAULT 'staging',
    "ownerId" TEXT NOT NULL,
    "ownerVersion" INTEGER NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "accessKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sealed" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "nextCheckAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3),
    "failure" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdmissionsInvoiceConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdmissionsInvoiceConnection_ownerId_key" ON "AdmissionsInvoiceConnection"("ownerId");

-- AddForeignKey
ALTER TABLE "AdmissionsInvoiceConnection" ADD CONSTRAINT "AdmissionsInvoiceConnection_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AdmissionsInvoiceConnection" ADD CONSTRAINT "AdmissionsInvoiceConnection_singleton" CHECK ("id" = 'staging');
