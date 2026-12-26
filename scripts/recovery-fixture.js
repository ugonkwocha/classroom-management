#!/usr/bin/env node

// Only the throwaway cluster created by rehearse-recovery.sh may use these fixtures.
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const { PDFDocument } = require('pdf-lib');
const { readFile, writeFile, stat } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');
const assert = require('node:assert/strict');

const database = new URL(process.env.DATABASE_URL);
const root = process.env.FIXTURE_STORE;
const db = new PrismaClient();

async function seed() {
  assert.equal(database.pathname, '/academy_original');
  assert.equal(await db.student.count(), 0);
  const owner = await db.user.create({ data: {
    id: 'demo-parent', role: 'PARENT', email: 'demo@example.invalid', firstName: 'Demo', lastName: 'Parent', password: 'disabled',
  } });
  const admin = await db.user.create({ data: {
    id: 'demo-admin', role: 'ADMIN', email: 'admin@example.invalid', firstName: 'Demo', lastName: 'Admin', password: await bcrypt.hash(process.env.DRILL_PASSWORD, 10),
  } });
  for (const i of [1, 2]) {
    await db.family.create({ data: {
      id: 'demo-family-' + i, displayName: 'Fictional family ' + i,
      guardians: { create: {
        id: 'demo-guardian-' + i, firstName: 'Guardian', lastName: String(i), isPrimary: true,
        phone: '08000000009', phoneNormalized: '08000000009', phoneCountryCode: 'NG',
        userId: i === 1 ? owner.id : null, email: i === 1 ? owner.email : null, needsReview: i === 2,
      } },
      students: { create: {
        id: 'demo-child-' + i, firstName: 'Child', lastName: String(i),
        parentPhone: '08000000009', parentPhoneCountryCode: 'NG',
      } },
    } });
  }
  await db.parentGuardian.create({ data: {
    id: 'demo-secondary', familyId: 'demo-family-1', firstName: 'Other', lastName: 'Guardian',
    isPrimary: false, needsReview: true, isActive: false, email: 'other@example.invalid',
  } });
  const studentId = 'demo-child-1', familyId = 'demo-family-1';
  const { id: courseId } = await db.course.create({ data: { name: 'Demo course', programLevels: ['Demo'] } });
  const { id: programId } = await db.program.create({ data: {
    name: 'Demo term', season: (await db.seasonOption.findFirstOrThrow()).code, year: 2026, batches: 1, slots: ['Morning'],
    startDate: new Date('2026-03-01'), type: 'WEEKEND_CLUB',
  } });
  const { id: classId } = await db.class.create({ data: {
    name: 'Demo class', courseId, programId, programLevel: 'Demo', batch: 1, slot: 'Morning',
    schedule: 'Saturday', capacity: 8, students: [],
  } });
  const { id: enrollmentId } = await db.programEnrollment.create({ select: { id: true }, data: {
    studentId, programId, status: 'COMPLETED', paymentStatus: 'CONFIRMED', priceAmount: 40000,
  } });
  const { id: paymentRecordId } = await db.enrollmentPaymentRecord.create({ select: { id: true }, data: {
    familyId, studentId, enrollmentId, amountConfirmed: 40000, source: 'EXISTING_FAMILY', confirmedById: admin.id,
  } });
  const pdfPath = path.join(root, 'certificate.pdf');
  const storagePath = path.join(root, 'proof.pdf');
  for (const file of [pdfPath, storagePath]) {
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Fictional ' + path.basename(file));
    await writeFile(file, await doc.save(), { mode: 0o600 });
  }
  await db.paymentProof.create({ data: {
    paymentRecordId, enrollmentId, storagePath, originalName: 'proof.pdf', fileName: 'proof.pdf',
    uploadedById: admin.id, mimeType: 'application/pdf', size: (await stat(storagePath)).size,
  } });
  await db.classCompletionDecision.create({ data: {
    classId, studentId, enrollmentId, outcome: 'COMPLETED', reviewedById: admin.id,
  } });
  await db.studentCertificate.create({ data: {
    studentId, classId, enrollmentId, courseId, programId, issuedById: admin.id, pdfPath,
    certificateNumber: 'TEST-1', verificationToken: 'fictional', completionDate: new Date(),
    studentNameSnapshot: 'Child 1', courseTitleSnapshot: 'Demo course', achievementSnapshot: 'Completed',
    classNameSnapshot: 'Demo class', programNameSnapshot: 'Demo term', signatoryNameSnapshot: 'Demo', signatoryTitleSnapshot: 'Admin',
  } });
}

async function manifest() {
  const data = {};
  for (const model of ['family', 'student', 'parentGuardian', 'programEnrollment', 'classCompletionDecision',
    'enrollmentPaymentRecord', 'paymentProof', 'studentCertificate']) {
    // Compare every legacy column. New optional fields must remain empty.
    data[model] = model === 'enrollmentPaymentRecord'
      ? (await db.$queryRaw`SELECT * FROM "EnrollmentPaymentRecord" ORDER BY "id"`)
        .map(row => ({ ...row, admissionPaymentId: row.admissionPaymentId ?? null }))
      : model === 'programEnrollment'
        ? (await db.$queryRaw`SELECT * FROM "ProgramEnrollment" ORDER BY "id"`)
          .map(row => ({ ...row, requestedCourseId: row.requestedCourseId ?? null,
            originalBatchNumber: row.originalBatchNumber ?? null, placementChangedAt: row.placementChangedAt ?? null }))
        : await db[model].findMany({ orderBy: { id: 'asc' } });
    assert.ok(data[model].length);
  }
  data.accounts = await db.user.findMany({ orderBy: { id: 'asc' }, select: { id: true, role: true, isActive: true } });
  data.files = [];
  for (const file of [...data.paymentProof.map(p => p.storagePath), ...data.studentCertificate.map(c => c.pdfPath)]) {
    assert.equal(path.dirname(file), root);
    const info = await stat(file);
    assert.equal(info.mode & 0o077, 0);
    assert.equal(info.uid, process.getuid());
    data.files.push({ file: path.basename(file), mode: info.mode & 0o777,
      sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
  }
  console.log(JSON.stringify(data));
}

async function main() {
  assert.ok(root && database.hostname === '127.0.0.1' && database.username === 'academy_drill');
  assert.ok(['/academy_original', '/academy_restored'].includes(database.pathname));
  const [server] = await db.$queryRaw`SHOW data_directory`;
  assert.equal(server.data_directory, path.join(path.dirname(root), 'cluster'));
  if (process.argv[2] === 'seed') await seed();
  else if (process.argv[2] === 'manifest') await manifest();
  else throw new Error('Expected seed or manifest');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
