import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import type { AdmissionsInvoiceConnection as Connection, Prisma } from '@prisma/client';
import prisma from './prisma';
import { reviewEnabled, zohoTrialOrganizationDigest } from './admissions-review-environment';
import { openTrial, TrialConflict } from './zoho-trial-store';
import { renewTrial, refreshTrial, ZohoAccessExpired, ZohoIssue, type Trial, type SavedTrial } from './zoho-invoice-trial';
import type { PrivatePayment } from './zoho-admissions';
import type { ActiveSessionUser } from './auth';
import type { InvoiceAccess } from './admissions-connection';

const singleton = 'staging';
const minute = 60000;
type Db = Prisma.TransactionClient;
type State = { saved: SavedTrial; rows: PrivatePayment[]; organization: string };
type Binding = Pick<Connection, 'ownerId' | 'ownerVersion' | 'accessKey' | 'shared'>;
type Live = Pick<Trial, 'token' | 'accessExpiresAt' | 'hints'> & { key: string };
// The worker and API may run in different bundles. Neither an access token
// nor any matching contact hints are persisted or sent to a client.
const runtime = globalThis as typeof globalThis & { admissionsZoho?: Live; admissionsPoll?: NodeJS.Timeout };

function encryptionKey(binding: Binding) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('Missing server secret');
  const purpose = JSON.stringify(['admissions-test-v1', binding.ownerId, binding.ownerVersion, binding.shared, binding.accessKey]);
  return Buffer.from(hkdfSync('sha256', secret, zohoTrialOrganizationDigest, purpose, 32));
}

