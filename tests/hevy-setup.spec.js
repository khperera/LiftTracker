const { test, expect } = require('@playwright/test');

async function setup(page, { missing = false, ambiguous = false, prepareOutgoing = false } = {}) {
  const workouts = [];
  const remote = {
    a: { id:'a', title:'Upper 1', notes:'Keep my notes', exercises:[
      { exercise_template_id:'bench', notes:'Keep my cue', rest_seconds:90, sets:[
        { type:'warmup', weight_kg:20, reps:8 }, { type:'normal', weight_kg:30, reps:8 },
      ] },
    ] },
    b: { id:'b', title:'Lower 1', exercises:[
      { exercise_template_id:missing ? 'other' : 'squat', sets:[{ type:'normal', weight_kg:30, reps:8 }] },
    ] },
  };
  const templates = ambiguous ? [{ id:'bench', title:'Barbell Bench Press' }, { id:'db-bench', title:'Dumbbell Bench Press' },
    { id:'squat', title:'Back Squat' }] : [{ id:'bench', title:'Bench Press' }, { id:'squat', title:'Back Squat' }];
  if (ambiguous) remote.a.exercises.push({ exercise_template_id:'db-bench', sets:[] });
  const writes = [];
  await page.route('https://**/*', route => route.abort());
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    let data;
    if (url.pathname === '/api/status') data = { configured:true, source:'session' };
    else if (url.pathname.endsWith('/user/info')) data = { user:{ id:'qa-account', name:'Test account' } };
    else if (url.pathname.endsWith('/exercise_templates')) data = { exercise_templates:templates };
    else if (url.pathname.endsWith('/routine_folders')) data = { routine_folders:[] };
    else if (url.pathname.endsWith('/workouts')) data = { workouts };
    else if (url.pathname === '/api/hevy/routines') data = { routines:Object.values(remote) };
    else {
      const id = url.pathname.split('/').at(-1);
      if (!remote[id]) throw new Error('Unexpected API request: ' + url.pathname);
      if (route.request().method() === 'PUT') {
        writes.push(id);
        remote[id] = { ...route.request().postDataJSON().routine, id };
      }
      data = { routine:remote[id] };
    }
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(data) });
  });
  await page.goto('http://127.0.0.1:8765/');
  await page.waitForFunction(() => typeof document.querySelector('#exportBtn').onclick === 'function');
  await page.evaluate(() => {
    state.unit = 'kg';
    state.days = [{ id:0, name:'Upper 1' }, { id:1, name:'Lower 1' }];
    state.exercises = state.exercises.slice(0, 2);
    state.exercises[0].name = 'Bench Press';
    state.templates = { 0:[{ exId:1, reps:5, rpe:8, sets:2 }], 1:[{ exId:2, reps:5, rpe:8, sets:2 }] };
    persist(); updateDayDropdown(); renderToday();
  });
  await page.locator('#hamburgerBtn').click();
  await page.locator('.tab[data-page="settings"]').click();
  await page.locator('#hevyConnect').click();
  await expect(page.locator('#hevyWizard')).toBeVisible();
  if (prepareOutgoing) {
    await page.locator('#hevyAdvancedPush summary').click();
    await page.locator('#hevyPreview').click();
    await expect(page.locator('#hevyEnableSync')).toBeVisible();
  }
  return { remote, writes, workouts };
}

test('Today ingests Hevy changes and PRs with outgoing approval disabled and stale snapshots', async ({ page }, testInfo) => {
  await page.setViewportSize({ width:393, height:852 });
  const { remote, writes, workouts } = await setup(page);
  await expect(page.locator('#hevyAutoMatchSummary')).toContainText('2 exercises and 2 days matched');
  expect(await page.evaluate(() => hevyMeta().dayRoutines)).toEqual({ 0:'a', 1:'b' });
  expect(await page.evaluate(() => hevyMeta().exerciseMap)).toEqual({ 1:'bench', 2:'squat' });
  await page.evaluate(() => {
    const profile = hevyMeta(); profile.enabled = false;
    profile.routineSnapshots = { a:{ title:'Outdated snapshot' } };
    profile.syncStatus = 'failed'; profile.syncError = 'Old routine conflict';
    hevySave(profile); renderHevyControls();
  });
  await page.locator('#hamburgerBtn').click();
  await page.locator('.tab[data-page="today"]').click();
  remote.a.exercises.unshift({ exercise_template_id:'new-remote-exercise', sets:[] });
  remote.a.exercises[1].sets[1].weight_kg = 40.5;
  remote.b.exercises[0].sets[0].weight_kg = 35;
  workouts.push({ id:'pr-1', title:'Upper 1', routine_id:'a', start_time:new Date().toISOString(),
    exercises:[{ exercise_template_id:'bench', sets:[{ type:'normal', weight_kg:100, reps:3, rpe:9 }] }] });
  await expect(page.locator('#hevyTodaySync')).toHaveText('Refresh all days from Hevy');
  await page.locator('#hevyTodaySync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Refreshed all mapped routine targets');
  await expect(page.locator('#todayList')).toContainText('Hevy routine sets');
  expect(await page.evaluate(() => hevyMeta().routineTargets['0']['0'][0].weight)).toBe(40.5);
  expect(await page.evaluate(() => hevyMeta().dayOccurrences['0']['0'])).toBe(1);
  expect(await page.evaluate(() => hevyMeta().routineTargets['1']['0'][0].weight)).toBe(35);
  await expect(page.locator('#todayList .weight-input').first()).toHaveValue('40.5');
  expect(await page.evaluate(() => state.log[0].weight)).toBe(100);
  workouts[0].exercises[0].sets[0].weight_kg = 102.5;
  await page.locator('#hevyTodaySync').click();
  await expect.poll(() => page.evaluate(() => state.log[0].weight)).toBe(102.5);
  expect(await page.evaluate(() => state.log.length)).toBe(1);
  await expect(page.locator('#hevyStatus')).not.toContainText('blocked');
  await page.screenshot({ path:testInfo.outputPath('hevy-authoritative-refresh.png') });
  expect(writes).toEqual([]);
});

