// Only the disposable local recovery drill calls this. Never submit a grant to Zoho.
const assert = require('node:assert/strict');

module.exports = async function zohoSmoke({ admin, superPage: page, base, call }) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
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
  await page.getByText(/A shared contact email is fine/).waitFor();
  assert.equal(await page.getByLabel('Organisation name', { exact: true }).count(), 0);
  const capture = async name => {
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    if (process.env.REVIEW_SCREENSHOTS === '1') await page.screenshot({
      fullPage: true, animations: 'disabled', path: 'tmp/admissions-qa/' + name + '.png',
    });
  };
  await capture('zoho-mobile');
  const actions = [];
  const fixture = async route => {
    const { action, confirmation } = route.request().postDataJSON();
    actions.push(action);
    if (actions.length === 1) return route.fulfill({ status: 422, json: {
      error: 'Zoho rejected the one-time code. It may be expired, already used or copied incorrectly.',
    } });
    const now = Date.now();
    if (action === 'connect') return route.fulfill({ json: { view: { stage: 'confirm', organization: 'Demo Studio Ltd.',
      ending: '4127', confirmation: 'sample-lookup', expiresAt: now + 3600000 } } });
    if (action === 'confirm') assert.equal(confirmation, 'sample-lookup');
    const view = { stage: 'watching', organization: 'Demo Studio Ltd.', ending: '4127', started: now - 5000, expiresAt: now + 3600000,
      checked: now, nextCheck: now + (action === 'sync' ? 60000 : 1000), rows: action === 'sync' ?
        [{ id: '310', number: 'TEST-02', payer: 'Demo payer', currency: 'CAD', total: 450, paymentDate: '2026-12-01' }] : [] };
    await route.fulfill({ json: { view: action === 'disconnect' ? null : view } });
  };
  const url = base + '/api/' + path;
  await page.route(url, fixture);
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
    await start.click();
    await page.getByText('Demo Studio Ltd.', { exact: true }).waitFor();
    await page.getByText(/ID ending in 4127/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Check now' }).count(), 0);
    assert.deepEqual(actions, ['connect', 'connect']);
    await capture('zoho-confirm');
    await page.getByRole('button', { name: 'Confirm and start private test' }).click();
    await page.getByText('Watching for payments').waitFor();
    await page.getByText('TEST-02').waitFor();
    await capture('zoho-result-mobile');
    await page.setViewportSize({ width: 1280, height: 900 });
    await capture('zoho-result');
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await start.waitFor();
    assert.equal(await page.getByText('TEST-02').count(), 0);
    assert.deepEqual(actions, ['connect', 'connect', 'confirm', 'sync', 'disconnect']);
  } finally {
    await page.unroute(url, fixture);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?tab=dashboard');
  }
  console.log('PASS  Private Zoho access, mobile setup, simulated auto-check and disconnect');
};
