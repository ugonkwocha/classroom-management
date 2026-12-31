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
    if (process.env.REVIEW_SCREENSHOTS === '1') await page.screenshot({ path: 'tmp/registration-qa/' + label + '.png', fullPage: true, animations: 'disabled' });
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
  await support.getByRole('heading', { name: 'Child 1' }).waitFor();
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
  await support.getByText('Parent / Guardian', { exact: true }).waitFor();
  await support.getByRole('heading', { name: 'Registered children' }).waitFor();
  await support.getByRole('heading', { name: 'Next action' }).waitFor();
  await support.getByRole('heading', { name: 'First follow-up scheduled' }).waitFor();
  await support.getByRole('region', { name: 'Registered children' }).getByText(/Test Learner/).waitFor();
  await checkWidth(support, 'registration-access');
  await button(support, 'Flag payment for verification').click();
  await support.getByText(/Which classes did the parent say they paid for/).waitFor();
  await button(support, 'Flag for Admin review').click();
  await support.getByText('Choose the child and batch this payment covers.').waitFor();
  await button(support, 'Cancel').click();
  const row = await db.admissionRegistration.findFirstOrThrow({ where: { email } });
  assert.equal(row.lastSentAt, null);
  assert.equal(await button(support, 'Follow-up settings').count(), 0);
  await button(support, 'Record follow-up').click();
  await support.getByRole('combobox', { name: 'What was the parent’s response?' }).selectOption('Payment promised');
  await support.getByLabel('When should we follow up again? (WAT)').fill(new Date(Date.now() + 172800000).toISOString().slice(0,16));
  await support.getByLabel('Notes for the next officer (optional)').fill('Parent requested a reminder after Friday.');
  await checkWidth(support, 'follow-up-mobile');
  await button(support, 'Save follow-up').click();
  await support.getByText('Follow-up saved.', { exact: true }).waitFor();
  await button(support, 'All registrations').click();
  const queue = support.getByRole('region', { name: 'Shared follow-ups' });
  const help = queue.getByRole('status');
  await help.filter({ hasText: /A family can appear in more than one tab/ }).waitFor();
  for (const [name, guidance] of [
    ['Follow up now 0', /Check the latest reply/],
    ['Needs review 0', /Admin verifies reported payments/],
    ['Follow-up ended 0', /why follow-up ended/],
    ['Payment confirmed 0', /Check class placement/],
    ['All 1', /A family can appear in more than one tab/],
    ['Follow up later 1', /Wait until the date and time shown/],
  ]) {
    await button(queue, name).click();
    await queue.getByRole('button', { name, exact: true, pressed: true }).waitFor();
    await help.filter({ hasText: guidance }).waitFor();
    await queue.getByText('No registrations in this view').waitFor({ state: name.endsWith(' 0') ? 'visible' : 'hidden' });
  }
  await support.getByRole('button', { name: /Test Guardian.*Parent promised to pay.*Follow up later/ }).waitFor();
  await checkWidth(support, 'follow-up-queue');
  await support.getByRole('button', { name: /Test Guardian/ }).click();
  const next = support.locator('time[datetime]').filter({ hasText: 'Scheduled' });
  const appointment = await next.innerText();
  await button(support, 'Record follow-up').click();
  await support.getByRole('combobox', { name: 'What was the parent’s response?' }).selectOption('Message sent');
  await support.getByText(/Leave blank to keep/).waitFor();
  await button(support, 'Save follow-up').click();
  await support.getByRole('heading', { name: 'Follow-up history · 2' }).waitFor();
  assert.equal(await next.innerText(), appointment);
  await support.getByRole('heading', { name: 'Check for the promised payment' }).waitFor();
  await support.getByText('More actions', { exact: true }).click();
  await button(support, 'Parent requested no further contact').click();
  await support.getByText(/including future registrations/).waitFor();
  await button(support, 'Cancel').click();
  await support.getByText('More actions', { exact: true }).click();
  await button(support, 'End follow-up').click();
  await support.getByText(/This ends reminders for this programme only/).waitFor();
  await support.getByLabel('Reason', { exact: true }).fill('Family paused their plans.');
  await button(support, 'End follow-up').click();
  await button(support, 'Reopen follow-up').click();
  await support.getByLabel(/The parent returned/).check();
  await support.getByLabel('Reason', { exact: true }).fill('Parent contacted the academy again.');
  await button(support, 'Confirm reopening').click();
  await support.getByText('Follow-up reopened.', { exact: true }).waitFor();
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
  assert.equal(await parent.getByText(/after Friday|Follow-up history|Record follow-up/).count(), 0);
  await checkWidth(parent, 'registration-parent');
  await button(parent, 'I’ve made the transfer').click();
  await button(parent, 'Yes, report transfer').click();
  await parent.getByText('Payment reported', { exact: true }).waitFor();
  await checkWidth(parent, 'registration-reported');
  await admin.setViewportSize({ width: 1280, height: 900 });
  await admin.goto(base + '/admissions?view=registrations');
  await button(admin, 'Follow-up settings').click();
  await admin.getByLabel('Programme to configure').selectOption(group.programId);
  await admin.getByLabel('Interval in hours').fill('48');
  await button(admin, 'Save settings').click();
  await admin.getByText('Settings saved.', { exact: true }).waitFor();
  await checkWidth(admin, 'follow-up-settings');
  await button(admin, 'Needs review 1').click();
  await admin.getByRole('button', { name: /Test Guardian/ }).click();
  await admin.getByText('Link confirmed purchase').waitFor();
  await admin.getByText('Parent requested a reminder after Friday.').waitFor();
  assert.equal(await button(admin, 'Record follow-up').count(), 0);
  await button(admin, 'Mark as unpaid').waitFor();
  await admin.getByRole('heading', { name: 'Awaiting payment verification' }).waitFor();
  await admin.getByText(/Payment reminders are paused while Admin checks/).waitFor();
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
