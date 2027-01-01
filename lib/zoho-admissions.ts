import type { AdmissionPrice } from './admission-pricing';
import { initialState, invoices, nextStep, placed, ReviewError, transition,
  type Command, type Invoice, type RecordView } from './admissions-review';

// These are practice choices, never inferred from a payment amount or a payer name.
// The shared exercise never reads or writes the private browser's checkpoints.
export const scenarios = invoices.map(sample => sample.journey === 'Private plan'
  ? { ...sample, sessions: ['Tutor A · Mon & Wed · 4 pm', 'Tutor B · Tue & Thu · 5 pm'] }
  : sample);
export type PracticeRecord = RecordView & { journey: Invoice['journey'] };
// Only identifiers and progress go into the encrypted connection. Names,
// timetables, payment details and contact data are never copied into the draft.
export type PrivateEnrolment = {
  version: string; savedAt: string; familyId: string; guardianId: string;
  programId: string; batch: number;
  // No enrollmentId means an older simulation. It cannot place or email.
  // Older invoices have one batch. A registration may cover several.
  seats: { enrollmentId?: string; studentId: string; courseId: string; classId: string | null; batch?: number; programId?: string }[];
};
export type RegistrationRef = { formId: string; submissionId: string };
export type RegistrationMatch = RegistrationRef & {
  name: string; ending: string; form: string; date: string; learners: string[]; reason?: string; blocked?: string;
};
export type SuggestionSet = { families: FamilyMatch[]; registrations: RegistrationMatch[]; notice?: string };
export type PersonInput = { firstName: string; lastName: string; email?: string };
type LearnerInput = PersonInput & { dateOfBirth?: string };
export type NewGuardian = PersonInput & { phone: string; phoneCountryCode: string; whatsapp?: unknown };
export type Intake = {
  prices: AdmissionPrice[];
  options: FamilyDetail['options'];
  registration?: RegistrationRef & {
    revision: string; guardian: NewGuardian; children: (LearnerInput & { courseId?: string; courseName?: string })[];
    existing: (FamilyMatch & { students: { id: string; name: string }[] })[];
  };
};
export type PriceSelection = { priceType: string; priceAmount: number };
export type IntakeCommand = {
  kind: 'intake'; confirmed: true; staging: true; programId: string; batch: number;
  guardian: NewGuardian; children: (LearnerInput & PriceSelection & { courseId: string; existingStudentId?: string })[];
  source?: RegistrationRef & { revision: string; familyId?: string };
};
export type CmsCommand =
  | { kind: 'suggest'; keys: string[] }
  | { kind: 'wordpress'; query: string; submission: boolean }
  | { kind: 'prepare'; source?: RegistrationRef }
  | IntakeCommand
  | { kind: 'search'; query: string }
  | { kind: 'open'; familyId: string }
  | { kind: 'enrol'; familyId: string; guardianId: string; programId: string; batch: number;
    confirmed: boolean; staging: true; seats: (PriceSelection & { studentId: string; courseId: string })[] }
  | { kind: 'place'; studentId: string; classId: string; recipients: string[] }
  | { kind: 'clear' };
export type CmsRequest = { caseKey: string; version: string | null; command: CmsCommand };
export type FamilyMatch = { id: string; name: string; guardian: string; ending: string; reason?: string };
export type GroupChoice = {
  id: string; name: string; schedule: string; courseId: string; course: string;
  available: number; template: boolean;
};
export type FamilyDetail = FamilyMatch & {
  prices: AdmissionPrice[];
  guardianId: string; warning: string; students: { id: string; name: string; recipients?: string[]; emailStatus?: string;
    placement?: { course: string; name: string; batch: number; schedule: string; active: boolean } }[];
  options: { programId: string; program: string; batch: number; groups: GroupChoice[];
    assigned: string[]; waitlisted: string[] }[];
};
export type CmsResult = {
  suggestions?: Record<string, SuggestionSet>; registrations?: RegistrationMatch[]; intake?: Intake;
  matches?: FamilyMatch[]; family?: FamilyDetail; error?: string };
// Read from the current roster for this response only. Never part of a saved draft.
export type InvoicePlacement = {
  purchaseId?: string;
  guardian: string; programme: string; batch: number;
  learners: { name: string; programme?: string; batch?: number; active?: boolean; group?: string; course?: string; schedule?: string; email?: string; emailIssue?: boolean }[];
  completedAt?: string;
};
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
  enrolment?: PrivateEnrolment;
  placement?: InvoicePlacement;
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
