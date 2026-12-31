import { randomUUID } from 'node:crypto';
import { auditRegistration, createRegistration, ensure, recordInclude, registrationOffers, type Tx } from './admission-registration';
import { admissionPrices } from './admission-purchase';
import { recordContact } from './registration-contact';
import { registrationRecord } from './registration-access';
import { registrationQueue } from './registration-follow-ups';
import type { Outcome } from './registration-follow-up-types';

// One-time staging maintenance. No client-supplied registration IDs, contacts or amounts.
const old = [
  { guardianName: 'QA 2E2A · Fictional family', email: 'admissions-2e2a-b02bc91@example.invalid',
    children: ['DemoOne RegistrationQA', 'DemoTwo RegistrationQA'] },
  { guardianName: 'QA 2E2B · Fictional family', email: 'followup-2e2b-1231@example.invalid',
    children: ['Alpha Followuptest', 'Beta Followuptest'] },
];

export async function originalPair(tx: Tx) {
  const rows = await tx.admissionRegistration.findMany({ where: {
    OR: old.map(({ guardianName, email }) => ({ guardianName, email })), phone: '+12025550144', archivedAt: null,
    isExample: false, familyId: null, guardianId: null, linkHash: null, sessionHash: null, lastSentAt: null, verifiedAt: null,
  }, include: { ...recordInclude, followUps: { include: { _count: { select: { events: true } } } } } });
  if (rows.length !== 2 || !old.every(({ email, children }, i) => {
    const row = rows.find(r => r.email === email);
    return row && row.learners.length === 2 &&
      children.every(name => row.learners.some(l => !l.studentId && l.firstName + ' ' + l.lastName === name &&
        l.selections.length === 1 && !l.selections[0].enrollmentId && l.selections[0].programName === 'January Weekend · 2027')) &&
      (i === 0 ? !!row.revokedAt : !row.revokedAt && row.followUps.length === 1 && !!row.followUps[0].closedReason &&
        row.followUps[0]._count.events === 15);
  })) return [];
  return rows;
}

