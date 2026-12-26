import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
type Allocation = { id: string; enrollmentId: string; familyId: string; amountConfirmed: number };

// Called inside the transaction that confirms the learner records. The invoice
// and its external identifiers stay in the owner's separate trial connection.
export async function recordPurchase(tx: Tx, records: Allocation[], expected: number, actorId: string, amountLocked = false) {
  const familyId = records[0]?.familyId;
  const total = records.reduce((sum, r) => sum + r.amountConfirmed, 0);
  if (!familyId || new Set(records.map(r => r.enrollmentId)).size !== records.length ||
    records.some(r => r.familyId !== familyId || !Number.isInteger(r.amountConfirmed) || r.amountConfirmed <= 0) ||
    total !== expected || total > 2147483647) {
    throw new Error('Review the learner amounts. They must add up to one confirmed family payment.');
  }
  const payment = await tx.admissionPayment.create({ data: {
    purchase: { create: { id: 'PUR-' + randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase(), familyId } },
    amountConfirmed: total, amountLocked, confirmedById: actorId,
  } });
  const linked = await tx.enrollmentPaymentRecord.updateMany({
    where: { id: { in: records.map(r => r.id) }, familyId, admissionPaymentId: null },
    data: { admissionPaymentId: payment.id },
  });
  if (linked.count !== records.length) throw new Error('A payment is already linked. Review the purchase before continuing.');
  return payment.purchaseId;
}

export function admissionPrices(tx: Tx) {
  return tx.pricingConfig.findMany({
    where: { isActive: true, amount: { gt: 0 } },
    orderBy: [{ displayOrder: 'asc' }, { priceType: 'asc' }],
    select: { priceType: true, label: true, amount: true },
  });
}