test('reconnecting does not invoke an outgoing conflict check', async ({ page }) => {
  const { remote, writes } = await setup(page);
  await page.evaluate(() => {
    const profile = hevyMeta(); profile.enabled = false;
    profile.routineSnapshots = { a:{ title:'Old routine', exercises:[] } };
    hevySave(profile);
  });
  remote.a.exercises[0].notes = 'New Hevy cue';
  await page.locator('#hevyConnect').click();
  await expect(page.locator('#hevyStatus')).toContainText('Hevy is the source of truth');
  await expect(page.locator('#hevyAdvancedPush')).not.toHaveAttribute('open', '');
  await page.locator('#hevyRefreshFromSettings').click();
  await expect(page.locator('#hevyStatus')).toContainText('Refreshed all mapped');
  expect(writes).toEqual([]);
});

test('missing routine exercises stay red and block the batch for manual correction', async ({ page }, testInfo) => {
  await page.setViewportSize({ width:393, height:852 });
  const { writes } = await setup(page, { missing:true });
  await expect(page.locator('.hevy-occurrence-row.hevy-issue')).toHaveCount(1);
  await expect(page.locator('.hevy-occurrence-row .hevy-warning')).toContainText('Not in this routine');
  await expect(page.locator('#hevyPreview')).toBeDisabled();
  await expect(page.locator('#hevyEnableSync')).toBeHidden();
  await expect(page.locator('#hevyAutoMatchSummary')).toHaveCSS('color', 'rgb(255, 144, 134)');
  expect(writes).toEqual([]);
  await page.locator('.hevy-day-map.hevy-issue').scrollIntoViewIfNeeded();
  await page.screenshot({ path:testInfo.outputPath('missing-exercise.png') });
});

test('ambiguous variants remain red and are never saved as automatic matches', async ({ page }) => {
  const { writes } = await setup(page, { ambiguous:true });
  await expect(page.locator('.hevy-map-row.hevy-issue')).toHaveCount(1);
  expect(await page.evaluate(() => hevyMeta().exerciseMap['1'])).toBeUndefined();
  await expect(page.locator('#hevyPreview')).toBeDisabled();
  expect(writes).toEqual([]);
});

test('a remote edit after review turns the error red and prevents every write', async ({ page }) => {
  const { remote, writes } = await setup(page, { prepareOutgoing:true });
  await expect(page.locator('#hevyEnableSync')).toBeVisible();
  remote.a.notes = 'Edited in Hevy after the review';
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('changed after preview');
  await expect(page.locator('#hevyStatus')).toHaveCSS('color', 'rgb(255, 144, 134)');
  expect(writes).toEqual([]);
});

test('a new review preserves fresh Hevy notes rather than restoring an old cue', async ({ page }) => {
  const { remote, writes } = await setup(page, { prepareOutgoing:true });
  remote.a.exercises[0].notes = 'New cue added on Hevy';
  await page.locator('#hevyPreview').click();
  await expect(page.locator('#hevyEnableSync')).toBeVisible();
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Prepared 2 Hevy routines');
  expect(remote.a.exercises[0].notes).toContain('New cue added on Hevy');
  expect(remote.a.exercises[0].notes).not.toContain('Keep my cue');
  expect(writes).toHaveLength(2);
});

test('a removed routine exercise is detected during refresh before any write', async ({ page }) => {
  const { remote, writes } = await setup(page, { prepareOutgoing:true });
  remote.a.exercises = [];
  await page.locator('#hevyPreview').click();
  await expect(page.locator('#hevyStatus')).toContainText('routine contents changed');
  await expect(page.locator('.hevy-occurrence-row.hevy-issue')).toHaveCount(1);
  await expect(page.locator('#hevyEnableSync')).toBeHidden();
  expect(writes).toEqual([]);
});

test('accepted routine conflicts require a new review and do not write automatically', async ({ page }) => {
  const { remote, writes } = await setup(page, { prepareOutgoing:true });
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Prepared 2 Hevy routines');
  remote.a.exercises[0].notes = 'Updated coach note';
  await page.locator('#hevyPreview').click();
  await expect(page.locator('#hevyReviewRemoteChanges')).toBeVisible();
  await expect(page.locator('#hevyEnableSync')).toBeHidden();
  await page.locator('#hevyReviewRemoteChanges').click();
  await expect(page.locator('#hevyEnableSync')).toBeVisible();
  expect(writes).toHaveLength(2);
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Prepared 2 Hevy routines');
  expect(remote.a.exercises[0].notes).toContain('Updated coach note');
});
