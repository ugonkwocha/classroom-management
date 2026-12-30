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

export type StaffRegistration = RegistrationView & {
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
