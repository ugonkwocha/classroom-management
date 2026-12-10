BEGIN;

CREATE TABLE "SeasonOption" (
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "labelNormalized" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SeasonOption_pkey" PRIMARY KEY ("code")
);
CREATE UNIQUE INDEX "SeasonOption_labelNormalized_key" ON "SeasonOption"("labelNormalized");

INSERT INTO "SeasonOption" ("code", "label", "labelNormalized", "sortOrder") VALUES
('JANUARY', 'January (2nd Term)', 'january (2nd term)', 10),
('EASTER', 'Easter Holiday', 'easter holiday', 20),
('MAY', 'May (3rd Term)', 'may (3rd term)', 30),
('SUMMER', 'Summer Holiday', 'summer holiday', 40),
('OCTOBER', 'October (1st Term)', 'october (1st term)', 50),
('CHRISTMAS', 'Christmas Holiday', 'christmas holiday', 60);

-- Preserve every existing program's season code, including any extra enum values.
INSERT INTO "SeasonOption" ("code", "label", "labelNormalized", "sortOrder")
SELECT DISTINCT "season"::text, "season"::text, lower("season"::text), 70
FROM "Program"
WHERE "season"::text NOT IN (SELECT "code" FROM "SeasonOption");

ALTER TABLE "Program" ALTER COLUMN "season" TYPE TEXT USING "season"::text;
ALTER TABLE "Program" ADD CONSTRAINT "Program_season_fkey"
  FOREIGN KEY ("season") REFERENCES "SeasonOption"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;
DROP TYPE "Season";

COMMIT;
