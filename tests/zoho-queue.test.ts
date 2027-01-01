import { describe, expect, it } from 'vitest';
import type { PrivatePayment } from '@/lib/zoho-admissions';
import { batchSummary, emptyFilters, invoiceMatches, invoiceTab } from '@/lib/zoho-queue';

const row: PrivatePayment = { id: '12', number: 'TEST-12', payer: 'Demo Payer', caseKey: 'key',
  currency: 'NGN', total: 60000, paymentDate: '2026-11-27', records: [] };
const completedAt = '2026-12-26T20:00:00.000Z';
const first = { name: 'Ayo Test', group: 'Python', emailIssue: true };
const second = { name: 'Tola Test' };
const placement = { guardian: 'Guardian Test', programme: 'Weekend Club', batch: 2, learners: [first, second] };
const complete = { ...row, placement: { ...placement, learners: [first, { ...second, group: 'Scratch' }], completedAt } };

describe('Paid invoice tabs', () => {
  it('keeps each batch paired with its programme when filtering a registration payment', () => {
    const mixed = { ...placement, learners: [
      { ...first, programme: 'Weekend Club', batch: 2 },
      { ...first, programme: 'Camp', batch: 1 },
      { ...second, programme: 'Camp', batch: 1 },
    ] };
    expect(batchSummary(mixed)).toBe('Weekend Club · Batch 2 / Camp · Batch 1');
    const invoice = { ...row, placement: mixed };
    expect(invoiceMatches(invoice, { ...emptyFilters, programme: 'Camp', batch: '2' })).toBe(false);
    expect(invoiceMatches(invoice, { ...emptyFilters, programme: 'Camp', batch: '1', search: 'camp tola' })).toBe(true);
  });

  it('ignores simulated placements and keeps enrolled siblings in progress until the last placement', () => {
    const now = Date.parse(completedAt);
    expect(invoiceTab(row, now)).toBe('attention');
    expect(invoiceTab({ ...row, enrolment: { familyId: 'id', guardianId: 'g', batch: 1, programId: 'club',
      version: 'v', savedAt: completedAt, seats: [{ studentId: 'a', courseId: 'c', classId: 'fake' }] } }, now)).toBe('attention');
    expect(invoiceTab({ ...row, placement: { ...placement, learners: [second] } }, now)).toBe('progress');
    expect(invoiceTab({ ...row, placement }, now)).toBe('progress');
    expect(invoiceTab(complete, now)).toBe('completed');
  });

  it('uses 30 elapsed days since placement, including across a year boundary, and leaves old invoices searchable', () => {
    const deadline = Date.parse('2027-01-25T20:00:00.000Z');
    expect(invoiceTab(complete, deadline - 1)).toBe('completed');
    expect(invoiceTab(complete, deadline)).toBe('all');
    expect(invoiceTab(complete, deadline + 1)).toBe('all');
    expect(invoiceMatches(complete, { ...emptyFilters, search: 'test-12' })).toBe(true);
  });

  it('combines name and invoice search with programme, batch and inclusive payment dates', () => {
    const filters = { search: 'tola guardian PAYER', programme: 'Weekend Club', batch: '2', from: '2026-11-27', to: '2026-11-27' };
    expect(invoiceMatches(complete, filters)).toBe(true);
    for (const change of [{ search: 'unrelated' }, { programme: 'Camp' }, { batch: '1' }, { from: '2026-11-28' }, { to: '2026-11-26' }]) {
      expect(invoiceMatches(complete, { ...filters, ...change })).toBe(false);
    }
    expect(invoiceMatches({ ...row, paymentDate: null }, { ...emptyFilters, from: filters.from })).toBe(false);
    expect(invoiceMatches({ ...row, paymentDate: null }, emptyFilters)).toBe(true);
  });
});
