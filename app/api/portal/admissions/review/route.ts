import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { rateLimit } from '@/lib/rate-limit';
import { initialState, invoices, ReviewError, transition, type CaseState, type Invoice, type RecordView } from '@/lib/admissions-review';
import { reviewEnabled } from '@/lib/admissions-review-environment';

const reply = (payload: object, status = 200) =>
  NextResponse.json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
const conflict = () => reply({ error: 'Another officer updated this case. The latest version has been loaded. Check it before continuing.' }, 409);

async function readCase(invoice: Invoice): Promise<RecordView> {
  const entries = await prisma.admissionsRehearsal.findMany({
    where: { invoiceId: invoice.id }, orderBy: { revision: 'desc' }, take: 15,
    select: { revision: true, action: true, snapshot: true, event: true, createdAt: true, actor: { select: { firstName: true } } },
  });
  return { id: invoice.id, revision: entries[0]?.revision ?? 0,
    formRevision: entries[0]?.action === 'share' ? entries[0].revision - 1 : entries[0]?.revision ?? 0,
    state: entries.length ? entries[0].snapshot as CaseState : initialState(invoice),
    history: entries.map(e => ({ by: e.actor?.firstName || 'Staff', time: e.createdAt.toISOString(), event: e.event })) };
}

async function handle(request: NextRequest) {
  if (!reviewEnabled()) return reply({ error: 'Unavailable' }, 404);
  const actor = await getActiveSessionUser(request);
  if (!actor) return reply({ error: 'Sign in again.' }, 401);
  if (!hasPermission(actor.role, PERMISSIONS.MANAGE_ADMISSIONS)) return reply({ error: 'Access denied.' }, 403);
  const admin = actor.role === 'ADMIN' || actor.role === 'SUPERADMIN';
  if (request.method === 'POST') {
    const limited = rateLimit(request, { keyPrefix: 'admissions-review:' + actor.userId, limit: 60, windowMs: 60000 });
    if (limited) return limited;
    if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({ error: 'Invalid request.' }, 400);
    const data = await request.json().catch(() => null);
    const invoice = invoices.find(d => d.id === data?.id);
    if (!invoice || !Number.isSafeInteger(data.revision)) return reply({ error: 'Invalid case.' }, 400);
    if (!admin && ['reset', 'resolve'].includes(data.command?.action)) return reply({ error: 'Admin required.' }, 403);
    const current = await readCase(invoice);
    if (current.revision !== data.revision) return conflict();
    try {
      const { state, event } = transition(invoice, current.state, data.command, admin);
      // The composite primary key makes simultaneous writes mutually exclusive,
      // including two first writes on a previously untouched invoice.
      await prisma.admissionsRehearsal.create({ data: { invoiceId: invoice.id, revision: current.revision + 1,
        actorId: actor.userId, action: data.command.action, event, snapshot: state } });
    } catch (err: any) {
      if (err instanceof ReviewError) return reply({ error: err.message }, 400);
      if (err.code === 'P2002') return conflict();
      throw err;
    }
  }
  return reply({ admin, cases: await Promise.all(invoices.map(readCase)) });
}

export async function GET(request: NextRequest) {
  try { return await handle(request); }
  catch { return reply({ error: 'Admissions review unavailable. Refresh to check the latest case.' }, 503); }
}
export const POST = GET;
