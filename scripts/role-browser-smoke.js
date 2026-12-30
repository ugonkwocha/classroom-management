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
  async function checkRestrictedLinks(page, home) {
    for (const path of ['/?tab=students&id=demo-child-1', '/admissions', '/supervision']) {
      if (path === home) continue;
      const requests = [];
      const listen = request => {
        const pathname = new URL(request.url()).pathname;
        if (/^\/api\/(students|families|classes|users|email-logs|confirmed-registrations)(\/|$)/.test(pathname)) requests.push(pathname);
      };
      page.on('request', listen);
      await page.goto(base + path);
      await page.waitForURL(base + home);
      await page.getByRole('button', { name: 'Account menu' }).waitFor();
      assert.equal(await page.locator('nav[aria-label="Main navigation"]').count(), 0);
      assert.deepEqual(requests, []);
      page.off('request', listen);
    }
  }
  const superPage = await signIn(root);
  await require('./navigation-browser-smoke')(admin, base, false);
  await require('./navigation-browser-smoke')(superPage, base, true);
  async function checkWorkspaceLinks(page, width) {
    await page.setViewportSize({ width, height: 844 });
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    const menu = page.getByRole('button', { name: 'Open navigation' });
    for (const [name, route, heading] of [
      ['Admissions', '/admissions', page === admin ? 'Find a family' : /Zoho test/],
      ['Group supervision', '/supervision', /^Current group classes/],
    ]) {
      if (width < 1024) await menu.click();
      const link = navigation.getByRole('link', { name, exact: true });
      assert.equal(await link.getAttribute('href'), route);
      await link.click();
      await page.waitForURL(base + route);
      await page.getByRole('heading', { name: heading }).waitFor();
      if (width < 1024) {
        assert.equal(await navigation.isVisible(), false);
        await menu.click();
      }
      assert.equal(await navigation.getByRole('link', { name, exact: true }).getAttribute('aria-current'), 'page');
      if (route === '/admissions' && process.env.REVIEW_SCREENSHOTS === '1' && page === admin) {
        await navigation.screenshot({ path: 'tmp/admissions-qa/sidebar-' + width + '.png', animations: 'disabled' });
      }
      await navigation.getByRole('link', { name: 'Dashboard', exact: true }).click();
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
  await require('./zoho-browser-smoke')({ actorId: root.id, admin, superPage, base, call, db });
  const staffPage = await signIn(worker);
  await staffPage.waitForURL(base + '/account');
  assert.equal(await staffPage.getByRole('navigation', { name: 'Main navigation' }).count(), 0);
  await checkRestrictedLinks(staffPage, '/account');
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
  await checkRestrictedLinks(support, '/admissions');
  const forbidden = [];
  const watch = request => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/(students|families|enrollments|portal\/admissions\/zoho|confirmed-registrations|fluent-form-mappings)/.test(path)) forbidden.push(path);
  };
  support.on('request', watch);
  for (const view of ['wordpress', 'returning', 'history', 'zoho', 'enrollments', 'waitlist']) {
    await support.goto(base + '/admissions?view=' + view);
    await support.getByLabel('Family search').waitFor();
    assert.equal(await support.getByRole('link', { name: 'Import history' }).count(), 0);
  }
  support.off('request', watch);
  assert.deepEqual(forbidden, []);
  await support.goto(base + '/admissions');
  await support.getByLabel('Family search').fill('Verified demo');
  await support.getByRole('button', { name: 'Search', exact: true }).click();
  await support.getByRole('button', { name: /Verified demo 390/ }).click();
  await support.getByRole('heading', { name: 'Child 1' }).waitFor();
  const onlyWaitlist = support.getByLabel(/Show only this family/);
  await onlyWaitlist.check();
  await onlyWaitlist.uncheck();
  await support.getByRole('heading', { name: 'Child 1' }).waitFor();
  assert.equal(await support.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  const admissions = 'portal/admissions', supervision = 'portal/supervision';
  await call(support, admissions + '/zoho', 403);
  assert.equal(await support.getByRole('link', { name: /Paid invoices.*Private/ }).count(), 0);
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
  const placed = await call(support, admissions, 200, place);
  assert.equal(view.placementEmail, true);
  assert.match(placed.emailStatus, /Email failed/);
  const delivery = await db.emailLog.findFirstOrThrow({ where: { enrollmentId: row.id, eventType: 'CLASS_ASSIGNMENT' } });
  assert.equal(delivery.status, 'FAILED');
  assert.equal(delivery.triggeredById, worker.id);
  await call(support, admissions, 409, place);
  await call(support, admissions, 200, { ...item, action: 'draft', suggestion: 'COMPLETED', note: 'Ready for review' });
  assert.equal((await db.programEnrollment.findUniqueOrThrow({ where: { id: row.id } })).status, 'ASSIGNED');
  assert.equal(await db.classCompletionDecision.count({ where: { enrollmentId: row.id } }), 0);
  assert.equal(await db.studentCertificate.count({ where: { enrollmentId: row.id } }), 0);
  assert.equal((await db.completionDraft.findUniqueOrThrow({ where: { enrollmentId: row.id } })).preparedBy, worker.id);
  console.log('PASS  Mobile Support, pending waitlist, payment restrictions, group placement and draft-only completion');

  // The restored demo family has no real email delivery. Keep the original
  // placement for the subsequent attendance and completion smoke tests.
  const alternative = await db.class.create({ data: {
    name: 'Transfer practice', programId: group.programId, courseId: group.courseId,
    batch: group.batch, slot: group.slot, capacity: 2, students: [], schedule: 'Thursday, 10am', programLevel: group.programLevel,
  } });
  const register = base + '/admissions?view=enrollments';
  const button2d = (scope, name) => scope.getByRole('button', { name, exact: true });
  await support.goto(register);
  await support.getByLabel('Family search').fill('Verified demo');
  await button2d(support, 'Search').click();
  await support.getByRole('button', { name: /Verified demo 390/ }).click();
  await button2d(support, 'Transfer or check email').first().click();
  const modal = support.getByRole('dialog', { name: 'Group placement' });
  await modal.getByLabel('Destination class').selectOption(alternative.id);
  const proceed = button2d(modal, 'Transfer and email');
  assert(await proceed.isDisabled());
  await modal.getByLabel('Placement reason').fill('Family requested a different time');
  assert(await proceed.isDisabled());
  await modal.getByRole('checkbox', { name: /parent agreed/i }).check();
  assert(await proceed.isEnabled());
  assert(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
  if (process.env.REVIEW_SCREENSHOTS === '1') {
    await support.screenshot({ path: 'tmp/admissions-qa/2d-transfer-mobile.png', animations: 'disabled' });
  }
  await button2d(modal, 'Refer to Admin').click();
  await support.getByText(/Sent to Admin review/).waitFor();
  await admin.setViewportSize({ width: 1366, height: 900 });
  await admin.goto(register);
  await button2d(admin, 'Admin review').click();
  await button2d(admin, 'Review case').click();
  const review = admin.getByRole('dialog', { name: 'Group placement' });
  await review.getByText('Family requested a different time').waitFor();
  assert.equal(await review.getByLabel('Destination class').inputValue(), alternative.id);
  assert(await button2d(review, 'Transfer and email').isDisabled());
  await review.getByLabel('Placement reason').fill('Family chose to keep their current class');
  if (process.env.REVIEW_SCREENSHOTS === '1') {
    await admin.screenshot({ path: 'tmp/admissions-qa/2d-admin-review.png', animations: 'disabled' });
  }
  await button2d(review, 'Close review without changes').click();
  await admin.getByText(/Review closed/).first().waitFor();
  await button2d(admin, 'Email issues').click();
  await button2d(admin, 'Check email').first().waitFor();
  assert.equal(await db.placementReview.count({ where: { enrollmentId: row.id } }), 0);
  assert.equal((await db.programEnrollment.findUniqueOrThrow({ where: { id: row.id } })).classId, group.id);
  // Complete a transfer in the same programme and return to the first
  // group. The failed email from the original stay must remain ineligible.
  for (const targetId of [alternative.id, group.id]) {
    await button2d(support, 'Transfer or check email').first().click();
    await modal.getByLabel('Destination class').selectOption(targetId);
    await modal.getByLabel('Placement reason').fill('Parent confirmed this timetable');
    await modal.getByRole('checkbox', { name: /parent agreed/i }).check();
    await proceed.click();
    await modal.waitFor({ state: 'hidden', timeout: 20000 });
    await support.getByText(/Transfer saved/).waitFor();
    assert.equal((await db.programEnrollment.findUniqueOrThrow({ where: { id: row.id } })).classId, targetId);
    await call(admin, 'email-logs/' + delivery.id + '/resend', 409, {});
  }
  const latest = await db.emailLog.findFirstOrThrow({ where: { enrollmentId: row.id }, orderBy: { createdAt: 'desc' } });
  assert.match(latest.subject, /Updated class details for Child 1/);
  assert.equal(latest.payload.transfer, true);
  await admin.setViewportSize({ width: 390, height: 844 });
  await require('./registration-browser-smoke')({ support, admin, base, db, browser, group });
  await db.class.delete({ where: { id: alternative.id } });
  console.log('PASS  Mobile transfer safeguards, Admin referral, unchanged seat and class email queue');

  await require('./admissions-browser-smoke')({ support, admin, base, db, call });

  // Hold a live search while the worker switches roles. It must never repopulate the next workspace.
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const pattern = '**/api/portal/admissions?q=*';
  await support.route(pattern, async route => {
    await blocked;
    await route.continue().catch(() => {});
  });
  const pendingSearch = support.waitForRequest(pattern);
  await support.getByLabel('Family search').fill('Verified');
  await support.getByRole('button', { name: 'Search', exact: true }).click();
  await pendingSearch;
  await support.getByRole('button', { name: 'Account menu' }).click();
  await support.getByRole('button', { name: 'Switch to Supervisor' }).click();
  await support.waitForURL(base + '/supervision');
  await support.getByRole('heading', { name: 'Demo class', exact: true }).waitFor();
  release();
  await support.unroute(pattern);
  await checkRestrictedLinks(support, '/supervision');
  await support.getByRole('button', { name: 'Account menu' }).click();
  await support.getByRole('button', { name: 'Switch to Customer Support' }).click();
  await support.waitForURL(base + '/admissions');
  await support.reload();
  await support.getByLabel('Family search').waitFor();
  await support.goBack();
  await support.waitForURL(base + '/admissions');
  await support.getByLabel('Family search').waitFor();
  assert.equal(await support.getByLabel('Family search').inputValue(), '');
  assert.equal(await support.getByText('Verified demo 390').count(), 0);
  assert.equal(await support.locator('nav[aria-label="Main navigation"]').count(), 0);
  await support.getByRole('button', { name: 'Account menu' }).click();
  await support.getByRole('button', { name: 'Switch to Supervisor' }).click();
  await support.waitForURL(base + '/supervision');
  await support.getByRole('heading', { name: 'Demo class', exact: true }).waitFor();
  console.log('PASS  Pending search cleared across Support and Supervisor switches, reload and Back');
  const supervised = await call(support, supervision, 200);
  assert.deepEqual(supervised.classes[0].roster, [{ name: 'Child 1', attendance: null }]);
  assert.doesNotMatch(JSON.stringify(supervised), /stale-entry|studentId|email|phone|paymentStatus|familyId/);
  await call(support, admissions + '?family=' + familyId, 403);
  await call(support, admissions + '/review', 403);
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
  await checkRestrictedLinks(teaching, '/tutor');
  await call(teaching, 'portal/parent/dashboard', 403);
  const teachingData = await call(teaching, 'portal/tutor/dashboard', 200);
  assert.ok(JSON.stringify(teachingData).includes(group.name));
  await db.class.update({ where: { id: group.id }, data: { teacherId: null } });
  await call(teaching, 'portal/tutor/classes/' + group.id + '/sessions', 404, {});
  await teaching.getByRole('button', { name: 'Account menu' }).click();
  await teaching.getByRole('button', { name: 'Switch to Parent' }).click();
  await teaching.waitForURL(base + '/parent');
  await checkRestrictedLinks(teaching, '/parent');
  await call(teaching, 'portal/tutor/dashboard', 403);
  await call(teaching, 'portal/parent/dashboard', 404);
  await db.parentGuardian.delete({ where: { id: guardian.id } });
  const learner = await create('STUDENT', 'Learner');
  const learning = await signIn(learner);
  await learning.waitForURL(base + '/account');
  await checkRestrictedLinks(learning, '/account');
  await call(learning, 'auth/workspace', 403, { from: 'STUDENT', workspace: 'parent' });
  await call(learning, 'portal/parent/dashboard', 403);
  await call(learning, admissions, 403);
  await call(learning, admissions + '/review', 403);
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
  await observer.goto(base + '/supervision');
  await observer.waitForURL(base + '/login');
  assert.equal(await observer.locator('nav[aria-label="Main navigation"]').count(), 0);
  console.log('PASS  Duty revocation and operational suspension take effect on the next request and retain audit history');
  const loggedOut = superPage.waitForResponse(r => r.url().endsWith('/api/auth/logout'));
  await superPage.getByRole('button', { name: 'Open navigation' }).click();
  await superPage.getByRole('button', { name: 'Sign Out', exact: true }).click();
  assert.ok((await loggedOut).ok());
  await superPage.waitForURL(base + '/login');
  await superPage.goto(base + '/?tab=students&id=demo-child-1');
  await superPage.waitForURL(base + '/login');
  await call(superPage, 'auth/me', 401);

  const policy = await db.role.findUniqueOrThrow({ where: { slug: 'admin' } });
  await db.role.update({ where: { slug: 'admin' }, data: { mfaRequiredAt: new Date(0) } });
  try {
    await admin.goto(base + '/?tab=families');
    await admin.waitForURL(base + '/account/security');
    assert.equal(await admin.locator('nav[aria-label="Main navigation"]').count(), 0);
  } finally {
    await db.role.update({ where: { slug: 'admin' }, data: { mfaRequiredAt: policy.mfaRequiredAt } });
  }
  console.log('PASS  Sign Out clears access, signed-out and setup-only bookmarks stay outside the sidebar');
};
