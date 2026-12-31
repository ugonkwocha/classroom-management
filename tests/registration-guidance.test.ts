import { describe, expect, it } from 'vitest';
import { followUpLabel, nextAction } from '@/lib/registration-guidance';
import { defaultPolicy, type ContactEntry, type Reminder } from '@/lib/registration-follow-up-types';

const nextAt = '2027-01-04T09:00:00.000Z';
const entry = (outcome: string): ContactEntry => ({
  outcome, nextAt, id: 'event', channel: 'WhatsApp', attempts: 0, staffName: 'Support',
  occurredAt: '2026-12-31T09:00:00.000Z', recordedAt: '2026-12-31T09:00:00.000Z',
});
const first: Reminder = {
  policy: { ...defaultPolicy, programId: 'club', name: 'Weekend Club' },
  unpaid: ['one'], reported: [], review: [], history: [], nextAt, due: true, hasCustomDate: false,
  closedReason: null, stopped: false, attempts: 0,
};
const step = (values: Partial<Reminder>) => nextAction({ ...first, ...values }, false, false);

describe('staff next action', () => {
  it('distinguishes the first reminder from a repeat and does not assume every contact was on WhatsApp', () => {
    expect(step({}).title).toBe('First follow-up due');
    expect(step({ due: false }).title).toBe('First follow-up scheduled');
    expect(step({ lastContact: entry('No response') }).instruction).toContain('Try calling');
    expect(step({ lastContact: { ...entry('No response'), channel: 'Phone' } }).instruction).not.toContain('WhatsApp');
    expect(step({ lastContact: entry('Message sent') }).title).toBe('Follow-up due');
  });

  it('honours the original payment promise across interim contacts and ignores superseded dates', () => {
    const promise = entry('Payment promised');
    const interim = entry('Message sent');
    const state = { history: [interim, promise], lastContact: interim, hasCustomDate: true, due: false };
    expect(step(state).title).toBe('Check for the promised payment');
    expect(step({ ...state, nextAt: '2027-01-05T09:00:00.000Z' }).title).toBe('Follow-up scheduled');
    expect(step({ ...state, due: true }).instruction).toContain('now');
  });

  it('keeps a callback for an unpaid sibling and pauses reminders when every class awaits verification', () => {
    const report = entry('Transfer reported');
    const mixed = { reported: ['two'], lastContact: report, history: [report, entry('Call back')], hasCustomDate: true };
    expect(step({ ...mixed, due: false }).title).toBe('Call back scheduled');
    expect(step(mixed).title).toBe('Call back due');
    expect(step({ ...mixed, nextAt: null, unpaid: [] }).title).toBe('Awaiting payment verification');
    expect(step({ reported: ['two'] }).title).toBe('Follow up on unpaid classes');
    expect(step({ nextAt: null, unpaid: [], review: ['two'] }).title).toBe('Check the registration');
    expect(step({ nextAt: null, unpaid: [] }).title).toBe('Payment confirmed');
  });

  it('prioritises access restrictions and distinguishes a programme decline from a global stop', () => {
    expect(nextAction(first, true, false).title).toBe('Registration access closed');
    expect(nextAction(first, false, true).title).toBe('Check family details');
    expect(step({ closedReason: 'No longer interested' }).instruction).toContain('this programme');
    expect(step({ stopped: true }).instruction).toContain('any programme');
    expect(step({ closedReason: 'Unsuccessful attempt limit reached' }).tone).toBe('closed');
    expect(followUpLabel('Transfer reported')).toBe('Payment flagged for verification');
    expect(followUpLabel('No longer interested')).not.toBe(followUpLabel('Stop contact'));
  });
});
