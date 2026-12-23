# Household review and recovery

This procedure protects the link between a child, their guardians and their payment history. It applies to group and private enrolments. The academy admin owns decisions about a family. Engineering owns the backup, comparison, recovery and release checks.

## What changes for staff

| Task in Families | Expected result |
| --- | --- |
| Add or edit a guardian | Select the country and enter a valid phone number for each guardian. Email alone is insufficient. Student phone numbers remain optional. |
| Enrol a family | Check the primary guardian’s phone. Correct a missing number on a new WordPress import or update an existing record in Families. The original submission remains intact. |
| Choose **Edit Family** and change the display name | No guardian rows are replaced. Account links, active status and review flags stay intact. |
| Choose **Edit guardian** on one person | Only that guardian is edited. If a concurrent edit is detected, reload the record before trying again. |
| Correct an email, phone number or phone country code | A substantive contact change puts that guardian under review. The account link stays on record. Parent access through that guardian pauses. An unverified primary contact is withheld from the child's legacy contact fields. |
| Choose **Verify guardian** as admin or super-admin | First confirm identity and authority for every child using a previously trusted channel. The linked account must be active and its email must match. A mismatch needs a separate identity review. Do not create a duplicate account or attach another family's login to clear the flag. |
| Choose **Make primary** | An admin or super-admin selects an active, reviewed guardian. Check all siblings after the change. |
| Move a learner | Verify the existing and intended household, including who will gain access. A move requires the expected original family. An archived destination or a stale selection must be rejected. |
| Merge families | Review both rosters and every guardian before merging. Existing destination guardians may gain access to the incoming children. The source is archived. Newly copied contacts need review and do not inherit account links. Check original receipts separately. |
| Remove empty families | The server excludes archived families and records with students, linked accounts, pending reviews, imports or payment records. Check the returned count. |

If ownership is uncertain, pause the affected access and outbound communications through the academy's incident process. Preserve the original records and escalate to the super-admin. A matching email or phone alone cannot authorize a move, merger, payment reassignment or release of a child's records.

## Phone numbers and WhatsApp preferences

With Nigeria selected, staff can enter ten digits, include the local leading zero or paste the international number. The form previews the international number. A formatting change alone preserves the current review state. Changing the actual number or the selected country still requires review.

The CMS keeps the entered phone and country. New and updated guardian records use international digits for matching. Existing records retain their original values until edited. WhatsApp is optional. The migration leaves existing guardians without a preference or consent.

- In Families, open Add Family or Edit guardian. Select the guardian's existing phone or enter a separate WhatsApp number with its own country. Only record permission for class updates when the guardian has agreed. Staff can also capture this when creating a family during enrolment.
- In the parent portal, open Manage WhatsApp. The guardian can save a number without opting in, grant permission, or uncheck consent and save to withdraw. Clearing both the number and the same-phone option removes the destination.
- A WhatsApp-only change preserves the guardian’s account, review status and student contact records. A linked number follows the primary phone. Changing the destination clears the previous permission. A different WhatsApp number stays independent.
- The CMS records the current destination in international format, consent time if granted, wording version, recorder, source and last change time. No messages are sent. Before enabling delivery, verify the intended recipient, active family and guardian, contact review status and permission for that exact destination. Never infer permission from a phone number.

## Prepare an exception list

1. Start with an approved, isolated, access-controlled restore of the database. Use a read-only account and check the database name and host privately. Keep outgoing mail, WordPress sync and scheduled jobs disabled. Use a clean working directory with no environment files from another environment.
2. Export the reviewed connection as `DATABASE_URL` through the environment's secret manager. Use a private destination outside the checkout, shared drives, web root and CI logs. The following commands assume Node 22, installed dependencies and a generated Prisma client.

   ```sh
   umask 077
   review_dir="$(mktemp -d "$HOME/academy-review.XXXXXXXX")"
   npm run --silent families:preview > "$review_dir/exceptions.json"
   ```

3. Require a successful exit and a complete JSON document with `mode` equal to `preview`. The report uses one read-only transaction. It contains internal IDs and counts. Handle those IDs as private information. There is no apply mode. The old backfill command also runs only the preview.
4. Compare with enrolment forms, trusted contact records, previous household snapshots and payment history. A previous automatic merge can leave two children inside a single household and escape the shared-contact scan. Compare each child's original link, even when the report is empty. Confirm coverage for families with no students or guardians separately.

| Finding | Admin check |
| --- | --- |
| `missing_family` | Establish the child's correct household from the original enrolment and a verified guardian. |
| `shared_email` or `shared_phone` | Check each family independently. A shared contact can be legitimate. The phone comparison checks local and international forms using the selected country. Check unrecognized formats manually. |
| `missing_guardian_phone` | Obtain the guardian’s actual number through a trusted channel. Edit that person in Families and complete contact review. Never supply a placeholder. |
| `guardian_review` | Confirm identity, active status, login ownership and access to all children in the family. Keep the hold if anything conflicts. |
| `primary_count` | Review why a household has zero or more than one active primary guardian. Check archive status before acting. |
| `receipt_owner_check` | Compare the receipt's recorded household with the child's present household. A move can explain the difference. Preserve the original payment history. |

