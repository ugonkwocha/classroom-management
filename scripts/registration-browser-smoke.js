// Called only in the disposable recovery drill. No external mail or live families.
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');

module.exports = async function registrationSmoke({ support, admin, base, db, browser, group }) {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/academy_restored');
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.equal(process.env.EMAIL_PROVIDER, 'disabled');
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const checkWidth = async (page, label) => {
    if (process.env.REVIEW_SCREENSHOTS === '1') await page.screenshot({ path: 'tmp/registration-qa/' + label + '.png', fullPage: true });
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true, label);
  };
  const counts = () => Promise.all([db.student.count(), db.family.count(), db.programEnrollment.count(), db.enrollmentPaymentRecord.count()]);
  const before = await counts();
  await support.getByRole('link', { name: 'Registrations', exact: true }).click();
  await button(support, 'New registration').click();
  const email = 'prospect@example.invalid';
  await support.getByLabel('Guardian email').fill(email);
  await button(support, 'Check email').click();
  await support.getByLabel('Guardian name').fill('Test Guardian');
  await support.getByRole('textbox', { name: 'Guardian phone' }).fill('8012345678');
  await support.getByLabel('First name').fill('Test');
  await support.getByLabel('Last name').fill('Learner');
  await support.getByLabel('Birthday (optional)').fill('2016-02-29');
  await support.getByLabel('Programme and batch').selectOption({ index: 1 });
  // Several course options in one batch must not open a second, empty selection.
  const numberOfBatches = await support.getByLabel('Programme and batch').locator('option:not([value=""])').count();
  assert.equal(await button(support, 'Add another batch').count(), numberOfBatches > 1 ? 1 : 0);
  await support.getByLabel('Course and time').selectOption(group.id);
  await support.getByLabel('Estimated fee').selectOption('FULL_PRICE');
  await support.getByText(/Allow changes at the same fee/).click();
  await support.getByRole('checkbox', { name: /Thursday, 10am/ }).check();
  await support.getByLabel(/I checked the guardian/).check();
  await checkWidth(support, 'registration-form');
  await button(support, 'Save registration').click();
  await button(support, 'Send verification link').waitFor();
  assert.equal(await support.getByText('Link confirmed purchase').count(), 0);
  await checkWidth(support, 'registration-access');
  const row = await db.admissionRegistration.findFirstOrThrow({ where: { email } });
  assert.equal(row.lastSentAt, null);
  // Simulate delivery of a one-time email with a local-only fixture.
  const token = randomBytes(32).toString('base64url');
  await db.admissionRegistration.update({ where: { id: row.id }, data: {
    linkHash: createHash('sha256').update(token).digest('hex'), linkExpiresAt: new Date(Date.now() + 60000),
  } });
  const parent = await browser.newPage({ viewport: { width: 390, height: 844 } });
  parent.setDefaultTimeout(10000);
  await parent.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const path = base + '/registration/' + row.id;
  await parent.goto(path);
  await parent.getByText(/Access unavailable/).waitFor();
  await parent.goto('about:blank');
  await parent.goto(path + '#' + token);
  await button(parent, 'Verify and continue').waitFor();
  assert.equal(new URL(parent.url()).hash.length, 0);
  await button(parent, 'Verify and continue').click();
  await button(parent, 'Change selection').click();
  await parent.getByLabel(/Approved options/).selectOption({ index: 1 });
  await button(parent, 'Save selection').click();
  await parent.getByText('Your selection was updated.').waitFor();
  await parent.reload();
  await parent.getByText(/Thursday, 10am/).waitFor();
  await checkWidth(parent, 'registration-parent');
  await button(parent, 'I’ve made the transfer').click();
  await button(parent, 'Yes, report transfer').click();
  await parent.getByText('Payment reported', { exact: true }).waitFor();
  await checkWidth(parent, 'registration-reported');
  await admin.setViewportSize({ width: 1280, height: 900 });
  await admin.goto(base + '/admissions?view=registrations');
  await admin.getByRole('button', { name: /Test Guardian/ }).click();
  await admin.getByText('Link confirmed purchase').waitFor();
  await admin.getByText(/transfer is awaiting verification/).waitFor();
  await checkWidth(admin, 'registration-admin');
  admin.once('dialog', dialog => dialog.accept());
  await button(admin, 'Close registration access').click();
  await admin.getByText('Access closed', { exact: true }).waitFor();
  await parent.reload();
  await parent.getByText(/Access unavailable/).waitFor();
  assert.deepEqual(await counts(), before);
  await parent.close();
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.goto(base + '/?tab=dashboard');
  await support.goto(base + '/admissions');
  console.log('PASS  Staff registration, mobile parent access, selection change, report and revocation without roster or payment writes');
};
