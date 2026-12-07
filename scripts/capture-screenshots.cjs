// Capture the real app in a fresh browser context using synthetic training data.
// No saved workouts, Hevy account, API key, or network connection is used.
const { chromium } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function main() {
  const root = path.resolve(__dirname, '..');
  const output = path.join(root, 'docs', 'screenshots');
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.SCREENSHOT_BROWSER || 'chrome' });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1,
      locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark',
    });
    await context.route(/^https?:/, route => route.abort());
    await context.addInitScript(() => {
      const NativeDate = Date;
      const now = NativeDate.parse('2026-12-06T17:00:00Z');
      window.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForFunction(() => typeof document.querySelector('#exportBtn').onclick === 'function');
    await page.evaluate(() => {
      state = JSON.parse(JSON.stringify(DEFAULT_STATE));
      state.exercises.push(
        { id: 5, name: 'Overhead Press', cat: 'SHOULDERS', tm: 115 },
        { id: 6, name: 'Dumbbell Curl', cat: 'ARMS', tm: 45 },
      );
      state.nextId = 7;
      for (const day of [0, 2]) {
        state.templates[String(day)].push({ exId: 5, reps: 6, rpe: 8, sets: 3 });
      }
      state.templates['2'].push({ exId: 6, reps: 10, rpe: 8, sets: 3 });
      state.exercises.forEach(ex => { state.exerciseRepRanges[ex.id] = { min: 5, max: 12 }; });
      for (let week = 1; week <= state.cycleLength; week++) {
        for (const day of state.days) {
          BODY_PARTS.forEach((part, i) => {
            const key = `${week}-${day.id}-${part}`;
            state.rpeSchedule.overrides[key] = week === 6 ? 7 : [8, 9, 8.5, 9.5][(week - 1 + Math.floor(day.id / 2) + i % 2) % 4];
            state.repProgression.overrides[key] = week === 6 ? 0.5 : [0.8, 0.4, 0.6, 0.2][(week - 1 + Math.floor(day.id / 2) + i % 2) % 4];
          });
        }
      }
      for (let session = 0; session < 32; session++) {
        const day = state.days[session % 4];
        const date = new Date(Date.now() - (56 - Math.floor(session / 4) * 7 - [0, 1, 3, 4][session % 4]) * 86400000).toISOString();
        for (const item of state.templates[String(day.id)]) {
          const ex = state.exercises.find(ex => ex.id === item.exId);
          for (let set = 0; set < item.sets; set++) {
            const weight = roundToPlates(ex.tm * (0.67 + Math.floor(session / 4) * 0.012), state.unit, state.settings.minJump);
            const reps = 8 + (session % 3 === 0 ? 1 : 0) - (set === item.sets - 1 ? 1 : 0);
            const rpe = 8 + (set === item.sets - 1 ? 0.5 : 0);
            state.log.push({ exId: ex.id, date, weight, reps, rpe, e1rm: calculateE1RM(weight, reps, rpe), day: String(day.id) });
          }
        }
      }
      persist();
      document.querySelector('#week').value = '3';
      updateDayDropdown();
      renderToday();
      Chart.defaults.animation = false;
    });

    async function capture(name) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      await page.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' });
    }
    async function tab(name) {
      await page.locator('#hamburgerBtn').click();
      await page.locator(`.tab[data-page="${name}"]`).click();
      await page.evaluate(() => scrollTo(0, 0));
    }

    await page.setViewportSize({ width: 1440, height: 720 });
    await capture('today-desktop');
    await page.setViewportSize({ width: 1440, height: 940 });
    await tab('progression');
    await page.waitForFunction(() => !!rpeChartInstance && !!repChartInstance && !!loadChartInstance);
    await capture('progression');
    await page.setViewportSize({ width: 1000, height: 1350 });
    await tab('analytics');
    await page.locator('#analyticsPeriod').selectOption('56');
    await capture('analytics');
    await tab('settings');
    await page.locator('#hevySettings').screenshot({ path: path.join(output, 'hevy-integration.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 1440, height: 1030 });
    await tab('planner');
    await page.frameLocator('#page-planner iframe').locator('#days .day').first().waitFor();
    await capture('recovery-planner');
    await tab('today');
    await page.setViewportSize({ width: 430, height: 1400 });
    await capture('today-mobile');
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(`Captured 6 screenshots with synthetic data in ${output}`);
    await context.close();
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
