export type RegistrationOffer = {
  id: string;
  programId: string;
  programName: string;
  batch: number;
  courseId: string;
  courseName: string;
  time: string;
};

export type RegistrationContact = {
  id: string;
  name: string;
  learners: { id: string; firstName: string; lastName: string }[];
};

export type RegistrationOptions = {
  offers: RegistrationOffer[];
  prices: { priceType: string; label: string; amount: number }[];
};

export type SelectionView = {
  id: string;
  learner: string;
  programme: string;
  batch: number;
  course: string;
  time: string;
  amount: number;
  price: string;
  status: 'Unpaid' | 'Payment reported' | 'Awaiting placement' | 'Placed' | 'Completed' | 'Check with Admissions';
  alternatives: RegistrationOffer[];
};

export type RegistrationView = {
  id: string;
  name: string;
  revision: number;
  linked: boolean;
  items: SelectionView[];
};

export type StaffRegistration = RegistrationView & import('./registration-follow-up-types').StaffReminders & {
  isExample: boolean;
  placements: { selectionId: string; enrollmentId: string; familyId: string }[];
  email: string;
  phone: string;
  lastSentAt: string | null;
  verifiedAt: string | null;
  revoked: boolean;
  held: boolean;
  createdAt: string;
  history: { action: string; createdAt: string }[];
};

export const registrationDesk = '/api/portal/admissions/registrations';
export const registrationPath = '/api/registration';

// Keep the saved time unchanged for the server's offer comparison. Some
// timetables have the same time in the slot and schedule fields.
export function registrationTimeLabel(time: string) {
  const parts = time.split(' · ');
  const normalise = (part: string) => part.trim().toLowerCase().replace(/\s+/g, ' ');
  return parts.length === 2 && normalise(parts[0]) === normalise(parts[1]) ? parts[0].trim() : time;
}

export type RegistrationInvoice = {
  caseKey: string; number: string; payer: string; paymentDate: string | null; total: number; reason: string;
};
export type RegistrationMatches = {
  invoices: RegistrationInvoice[];
  prices: RegistrationOptions['prices'];
  canEnrol: boolean;
  notice?: string;
};
export type RegistrationPayment = {
  registrationId: string; revision: number; caseKey: string; confirmed: boolean; number?: string;
  selections: { id: string; priceType: string; priceAmount: number }[];
};
