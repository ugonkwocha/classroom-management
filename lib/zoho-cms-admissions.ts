import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from './prisma';
import { ReviewError } from './admissions-review';
import { admissionsBatchOpen } from './program-enrollment-availability';
import { phoneKey } from './phone-number';
import type { CmsRequest, CmsResult, FamilyDetail, FamilyMatch, PrivatePayment } from './zoho-admissions';

// This module can read the staging directory. Only the calling Zoho route may
// persist its result, inside the current owner's encrypted private connection.
type Directory = Pick<Prisma.TransactionClient, 'family' | 'program' | 'class'>;
const familySelect = {
  id: true, displayName: true, guardians: {
    where: { isActive: true, isPrimary: true }, take: 2,
    select: { id: true, firstName: true, lastName: true, phoneNormalized: true, needsReview: true },
  },
} as const;
const nameOf = (person: { firstName: string; lastName: string }) =>
  [person.firstName, person.lastName].filter(Boolean).join(' ');

function summary(family: Prisma.FamilyGetPayload<{ select: typeof familySelect }>): FamilyMatch {
  const primary = family.guardians.length === 1 && family.guardians[0];
  return { id: family.id, name: family.displayName, guardian: primary ? nameOf(primary) : '',
    ending: primary ? primary.phoneNormalized?.slice(-4) || '' : '' };
}

function check(value: unknown, error: string): asserts value {
  if (!value) throw new ReviewError(error);
}
const validId = (id: unknown) => typeof id === 'string' && !!id.trim() && id.length <= 100;

async function search(query: string) {
  const text = typeof query === 'string' ? query.trim() : '';
  check(text.length >= 3 && text.length <= 100 && !/[\x00-\x1f]/.test(text),
    'Use at least three characters of a name or a full guardian contact.');
  const digits = text.replace(/[\s().-]/g, '');
  const byPhone = /^\+?\d+$/.test(digits);
  const phone = byPhone && (phoneKey(text) || digits.replace(/^\+/, ''));
  const byEmail = text.includes('@');
  const where: Prisma.FamilyWhereInput = { isArchived: false };
  if (byPhone || byEmail) {
    check(!byPhone || (phone.length >= 7 && phone.length <= 15), 'Enter the full guardian phone number.');
    where.guardians = { some: { isActive: true, ...(byEmail ? { emailNormalized: text.toLowerCase() } :
      { OR: [{ phoneNormalized: phone }, { whatsapp: { is: { number: '+' + phone } } }] }) } };
  } else {
    check(!/[%_\\]/.test(text), 'Search by family, guardian or learner name.');
    const words = text.split(/\s+/);
    check(words.length <= 6, 'Try a shorter name.');
    const contains = (word: string) => ({ contains: word, mode: 'insensitive' as const });
    const person = words.map(word => ({ OR: [{ firstName: contains(word) }, { lastName: contains(word) }] }));
    where.OR = [{ displayName: contains(text) }, { guardians: { some: { isActive: true, AND: person } } },
      { students: { some: { AND: person } } }];
  }
  const matches = await prisma.family.findMany({ where, select: familySelect, orderBy: { displayName: 'asc' }, take: 12 });
  return matches.map(summary);
}

// Capacity is a private preview. Count assigned learners once across both CMS
// roster representations. Never expose classmates, meeting URLs or contact data.
async function details(tx: Directory, familyId: string, rows: PrivatePayment[], row: PrivatePayment): Promise<FamilyDetail> {
  check(validId(familyId), 'Select a family from the directory.');
  const family = await tx.family.findFirst({
    where: { id: familyId, isArchived: false },
    select: { ...familySelect, students: { orderBy: { firstName: 'asc' }, select: {
      id: true, firstName: true, lastName: true,
      enrollments: { where: { status: { in: ['ASSIGNED', 'WAITLIST'] } },
        select: { status: true, programId: true, batchNumber: true } },
    } } },
  });
  check(family, 'This family is unavailable. Choose another family or clear the private enrolment.');
  const guardian = family.guardians.length === 1 && family.guardians[0];
  const draft = row.enrolment;
  const warning = !guardian || guardian.needsReview ? 'The primary guardian needs review in the CMS.' :
    draft && (draft.guardianId !== guardian.id || draft.seats.some(s => !family.students.some(c => c.id === s.studentId))) ?
      'The guardian or learner link changed. Clear this private enrolment and check the family again.' :
      !family.students.length ? 'This family has no learners in the CMS.' : '';
  const programs = await tx.program.findMany({
    where: { classes: { some: { isArchived: false } } }, orderBy: { startDate: 'asc' },
    select: { id: true, name: true, year: true, type: true, batches: true, startDate: true,
      batchSchedules: { select: { batchNumber: true, startDate: true, endDate: true } } },
  });
  const open = programs.filter(p => Array.from({ length: p.batches }, (_, i) => i + 1).some(b => admissionsBatchOpen(p, b)));
  const groups = await tx.class.findMany({
    where: { isArchived: false, programId: { in: open.map(p => p.id) } }, orderBy: { name: 'asc' },
    select: { id: true, programId: true, batch: true, courseId: true, name: true, schedule: true, slot: true,
      capacity: true, students: true, enrollments: { where: { status: 'ASSIGNED' }, select: { studentId: true } },
      course: { select: { name: true, emailTemplate: { select: { isActive: true } } } } },
  });
  const others = rows.filter(r => r !== row && r.enrolment).map(r => r.enrolment);
  const options: FamilyDetail['options'] = [];
  for (const program of open) {
    const programId = program.id;
    for (let batch = 1; batch <= program.batches; batch++) {
      const choices = groups.filter(g => g.programId === programId && g.batch === batch);
      if (!choices.length || !admissionsBatchOpen(program, batch)) continue;
      const otherSeats = others.filter(d => d.programId === programId && d.batch === batch).flatMap(d => d.seats);
      const assigned = new Set(otherSeats.map(s => s.studentId));
      const waitlisted: string[] = [];
      for (const student of family.students) {
        for (const e of student.enrollments) {
          if (e.programId !== programId || e.batchNumber !== batch) continue;
          if (e.status === 'ASSIGNED') assigned.add(student.id);
          else waitlisted.push(student.id);
        }
      }
      const availableGroups = choices.map(group => {
        const taken = new Set([...group.students, ...group.enrollments.map(e => e.studentId)]);
        for (const id of taken) assigned.add(id);
        for (const s of otherSeats) if (s.classId === group.id) taken.add(s.studentId);
        return { id: group.id, name: group.name, courseId: group.courseId, course: group.course.name,
          schedule: [group.slot, group.schedule].filter(Boolean).join(' · '),
          available: Math.max(0, group.capacity - taken.size), template: !!group.course.emailTemplate?.isActive };
      });
      options.push({ programId, program: program.name + ' · ' + program.year, batch, groups: availableGroups,
        assigned: family.students.filter(s => assigned.has(s.id)).map(s => s.id), waitlisted });
    }
  }
  return { ...summary(family), guardianId: guardian ? guardian.id : '', warning,
    students: family.students.map(child => ({ id: child.id, name: nameOf(child) })), options };
}

