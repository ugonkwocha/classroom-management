#!/usr/bin/env node
// Run via BROWSER_SMOKE=1 npm run test:recovery after building the app.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { PrismaClient } = require('@prisma/client');
const path = require('node:path');

const db = new PrismaClient();

async function smoke() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(url.hostname === '127.0.0.1' && url.pathname === '/academy_restored' && url.username === 'academy_drill');
  const [server] = await db.$queryRaw`SHOW data_directory`;
  assert.equal(server.data_directory, path.join(path.dirname(process.env.FIXTURE_STORE), 'cluster'));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = String(socket.address().port);
  socket.close();
  await once(socket, 'close');
  const base = 'http://127.0.0.1:' + port;
  const app = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', port],
    { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' } });
  let browser;
  try {
    for (let i = 0; i < 60; i++) {
      const ok = await fetch(base + '/api/health').then(r => r.ok).catch(() => false);
      if (ok) break;
      if (i === 59 || app.exitCode !== null) throw Error('App failed readiness');
      await delay(250);
    }
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base + '/login');
    await page.locator('input[type=email]').fill('admin@example.invalid');
    await page.locator('input[type=password]').fill(process.env.DRILL_PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.waitForURL(url => url.pathname === '/');
    const guardians = () => db.parentGuardian.findMany({ where: { familyId: 'demo-family-1' }, orderBy: { id: 'asc' } });
    const before = await guardians();
    assert.equal(before.length, 2);
    if (process.argv.includes('--verify-restart')) {
      await page.goto(base + '/?tab=families&familyId=demo-family-1');
      await page.getByRole('button', { name: 'Edit Family', exact: true }).first().click();
      assert.equal(await page.getByLabel('Family Display Name', { exact: true }).inputValue(), 'Verified demo 390');
      assert.equal(before[0].firstName, 'Corrected');
      assert.equal(before[0].userId, 'demo-parent');
      assert.equal(before[1].needsReview, true);
      console.log('PASS  Fresh web process displayed the saved household after restart');
      return;
    }
    // Simulate a historical family with no phone and no contact hold in this disposable database.
    const legacy = await db.family.create({ data: {
      displayName: 'Legacy phone check',
      guardians: { create: { firstName: 'Test', lastName: 'Legacy', email: 'legacy@example.invalid', isPrimary: true, needsReview: false } },
    } });
    await page.goto(base + '/?tab=families');
    const legacyRow = page.getByRole('row').filter({ hasText: 'Legacy phone check' });
    await legacyRow.getByText('Phone required', { exact: true }).waitFor();
    await legacyRow.getByText('Needs review', { exact: true }).waitFor();
    assert.equal((await db.parentGuardian.findFirstOrThrow({ where: { familyId: legacy.id } })).needsReview, false);
    console.log('PASS  Missing phone flags the directory without placing a hold on the account');
    await page.getByRole('button', { name: 'Add Family', exact: true }).click();
    const create = page.getByRole('button', { name: 'Create Family', exact: true });
    const form = page.locator('form').filter({ has: create });
    const phone = page.getByRole('textbox', { name: 'Guardian Phone', exact: true });
    await form.locator('input').nth(1).fill('Test');
    await form.locator('input').nth(2).fill('Guardian');
    await form.locator('input[type=email]').fill('guardian@example.invalid');
    await create.click();
    assert.equal(await phone.evaluate(input => input.validity.valueMissing), true);
    await page.getByText('Guardian Phone is required.', { exact: true }).waitFor();
    await phone.fill('123');
    assert.equal(await phone.evaluate(input => input.validity.valid), false);
    assert.ok(!(await phone.getAttribute('placeholder')).includes('+234'));
    for (const value of ['8000000009', '08000000009', '+234 800 000 0009']) {
      await phone.fill(value);
      await phone.press('Tab');
      assert.equal(await phone.evaluate(input => input.validity.valid), true);
      await form.getByText('International number +234 800 000 0009', { exact: true }).waitFor();
    }
    console.log('PASS  Local and international input show one identical Nigerian number');
    const country = page.getByRole('combobox', { name: 'Guardian Phone country' });
    await country.selectOption('CA');
    assert.equal(await phone.evaluate(input => input.validity.valid), false);
    await phone.fill('+1 (416) 555-0100');
    assert.equal(await phone.evaluate(input => input.validity.valid), true);
    await form.getByRole('button', { name: 'Cancel' }).click();
    console.log('PASS  Adding a family requires a phone even with an email and checks the selected country');
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto(base + '/?tab=families&familyId=demo-family-1');
      await page.getByRole('button', { name: 'Edit Family', exact: true }).first().click();
      const title = 'Verified demo ' + width;
      await page.getByLabel('Family Display Name', { exact: true }).fill(title);
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/families/demo-family-1'));
      await page.getByRole('button', { name: 'Save Changes' }).click();
      assert.equal((await saved).status(), 200);
      assert.equal((await db.family.findUniqueOrThrow({ where: { id: 'demo-family-1' } })).displayName, title);
      assert.deepEqual(await guardians(), before);
      console.log('PASS  Family rename at ' + width + 'px preserved both guardians and their account and review state');
    }
    await page.getByRole('button', { name: 'Edit guardian', exact: true }).first().click();
    const savedNumber = await phone.inputValue();
    assert.equal(savedNumber, '08000000009');
    await phone.fill('');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    assert.equal(await phone.evaluate(input => input.validity.valueMissing), true);
    assert.deepEqual(await guardians(), before);
    await phone.fill('8000000009');
    await phone.press('Tab');
    assert.equal(await phone.evaluate(input => input.validity.valid), true);
    console.log('PASS  Clearing the guardian phone on mobile leaves the guardian unchanged');
    await page.getByLabel('Guardian First Name', { exact: true }).fill('Corrected');
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/families/demo-family-1'));
    await page.getByRole('button', { name: 'Save Changes' }).click();
    assert.equal((await response).status(), 200);
    const after = await guardians();
    assert.equal(after[0].id, before[0].id);
    assert.equal(after[0].firstName, 'Corrected');
    assert.equal(after[0].needsReview, false);
    assert.equal(after[0].phoneNormalized, '2348000000009');
    await page.getByRole('row').filter({ hasText: 'Verified demo 390' }).getByText('+234 800 000 0009', { exact: true }).waitFor({ state: 'attached' });
    assert.equal(after[0].userId, before[0].userId);
    assert.deepEqual(after[1], before[1]);
    console.log('PASS  Editing a guardian by ID keeps the other record intact');
  } finally {
    await browser?.close();
    if (app.exitCode === null) {
      const stopped = once(app, 'exit');
      app.kill('SIGTERM');
      await stopped;
    }
  }
}
smoke().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