5. Record the IDs, evidence reference, decision, approver, date and expected result in the restricted case record. Classify each as legitimate, unresolved or correction approved. Only make approved changes through a separately authorized workflow. Repeat the preview and compare the actual changes against the decision log. Delete working exports according to the academy's retention process.

## Repeat the local rehearsal

Use a clean checkout, Node 22, npm, Bash, tar and PostgreSQL tools on PATH, including `initdb`, `pg_ctl`, `createdb`, `pg_dump` and `pg_restore`. Run as a non-root user with a local Chrome installation for the browser check. The build uses a placeholder connection. The rehearsal creates a fresh loopback-only database cluster and disposable files with generated credentials. It removes them on exit.

```sh
export DATABASE_URL=postgresql://127.0.0.1:1/build_only
export EMAIL_PROVIDER=disabled NEXT_TELEMETRY_DISABLED=1
npm ci --include=dev
./node_modules/.bin/prisma generate
npm run check
npm audit --omit=dev
npm run build
BROWSER_SMOKE=1 npm run test:recovery
```

`npm run check` validates the schema, checks TypeScript, runs ESLint and executes tests without enabling database suites. The recovery command runs the household and two-step login suites on separate databases. Without `BROWSER_SMOKE=1`, it omits the browser checks. The pull-request workflow runs both commands. Never point the opt-in test suites at staging or production.

The rehearsal migrates an empty database, then populates an installation one migration behind. Two fictional families share a phone. It upgrades, starts twice, previews exceptions, restores an SQL archive and private files into an isolated target, compares the manifests and checks that an unavailable database prevents startup. The Chrome run edits the restored household, closes the process, starts a new one and verifies the saved state.

## Release and recovery procedure

1. **Protect secrets.** Keep local environment files out of Git and container builds. Check whether any historical development value was used by staging, production, CI or other machines without printing it. Rotate reused or uncertain signing keys, database credentials and bootstrap passwords in coordination with the environment owner. Plan for users to sign in again. Removing a file from the index leaves history intact. Preserve the separate `MFA_ENCRYPTION_KEY` securely and follow [the authenticator recovery procedure](AUTHENTICATOR_2FA.md) before any key change. See [OWASP guidance on secret lifecycle and rotation](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).
2. **Capture a consistent backup.** Record release digest, schema migration list, time and last accepted write. Pause writes or use coordinated snapshots. Back up PostgreSQL, grants and roles, the complete `CERTIFICATE_STORAGE_DIR` including signatures and issued PDFs, and `PAYMENT_PROOF_STORAGE_DIR`. Record file paths, SHA-256, owner and permissions. Keep an encrypted, independently accessible copy of essential configuration. Keep the app package separate from private data.
3. **Restore away from live traffic.** Use a new database and isolated volumes. Recreate the application roles and permissions. Mount the restored files at the paths expected by the database, including absolute paths inside the container. Prevent external delivery. Compare family IDs, student links, guardian flags and account links, enrolments, amounts and receipt owners, certificate numbers and all private file hashes. Test access as the actual application user. Log missing items, elapsed time and the latest recovered transaction.
4. **Test the exact release on staging from `develop`.** Use the target Linux image with production dependencies and persistent mounts. Export `DATABASE_URL`, `JWT_SECRET` and required private settings at runtime. Set `DB_INIT_MODE=migrate` and `RUN_DATABASE_SEED=false`. Run `npm start`. Migrations and the connection check must succeed. Confirm HTTP 200 from `/api/health`, repeat startup and check for unexplained differences. An unavailable test database must stop startup. Do not use schema push, bootstrap an admin or run the historic backfill to repair a failed release.
5. **Verify access and operations.** As admin, rename a family and check its linked and inactive guardians. Verify a contact hold using a fictional account, then approve the verified contact. As the affected parent, confirm the hold and restoration. A different parent must never see that child. Check a Weekend Club and Holiday Camp roster, a receipt, a payment proof and a certificate as authorized and unrelated users. Keep all outbound delivery disabled during the rehearsal.
6. **Rehearse fallback before promotion.** Keep a known, tested image containing the startup fix and record its digest outside the host. Verify the checksum against a trusted copy. If a release fails, stop writes and jobs, preserve new transactions and switch to that fixed build only after confirming schema compatibility. A pre-fix image can move children on startup. If the schema is incompatible, restore the matching database and files to a separate target and reconcile newer writes, including receipts, before switching traffic. Never overwrite the only current copy. Repeat steps 3–5 and obtain the operations owner's sign-off before reopening.

Stop release on any unexplained household change, wrong recipient, missing file, permission failure, payment difference, failed startup or untested fallback. Review the real exception count and timing with the academy before revising the roadmap estimate. A local rehearsal cannot establish production recovery time.
