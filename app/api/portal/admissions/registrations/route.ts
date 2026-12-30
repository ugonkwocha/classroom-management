import { NextRequest } from 'next/server';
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
    if (id) return json(await staffDetail(prisma, await registrationRecord(prisma, id)));
    const offset = Number(params.get('offset') || 0);
    ensure(Number.isSafeInteger(offset) && offset >= 0 && offset < 100000, 'Invalid page.', 400);
    const rows = await prisma.admissionRegistration.findMany({
      select: { id: true, guardianName: true, createdAt: true, revokedAt: true, guardianId: true,
        verifiedAt: true, lastSentAt: true, _count: { select: { learners: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: 21,
    });
    return json({ more: rows.length > 20, rows: rows.slice(0,20).map(r => ({
      id: r.id, name: r.guardianName, learners: r._count.learners, createdAt: r.createdAt,
      state: r.revokedAt ? 'Access closed' : r.guardianId ? 'Returning family' : r.verifiedAt ? 'Email verified' :
        r.lastSentAt ? 'Link sent' : 'Saved',
    })) });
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
