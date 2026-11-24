const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const APP_URL = `file://${path.resolve(__dirname, '../index.html')}`;

async function ready(page) {
  await page.waitForFunction(() => typeof document.querySelector('#exportBtn').onclick === 'function');
}
async function tab(page, name) {
  await page.locator('#hamburgerBtn').click();
  await page.locator(`.tab[data-page="${name}"]`).click();
}
async function importJson(page, data) {
  const messages = [];
  const handler = async dialog => { messages.push(dialog.message()); await dialog.accept(); };
  page.on('dialog', handler);
  await page.locator('#importFile').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
  await expect.poll(() => messages.length).toBe(1);
  page.off('dialog', handler);
  return messages[0];
}

test.beforeEach(async ({ page }) => {
  // Workouts and charts must work without any internet connection.
  await page.route('https://**/*', route => route.abort());
  await page.goto(APP_URL);
  await ready(page);
});

test('SQLite-only backups and charts survive fully offline startup and reload', async ({ page }) => {
  await page.evaluate(() => {
    state.exercises[0].name = 'Offline Bench 胸';
    state.log = [{ exId: 1, date: new Date().toISOString(), weight: 100, reps: 5, rpe: 8, e1rm: 125 }];
    persist();
    localStorage.removeItem(STORE_KEY);
  });
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => ({ sqlite: !!window._liftDb, name: state.exercises[0].name, sets: state.log.length })))
    .toEqual({ sqlite: true, name: 'Offline Bench 胸', sets: 1 });
  await tab(page, 'progression');
  await page.waitForFunction(() => !!rpeChartInstance && !!repChartInstance && !!loadChartInstance);
});

test('logging, refreshing and deleting a set preserves the other workout data', async ({ page }) => {
  const original = await page.evaluate(() => JSON.parse(JSON.stringify(state)));
  const card = page.locator('#todayList > .card').first();
  await card.locator('.weight-input').fill('100');
  await card.locator('.reps-input').fill('5');
  await card.locator('.rpe-input').fill('8');
  await card.locator('.log-btn').click();
  await expect(card.locator('.feedback')).toContainText('Logged!');
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => state.log[0])).toMatchObject({ weight: 100, reps: 5, rpe: 8 });
  await tab(page, 'history');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#logTable .del-set-btn').first().click();
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => state)).toEqual(original);
});

test('invalid set input cannot create negative weights or impossible RPE', async ({ page }) => {
  const card = page.locator('#todayList > .card').first();
  page.on('dialog', dialog => dialog.accept());
  for (const [weight, reps, rpe] of [['-50', '5', '8'], ['100', '-2', '8'], ['100', '5', '20'], ['100', '2.5', '8']]) {
    await card.locator('.weight-input').fill(weight);
    await card.locator('.reps-input').fill(reps);
    await card.locator('.rpe-input').fill(rpe);
    await card.locator('.log-btn').click();
  }
  expect(await page.evaluate(() => state.log.length)).toBe(0);
});

test('Recent Sets shows newest first and deletes the correct underlying set', async ({ page }) => {
  await page.evaluate(() => {
    state.log = ['2025-01-01', '2026-11-15', '2026-05-01'].map((date, index) =>
      ({ exId: 1, date, weight: 100 + index, reps: 5, rpe: 8, e1rm: 125 }));
    persist(); renderHistory();
  });
  await tab(page, 'history');
  await expect(page.locator('#logTable tbody tr').first()).toContainText('101×5@8');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#logTable .del-set-btn').first().click();
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => state.log.map(set => set.weight).sort())).toEqual([100, 102]);
});

test('real JSON download round-trips Unicode, workout data and Hevy mappings', async ({ page }) => {
  await page.evaluate(() => { state.exercises[0].name = 'Bench 胸 — test'; persist(); });
  const expected = await page.evaluate(() => buildExportPayload());
  const downloaded = page.waitForEvent('download');
  await page.locator('#exportBtn').click();
  const download = await downloaded;
  const json = await fs.readFile(await download.path(), 'utf8');
  expect(JSON.parse(json)).toEqual(expected);
  await page.evaluate(() => { state.exercises[0].name = 'Changed'; persist(); });
  expect(await importJson(page, json)).toContain('imported');
  await page.reload(); await ready(page);
  expect(await page.evaluate(() => buildExportPayload())).toEqual(expected);
});

test('invalid imports cannot change persisted workouts, including after reload', async ({ page }) => {
  const original = await page.evaluate(() => JSON.parse(JSON.stringify(state)));
  for (const data of ['{bad json', {}, { ...original, log: [{ exId: 1, date: '2026-11-15', weight: 100, reps: 5, rpe: 8, e1rm: null }] }]) {
    expect(await importJson(page, data)).toContain('Error importing');
    expect(await page.evaluate(() => state)).toEqual(original);
    await page.reload(); await ready(page);
    expect(await page.evaluate(() => state)).toEqual(original);
  }
});

test('week/day, appearance and edits survive refresh and cycle wrap', async ({ page }) => {
  await page.locator('#week').fill('6'); await page.locator('#week').dispatchEvent('change');
  const days = await page.locator('#day option').evaluateAll(options => options.map(option => option.value));
  await page.locator('#day').selectOption(days.at(-1));
  await page.reload(); await ready(page);
  await expect(page.locator('#day')).toHaveValue(days.at(-1));
  await page.locator('#advanceBtn').click();
  await expect(page.locator('#week')).toHaveValue('1');
  await tab(page, 'settings');
  await page.locator('#themeSelect').selectOption('midnight');
  await page.reload(); await ready(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
});

for (const width of [360, 393, 768, 1440]) {
  test(`all pages fit a ${width}px viewport and render without exceptions`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const name of ['today', 'templates', 'exercises', 'history', 'settings', 'progression', 'analytics', 'planner']) {
      await tab(page, name);
      await expect(page.locator(`#page-${name}`)).toBeVisible();
      if (name === 'planner') await expect(page.frameLocator('#page-planner iframe').locator('h1')).toContainText('14-day bike + lifting planner');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    expect(errors).toEqual([]);
  });
}
