import { initialState, invoices, nextStep, placed, ReviewError, transition,
  type Command, type Invoice, type RecordView } from './admissions-review';

// These are practice choices, never inferred from a payment amount or a payer name.
// Keep the shared exercise and its stored records separate from these session-only cases.
export const scenarios = invoices.map(sample => sample.journey === 'Private plan'
  ? { ...sample, sessions: ['Tutor A · Mon & Wed · 4 pm', 'Tutor B · Tue & Thu · 5 pm'] }
  : sample);
export type PracticeRecord = RecordView & { journey: Invoice['journey'] };
export type PrivatePayment = {
  id: string;
  number: string;
  payer: string;
  currency: string;
  total: number;
  paymentDate: string | null;
  // Rotates on reconnect, removal or a change to the payment details.
  caseKey: string;
  records: PracticeRecord[];
};

export function practiceRecord(row: PrivatePayment, sample: Invoice): PracticeRecord {
  return row.records.find(record => record.journey === sample.journey) ?? {
    id: row.id, journey: sample.journey, revision: 0, formRevision: 0, history: [],
    state: { ...initialState(sample), shared: false },
  };
}

export function practiceStep(sample: Invoice, record: PracticeRecord) {
  if (record.state.hold) return 'Admin review';
  if (placed(record.state) === sample.quantity) return record.state.shared ? 'Placed' : 'Placed · Share invoice';
  return nextStep(sample, record.state);
}

export type PracticeEdit = {
  caseKey: string;
  journey: Invoice['journey'];
  revision: number;
  command: Command;
};

// Only the authenticated owner's Zoho route calls this with the current paid rows.
// No roster, shared case, notification or message writer belongs in this path.
export function editPractice(rows: PrivatePayment[], edit: PracticeEdit) {
  const row = rows.find(item => item.caseKey === edit.caseKey);
  const sample = scenarios.find(item => item.journey === edit.journey);
  if (!row || !sample) throw new ReviewError('This invoice or scenario is no longer available. Reload the private test.');
  const current = practiceRecord(row, sample);
  if (edit.revision !== current.revision) throw new ReviewError('This practice changed in another tab. Review the latest step.');
  if (edit.command?.action === 'schedule') throw new ReviewError('Choose a sample tutor and timetable.');
  const { state, event } = transition(sample, current.state, edit.command, true);
  if (edit.command.action === 'reset') state.shared = false;
  const revision = current.revision + 1;
  const record: PracticeRecord = { ...current, state, revision, formRevision: revision,
    history: [{ by: 'You', event, time: new Date().toISOString() }, ...current.history].slice(0, 15) };
  row.records = [record, ...row.records.filter(item => item.journey !== sample.journey)];
}
