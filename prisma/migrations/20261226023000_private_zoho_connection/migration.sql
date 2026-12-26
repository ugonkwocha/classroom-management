CREATE TABLE "PrivateZohoConnection" (
    "ownerId" TEXT NOT NULL,
    "deviceHash" TEXT NOT NULL,
    "sealed" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PrivateZohoConnection_pkey" PRIMARY KEY ("ownerId"),
    CONSTRAINT "PrivateZohoConnection_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PrivateZohoConnection_expiresAt_idx" ON "PrivateZohoConnection"("expiresAt");
