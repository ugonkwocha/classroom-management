/* Emergency operator-only recovery. Never expose this operation as a web endpoint. */
const { PrismaClient } = require('@prisma/client');
const { parseArgs } = require('node:util');
const prisma = new PrismaClient();

async function main() {
  const { values } = parseArgs({ options: { email: { type: 'string' }, confirm: { type: 'string' }, operator: { type: 'string' }, reason: { type: 'string' } } });
  const email = (values.email || '').trim().toLowerCase();
  if (process.env.MFA_ALLOW_OPERATOR_RESET !== '1' || !email || values.confirm !== email || !values.operator?.trim() || (values.reason || '').trim().length < 15) {
    throw new Error('After independently verifying the account owner, set MFA_ALLOW_OPERATOR_RESET=1 and supply --email, --confirm (same email), --operator, and --reason (at least 15 characters).');
  }
  await prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw new Error('Account not found');
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
    await tx.user.update({ where: { id: user.id }, data: {
      mfaSecret: null, mfaPendingSecret: null, mfaPendingExpiresAt: null, mfaEnabledAt: null,
      mfaLastStep: null, mfaRecoveryHashes: [], mfaAttempts: 0, mfaAttemptWindow: null,
      tokenVersion: { increment: 1 },
    } });
    await tx.mfaChallenge.deleteMany({ where: { userId: user.id } });
    await tx.mfaAuditEvent.create({ data: { userId: user.id, event: `OPERATOR_RESET: ${values.operator.trim().slice(0,100)}; ${values.reason.trim().slice(0,500)}` } });
  });
  console.log('Authenticator reset audited. All sessions revoked. Arrange immediate authenticator re-enrollment with the account owner.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
