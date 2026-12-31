import type { SelectionView } from './registration-types';

export const followUpPath = '/api/portal/admissions/registrations/follow-ups';
export const defaultPolicy = { intervalHours: 24, maxAttempts: 3, version: 0 };
export const contactChannels = ['WhatsApp', 'Phone', 'Email', 'In person'] as const;
export const contactOutcomes = ['Message sent', 'No response', 'Unreachable', 'Payment promised', 'Call back', 'Spoke with parent',
  'No longer interested', 'Stop contact'] as const;
export const reviewOutcomes = ['Transfer reported', 'Return to unpaid', 'Reopened', 'Closed'] as const;
export type Outcome = typeof contactOutcomes[number] | typeof reviewOutcomes[number];
export type Policy = typeof defaultPolicy & { programId: string; name: string };
export type ContactEntry = {
  id: string; staffName: string; outcome: string; channel: string | null; note?: string;
  occurredAt: string; recordedAt: string; attempts: number; nextAt?: string; closedReason?: string; selectionIds?: string[];
};
export type Reminder = {
  policy: Policy; due: boolean; nextAt: string | null; hasCustomDate: boolean; closedReason: string | null; stopped: boolean; attempts: number;
  unpaid: string[]; reported: string[]; review: string[]; history: ContactEntry[]; lastContact?: ContactEntry;
};
export type StaffReminders = {
  reminders: Reminder[]; restricted: boolean; whatsappNumber?: string;
};
export const queueLabels = {
  all: 'All', due: 'Follow up now', scheduled: 'Follow up later', review: 'Needs review',
  closed: 'Follow-up ended', paid: 'Payment confirmed',
} as const;
export type QueueFilter = keyof typeof queueLabels;
export type QueueRow = {
  id: string; name: string; learners: number; createdAt: string; state: string;
  programmes: string[]; nextAction: string; flags: QueueFilter[]; unpaid: number; reported: number; nextAt: string | null;
  lastContact?: ContactEntry; reason?: string; restricted: boolean;
};
export type RegistrationQueue = {
  rows: QueueRow[]; more: boolean; programmes: Policy[]; counts: Record<QueueFilter, number>;
};

export function itemLabel(item: SelectionView) {
  return item.learner + ' · Batch ' + item.batch + ' · ' + item.course;
}
export const wat = (value: string) => new Date(value).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos',
}) + ' WAT';
export const watInput = (time: number) => new Date(time + 3600000).toISOString().slice(0, 16);
