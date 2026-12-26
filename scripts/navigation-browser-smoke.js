// Only called by the recovery drill with fictional records and disabled email.
const assert = require('node:assert/strict');

module.exports = async function navigationSmoke(page, base, superAdmin) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.equal(process.env.EMAIL_PROVIDER, 'disabled');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const link = name => nav.getByRole('link', { name, exact: true });
  const toggle = name => nav.getByRole('button', { name, exact: true });
  const trigger = page.getByRole('button', { name: 'Open navigation' });
  const dashboard = base + '/?tab=dashboard';
  const selected = async name => {
    await page.getByRole('heading', { level: 1, name, exact: true }).first().waitFor();
    await nav.locator('[aria-current="page"]').getByText(name, { exact: true }).waitFor();
    assert.equal(await nav.locator('[aria-current="page"]').count(), 1);
  };
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(dashboard);
  await selected('Dashboard');
  await page.waitForLoadState('networkidle');
  assert.equal(await link('Admissions').getAttribute('href'), '/admissions');
  assert.equal(await toggle('Admissions').count(), 0);
  assert.equal(await link('Confirmed Registrations').count(), 0);
  assert.equal(await link('Enrollments').count(), 0);
  const pending = [];
  const observe = request => pending.push(request.method() + ' ' + new URL(request.url()).pathname);
  page.on('request', observe);
  const history = () => page.evaluate(() => window.history.length);
  const length = await history();
  await link('Dashboard').click();
  for (const button of await nav.locator('button[aria-expanded]').all()) {
    await button.click();
    await button.click();
  }
  assert.equal(await history(), length);
  assert.deepEqual(pending, []);
  page.off('request', observe);
  assert.equal(await nav.getByText(/Reports|Private classes|Needs Review/).count(), 0);
  assert.equal(await toggle('Finance').count(), Number(superAdmin));
  assert.equal(await page.getByRole('button', { name: 'Update Pricing' }).count(), Number(superAdmin));
  const groups = [
    ['People', ['Students', 'Families', 'Tutors']],
    ['Group classes', ['Programs', 'Classes']],
    ['Learning', ['Courses', 'Program Levels']],
    ['Communications', ['Email Templates', 'Email Logs']],
    ['Administration', ['Users', 'Form Mappings', 'Settings']],
  ];
  if (superAdmin) groups.push(['Finance', ['Pricing']]);
  for (const [group, destinations] of groups) {
    await toggle(group).click();
    for (const name of destinations) {
      const href = await link(name).getAttribute('href');
      await link(name).click();
      await page.waitForURL(base + href);
      await selected(name);
      if (name === 'Settings') {
        const policy = page.getByRole('heading', { name: 'Two-factor authentication' });
        if (superAdmin) await policy.waitFor();
        else assert.equal(await policy.count(), 0);
      }
    }
    await toggle(group).click();
    assert.equal(await link(destinations.at(-1)).isVisible(), false);
    await page.getByRole('heading', { level: 1, name: destinations.at(-1), exact: true }).first().waitFor();
    await toggle(group).click();
    await selected(destinations.at(-1));
  }
  for (const route of ['reports', 'missing', ...(!superAdmin ? ['pricing'] : [])]) {
    await page.goto(base + '/?tab=' + route);
    await page.waitForURL(dashboard);
    await selected('Dashboard');
  }
  for (const [route, name] of [['/admissions', 'Admissions'], ['/supervision', 'Group supervision']]) {
    await page.goto(base + route);
    await selected(name);
    await link('Dashboard').click();
    await page.waitForURL(dashboard);
  }
  console.log('PASS  ' + (superAdmin ? 'Super-admin' : 'Admin') + ' destinations, permissions, disclosures, direct links and safe fallbacks');

  const openView = async (name, view, heading) => {
    await page.getByRole('link', { name, exact: true }).click();
    await page.waitForURL(base + '/admissions?view=' + view);
    await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  };
  await page.goto(base + '/?tab=confirmed-registrations');
  await page.waitForURL(base + '/admissions?view=wordpress');
  await selected('Admissions');
  await page.getByRole('heading', { name: 'Search WordPress registrations' }).waitFor();
  const shot = async name => {
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), name + ' fits the screen');
    if (process.env.REVIEW_SCREENSHOTS === '1' && !superAdmin) {
      await page.screenshot({ path: 'tmp/admissions-qa/unified-' + name + '.png', animations: 'disabled' });
    }
  };
  await shot('wordpress');
  await page.getByRole('link', { name: 'Form Mappings', exact: true }).last().click();
  await selected('Form Mappings');
  await page.getByRole('link', { name: /Back to WordPress/ }).click();
  await openView('Returning family payment', 'returning', 'Returning customer enrollment');
  await openView('Import history', 'history', 'Import history');
  await openView('Find family or registration', 'families', 'Find a family');
  await shot('families');
  await page.goto(base + '/?tab=enrollments');
  await page.waitForURL(base + '/admissions?view=enrollments');
  await selected('Admissions');
  await page.getByLabel('Search enrollments').fill('sample');
  await openView('Waitlist', 'waitlist', 'Enrollment register');
  await page.reload();
  await page.getByLabel('Search enrollments').waitFor();
  assert.equal(await page.getByLabel('Search enrollments').inputValue(), 'sample');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('waitlist-mobile');
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  await filters.click();
  await page.getByRole('combobox', { name: 'Year', exact: true }).waitFor();
  await filters.click();
  await openView('All enrollments', 'enrollments', 'Enrollment register');
  await openView('Find family or registration', 'families', 'Find a family');
  await openView('WordPress registrations', 'wordpress', 'Search WordPress registrations');
  await shot('wordpress-mobile');
  await openView('Returning family payment', 'returning', 'Returning customer enrollment');
  await shot('returning-mobile');
  await openView('Import history', 'history', 'Import history');
  await shot('history-mobile');
  await page.setViewportSize({ width: 1280, height: 844 });
  await link('Admissions').click();
  await page.waitForURL(base + '/admissions');
  await page.getByRole('heading', { name: superAdmin ? /Zoho test/ : 'Find a family' }).waitFor();
  await link('Dashboard').click();
  await page.waitForURL(dashboard);
  console.log('PASS  Unified Admissions, legacy routes, mappings, intake, history, mobile and waitlist filter reload');
  if (superAdmin) return;
  await page.goto(base + '/?tab=students&id=demo-child-1');
  await selected('Students');
  const details = page.getByRole('heading', { name: 'Student Details', exact: true });
  await details.waitFor();
  await page.reload();
  await details.waitFor();
  await page.getByRole('button', { name: 'Close modal', exact: true }).click();
  await page.waitForURL(base + '/?tab=students');
  await link('Families').click();
  await selected('Families');
  const search = page.getByPlaceholder('Search families, guardians, students...');
  const ready = page.waitForResponse(r => r.url().includes('/api/families?search=Verified'));
  await search.fill('Verified');
  await ready;
  const filtered = async () => {
    await selected('Families');
    await search.waitFor();
    assert.equal(await search.inputValue(), 'Verified');
    assert.equal(page.url(), base + '/?tab=families');
    await page.getByRole('row').filter({ hasText: 'Verified demo 390' }).first().waitFor();
  };
  await filtered();
  await page.reload();
  await filtered();
  await page.getByRole('button', { name: /Verified demo 390/ }).first().click();
  await page.waitForURL(base + '/?tab=families&familyId=demo-family-1');
  await page.getByRole('heading', { name: 'Verified demo 390', exact: true }).waitFor();
  await page.goBack();
  await filtered();
  await link('Admissions').click();
  await selected('Admissions');
  await link('Group supervision').click();
  await selected('Group supervision');
  await page.goBack();
  await selected('Admissions');
  await page.goBack();
  await filtered();
  await page.goForward();
  await selected('Admissions');
  console.log('PASS  Student bookmark, filtered family reload, record history and cross-workspace Back/Forward');

  for (const width of [320, 390, 768, 1023, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(dashboard);
    await page.getByRole('button', { name: 'Account menu' }).waitFor();
    const mobile = width < 1024;
    assert.equal(await trigger.isVisible(), mobile);
    const fit = await page.locator('header').first().evaluate(header => header.scrollWidth <= innerWidth);
    assert.ok(fit, 'Header fits at ' + width);
    if (mobile) {
      await trigger.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('dialog', { name: 'Academy navigation' }).waitFor();
      assert.ok(await page.evaluate(() => !!document.activeElement.closest('dialog')));
    }
    await selected('Dashboard');
    const people = toggle('People');
    await people.focus();
    await page.keyboard.press('Space');
    await link('Students').waitFor();
    assert.match(await nav.ariaSnapshot(), /button "People" \[expanded\]/);
    assert.equal(await people.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Enter');
    assert.equal(await people.getAttribute('aria-expanded'), 'false');
    assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (mobile) {
      await page.keyboard.press('Escape');
      await nav.waitFor({ state: 'hidden' });
      assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
      await trigger.click();
      await link('Dashboard').click();
      await nav.waitFor({ state: 'hidden' });
    }
  }
  console.log('PASS  Six viewport widths, accessible names and states, keyboard, Escape, focus restoration and active-link close');
};
