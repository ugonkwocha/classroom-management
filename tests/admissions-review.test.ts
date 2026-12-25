import { describe, expect, it } from 'vitest';
import { closed, initialState, invoices, nextStep, reasons, transition, type Command } from '@/lib/admissions-review';
import { reviewEnabled } from '@/lib/admissions-review-environment';

const [first, returning, before, plan] = invoices;
const selections = [{ child: 'Ada Okafor', course: 'Scratch 102' }, { child: 'Tobi Okafor', course: 'Python 101' }];
const enrol = { action: 'returning' as const, contact: '7610', confirmed: true, selections };

describe('Paid invoice rehearsal', () => {
  it('requires deployment configuration and refuses production or an unrelated local database', () => {
    expect(reviewEnabled({})).toBe(false);
    expect(reviewEnabled({ COOLIFY_BRANCH: 'main', ADMISSIONS_REVIEW: 'local' })).toBe(false);
    expect(reviewEnabled({ APP_URL: 'https://staging.9jacodekids.com.example.org' })).toBe(false);
    expect(reviewEnabled({ ADMISSIONS_REVIEW: 'local', DATABASE_URL: 'postgresql://db/academy_restored' })).toBe(false);
    expect(reviewEnabled({ COOLIFY_URL: 'https://staging.9jacodekids.com' })).toBe(true);
    expect(reviewEnabled({ COOLIFY_BRANCH: 'develop', ADMISSIONS_REVIEW: 'off' })).toBe(false);
  });
  it('accepts one new registration only after sharing the link, independent of PDF delivery', () => {
    const start = initialState(first);
    const form = { action: 'register', course: 'Scratch 101' } as const;
    expect(() => transition(first, start, form, false)).toThrow();
    const sent = transition(first, start, { action: 'share' }, false).state;
    expect(sent.linkShared).toBe(false);
    const waiting = transition(first, sent, { action: 'link' }, false).state;
    expect(nextStep(first, waiting)).toBe('Awaiting form');
    const ready = transition(first, waiting, form, false).state;
    expect(ready.seats).toHaveLength(1);
    expect(() => transition(first, ready, form, false)).toThrow();
    expect(() => transition(first, ready, { action: 'place', child: first.children[0], group: 'unknown' }, false)).toThrow();
  });
  it('enforces named children, guardian, available courses, invoice quantity and one placement per child', () => {
    const start = initialState(returning);
    for (const change of [{ contact: 'shared' }, { confirmed: false }, { selections: selections.slice(1) },
      { selections: [selections[0], selections[0]] }, { selections: [selections[0], { ...selections[1], course: '' }] },
      { selections: [selections[0], { ...selections[1], child: 'Unknown' }] }]) {
      expect(() => transition(returning, start, { ...enrol, ...change }, false)).toThrow();
    }
    const ready = transition(returning, start, enrol, false).state;
    const placement = { action: 'place' as const, group: returning.sessions[0], child: selections[0].child };
    const one = transition(returning, ready, placement, false).state;
    expect(ready.seats[0].group).toBe(null);
    expect(nextStep(returning, one)).toBe('1 of 2 placed');
    expect(() => transition(returning, one, placement, false)).toThrow();
    const both = transition(returning, one, { ...placement, child: selections[1].child }, false).state;
    expect(nextStep(returning, both)).toBe('Share invoice');
    expect(closed(returning, transition(returning, both, { action: 'share' }, false).state)).toBe(true);
  });
  it('holds mismatches for Admin and never takes a payment decision from the user', () => {
    const held = transition(before, initialState(before), { action: 'flag', reason: reasons[1] }, false).state;
    const link = { action: 'existing', contact: before.contact, confirmed: true } as const;
    expect(() => transition(before, held, link, true)).toThrow();
    expect(() => transition(before, held, { action: 'resolve', confirmed: true }, false)).toThrow();
    expect(() => transition(before, held, { action: 'reset' }, false)).toThrow();
    const ready = transition(before, held, { action: 'resolve', confirmed: true }, true).state;
    expect(transition(before, ready, link, false).state.seats[0].course).toBe('Python 102');
    expect(() => transition(before, ready, { action: 'approvePayment' } as unknown as Command, true)).toThrow();
  });
  it('routes a private plan once, without creating a group placement', () => {
    const start = initialState(plan);
    const handoff = { action: 'schedule' } as const;
    expect(() => transition(plan, start, { action: 'place', child: plan.children[0], group: first.sessions[0] }, false)).toThrow();
    const routed = transition(plan, start, handoff, false).state;
    expect(closed(plan, routed)).toBe(true);
    expect(() => transition(plan, routed, handoff, false)).toThrow();
  });
});
