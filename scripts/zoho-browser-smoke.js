// Only the disposable local recovery drill calls this. Never submit a grant to Zoho.
const assert = require('node:assert/strict');

module.exports = async function zohoSmoke({ actorId, admin, superPage: page, base, call, db }) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const local = new URL(process.env.DATABASE_URL);
  assert.equal(local.hostname, '127.0.0.1');
  assert.equal(local.pathname, '/academy_restored');
  const family = await db.family.create({ data: {
    displayName: 'Daramola Family',
    guardians: { create: { firstName: 'Tola', lastName: 'Daramola', isPrimary: true, email: 'family@example.invalid', phoneNormalized: '2348000001204' } },
    students: { create: ['Femi', 'Kemi'].map(firstName => ({ firstName, lastName: 'Daramola' })) },
  } });
  const course = await db.course.create({ data: { name: 'Python 102', programLevels: ['Intermediate'],
    emailTemplate: { create: { subject: 'Class for {{studentName}}', body: 'Welcome to {{className}}, {{studentName}}.' } } } });
  const program = await db.program.create({ data: { name: 'Weekend Club', type: 'WEEKEND_CLUB', batches: 1,
    year: 2027, season: (await db.seasonOption.findFirstOrThrow()).code, slots: ['Morning'], startDate: new Date(),
    classes: { create: { name: 'Python Explorers', courseId: course.id, batch: 1, programLevel: 'Intermediate',
      capacity: 8, students: [], slot: 'Morning', schedule: 'Saturday 10 am WAT' } } } });
  await db.pricingConfig.upsert({ where: { priceType: 'FULL_PRICE' }, update: { isActive: true, amount: 60000 },
    create: { priceType: 'FULL_PRICE', label: 'Standard', amount: 60000, description: 'Test' } });
  await db.pricingConfig.upsert({ where: { priceType: 'EARLY_BIRD' }, update: { isActive: true, amount: 54000, displayOrder: -1 },
    create: { priceType: 'EARLY_BIRD', displayOrder: -1, label: 'Early Bird', amount: 54000, description: 'Test' } });
  await db.fluentFormMapping.create({ data: { formId: '823', formName: 'Weekend registration', programId: program.id,
    paidTag: 'unused', optionMappings: { create: { sourceOptionText: 'Saturday', batchNumber: 1 } } } });
  const registration = { sourceFormId: '823', sourceSubmissionId: '325', parentFirstName: 'Tola', parentLastName: 'Daramola',
    parentEmail: 'tola@example.invalid', parentPhone: '08031234455', children: [{ firstName: 'Wale', lastName: 'Daramola',
      sourceOptionText: 'Saturday', courseName: 'Python 102', dateOfBirth: '2015-03-12' }] };
  const counts = () => Promise.all([db.admissionsRehearsal.count(), db.family.count(), db.student.count(),
    db.programEnrollment.count(), db.emailLog.count(), db.class.count()]);
  const before = await counts();
  const path = 'portal/admissions/zoho';
  await call(admin, path, 403);
  await call(page, path, 200);
  await call(page, path, 422, { action: 'connect' });
  const rejected = await call(page, path, 422, { action: 'connect', organizationId: '100001' });
  assert.match(rejected.error, /not approved.*Nothing was sent to Zoho/);
  assert.deepEqual(await call(page, path, 200), { view: null });
  await admin.goto(base + '/admissions?view=zoho');
  await admin.getByRole('heading', { name: 'Find a family' }).waitFor();
  assert.equal(await admin.getByRole('link', { name: /Paid invoices.*Private/ }).count(), 0);
  await admin.goto(base + '/?tab=dashboard');
  await page.goto(base + '/admissions');
  await page.getByRole('link', { name: /Paid invoices.*Private/ }).click();
  const start = page.getByRole('button', { name: 'Check organisation', exact: true });
  await start.waitFor();
  const remember = page.getByRole('checkbox', { name: /Remember this browser/ });
  assert.equal(await remember.isChecked(), false);
  await page.getByText(/A shared contact email is fine/).waitFor();
  assert.equal(await page.getByLabel('Organisation name', { exact: true }).count(), 0);
  const capture = async name => {
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    if (process.env.REVIEW_SCREENSHOTS === '1') {
      // Capture the fixed header at the top, outside the workflow.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({ fullPage: true, animations: 'disabled', path: 'tmp/admissions-qa/' + name + '.png' });
    }
  };
  await capture('zoho-mobile');
  const actions = [];
  require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'node' } });
  const { editPractice } = require('../lib/zoho-admissions.ts');
  // Point only this local module at a loopback mail receiver. The Next server
  // and the rest of the recovery drill keep outbound delivery disabled.
  assert.equal(process.env.EMAIL_PROVIDER, 'disabled');
  const messages = [];
  const sink = require('node:http').createServer(async (req, res) => {
    if (req.method === 'GET') {
      assert.doesNotMatch(req.url, /Daramola|TEST-0|Demo|CAD/i);
      const body = req.url.includes('/submissions/all') ? { data: [{ id: 325, form_id: 823 }] } : { results: [registration] };
      res.end(JSON.stringify(body));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    messages.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.end(JSON.stringify({ request_id: 'local-' + messages.length }));
  });
  await new Promise(resolve => sink.listen(0, '127.0.0.1', resolve));
  sink.unref();
  const previousEnv = process.env;
  process.env = { ...previousEnv, EMAIL_PROVIDER: 'zeptomail', EMAIL_FALLBACK_PROVIDER: 'disabled',
    ZEPTOMAIL_API_URL: 'http://127.0.0.1:' + sink.address().port + '/email',
    ZEPTOMAIL_FROM_EMAIL: 'sender@example.invalid', ZEPTOMAIL_SEND_MAIL_TOKEN: 'fake' };
  const unregister = require('tsconfig-paths').register({baseUrl: process.cwd(), paths: { '@/*': ['*'] }});
  const { cmsAdmissions } = require('../lib/zoho-cms-admissions.ts');
  const { invoiceView } = require('../lib/zoho-placement.ts');
  const { sealQueue } = require('../lib/zoho-workspace.ts');
  unregister();
  process.env = previousEnv;
  const sample = { id: '310', caseKey: 'new-payment', records: [], number: 'TEST-02', payer: 'Daramola Tola',
    currency: 'NGN', total: 108000, paymentDate: new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10) };
  const old = { ...sample, id: '120', caseKey: 'old-payment', records: [], number: 'TEST-01', currency: 'NGN', total: 60000 };
  const manual = { ...sample, total: 60000, id: '311', caseKey: 'manual', number: 'TEST-03', records: [], payer: 'Ife Ada' };
  let view = null, needsResume = false;
  const fixture = async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: needsResume ? { view: null, resumable: true } : { view: await invoiceView(view) } });
    const data = route.request().postDataJSON();
    const { action, confirmation } = data;
    actions.push(action);
    if (actions.length === 1) return route.fulfill({ status: 422, json: {
      error: 'Zoho rejected the one-time code. It may be expired, already used or copied incorrectly.',
    } });
    const now = Date.now();
    if (action === 'resume') {
      needsResume = false;
      view = { ...view, rows: [...view.rows].reverse().map(row => ({ ...row, caseKey: row.caseKey + '-resumed' })) };
    }
    if (action === 'connect') return route.fulfill({ json: { view: { stage: 'confirm', remembered: data.remember, organization: 'Demo Studio Ltd.',
      ending: '4127', confirmation: 'sample-lookup', expiresAt: now + 3600000 } } });
    if (action === 'confirm') {
      assert.equal(confirmation, 'sample-lookup');
      view = { stage: 'watching', remembered: true, organization: 'Demo Studio Ltd.', ending: '4127', started: now - 5000, expiresAt: now + 3600000,
        checked: now, nextCheck: now + 1000, rows: [] };
    }
    if (action === 'sync') view = { ...view, rows: view.rows.length ? view.rows : [sample], checked: now, nextCheck: now + 60000 };
    if (action === 'practice') editPractice(view.rows, data);
    if (action === 'cms') {
      const env = process.env;
      process.env = { ...env, WORDPRESS_BASE_URL: 'http://127.0.0.1:' + sink.address().port,
        WORDPRESS_CONFIRMED_REGISTRATIONS_ENDPOINT: '', WORDPRESS_API_USER: '', WORDPRESS_API_PASSWORD: '' };
      try {
        const { result } = await cmsAdmissions(view.rows, data, actorId);
        return route.fulfill({ json: { view: await invoiceView(view), directory: result } });
      } catch (err) {
        console.error(err);
        return route.fulfill({ status: 409, json: { error: err.message, view } });
      } finally { process.env = env; }
    }
    if (action === 'disconnect') view = null;
    if (action === 'lookup' && data.number === manual.number) {
      view.rows.unshift(manual);
      return route.fulfill({ json: { view: await invoiceView(view), foundKey: manual.caseKey } });
    }
    if (action === 'lookup' && data.number === old.number) {
      view.rows = [old, ...view.rows.filter(row => row.id !== old.id)];
      return route.fulfill({ json: { view: await invoiceView(view), foundKey: old.caseKey } });
    }
    await route.fulfill({ json: { view: await invoiceView(view) } });
  };
  const url = base + '/api/' + path;
  await page.route(url, fixture);
  const click = name => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
  const leaked = [];
  const check = request => {
    if (request.url().includes('/admissions/review') || request.url().includes('TEST-') || request.url().includes('Daramola') ||
        (request.url() !== url && request.postData()?.includes('new-payment'))) leaked.push(request.method());
  };
  page.on('request', check);
  try {
    for (const [label, value] of [['Organisation ID', '554127'],
      ['Client ID', 'demo-id'], ['Client secret', 'fictional-secret'], ['One-time code', 'fictional-code']]) {
      await page.getByLabel(label, { exact: true }).fill(value);
    }
    await page.getByRole('checkbox', { name: /authorised to test/ }).check();
    await start.click();
    const warning = page.getByRole('alert').filter({ hasText: 'Zoho rejected the one-time code' });
    await warning.waitFor();
    assert.match(await warning.innerText(), /cleared the client secret and one-time code/);
    assert.equal(await page.getByLabel('Client secret', { exact: true }).inputValue(), '');
    assert.equal(await page.getByLabel('One-time code', { exact: true }).inputValue(), '');
    assert.equal(await page.getByLabel('Client ID', { exact: true }).inputValue(), 'demo-id');
    await capture('zoho-retry');
    await page.getByLabel('Client secret', { exact: true }).fill('fictional-secret');
    await page.getByLabel('One-time code', { exact: true }).fill('fictional-retry');
    await remember.check();
    await start.click();
    await page.getByText(/Confirming will remember this browser/).waitFor();
    await page.getByText('Demo Studio Ltd.', { exact: true }).waitFor();
    await page.getByText(/ID ending in 4127/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Check now' }).count(), 0);
    assert.deepEqual(actions, ['connect', 'connect']);
    await capture('zoho-confirm');
    await page.getByRole('button', { name: 'Confirm and start private test' }).click();
    await page.getByText('Watching for payments').waitFor();
    await page.getByText(/Automatic renewal on/).waitFor();
    await page.getByText('TEST-02').waitFor();
    await page.getByRole('button', { name: /Needs attention 1/, pressed: true }).waitFor();
    await capture('zoho-result-mobile');
    await click('Open Admissions');
    await page.getByText('CMS family · Same name').waitFor();
    await page.getByText(/WordPress #325/).waitFor();
    await click('Refresh matches');
    await page.getByText(/WordPress #325/).waitFor();
    await capture('invoice-matches-mobile');
    await page.getByLabel('Search CMS families').fill('Daramola');
    await click('Find family');
    await click(/Daramola Family/);
    for (const child of ['Femi Daramola', 'Kemi Daramola']) {
      await page.getByLabel(child, { exact: true }).check();
      await page.getByLabel('Course for ' + child).selectOption(course.id);
    }
    const price = page.getByLabel('Price for Kemi Daramola');
    assert.equal(await price.inputValue(), 'EARLY_BIRD');
    await page.getByLabel(/I checked the family/).check();
    await price.selectOption('FULL_PRICE');
    assert.equal(await page.getByLabel(/I checked the family/).isChecked(), false);
    await page.getByText('₦6,000 above payment').waitFor();
    const pricePanel = page.getByRole('region', { name: 'Payment breakdown' });
    if (process.env.REVIEW_SCREENSHOTS === '1') {
      await pricePanel.screenshot({ path: 'tmp/admissions-qa/purchase-mismatch.png', animations: 'disabled' });
    }
    await page.getByLabel(/I checked the family/).check();
    assert.equal(await page.getByRole('button', { name: 'Enrol', exact: true }).isDisabled(), true);
    await price.selectOption('EARLY_BIRD');
    await page.getByText('Matches payment').waitFor();
    await page.getByLabel(/I checked the family/).check();
    await capture('cms-choice-mobile');
    if (process.env.REVIEW_SCREENSHOTS === '1') {
      await pricePanel.screenshot({ path: 'tmp/admissions-qa/purchase-match.png', animations: 'disabled' });
    }
    await click('Enrol');
    await page.getByText('Guardian · family@example.invalid').first().waitFor();
    assert.equal(messages.length, 0);
    assert.equal(await db.programEnrollment.count({ where: { programId: program.id, status: 'WAITLIST', paymentStatus: 'CONFIRMED' } }), 2);
    await page.getByLabel('Class for Femi Daramola').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Place and email' }).first().click();
    await page.getByText(/Enrolled on staging · 1 of 2 placed/).waitFor();
    await capture('cms-placement-mobile');
    needsResume = true;
    await page.reload();
    await page.getByText('No payments need attention.').waitFor();
    await click(/In progress 1/);
    await page.getByText('In progress · 1 of 2 placed').waitFor();
    await capture('invoice-tabs-mobile');
    await click('Resume Admissions');
    await page.getByLabel('Class for Kemi Daramola').selectOption({ index: 1 });
    await click('Place and email');
    await page.getByText(/Enrolled on staging · 2 of 2 placed/).waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByText('Class email sent.').nth(1).waitFor();
    await capture('cms-placed');
    await click('Back to Completed');
    await page.getByRole('button', { name: /Completed 1/, pressed: true }).waitFor();
    await page.getByText('Completed · 2 of 2 placed').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Resume Admissions' }).count(), 0);
    await capture('invoice-completed');
    await click('View details');
    await page.getByText('Class email sent.').nth(1).waitFor();
    await page.getByRole('button', { name: 'Transfer or check email', exact: true }).first().click();
    const placementDialog = page.getByRole('dialog', { name: 'Group placement' });
    await placementDialog.getByText('Python Explorers', { exact: true }).waitFor();
    await placementDialog.getByRole('button', { name: 'Close placement' }).click();
    assert.equal(messages.length, 2);
    assert.deepEqual(messages.map(m => m.subject), ['Class for Femi Daramola', 'Class for Kemi Daramola']);
    for (const message of messages) {
      assert.equal(message.to[0].email_address.address, 'family@example.invalid');
      assert.match(message.textbody, /Python Explorers/);
      assert.doesNotMatch(JSON.stringify(message), /TEST-02|Demo payer|CAD/);
    }
    const after = [...before];
    after[3] += 2;
    after[4] += 2;
    assert.deepEqual(await counts(), after);
    assert.equal((await db.class.findFirstOrThrow({ where: { programId: program.id } })).students.length, 2);
    assert.equal(await db.programEnrollment.count({ where: { programId: program.id, status: 'ASSIGNED' } }), 2);
    assert.equal(await page.getByRole('button', { name: 'Place and email' }).count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await click('Sample exercises');
    await click(/New parent/);
    await click('Prepare WhatsApp reply');
    await click('Mark invoice and link as shared');
    await click('Try the parent form');
    await click('Submit sample registration');
    await page.getByLabel('Class for Ife James').selectOption({ index: 1 });
    await click('Place Ife James');
    await page.getByText('Placed · Email simulated').waitFor();
    await page.getByText(/Saved privately/).waitFor();
    await page.getByText(/Preview placement email/).click();
    await page.getByText(/Ife James has a place in Python 101/).waitFor();
    await capture('zoho-placed-mobile');
    await page.reload();
    await click(/Completed 1/);
    await click('Resume sample');
    await page.getByText('Placed · Email simulated').waitFor();
    await click('Back to Completed');
    await page.setViewportSize({ width: 1280, height: 900 });
    await capture('zoho-result');
    await page.getByLabel('Use an earlier paid invoice').fill('TEST-0');
    await click('Find invoice');
    await page.getByText(/No unique fully paid invoice/).waitFor();
    await page.getByLabel('Use an earlier paid invoice').fill('TEST-01');
    await click('Find invoice');
    await page.getByText(/TEST-01 · NGN 60,000.00/).waitFor();
    await click('Import from WordPress');
    await page.getByLabel('Search by submission ID').check();
    await page.getByLabel('Search WordPress registrations').fill('325');
    await click('Find registration');
    await click(/Review registration/);
    await page.getByLabel(/I verified the guardian/).check();
    const importedBirthday = page.getByLabel('Learner 1 date of birth (from WordPress)');
    assert.equal(await importedBirthday.inputValue(), '2015-03-12');
    assert.equal(await importedBirthday.isEditable(), false);
    await capture('invoice-wordpress');
    await click('Import and enrol');
    await page.getByLabel('Class for Wale Daramola').waitFor();
    assert.equal(await db.confirmedRegistrationImport.count({ where: { programId: program.id } }), 1);
    after[1]++; after[2]++; after[3]++;
    assert.deepEqual(await counts(), after);
    await click('Back to In progress');
    await page.getByLabel('Use an earlier paid invoice').fill('TEST-03');
    await click('Find invoice');
    await click('+ Create family');
    await page.getByLabel('Guardian first name').fill('Ife');
    await page.getByLabel('Guardian last name').fill('Ada');
    await page.getByLabel('Guardian email', { exact: true }).fill('ife@example.invalid');
    await page.locator('input[type=tel]').first().fill('08034567892');
    await page.getByLabel('Learner 1 first name').fill('Ola');
    await page.getByLabel('Learner 1 last name').fill('Ada');
    const birthday = page.getByLabel('Learner 1 date of birth (optional)');
    await birthday.fill('2016-02-29');
    await click('+ Add another learner');
    const siblingBirthday = page.getByLabel('Learner 2 date of birth (optional)');
    assert.equal(await siblingBirthday.inputValue(), '');
    await siblingBirthday.fill('2018-06-09');
    assert.equal(await birthday.inputValue(), '2016-02-29');
    await page.getByRole('button', { name: 'Remove', exact: true }).last().click();
    await page.getByLabel('Learner 1 course').selectOption(course.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await capture('birthday-mobile');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel(/I verified the guardian/).check();
    await birthday.fill('2999-01-01');
    assert.equal(await birthday.evaluate(field => field.validity.rangeOverflow), true);
    assert.equal(await page.getByLabel(/I verified the guardian/).isChecked(), false);
    await birthday.fill('2016-02-29');
    await page.getByLabel(/I verified the guardian/).check();
    await capture('invoice-new-family');
    if (process.env.REVIEW_SCREENSHOTS === '1') {
      await page.getByRole('heading', { name: 'Learner 1', exact: true }).locator('..').locator('..')
        .screenshot({ path: 'tmp/admissions-qa/birthday-fields.png', animations: 'disabled' });
    }
    await click('Create family and enrol');
    await page.getByLabel('Class for Ola Ada').waitFor();
    const newLearner = await db.student.findFirstOrThrow({ where: { familyId: manual.enrolment.familyId, firstName: 'Ola' } });
    assert.equal(newLearner.dateOfBirth.toISOString(), '2016-02-29T00:00:00.000Z');
    assert.doesNotMatch(JSON.stringify(manual.enrolment), /2016-02-29/);
    after[1]++; after[2]++; after[3]++;
    assert.deepEqual(await counts(), after);
    assert.equal(messages.length, 2);
    await click('Back to In progress');
    await page.getByLabel('Use an earlier paid invoice').fill('TEST-01');
    await click('Find invoice');
    await click('Sample exercises');
    await capture('zoho-scenarios');
    await click(/Returning parent/);
    await click('Share invoice');
    await click('Mark invoice as shared');
    await click('Find existing family');
    await click('Find family');
    for (const [child, course] of [['Ada Okafor', 'Scratch 102'], ['Tobi Okafor', 'Python 101']]) {
      await page.getByLabel(child, { exact: true }).check();
      await page.getByLabel('Course for ' + child).selectOption(course);
    }
    await page.getByLabel(/I confirmed the guardian/).check();
    await click('Enrol selected children');
    for (const child of ['Ada Okafor', 'Tobi Okafor']) {
      await page.getByLabel('Class for ' + child).selectOption({ index: 1 });
      await click('Place ' + child);
      if (child === 'Ada Okafor') {
        await page.getByText('Placed · Email simulated').waitFor();
        needsResume = true;
        await page.reload();
        await click(/In progress 2/);
        await page.getByText(/Returning parent · 1 of 2 placed/).waitFor();
        await capture('zoho-resume');
        await page.getByRole('button', { name: 'Resume sample' }).first().click();
        await page.getByText('Placed · Email simulated').waitFor();
        await page.getByLabel('Class for Tobi Okafor').waitFor();
        await capture('zoho-partial');
      }
    }
    await page.getByText('Placed · Email simulated').nth(1).waitFor();
    await capture('zoho-siblings');
    await click('Change scenario');
    await click(/Already registered/);
    await click('Look up registration');
    await click('Find registration');
    await page.getByLabel(/I confirmed the guardian/).check();
    await click('Use this registration');
    await page.getByLabel('Class for Omar Bello').selectOption({ index: 2 });
    await click('Place Omar Bello');
    await page.getByText('Placed · Email simulated').waitFor();
    await click('Change scenario');
    await click(/Private plan/);
    await page.getByLabel('Class for Lola Obi').selectOption({ index: 2 });
    await click('Place Lola Obi');
    await page.getByText('Placed · Email simulated').waitFor();
    await click('Restart sample');
    await click('Restart this case');
    await page.getByLabel('Class for Lola Obi').waitFor();
    await click('Change scenario');
    await click(/Returning parent/);
    await page.getByText('Placed · Email simulated').nth(1).waitFor();
    needsResume = true;
    await page.reload();
    await page.getByText(/Automatic renewal on/).waitFor();
    // Age only the local test placements. No change to payments or sign-in time.
    await db.accessEvent.updateMany({ where: { action: 'place', targetId: { in: sample.enrolment.seats.map(s => s.enrollmentId) } },
      data: { createdAt: new Date(Date.now() - 31 * 86400000) } });
    needsResume = true;
    await page.reload();
    await page.setViewportSize({ width: 390, height: 844 });
    await click(/Completed 0/);
    await page.getByText('No invoices completed in the last 30 days.').waitFor();
    await click(/All invoices 3/);
    await page.getByText(/Private plan · Tutor needed/).waitFor();
    await page.getByLabel('Search invoices').fill('Kemi');
    await page.getByRole('combobox', { name: /Programme/ }).selectOption({ index: 1 });
    await page.getByRole('combobox', { name: /Batch/ }).selectOption('1');
    await page.getByLabel('Paid from').fill(sample.paymentDate);
    await page.getByLabel('Paid through').fill(sample.paymentDate);
    await page.getByText('1 of 3 invoices').waitFor();
    await capture('invoice-search-mobile');
    await click('View details');
    await click('Back to All invoices');
    await page.getByText('1 of 3 invoices').waitFor();
    await page.getByLabel('Search invoices').fill('missing');
    await page.getByText('No invoices match these filters.').waitFor();
    await click('Clear filters');
    await page.setViewportSize({ width: 1280, height: 900 });
    await capture('invoice-search');
    assert.equal(messages.length, 2);
    assert.equal(await page.getByRole('button', { name: 'Resume sample' }).count(), 2);
    assert.equal(actions.at(-1), 'resume');
    assert.equal(actions.filter(action => action === 'connect').length, 2);
    await click('Disconnect');
    await click('Keep connection');
    assert.equal(actions.at(-1), 'resume');
    await click('Disconnect');
    await click('Disconnect and clear progress');
    await start.waitFor();
    assert.equal(await page.getByText('TEST-02').count(), 0);
    assert.deepEqual(actions.slice(0, 4), ['connect', 'connect', 'confirm', 'sync']);
    assert.equal(actions.at(-1), 'disconnect');
    await page.getByRole('navigation', { name: 'Admissions tools' }).getByRole('link', { name: 'Enrollments' }).click();
    const enrollment = page.getByRole('button', { name: /Kemi Daramola.*Manage/ });
    await enrollment.waitFor();
    await capture('unified-register');
    await enrollment.click();
    const purchase = page.getByRole('region', { name: 'Purchase details' });
    await purchase.waitFor();
    assert.match(await purchase.innerText(), /PUR-[A-F0-9]{16}/);
    const reference = (await purchase.innerText()).match(/PUR-[A-F0-9]{16}/)[0];
    const search = page.getByLabel('Search enrollments', { exact: true });
    await search.fill(reference);
    await page.getByRole('button', { name: /Femi Daramola.*Manage/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Wale Daramola.*Manage/ }).count(), 0);
    await search.fill('');
    if (process.env.REVIEW_SCREENSHOTS === '1') {
      await purchase.screenshot({ path: 'tmp/admissions-qa/purchase-register.png', animations: 'disabled' });
    }
    assert.match(await purchase.innerText(), /108,000/);
    assert.match(await purchase.innerText(), /Femi Daramola/);
    assert.doesNotMatch(await purchase.innerText(), /TEST-02|new-payment|Daramola Tola/);
    await page.getByRole('button', { name: 'Resend assignment email' }).waitFor();
    await page.getByText('Correct payment or enrollment status').click();
    await page.getByRole('combobox', { name: 'Enrollment status', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await capture('unified-manage-mobile');
    await page.getByRole('link', { name: 'Waitlist', exact: true }).click();
    await page.getByText(/Wale Daramola/).first().waitFor();
    await capture('unified-queue-mobile');
    await page.getByRole('link', { name: 'Import history', exact: true }).click();
    await page.getByRole('heading', { name: 'Import history' }).waitFor();
    await page.getByRole('table').getByRole('row').nth(1).waitFor();
    await page.getByText('Matched · Amount locked').first().waitFor();
    console.log('PASS  Sibling pricing, mismatch block, purchase lookup, linked history and private invoice details');
    await capture('unified-history-mobile');
    await page.goto(base + '/?tab=students&id=' + newLearner.id);
    await page.getByText('29 February 2016', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
    assert.equal(await page.getByLabel('Date of Birth', { exact: true }).inputValue(), '2016-02-29');
    console.log('PASS  Zoho learner birthdays, siblings, WordPress date, mobile, profile display and edit');
    // The API uses the real access checks. Only the provider state is synthetic.
    const owner = await db.user.findUniqueOrThrow({ where: { id: actorId } });
    const binding = { ownerId: actorId, ownerVersion: owner.tokenVersion, shared: true, accessKey: 'test-queue-1' };
    const central = { organization: 'Demo Studio Ltd.', saved: { started: Date.now(), baseline: [],
      renewal: { clientId: 'fixture', clientSecret: 'fictional', organizationId: '100001', refreshToken: 'fixture' } },
      rows: [{ ...sample, id: '420', caseKey: 'shared-test', number: 'TEST-04', records: [], enrolment: undefined }, manual, sample] };
    await db.admissionsInvoiceConnection.create({ data: { ...binding, checkedAt: new Date(),
      nextCheckAt: new Date(Date.now() + 30 * 60000), sealed: sealQueue(binding, central) } });
    const sharedHeading = tab => tab.getByRole('heading', { name: 'Shared paid invoices', exact: true });
    await page.goto(base + '/admissions?view=zoho');
    await sharedHeading(page).waitFor();
    await page.getByText(/TEST-04/).first().waitFor();
    await admin.goto(base + '/admissions');
    await sharedHeading(admin).waitFor();
    await admin.getByText(/TEST-04/).first().waitFor();
    for (const name of ['Switch to private', 'Find invoice', 'Check Zoho now', 'Disconnect test business']) {
      assert.equal(await admin.getByRole('button', { name, exact: true }).count(), 0);
    }
    await capture('shared-invoices-mobile');
    await click('Switch to private');
    await click('Make private');
    await page.getByRole('heading', { name: 'Private paid invoices', exact: true }).waitFor();
    await call(admin, 'portal/admissions/invoices', 403);
    await sharedHeading(admin).waitFor({ state: 'hidden', timeout: 22000 });
    assert.equal(await admin.getByText(/TEST-04/).count(), 0);
    await click('Switch to shared');
    await click('Share invoices');
    await sharedHeading(page).waitFor();
    await admin.reload();
    await sharedHeading(admin).waitFor();
    await call(admin, 'portal/admissions/invoices', 200);
    await page.setViewportSize({ width: 1440, height: 950 });
    await capture('shared-invoices-desktop');
    await click('Disconnect test business');
    await click('Disconnect and clear queue');
    await sharedHeading(page).waitFor({ state: 'hidden' });
    await admin.goto(base + '/');
    console.log('PASS  Shared Admissions on desktop and mobile, owner controls, Admin access revoked and restored, disconnect');
    assert.deepEqual(leaked, []);
    assert.deepEqual(await counts(), after);
    assert.equal(messages.length, 2);
  } finally {
    sink.close();
    await db.admissionsInvoiceConnection.deleteMany({ where: { ownerId: actorId } });
    await require('../lib/prisma.ts').prisma.$disconnect();
    const ids = (await db.programEnrollment.findMany({ where: { programId: program.id } })).map(e => e.id);
    const familyIds = [family.id, old.enrolment?.familyId, manual.enrolment?.familyId].filter(Boolean);
    await db.accessEvent.deleteMany({ where: { targetId: { in: [...ids, ...familyIds] } } });
    await db.emailLog.deleteMany({ where: { enrollmentId: { in: ids } } });
    await db.program.delete({ where: { id: program.id } });
    await db.course.delete({ where: { id: course.id } });
    await db.student.deleteMany({ where: { familyId: { in: familyIds } } });
    await db.admissionPayment.deleteMany({ where: { purchase: { familyId: { in: familyIds } } } });
    await db.admissionPurchase.deleteMany({ where: { familyId: { in: familyIds } } });
    await db.family.deleteMany({ where: { id: { in: familyIds } } });
    page.off('request', check);
    await page.unroute(url, fixture);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?tab=dashboard');
  }
  console.log('PASS  Zoho four invoice tabs, filters, completed details, matches, new family, WordPress import, staging waitlist, sibling placements, two class emails to local receiver, resume, four samples and disconnect');
};
