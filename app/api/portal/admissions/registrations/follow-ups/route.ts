import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { ensure } from '@/lib/admission-registration';
import { bodyOf, boundary, json, registrationRecord, staff } from '@/lib/registration-access';
import { registrationQueue } from '@/lib/registration-follow-ups';
import { recordContact, setPolicy } from '@/lib/registration-contact';
import { originalPair, prepareFamilies } from '@/lib/registration-family-examples';

export async function GET(req: NextRequest) {
  return boundary(req, async () => {
    await staff(req);
    return json(await registrationQueue(prisma, {}));
  });
}

export async function POST(req: NextRequest) {
  return boundary(req, async () => {
    const actor = await staff(req);
    const body = await bodyOf(req);
    // Keep contact details from searches out of URLs and access logs.
    if (body.action === 'search') {
      const queue = await registrationQueue(prisma, body);
      const prepare = actor.role === 'SUPERADMIN' && queue.counts.closed >= 2 && (await originalPair(prisma)).length === 2;
      return json({ ...queue, prepare });
    }
    if (body.action === 'prepareFamilies') {
      ensure(actor.role === 'SUPERADMIN' && body.confirmed === true, 'Access denied.', 403);
      return json(await prisma.$transaction(tx => prepareFamilies(tx, actor), { isolationLevel: 'Serializable', timeout: 20000 }));
    }
    return json(await prisma.$transaction(async tx => {
      if (body.action === 'policy') return setPolicy(tx, actor, body);
      ensure(body.action === 'contact', 'Unknown action.', 400);
      return recordContact(tx, actor, await registrationRecord(tx, body.id), body);
    }, { isolationLevel: 'Serializable' }));
  });
}
