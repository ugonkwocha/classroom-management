import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { hashParentAccessToken } from '@/lib/parent-access';
import { canReadRegistration, changeSelection, ensure, registrationView, type Tx } from '@/lib/admission-registration';
import { bodyOf, boundary, cookieSettings, expired, json, redeemAccess, REGISTRATION_COOKIE, registrationRecord } from '@/lib/registration-access';

async function authorised(tx: Tx, req: NextRequest, id: string) {
  const row = await registrationRecord(tx, id);
  if (row.guardianId) {
    const user = await getActiveSessionUser(req);
    ensure(user?.role === 'PARENT' && await canReadRegistration(tx, row, user.userId), expired, 403);
    return { row, actorId: user.userId };
  }
  const secret = req.cookies.get(REGISTRATION_COOKIE)?.value;
  ensure(secret && row.sessionEndsAt && row.sessionEndsAt > new Date() && row.verifiedAt &&
    row.sessionHash === hashParentAccessToken(secret) && await canReadRegistration(tx, row), expired, 403);
  return { row, actorId: 'registration:' + row.id };
}

export async function GET(req: NextRequest) {
  return boundary(req, async () => {
    const id = req.nextUrl.searchParams.get('id');
    const { row } = await authorised(prisma, req, id);
    return json(await registrationView(prisma, row));
  });
}

export async function POST(req: NextRequest) {
  return boundary(req, async () => {
    const body = await bodyOf(req);
    if (body.action === 'verify') return redeemAccess(req, body.id, body.token);
    if (body.action === 'exit') {
      const secret = req.cookies.get(REGISTRATION_COOKIE)?.value;
      if (secret) await prisma.admissionRegistration.updateMany({
        where: { sessionHash: hashParentAccessToken(secret) }, data: { sessionHash: null, sessionEndsAt: null },
      });
      const res = json({ closed: true });
      res.cookies.set(REGISTRATION_COOKIE, '', { ...cookieSettings, maxAge: 0 });
      return res;
    }
    return json(await prisma.$transaction(async tx => {
      const { row, actorId } = await authorised(tx, req, body.id);
      await changeSelection(tx, row, actorId, body);
      return registrationView(tx, await registrationRecord(tx, row.id));
    }, { isolationLevel: 'Serializable' }));
  });
}
