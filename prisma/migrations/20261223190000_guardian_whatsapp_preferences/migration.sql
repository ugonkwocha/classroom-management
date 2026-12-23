-- No existing guardian or phone number is opted in by this migration.
CREATE TABLE "GuardianWhatsAppPreference" (
    "guardianId" TEXT NOT NULL,
    "sameAsPhone" BOOLEAN NOT NULL,
    "number" TEXT,
    "countryCode" TEXT,
    "consentedAt" TIMESTAMP(3),
    "consentVersion" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedById" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    CONSTRAINT "GuardianWhatsAppPreference_pkey" PRIMARY KEY ("guardianId"),
    CONSTRAINT "GuardianWhatsAppPreference_guardianId_fkey"
        FOREIGN KEY ("guardianId") REFERENCES "ParentGuardian"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GuardianWhatsAppPreference_contact_check" CHECK (
        ("number" IS NULL AND "countryCode" IS NULL AND NOT "sameAsPhone" AND "consentedAt" IS NULL)
        OR ("number" IS NOT NULL AND "number" ~ '^\+[1-9][0-9]{6,14}$' AND "countryCode" IS NOT NULL)
    ),
    CONSTRAINT "GuardianWhatsAppPreference_source_check" CHECK ("source" IN ('PARENT', 'STAFF'))
);