export function sealQueue(binding: Binding, state: State) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(binding), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function openQueue(record: Connection): State {
  const bytes = Buffer.from(record.sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(record), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
}

const ownerSelect = { isActive: true, role: true, tokenVersion: true } as const;
export const connection = (db: Db = prisma) => db.admissionsInvoiceConnection.findUnique({
  where: { id: singleton }, include: { owner: { select: ownerSelect } },
});
type RecordWithOwner = Awaited<ReturnType<typeof connection>>;
export function validOwner(record: RecordWithOwner) {
  return record?.owner.isActive && record.owner.role === 'SUPERADMIN' && record.owner.tokenVersion === record.ownerVersion;
}

export async function invoiceAccess(actor: ActiveSessionUser, record: RecordWithOwner, db: Db = prisma): Promise<InvoiceAccess | null> {
  if (!validOwner(record) || !['SUPERADMIN', 'ADMIN', 'CUSTOMER_SUPPORT'].includes(actor.role)) return null;
  const owner = actor.userId === record.ownerId && actor.role === 'SUPERADMIN';
  if (!owner && !record.shared) return null;
  const support = actor.role === 'CUSTOMER_SUPPORT';
  return { owner, shared: record.shared, accessKey: record.accessKey, support,
    canEnrol: !support || !!await db.supportPaymentDuty.findUnique({ where: { userId: actor.userId } }) };
}

function cache(key: string, trial: Trial) {
  runtime.admissionsZoho = { key, token: trial.token, accessExpiresAt: trial.accessExpiresAt, hints: trial.hints };
}
export function currentHints(record: Connection) {
  const live = runtime.admissionsZoho;
  return live?.key === record.accessKey ? live.hints : undefined;
}

// A single page at three minutes costs about 480 list calls per day.
// Larger organisations get proportionally longer intervals.
const next = (pages: number) => new Date(Date.now() + pages * 3 * minute);
const version = (row: Connection) => ({ id: singleton, accessKey: row.accessKey, revision: row.revision });
async function audit(tx: Db, actorId: string, action: string, from: boolean | null, to: boolean | null) {
  await tx.accessEvent.create({ data: { actorId, targetId: singleton, action, reason: 'Staging test invoice connection',
    before: { shared: from }, after: { shared: to } } });
}

// Only the owner can promote an already confirmed grant. Revalidate the
// business and paid list before atomically consuming the browser-bound copy.
export async function activateConnection(actor: ActiveSessionUser, browser: string, sealed: string, shared: boolean) {
  if (!reviewEnabled() || actor.role !== 'SUPERADMIN' || !browser || !sealed) throw new TrialConflict();
  const saved = openTrial(actor, browser, sealed);
  const trial = await renewTrial(saved, actor.exp * 1000);
  const { view, pages } = await refreshTrial(trial, undefined, saved.practice);
  const binding = { ownerId: actor.userId, ownerVersion: actor.tokenVersion ?? 0, shared, accessKey: randomUUID() };
  const state = { saved: { renewal: saved.renewal, baseline: [...trial.baseline], started: saved.started },
    rows: view.rows, organization: view.organization };
  await prisma.$transaction(async tx => {
    const owner = await tx.user.findUnique({ where: { id: actor.userId }, select: ownerSelect });
    if (!owner?.isActive || owner.role !== 'SUPERADMIN' || owner.tokenVersion !== binding.ownerVersion ||
      actor.exp * 1000 <= Date.now()) throw new TrialConflict();
    const consumed = await tx.privateZohoConnection.deleteMany({ where: { ownerId: actor.userId, sealed, expiresAt: { gt: new Date() } } });
    if (!consumed.count) throw new TrialConflict();
    await tx.admissionsInvoiceConnection.create({ data: { ...binding, sealed: sealQueue(binding, state),
      checkedAt: new Date(view.checked), nextCheckAt: next(pages) } });
    await audit(tx, actor.userId, 'invoice.connect', null, shared);
  }, { isolationLevel: 'Serializable' });
  cache(binding.accessKey, trial);
}

export async function changeConnection(record: Connection, shared: boolean | null) {
  const updated = { ...record, shared, accessKey: randomUUID() };
  await prisma.$transaction(async tx => {
    const result = shared === null
      ? await tx.admissionsInvoiceConnection.deleteMany({ where: version(record) })
      : await tx.admissionsInvoiceConnection.updateMany({ where: version(record), data: {
        shared, accessKey: updated.accessKey, sealed: sealQueue(updated, openQueue(record)), leaseUntil: null,
        revision: { increment: 1 } } });
    if (!result.count) throw new TrialConflict();
    await audit(tx, record.ownerId, shared === null ? 'invoice.disconnect' : 'invoice.visibility', record.shared, shared);
  });
  const live = runtime.admissionsZoho;
  if (live?.key === record.accessKey) runtime.admissionsZoho = shared === null ? undefined : { ...live, key: updated.accessKey };
}

// All worker replicas, manual checks and enrolment rechecks use the same
// lease. A late response cannot overwrite a newer placement or mode change.
export async function refreshConnection(record: RecordWithOwner, number?: string) {
  if (!reviewEnabled() || !validOwner(record)) throw new TrialConflict();
  const db = prisma.admissionsInvoiceConnection;
  const leaseUntil = new Date(Date.now() + 3 * minute);
  const claimed = await db.updateMany({ where: { ...version(record),
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] }, data: { leaseUntil } });
  if (!claimed.count) throw new TrialConflict();
  try {
    const state = openQueue(record);
    const { saved } = state;
    const live = runtime.admissionsZoho;
    const prior: Trial = live?.key === record.accessKey ? {
      token: live.token, hints: live.hints, organizationId: saved.renewal.organizationId,
      accessExpiresAt: live.accessExpiresAt, baseline: new Set(saved.baseline),
      view: { stage: 'watching', remembered: true, organization: state.organization, ending: '', started: saved.started,
        checked: record.checkedAt.getTime(), nextCheck: record.nextCheckAt.getTime(), expiresAt: live.accessExpiresAt, rows: state.rows },
    } : undefined;
    async function renew() {
      const renewed = await renewTrial(saved, Date.now() + 3600000, prior);
      renewed.view.rows = state.rows;
      return renewed;
    }
    let trial = prior && prior.accessExpiresAt > Date.now() + 90000 ? prior : await renew();
    const result = await refreshTrial(trial, number).catch(async error => {
      if (!(error instanceof ZohoAccessExpired) || trial !== prior) throw error;
      trial = await renew();
      return refreshTrial(trial, number);
    });
    saved.baseline = [...trial.baseline];
    const { view, pages } = result;
    const updated = await db.updateMany({ where: { ...version(record), leaseUntil,
      owner: { isActive: true, role: 'SUPERADMIN', tokenVersion: record.ownerVersion } },
      data: { checkedAt: new Date(view.checked), nextCheckAt: next(pages), leaseUntil: null, failure: null,
        revision: { increment: 1 }, sealed: sealQueue(record, { saved, rows: view.rows, organization: view.organization }) } });
    if (!updated.count) throw new TrialConflict();
    cache(record.accessKey, trial);
    return result.foundKey;
  } catch (err) {
    const failure = err instanceof ZohoIssue && err.expired ? 'reconnect' : 'retry';
    await db.updateMany({ where: { ...version(record), leaseUntil }, data: { leaseUntil: null, failure,
      nextCheckAt: new Date(Date.now() + 10 * minute), revision: { increment: 1 } } });
    throw err;
  }
}

export async function pollInvoices() {
  if (!reviewEnabled()) return;
  const due = await prisma.admissionsInvoiceConnection.findFirst({ where: { id: singleton,
    nextCheckAt: { lte: new Date() }, OR: [{ failure: null }, { failure: 'retry' }] },
    include: { owner: { select: ownerSelect } } });
  if (due && validOwner(due) && (!due.leaseUntil || due.leaseUntil.getTime() < Date.now())) await refreshConnection(due);
}

export function startInvoiceChecks() {
  if (!reviewEnabled() || runtime.admissionsPoll) return;
  runtime.admissionsPoll = setInterval(() => {
    void pollInvoices().catch(() => { /* The next tick retries. Never log a provider response or grant. */ });
  }, 15000);
  runtime.admissionsPoll.unref();
}
