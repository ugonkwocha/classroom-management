// Only the disposable local recovery drill calls this. Never submit a grant to Zoho.
const assert = require('node:assert/strict');

module.exports = async function zohoSmoke({ admin, superPage: page, base, call, db }) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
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
  assert.equal(await admin.getByRole('link', { name: /Zoho test/ }).count(), 0);
  await admin.goto(base + '/?tab=dashboard');
  await page.goto(base + '/admissions');
  await page.getByRole('link', { name: /Zoho test/ }).click();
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
  const sample = { id: '310', caseKey: 'new-payment', records: [], number: 'TEST-02', payer: 'Demo payer',
    currency: 'CAD', total: 450, paymentDate: '2026-12-01' };
  const old = { ...sample, id: '120', caseKey: 'old-payment', records: [], number: 'TEST-01', currency: 'NGN', total: 60000 };
  let view = null, needsResume = false;
  const fixture = async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: needsResume ? { view: null, resumable: true } : { view } });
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
    if (action === 'sync') view = { ...view, rows: [sample], checked: now, nextCheck: now + 60000 };
    if (action === 'practice') editPractice(view.rows, data);
    if (action === 'disconnect') view = null;
    if (action === 'lookup' && data.number === old.number) {
      view.rows = [old, sample];
      return route.fulfill({ json: { view, foundKey: old.caseKey } });
    }
    await route.fulfill({ json: { view } });
  };
  const url = base + '/api/' + path;
  await page.route(url, fixture);
  const click = name => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
  const leaked = [];
  const check = request => {
    if (request.url().includes('/admissions/review') || request.url().includes('TEST-') ||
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
    await capture('zoho-result-mobile');
    await click('Open Admissions');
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
    await click('Resume Admissions');
    await page.getByText('Placed · Email simulated').waitFor();
    await click('All private invoices');
    await page.setViewportSize({ width: 1280, height: 900 });
    await capture('zoho-result');
    await page.getByLabel('Use an earlier paid invoice').fill('TEST-0');
    await click('Find invoice');
    await page.getByText(/No unique fully paid invoice/).waitFor();
    await page.getByLabel('Use an earlier paid invoice').fill('TEST-01');
    await click('Find invoice');
    await page.getByText(/TEST-01 · NGN 60,000.00/).waitFor();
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
        await page.getByText(/Returning parent · 1 of 2 placed/).waitFor();
        await capture('zoho-resume');
        await page.getByRole('button', { name: 'Resume Admissions' }).first().click();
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
    await page.getByText(/Private plan · Tutor needed/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Resume Admissions' }).count(), 2);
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
    assert.deepEqual(leaked, []);
    assert.deepEqual(await counts(), before);
  } finally {
    page.off('request', check);
    await page.unroute(url, fixture);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?tab=dashboard');
  }
  console.log('PASS  Private Zoho auto-check, earlier payment, four placements, private resume between siblings and confirmed disconnect without shared writes');
};