export async function cmsAdmissions(rows: PrivatePayment[], request: CmsRequest): Promise<{ changed: boolean; result: CmsResult }> {
  const row = rows.find(r => r.caseKey === request.caseKey);
  check(row, 'This paid invoice changed. Reopen Admissions.');
  const current = row.enrolment;
  const cmd = request.command;
  check(cmd && typeof cmd === 'object' && (current?.version ?? null) === request.version,
    'This enrolment changed. Reopen the invoice for the latest version.');
  if (cmd.kind === 'clear') {
    check(current, 'No private enrolment to clear.');
    delete row.enrolment;
    return { changed: true, result: {} };
  }
  if (cmd.kind === 'search') {
    check(!current, 'Clear this private enrolment before choosing another family.');
    return { changed: false, result: { matches: await search(cmd.query) } };
  }
  check(cmd.kind === 'open' || cmd.kind === 'enrol' || cmd.kind === 'place', 'Unknown private action.');
  const familyId = cmd.kind === 'place' ? current?.familyId : cmd.familyId;
  check(!current || current.familyId === familyId, 'Reopen the linked family.');
  const family = await prisma.$transaction(tx => details(tx, familyId, rows, row), { isolationLevel: 'RepeatableRead' });
  if (cmd.kind === 'open') return { changed: false, result: { family } };
  check(!family.warning, family.warning);
  const target = cmd.kind === 'enrol' ? cmd : current;
  const option = family.options.find(p => p.programId === target?.programId && p.batch === target.batch);
  check(option, 'This programme or batch is no longer open. Refresh the class list.');
  const stamp = { version: randomUUID(), savedAt: new Date().toISOString() };
  if (cmd.kind === 'enrol') {
    check(!current && cmd.confirmed === true && family.guardianId === cmd.guardianId,
      'Check the family and confirm your selection before enrolling.');
    check(Array.isArray(cmd.seats) && cmd.seats.length && cmd.seats.length <= family.students.length,
      'Select the learners covered by this payment.');
    const selected = new Set<string>();
    const seats = cmd.seats.map(pick => {
      const student = family.students.find(s => s.id === pick?.studentId);
      check(student && !selected.has(student.id) && !option.assigned.includes(student.id),
        'Choose distinct learners from this family who are available for this batch.');
      const group = option.groups.find(g => g.courseId === pick.courseId);
      check(group, 'Choose a course offered in this batch.');
      selected.add(student.id);
      return { studentId: student.id, courseId: group.courseId, classId: null };
    });
    row.enrolment = { ...stamp, familyId: family.id, guardianId: family.guardianId,
      programId: option.programId, batch: option.batch, seats };
  } else {
    const seat = current?.seats.find(s => s.studentId === cmd.studentId);
    check(seat, 'Select an enrolled learner.');
    const group = option.groups.find(g => g.id === cmd.classId && g.courseId === seat.courseId);
    if (cmd.classId !== null) {
      check(group && !option.assigned.includes(seat.studentId), 'Check the learner, course and current class availability.');
      const used = current.seats.filter(s => s !== seat && s.classId === group.id).length;
      check(used < group.available, 'This class is full. Refresh and choose another class.');
    }
    row.enrolment = { ...current, ...stamp, seats: current.seats.map(s =>
      s === seat ? { ...s, classId: group?.id ?? null } : s) };
  }
  return { changed: true, result: { family } };
}
