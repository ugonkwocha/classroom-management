import { describe, expect, it } from 'vitest';
import type { Student } from '@/types';
import { getConfirmedPaidEnrollmentRows } from '@/lib/dashboard-enrollment-metrics';
import { pricePlan } from '@/lib/admission-pricing';

const rates = [
  { priceType: 'FULL_PRICE', amount: 60000, label: 'Standard' },
  { priceType: 'EARLY_BIRD', amount: 54000, label: 'Early Bird' },
];
const plan = (total: number, overrides = ['', '']) => pricePlan({ currency: 'NGN', total }, rates, overrides);

describe('Admissions payment breakdown', () => {
  it('suggests both siblings at the same discounted rate and respects manual choices', () => {
    expect(plan(108000)).toMatchObject({ matches: true, picks: [rates[1], rates[1]] });
    expect(plan(108000, ['FULL_PRICE', ''])).toMatchObject({ matches: false, total: 114000 });
    expect(plan(60000, [''])).toMatchObject({ matches: true, picks: [rates[0]] });
  });
  it('supports different rates per learner and checks the complete selection', () => {
    expect(plan(114000).matches).toBe(true);
    expect(plan(114000, ['EARLY_BIRD', 'FULL_PRICE']).matches).toBe(true);
    expect(plan(114000, ['FULL_PRICE', 'EARLY_BIRD']).matches).toBe(true);
    expect(plan(108001).matches).toBe(false);
    expect(plan(60000, ['FULL_PRICE', 'RETIRED']).matches).toBe(false);
  });
  it('counts learner allocations once even if the complete purchase is visible on each row', () => {
    const learners = ['a', 'b'].map(id => ({ id, enrollments: [{ id, paymentStatus: 'CONFIRMED', status: 'WAITLIST',
      priceAmount: 60000, paymentRecords: [{ amountConfirmed: 54000, admissionPayment: { purchaseId: 'PUR-example',
        amountConfirmed: 108000 } }] }] })) as unknown as Student[];
    const rows = getConfirmedPaidEnrollmentRows([...learners, learners[0]]);
    expect(rows.map(r => r.amount)).toEqual([54000, 54000]);
  });
  it('never rounds, converts, or admits at a fallback amount', () => {
    expect(plan(108000.01).supported).toBe(false);
    expect(pricePlan({ currency: 'CAD', total: 60000 }, rates, ['']).matches).toBe(false);
    expect(pricePlan({ currency: 'NGN', total: 60000 }, [], ['']).matches).toBe(false);
    expect(plan(0, []).matches).toBe(false);
  });
});
