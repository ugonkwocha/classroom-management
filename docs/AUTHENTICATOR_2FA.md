# Authenticator 2FA: staging rollout

This feature is opt-in until an operator sets an enforcement deadline. It does
not change student, enrollment, payment, or certificate records. Do not merge
to production before the staging checklist below is approved.

## Coolify staging configuration

1. Generate a secret locally with `openssl rand -hex 32`. Do not paste it into
   chat, source control, screenshots, or logs.
2. Add it as the **runtime** secret variable `MFA_ENCRYPTION_KEY` on the staging
   application. Keep it stable across redeployments and securely backed up
   separately from the database. It is not a `NEXT_PUBLIC_` variable.
3. Set `MFA_ISSUER=9jacodekids Academy Staging` to distinguish phone entries.
4. Leave `MFA_ENFORCE_AFTER` unset initially. Existing users log in normally until
   they individually enable 2FA. Enrolled accounts always require it.
5. Deploy `develop` with `DB_INIT_MODE=migrate`. The additive migration adds MFA
   fields, short-lived challenges, and audit events. No database reset is needed.
6. Choose Account Security in the sidebar or the profile menu. Tutors use the
   profile menu. The direct route is `/account/security`.

Use a different key and issuer for production. Do not rotate/remove the key after
users enroll without a planned migration: encrypted TOTP secrets depend on it.
Recovery codes are hashed independently and remain usable. Keep encrypted
database backups and the separate key backup available.

## Staging acceptance checklist

- Use a disposable staging account. Confirm password-only login works before
  enrollment. Do not use the primary production account for testing.
- Start setup with the current password. Scan the QR, submit the six-digit code,
  download recovery codes, and confirm they are saved.
- Log out. Correct password must lead to a code prompt, not the dashboard.
  Try an incorrect code, then a valid fresh code. Codes refresh every 30 seconds;
  the setup activation code cannot immediately be reused to sign in.
- Use a recovery code at login. Verify the same code is rejected on the next
  login. Use another to sign in and replace the authenticator with password and
  a fresh proof code. Existing protection remains until replacement is verified.
- Replace recovery codes; all old codes must become invalid. New codes appear
  only once. Check Recent security activity on Account security.
- Disable optional 2FA with password and fresh proof. Confirm password-only login
  resumes. Other existing sessions must be invalidated.
- Reset the password of an enrolled test account. The new password must still
  require the second factor. Old sessions/challenges must become invalid.
- Wait five minutes after password login: the challenge must expire. Eight failed
  second-factor attempts lock verification for 15 minutes, even after a new login
  or a server restart.
- Test desktop and phone-sized layouts, QR rendering and readable recovery codes.
- To test enforcement, set a future ISO UTC `MFA_ENFORCE_AFTER` and redeploy staging.
  Unenrolled admins see the deadline in Account security. After that time,
  admin/superadmin accounts can access only setup/logout until enrolled, including
  accounts with existing sessions. Protected APIs are blocked. Staff, tutors,
  parents, and students are not forced to enroll. Admin role assignments count.
- Required accounts cannot disable MFA but can replace an authenticator using
  password and a valid recovery/authenticator code. Revert the staging deadline
  afterward if enforcement is not yet desired.

Superadmins with 2FA can set independent requirements for Super Admin, Admin,
Staff and Tutor under Settings > Two-factor authentication. Confirm each change
with the current password. No redeployment is required. Optional does not turn
off an enrolled authenticator. For multiple roles the earliest deadline wins.
The Coolify deadline still sets the latest allowed date for both admin roles.

Announce the deadline and verify recovery readiness before enabling production
enforcement. There is no remembered-device bypass in the first release.

## Lost phone

Use a recovery code at login, then Account security > Replace authenticator with
a different unused recovery code and the current password. If both authenticator
and codes are lost, there is deliberately no email-only or admin-button bypass.
A trusted operator must independently verify the owner via an established
channel, record a support incident, notify the owner, then run in the appropriate
Coolify application terminal:

```sh
MFA_ALLOW_OPERATOR_RESET=1 node scripts/reset-mfa.js \
  --email account@example.com --confirm account@example.com \
  --operator 'Operator name' --reason 'Incident reference and identity verification method'
```

This revokes sessions/challenges, clears MFA, and audits operator/reason. It does
not change the password. Arrange immediate supervised re-enrollment; enforced
administrators are restricted to setup. Do not put credentials or identity
documents in the reason.

## Local verification

```sh
npx prisma validate
npm run lint
npm run test
npm run build
```

Integration tests require a disposable LOCAL PostgreSQL database named
`academy_mfa_test`. Never point them at staging or production:

```sh
DATABASE_URL=postgresql://USER@127.0.0.1:PORT/academy_mfa_test npx prisma migrate deploy
DATABASE_URL=postgresql://USER@127.0.0.1:PORT/academy_mfa_test MFA_INTEGRATION_TESTS=1 npx vitest run tests/mfa-integration.test.ts
```

Tests remove their accounts afterward. Secrets, recovery codes, passwords and
challenge tokens must never be logged. QR codes are generated locally. OTPAuth
implements TOTP; AES-256-GCM encrypts seeds bound to each user. Database row locks
serialize verification and recovery-code consumption across server processes.
