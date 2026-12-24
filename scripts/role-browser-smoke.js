// Invoked only from the guarded recovery drill, against its disposable restored database.
const assert = require('node:assert/strict');

module.exports = async function roleSmoke(browser, db, base, admin) {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/academy_restored');
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.equal(process.env.EMAIL_PROVIDER, 'disabled');
  const password = await require('bcryptjs').hash(process.env.DRILL_PASSWORD, 10);
  const create = (role, name) => db.user.create({ data: {
    role, firstName: name, lastName: 'Drill', password, email: name.toLowerCase() + '@example.invalid',
  } });
  const root = await create('SUPERADMIN', 'Root');
  const worker = await create('STAFF', 'Admissions');
  const other = await create('SUPERVISOR', 'Observer');
  const signIn = async account => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base + '/login');
    await page.locator('input[type=email]').fill(account.email);
    await page.locator('input[type=password]').fill(process.env.DRILL_PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.waitForURL(u => u.pathname !== '/login');
    return page;
  };
  async function call(page, path, status, data, method = data ? 'POST' : 'GET') {
    const result = await page.evaluate(async ({ path, data, method }) => {
      const response = await fetch('/api/' + path, { method, headers: { 'Content-Type': 'application/json' },
        ...(data && { body: JSON.stringify(data) }) });
      return { status: response.status, payload: await response.json().catch(() => null) };
    }, { path, data, method });
    assert.equal(result.status, status, method + ' ' + path + ' ' + (result.payload?.error || result.status));
    return result.payload;
  }
  const superPage = await signIn(root);
  async function checkWorkspaceLinks(page, width) {
    await page.setViewportSize({ width, height: 844 });
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    const menu = page.getByRole('button', { name: 'Open navigation' });
    for (const [name, route, heading] of [
      ['Admissions', '/admissions', 'Find a family'],
      ['Group supervision', '/supervision', /^Current group classes/],
    ]) {
      if (width < 1024) await menu.click();
      const link = navigation.getByRole('link', { name, exact: true });
      assert.equal(await link.getAttribute('href'), route);
      await link.click();
      await page.waitForURL(base + route);
      await page.getByRole('heading', { name: heading }).waitFor();
      await page.getByRole('link', { name: '← Admin dashboard' }).click();
      await page.waitForURL(base + '/?tab=dashboard');
      if (width < 1024) {
        await menu.waitFor();
        assert.equal(await navigation.isVisible(), false);
      }
    }
  }
  for (const width of [1280, 390]) {
    await checkWorkspaceLinks(admin, width);
    await checkWorkspaceLinks(superPage, width);
  }
  console.log('PASS  Admin and Super-admin can open both sidebar workspaces and return on desktop and mobile');
  const staffPage = await signIn(worker);
  await staffPage.waitForURL(base + '/account');
  assert.equal(await staffPage.getByRole('navigation', { name: 'Main navigation' }).count(), 0);
  await call(staffPage, 'families', 403);
  const path = 'users/' + worker.id;
  const edit = { firstName: worker.firstName, lastName: worker.lastName, email: worker.email, isActive: true,
    role: 'CUSTOMER_SUPPORT', dual: true, updatedAt: worker.updatedAt.toISOString(), reason: 'Drill dual assignment' };
  await call(admin, path, 403, edit, 'PUT');
  const updated = await call(superPage, path, 200, edit, 'PUT');
  assert.deepEqual(updated.roleSlugs, ['customer_support', 'supervisor']);
  await call(staffPage, 'auth/me', 401);
  const grant = { action: 'grantMatching', reason: 'Drill payment duties', updatedAt: updated.updatedAt };
  const designated = await call(admin, path, 200, grant, 'PATCH');
  assert.equal(designated.paymentMatching, true);
  await call(admin, 'users/' + other.id, 403, { ...grant, updatedAt: other.updatedAt.toISOString() }, 'PATCH');
  console.log('PASS  Staff review, Super-admin dual assignment and Admin designation with session invalidation');

  const group = await db.class.findFirstOrThrow({ where: { name: 'Demo class' } });
  const startDate = new Date(Date.now() - 86400000);
  const endDate = new Date(Date.now() + 86400000);
  await db.programBatchSchedule.create({ data: { programId: group.programId, batchNumber: 1, startDate, endDate } });
  await db.class.update({ where: { id: group.id }, data: { meetLink: 'https://meet.google.com/abc-defg-hij', students: ['stale-entry'] } });
  await db.courseEmailTemplate.create({ data: { courseId: group.courseId, subject: 'Test', body: 'Test' } });
  await db.pricingConfig.upsert({ where: { priceType: 'FULL_PRICE' }, update: { isActive: true },
    create: { priceType: 'FULL_PRICE', label: 'Standard', amount: 40000, description: 'Test' } });
  const support = await signIn(worker);
  await support.waitForURL(base + '/admissions');
  await support.getByLabel('Family search').fill('Verified demo');
  await support.getByRole('button', { name: 'Search', exact: true }).click();
  await support.getByRole('button', { name: /Verified demo 390/ }).click();
  await support.getByRole('heading', { name: 'Child 1' }).waitFor();
  assert.equal(await support.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  const admissions = 'portal/admissions', supervision = 'portal/supervision';
  await call(support, supervision, 403);
  await call(support, 'auth/workspace', 403, { from: 'CUSTOMER_SUPPORT', workspace: 'admin' });
  for (const route of ['users', 'families', 'students', 'classes', 'pricing', 'portal/parent/dashboard', 'portal/tutor/dashboard']) {
    await call(support, route, 403);
  }
  for (const route of ['enrollments', 'confirmed-registrations/import', 'families/demo-family-1/paid-enrollments',
    'classes/' + group.id + '/completion-review', 'classes/' + group.id + '/certificates/issue']) {
    await call(support, route, 403, {});
  }
  const familyId = 'demo-family-1', studentId = 'demo-child-1';
  const view = await call(support, admissions + '?family=' + familyId, 200);
  assert.doesNotMatch(JSON.stringify(view), /meetLink|paymentRecords|phoneNormalized|whatsapp|claimedById/);
  const waitlist = { action: 'waitlist', familyId, studentId, programId: group.programId, batch: 1 };
  await call(support, admissions, 400, { ...waitlist, paymentStatus: 'CONFIRMED' });
  await call(support, admissions, 200, waitlist);
  await call(support, admissions, 409, waitlist);
  const row = await db.programEnrollment.findFirstOrThrow({ where: { studentId, status: 'WAITLIST' } });
  assert.equal(row.paymentStatus, 'PENDING');
  const item = { familyId, enrollmentId: row.id };
  await call(support, admissions, 200, { ...item, action: 'claim' });
  const place = { ...item, action: 'place', classId: group.id };
  await call(support, admissions, 409, place);
  await db.programEnrollment.update({ where: { id: row.id }, data: { paymentStatus: 'CONFIRMED' } });
  await call(support, admissions, 200, place);
  await call(support, admissions, 200, { ...item, action: 'draft', suggestion: 'COMPLETED', note: 'Ready for review' });
  assert.equal((await db.programEnrollment.findUniqueOrThrow({ where: { id: row.id } })).status, 'ASSIGNED');
  assert.equal(await db.classCompletionDecision.count({ where: { enrollmentId: row.id } }), 0);
  assert.equal(await db.studentCertificate.count({ where: { enrollmentId: row.id } }), 0);
  assert.equal((await db.completionDraft.findUniqueOrThrow({ where: { enrollmentId: row.id } })).preparedBy, worker.id);
  console.log('PASS  Mobile Support, pending waitlist, payment restrictions, group placement and draft-only completion');

  await support.getByRole('button', { name: 'Account menu' }).click();
  await support.getByRole('button', { name: 'Switch to Supervisor' }).click();
  await support.waitForURL(base + '/supervision');
  await support.getByRole('heading', { name: 'Demo class', exact: true }).waitFor();
  const supervised = await call(support, supervision, 200);
  assert.deepEqual(supervised.classes[0].roster, [{ name: 'Child 1', attendance: null }]);
  assert.doesNotMatch(JSON.stringify(supervised), /stale-entry|studentId|email|phone|paymentStatus|familyId/);
  await call(support, admissions + '?family=' + familyId, 403);
  await call(support, 'portal/tutor/classes/' + group.id + '/sessions', 403, {});
  await call(support, supervision, 200, { classId: group.id, note: 'No session observed' });
  const reportId = (await call(support, supervision, 200)).reports[0].id;
  const observer = await signIn(other);
  assert.equal((await call(observer, supervision, 200)).reports.length, 0);
  const decision = { reportId, note: 'Rescheduled' };
  await call(support, supervision, 403, decision);
  await call(admin, supervision, 200, decision);
  assert.equal((await call(support, supervision, 200)).reports[0].resolution, decision.note);
  const tutor = await create('TUTOR', 'Teacher');
  await db.userRoleAssignment.create({ data: { userId: tutor.id, roleSlug: 'parent' } });
  const profile = await db.teacher.create({ data: { userId: tutor.id, email: tutor.email, firstName: 'Test',
    lastName: 'Tutor', phone: '08000000001', qualifiedCourses: [group.courseId] } });
  await db.class.update({ where: { id: group.id }, data: { teacherId: profile.id } });
  const guardian = await db.parentGuardian.create({ data: {
    familyId, userId: tutor.id, isPrimary: false, firstName: 'Test', lastName: 'Guardian', email: tutor.email,
  } });
  const teaching = await signIn(tutor);
  await teaching.waitForURL(base + '/tutor');
  await call(teaching, 'portal/parent/dashboard', 403);
  const teachingData = await call(teaching, 'portal/tutor/dashboard', 200);
  assert.ok(JSON.stringify(teachingData).includes(group.name));
  await db.class.update({ where: { id: group.id }, data: { teacherId: null } });
  await call(teaching, 'portal/tutor/classes/' + group.id + '/sessions', 404, {});
  await teaching.getByRole('button', { name: 'Account menu' }).click();
  await teaching.getByRole('button', { name: 'Switch to Parent' }).click();
  await teaching.waitForURL(base + '/parent');
  await call(teaching, 'portal/tutor/dashboard', 403);
  await call(teaching, 'portal/parent/dashboard', 404);
  await db.parentGuardian.delete({ where: { id: guardian.id } });
  const learner = await create('STUDENT', 'Learner');
  const learning = await signIn(learner);
  await learning.waitForURL(base + '/account');
  await call(learning, 'auth/workspace', 403, { from: 'STUDENT', workspace: 'parent' });
  await call(learning, 'portal/parent/dashboard', 403);
  await call(learning, admissions, 403);
  console.log('PASS  Former tutor, separate Parent workspace, unapproved secondary access and student isolation');
  await db.class.update({ where: { id: group.id }, data: { isArchived: true } });
  assert.equal((await call(support, supervision, 200)).classes.length, 0);
  await call(support, supervision, 404, { classId: group.id, note: 'Archived' });
  console.log('PASS  Workspace switch, current group roster, own exceptions, Admin decision and archived-class denial');

  const removed = await call(admin, path, 200, { ...grant, action: 'revokeMatching', updatedAt: designated.updatedAt }, 'PATCH');
  assert.equal(removed.paymentMatching, false);
  await call(support, supervision, 401);
  assert.equal(await db.accessEvent.count({ where: { targetId: worker.id } }), 3);
  await call(admin, 'users/' + other.id, 200, { action: 'suspend', reason: 'End test', updatedAt: other.updatedAt.toISOString() }, 'PATCH');
  await call(observer, 'auth/me', 401);
  console.log('PASS  Duty revocation and operational suspension take effect on the next request and retain audit history');
};
