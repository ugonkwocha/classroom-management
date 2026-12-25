// Staging data only. The client submits a command against a version, never a paid
// amount, a replacement case, a recipient or identifiers from the academy roster.
export const courses = ['Scratch 101', 'Scratch 102', 'Python 101', 'Python 102', 'Web Design 101'];
export const reasons = ['Two families share a contact', 'The amount or programme differs', 'The guardian details differ'];
export type Invoice = {
  id: string; payer: string; programme: string; period: string; unit: number; quantity: number;
  journey: 'New parent' | 'Returning parent' | 'Already registered' | 'Private plan';
  contact: string; children: string[]; sessions: string[];
};
export const invoices: Invoice[] = [
  { id: 'INV-5022', payer: 'Amaka James', programme: 'Holiday Camp', period: 'Batch 1', unit: 54000, quantity: 1,
    journey: 'New parent', contact: '2148', children: ['Ife James'], sessions: ['Mon–Fri · 10 am', 'Mon–Fri · 1 pm'] },
  { id: 'INV-5021', payer: 'Nneka Okafor', programme: 'Weekend Club', period: 'Next term', unit: 54000, quantity: 2,
    journey: 'Returning parent', contact: '7610', children: ['Ada Okafor', 'Tobi Okafor', 'Zara Okafor'], sessions: ['Sat · 10 am', 'Sat · 1 pm'] },
  { id: 'INV-5020', payer: 'Hadiza Bello', programme: 'Holiday Camp', period: 'Batch 2', unit: 54000, quantity: 1,
    journey: 'Already registered', contact: '9052', children: ['Omar Bello'], sessions: ['Mon–Fri · 10 am', 'Mon–Fri · 1 pm'] },
  { id: 'INV-5019', payer: 'Chika Obi', programme: 'Private classes', period: '4 weeks · 8 lessons', unit: 120000, quantity: 1,
    journey: 'Private plan', contact: '1836', children: ['Lola Obi'], sessions: [] },
];

export type Seat = { child: string; course: string; group: string | null };
export type CaseState = {
  shared: boolean;
  linkShared: boolean;
  seats: Seat[];
  scheduled: boolean;
  hold: string | null;
};
export type RecordView = {
  id: string; revision: number; formRevision: number; state: CaseState;
  history: { event: string; by: string; time: string }[];
};
export type ReviewData = { cases: RecordView[]; admin: boolean };

export function initialState(invoice: Invoice): CaseState {
  const privatePlan = invoice.journey === 'Private plan';
  return { shared: privatePlan, linkShared: false, hold: null, scheduled: false,
    seats: privatePlan ? [{ child: invoice.children[0], course: 'Python 101', group: null }] : [] };
}

export const placed = (s: CaseState) => s.seats.filter(seat => seat.group).length;
export const finished = (d: Invoice, s: CaseState) => s.scheduled || placed(s) === d.quantity;
export const closed = (d: Invoice, s: CaseState) => !s.hold && s.shared && finished(d, s);

export function nextStep(d: Invoice, s: CaseState) {
  if (s.hold) return 'Admin review';
  if (finished(d, s)) return !s.shared ? 'Share invoice' : s.scheduled ? 'With scheduling' : 'Placed';
  if (s.seats.length) {
    if (d.journey === 'Private plan') return 'Tutor needed';
    return placed(s) ? placed(s) + ' of ' + d.quantity + ' placed' : 'Ready to place';
  }
  if (d.journey === 'New parent') return s.linkShared ? 'Awaiting form' : 'Share link';
  return d.journey === 'Already registered' ? 'Find registration' : 'Find family';
}

export type Command =
  | { action: 'share' | 'link' | 'schedule' | 'reset' }
  | { action: 'register'; course: string }
  | { action: 'existing'; contact: string; confirmed: boolean }
  | { action: 'returning'; contact: string; confirmed: boolean; selections: { child: string; course: string }[] }
  | { action: 'place'; child: string; group: string }
  | { action: 'flag'; reason: string }
  | { action: 'resolve'; confirmed: boolean };

export class ReviewError extends Error {}

function requireValid(condition: unknown, message = 'This action is unavailable for this case.'): asserts condition {
  if (!condition) throw new ReviewError(message);
}

// Validate untrusted input again here, including the allowed child, class and
// course identities. Derive each saved snapshot solely from approved fields.
export function transition(d: Invoice, before: CaseState, command: Command, admin: boolean) {
  const state = { ...before, seats: before.seats.map(seat => ({ ...seat })) };
  const done = (event: string) => ({ state, event });
  requireValid(command && typeof command === 'object');
  if (command.action === 'reset') {
    requireValid(admin);
    return { state: initialState(d), event: 'Restarted this sample case' };
  }
  if (command.action === 'resolve') {
    requireValid(admin && state.hold && command.confirmed === true);
    state.hold = null;
    return done('Resolved the exception and returned the case to Support');
  }
  requireValid(!state.hold, 'An administrator must resolve the exception first.');
  switch (command.action) {
    case 'flag':
      requireValid(!closed(d, state) && reasons.includes(command.reason));
      state.hold = command.reason;
      return done('Flagged for Admin · ' + command.reason);
    case 'share':
      requireValid(!state.shared);
      state.shared = true;
      return done('Marked invoice as shared on WhatsApp');
    case 'link':
      requireValid(d.journey === 'New parent' && !state.linkShared && !state.seats.length);
      state.linkShared = true;
      state.shared = true;
      return done(before.shared ? 'Shared the registration link' : 'Shared the invoice and registration link');
    case 'register':
      requireValid(d.journey === 'New parent' && state.linkShared && !state.seats.length && courses.includes(command.course));
      state.seats = [{ child: d.children[0], course: command.course, group: null }];
      return done('Received the sample parent form · one registration');
    case 'existing':
    case 'returning': {
      requireValid(!state.seats.length && command.confirmed === true && command.contact === d.contact,
        'Check the guardian and the choices from the parent’s conversation.');
      if (command.action === 'existing') {
        requireValid(d.journey === 'Already registered');
        state.seats = [{ child: d.children[0], course: 'Python 102', group: null }];
        return done('Linked WordPress registration REG-371 without repeating the form');
      }
      requireValid(d.journey === 'Returning parent');
      const picks = command.selections;
      requireValid(Array.isArray(picks) && picks.length === d.quantity, 'Select exactly the number of paid places.');
      state.seats = picks.map(pick => {
        requireValid(pick && d.children.includes(pick.child) && courses.includes(pick.course), 'Check the child and course.');
        return { child: pick.child, course: pick.course, group: null };
      });
      requireValid(new Set(state.seats.map(seat => seat.child)).size === d.quantity, 'Choose different children.');
      return done('Enrolled the selected learners from the existing family');
    }
    case 'place': {
      const seat = state.seats.find(s => s.child === command.child);
      requireValid(seat && !seat.group && d.sessions.includes(command.group), 'Choose an unplaced learner and an available class.');
      seat.group = command.group;
      return done('Placed ' + seat.child + ' · ' + seat.group + ' · allocation email simulated');
    }
    case 'schedule':
      requireValid(d.journey === 'Private plan' && !state.scheduled && state.seats.length === d.quantity);
      state.scheduled = true;
      return done('Referred the paid plan for tutor assignment and scheduling');
    default:
      throw new ReviewError('Unknown action.');
  }
}
