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
    await page.getByLabel('Guardian First Name', { exact: true }).fill('Corrected');
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/families/demo-family-1'));
    await page.getByRole('button', { name: 'Save Changes' }).click();
    assert.equal((await response).status(), 200);
    const after = await guardians();
    assert.equal(after[0].id, before[0].id);
    assert.equal(after[0].firstName, 'Corrected');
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
