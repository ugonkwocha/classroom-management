#!/usr/bin/env node

// The old command name is retained so existing runbooks cannot silently reassign learners.
const { phoneKey } = require('../lib/phone-number');
const { PrismaClient } = require('@prisma/client');

function previewFamilies(students, guardians, receipts) {
  const issues = [];
  const contacts = new Map();
  const primaries = new Map();
  const families = new Set();
  const byStudent = new Map();
  function recordContact(kind, value, row) {
    if (!value) return;
    const key = kind + ':' + value;
    if (!contacts.has(key)) contacts.set(key, { kind, families: new Set(), records: [] });
    const group = contacts.get(key);
    group.families.add(row.familyId);
    group.records.push(row.id);
  }
  function index(row, email, phone, country) {
    recordContact('email', email?.trim().toLowerCase(), row);
    const digits = phoneKey(phone, country) || phone?.replace(/\D/g, '');
    if (digits) recordContact('phone', (country || 'NG') + ':' + digits, row);
  }
  for (const s of students) {
    byStudent.set(s.id, s.familyId);
    if (!s.familyId) issues.push({ type: 'missing_family', studentId: s.id });
    else families.add(s.familyId);
    index(s, s.parentEmail, s.parentPhone, s.parentPhoneCountryCode);
  }
  for (const g of guardians) {
    families.add(g.familyId);
    if (g.isPrimary && g.isActive) primaries.set(g.familyId, (primaries.get(g.familyId) || 0) + 1);
    if (!g.phone?.match(/\d/)) issues.push({ type: 'missing_guardian_phone', familyId: g.familyId, guardianId: g.id });
    if (g.needsReview) issues.push({ type: 'guardian_review', familyId: g.familyId, guardianId: g.id });
    index(g, g.email, g.phone, g.phoneCountryCode);
  }
  for (const familyId of families) {
    const count = primaries.get(familyId) || 0;
    if (count !== 1) issues.push({ type: 'primary_count', familyId, count });
  }
  for (const { kind, families: owners, records } of contacts.values()) {
    if (owners.size > 1 || (owners.has(null) && records.length > 1)) {
      issues.push({ type: 'shared_' + kind, familyIds: [...owners], recordIds: records });
    }
  }
  for (const r of receipts) {
    if (byStudent.get(r.studentId) !== r.familyId) {
      issues.push({ type: 'receipt_owner_check', receiptId: r.id, studentId: r.studentId, familyId: r.familyId });
    }
  }
  return { mode: 'preview', students: students.length, guardians: guardians.length, issues };
}

async function main() {
  if (process.argv.length > 2) throw new Error('Preview only. No changes can be applied.');
  const db = new PrismaClient();
  try {
    const report = await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const students = await tx.student.findMany({ select: {
        id: true, familyId: true, parentEmail: true, parentPhone: true, parentPhoneCountryCode: true,
      }, orderBy: { id: 'asc' } });
      const guardians = await tx.parentGuardian.findMany({ select: {
        id: true, familyId: true, email: true, phone: true, phoneCountryCode: true,
        isPrimary: true, isActive: true, needsReview: true,
      }, orderBy: { id: 'asc' } });
      const receipts = await tx.enrollmentPaymentRecord.findMany({
        select: { id: true, familyId: true, studentId: true }, orderBy: { id: 'asc' },
      });
      return previewFamilies(students, guardians, receipts);
    }, { isolationLevel: 'RepeatableRead', timeout: 60000 });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await db.$disconnect();
  }
}

module.exports = { previewFamilies };
if (require.main === module) main().catch(error => {
  console.error('Household preview failed.', error.code || error.message);
  process.exitCode = 1;
});
