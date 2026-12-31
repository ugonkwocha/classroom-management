import { NextRequest } from 'next/server';
import { registrationQueue, staffReminders } from '@/lib/registration-follow-ups';
import prisma from '@/lib/prisma';
import { admissionPrices } from '@/lib/admission-purchase';
import { attachPurchase, auditRegistration, createRegistration, ensure, lookupGuardian, registrationOffers, staffDetail } from '@/lib/admission-registration';
import { bodyOf, boundary, json, registrationRecord, sendAccess, staff } from '@/lib/registration-access';

export async function GET(req: NextRequest) {
  return boundary(req, async () => {
    await staff(req);
    const params = req.nextUrl.searchParams;
    if (params.has('options')) {
      const [offers, prices] = await Promise.all([registrationOffers(prisma), admissionPrices(prisma)]);
      return json({ offers, prices });
    }
    const id = params.get('id');
    if (id) {
      const row = await registrationRecord(prisma, id);
      const detail = await staffDetail(prisma, row);
      return json({ ...detail, ...await staffReminders(prisma, row, detail) });
    }
    return json(await registrationQueue(prisma, { offset: Number(params.get('offset') || 0) }));
  });
}

export async function POST(req: NextRequest) {
  return boundary(req, async () => {
    const actor = await staff(req);
    const body = await bodyOf(req);
    if (body.action === 'lookup') return json({ guardian: await lookupGuardian(prisma, body.email) });
    if (body.action === 'send') {
      ensure(body.confirmed === true, 'Confirm the email address.');
      return sendAccess(req, body.id, actor.userId);
    }
    return json(await prisma.$transaction(async tx => {
      if (body.action === 'create') return { id: await createRegistration(tx, body, actor.userId) };
      const row = await registrationRecord(tx, body.id);
      ensure(!row.revokedAt && row.revision === body.revision, 'Refresh this registration.');
      if (body.action === 'attach') {
        ensure(actor.role === 'ADMIN' || actor.role === 'SUPERADMIN', 'Admin review required.', 403);
        ensure(body.confirmed === true, 'Check the family and purchase first.');
        await attachPurchase(tx, row, actor.userId, body.reference);
      } else {
        ensure(body.action === 'revoke' && body.confirmed === true, 'Unknown action.', 400);
        await tx.admissionRegistration.update({ where: { id: row.id }, data: {
          revokedAt: new Date(), linkHash: null, linkExpiresAt: null, sessionHash: null, sessionEndsAt: null,
          revision: { increment: 1 },
        } });
        await tx.registrationSelection.updateMany({ where: { learner: { registrationId: row.id } }, data: { duplicateKey: null } });
        await auditRegistration(tx, row.id, actor.userId, 'Registration access closed');
      }
      return { id: row.id };
    }, { isolationLevel: 'Serializable' }));
  });
}
