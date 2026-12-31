import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { ensure } from '@/lib/admission-registration';
import { bodyOf, boundary, json, registrationRecord, staff } from '@/lib/registration-access';
import { registrationQueue } from '@/lib/registration-follow-ups';
import { recordContact, setPolicy } from '@/lib/registration-contact';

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
    if (body.action === 'search') return json(await registrationQueue(prisma, body));
    return json(await prisma.$transaction(async tx => {
      if (body.action === 'policy') return setPolicy(tx, actor, body);
      ensure(body.action === 'contact', 'Unknown action.', 400);
      return recordContact(tx, actor, await registrationRecord(tx, body.id), body);
    }, { isolationLevel: 'Serializable' }));
  });
}