export async function prepareFamilies(tx: Tx, actor: { userId: string; role: string }) {
  const rows = await originalPair(tx);
  ensure(rows.length === 2, 'The previous registrations have changed. Please refresh.');
  const offers = (await registrationOffers(tx)).filter(o => o.programName === 'January Weekend · 2027' && o.batch === 1);
  const python = offers.find(o => o.courseName === 'Python 101');
  const scratch = offers.find(o => o.courseName === 'Scratch 102' && o.programId === python?.programId);
  ensure(python && scratch, 'Check the January Weekend courses.');
  const programId = python.programId;
  const prices = await admissionPrices(tx);
  const standard = prices.find(p => p.priceType === 'FULL_PRICE' && p.amount === 60000);
  const sibling = prices.find(p => p.label === 'Sibling Discount' && p.amount === 56000);
  ensure(standard && sibling, 'Check the current January Weekend fees.');
  const policy = await tx.registrationFollowUpPolicy.findUnique({ where: { programId } });
  ensure(!policy || (policy.intervalHours === 24 && policy.maxAttempts === 3), 'The reminder settings have changed.');

  // Use daytime contacts and appointments in West Africa Time. Save the
  // actual operation time separately in AccessEvent and recordedAt.
  const hour = 3600000;
  const day = 24 * hour;
  const now = Date.now();
  const midnight = Math.floor((now + hour) / day) * day - hour;
  const lastDay = now < midnight + 18 * hour ? midnight - day : midnight;
  const at = (days: number, h: number, minutes = 0) => new Date(lastDay + days * day + h * hour + minutes * 60000);
  const appointment = (days: number, h: number) => new Date(midnight + days * day + h * hour).toISOString();
  type Contact = { outcome: Outcome; time: Date; note: string; phone?: boolean; nextAt?: string; proofFor?: string };
  type Family = { name: string; children: [string, typeof python][]; registered: Date; contacts: Contact[] };
  const families: Family[] = [
    { name: 'Amaka Okafor', children: [['Chidinma', python]], registered: at(-1, 9, 15), contacts: [] },
    { name: 'Tunde Adeyemi', children: [['Femi', scratch]], registered: at(-3, 10, 20), contacts: [
      { outcome: 'Message sent', time: at(-2, 11, 5), note: 'Sent Femi’s timetable and the bank details on WhatsApp.' },
      { outcome: 'No response', time: at(-1, 14, 30), note: 'No reply yet. Try calling to see if the morning class works for Femi.' },
    ] },
    { name: 'Ngozi Eze', children: [['Kamsi', python], ['Chidi', scratch]], registered: at(-1, 9, 40), contacts: [
      { outcome: 'Payment promised', time: at(0, 10, 12), phone: true, nextAt: appointment(2, 11),
        note: 'Mum will transfer ₦112,000 for both children. Check for her receipt before calling at 11 am.' },
    ] },
    { name: 'Bisi Adebayo', children: [['Tomi', python]], registered: at(-1, 11, 30), contacts: [
      { outcome: 'Transfer reported', time: at(0, 13, 18), proofFor: 'Tomi',
        note: 'Mum sent proof of ₦60,000 for Tomi on WhatsApp. Forwarded it to Admin to check the bank record.' },
    ] },
    { name: 'Ibrahim Bello', children: [['Zainab', python], ['Yusuf', scratch]], registered: at(-2, 15, 24), contacts: [
      { outcome: 'Call back', time: at(-1, 16, 10), nextAt: appointment(3, 16), phone: true,
        note: 'Dad wants to pay separately. He asked us to call at 4 pm about Yusuf’s place.' },
      { outcome: 'Transfer reported', time: at(0, 12, 25), proofFor: 'Zainab',
        note: 'The ₦56,000 receipt covers Zainab only. Admin is checking it. Follow up only for Yusuf.' },
    ] },
    { name: 'Chioma Nwosu', children: [['Ada', scratch]], registered: at(-2, 13, 42), contacts: [
      { outcome: 'No longer interested', time: at(-1, 15, 5), phone: true,
        note: 'Ada has swimming lessons on Saturday mornings. Mum will get in touch about the holiday camp instead.' },
    ] },
  ];

  const emailFor = (name: string) => name.toLowerCase().replace(' ', '.') + '@inbox.example';
  const emails = families.map(f => emailFor(f.name));
  ensure(!await tx.admissionRegistration.count({ where: { email: { in: emails } } }) &&
    !await tx.registrationContactStop.count({ where: { email: { in: emails } } }), 'These names are already in use.');
  const ids: string[] = [];
  for (const [index, f] of families.entries()) {
    const price = f.children.length > 1 ? sibling : standard;
    const id = await createRegistration(tx, {
      requestId: randomUUID(), name: f.name, email: emails[index], phone: '+1202555015' + index, country: 'US', approved: true,
      learners: f.children.map(([firstName, offer]) => ({ firstName, lastName: f.name.split(' ')[1],
        selections: [{ offerId: offer.id, priceType: price.priceType, amount: price.amount }] })),
    }, actor.userId);
    ids.push(id);
    await tx.admissionRegistration.update({ where: { id }, data: { createdAt: f.registered, isExample: true } });
    for (const event of f.contacts) {
      const row = await registrationRecord(tx, id);
      const item = row.learners.find(l => l.firstName === event.proofFor)?.selections[0];
      await recordContact(tx, actor, row, { revision: row.revision, version: policy?.version ?? 0, programId,
        outcome: event.outcome, channel: event.phone ? 'Phone' : 'WhatsApp', occurredAt: event.time.toISOString(),
        nextAt: event.nextAt, note: event.note, selectionIds: item ? [item.id] : undefined });
    }
  }
  const result = await registrationQueue(tx, { query: '@inbox.example' });
  const flags = ['all,due', 'all,due', 'all,scheduled', 'all,review', 'all,scheduled,review', 'all,closed'];
  ensure(ids.every((id, i) => result.rows.find(r => r.id === id)?.flags.join() === flags[i]), 'Please check the follow-up dates.');
  for (const row of rows) {
    const archivedAt = new Date();
    await tx.admissionRegistration.update({ where: { id: row.id, revision: row.revision, archivedAt: null },
      data: { archivedAt, revokedAt: row.revokedAt || archivedAt, revision: { increment: 1 } } });
    await tx.registrationSelection.updateMany({ where: { learner: { registrationId: row.id } }, data: { duplicateKey: null } });
    await auditRegistration(tx, row.id, actor.userId, 'Registration archived');
  }
  return { created: ids.length, archived: rows.length };
}
