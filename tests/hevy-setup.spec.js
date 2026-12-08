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

test('Today imports Hevy PRs then sends app prescriptions with stale snapshots and reordered exercises', async ({ page }, testInfo) => {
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
  workouts.push({ id:'last-week', title:'Upper 1', routine_id:'a', start_time:new Date(Date.now() - 8 * 86400000).toISOString(),
    exercises:[{ exercise_template_id:'bench', sets:[{ type:'normal', weight_kg:90, reps:3, rpe:9 }] }] });
  await expect(page.locator('#hevyTodaySync')).toHaveText('Sync all days with Hevy');
  await page.locator('#hevyTodaySync').click();
  await expect(page.locator('#hevyStatus')).toContainText('sent the app’s prescriptions');
  await expect(page.locator('#todayList')).toContainText('Hevy rolling e1RM');
  await expect(page.locator('#todayList')).toContainText('+11.1% vs previous week');
  expect(await page.evaluate(() => hevyMeta().routineTargets)).toBeUndefined();
  expect(await page.evaluate(() => hevyMeta().dayOccurrences['0']['0'])).toBe(1);
  const expected = await page.evaluate(() => ({ tm:calculateE1RM(100,3,9),
    plan:hevyPlanForDay(state.days[0],Number(document.querySelector('#week').value),hevyMeta()) }));
  expect(await page.evaluate(() => state.exercises[0].tm)).toBeCloseTo(expected.tm);
  const normals = remote.a.exercises[1].sets.filter(s => s.type === 'normal');
  expect(normals).toHaveLength(2);
  expect(normals[0].weight_kg).toBe(expected.plan.assignments[1].desired[0].weight_kg);
  await expect(page.locator('#todayList .weight-input').first()).toHaveValue(String(normals[0].weight_kg));
  expect(remote.a.exercises[1].sets[0].type).toBe('warmup');
  expect(remote.a.exercises[1].notes).toContain('Keep my cue');
  expect(remote.a.exercises[0].exercise_template_id).toBe('new-remote-exercise');
  expect(writes).toEqual(['a','b']);
  expect(await page.evaluate(() => state.log[0].weight)).toBe(100);
  workouts[0].exercises[0].sets[0].weight_kg = 102.5;
  await page.locator('#hevyTodaySync').click();
  await expect.poll(() => page.evaluate(() => state.log[0].weight)).toBe(102.5);
  await expect(page.locator('#hevyTodaySync')).toBeEnabled();
  expect(await page.evaluate(() => state.log.length)).toBe(2);
  await expect(page.locator('#hevyStatus')).not.toContainText('blocked');
  await page.screenshot({ path:testInfo.outputPath('hevy-authoritative-refresh.png') });
  const writeCount = writes.length;
  await page.locator('#hevyTodaySync').click();
  await expect(page.locator('#hevyTodaySync')).toBeEnabled();
  expect(writes).toHaveLength(writeCount);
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
  await expect(page.locator('#hevyStatus')).toContainText('imports Hevy performance first');
  await expect(page.locator('#hevyAdvancedPush')).not.toHaveAttribute('open', '');
  await page.locator('#hevyRefreshFromSettings').click();
  await expect(page.locator('#hevyStatus')).toContainText('sent the app’s prescriptions');
  expect(writes).toEqual(['a','b']);
});

test('missing routine exercises show neutral notices while matched days sync', async ({ page }, testInfo) => {
  await page.setViewportSize({ width:393, height:852 });
  const { writes } = await setup(page, { missing:true });
  await expect(page.locator('.hevy-occurrence-row.hevy-unmatched')).toHaveCount(1);
  await expect(page.locator('.hevy-occurrence-row .hevy-note')).toContainText('Not in this routine');
  await expect(page.locator('#hevyPreview')).toBeDisabled();
  await expect(page.locator('#hevyEnableSync')).toBeHidden();
  await expect(page.locator('#hevyAutoMatchSummary')).not.toHaveClass(/hevy-warning/);
  expect(writes).toEqual([]);
  await page.locator('#hevyRefreshFromSettings').click();
  await expect(page.locator('#hevyStatus')).toContainText('Synced Hevy performance');
  await expect(page.locator('#hevyStatus')).not.toHaveClass(/hevy-warning/);
  await expect(page.locator('#hevyCurrentState')).not.toHaveClass(/hevy-warning/);
  expect(writes).toEqual(['a']);
  await page.locator('.hevy-day-map.hevy-unmatched').scrollIntoViewIfNeeded();
  await page.screenshot({ path:testInfo.outputPath('missing-exercise.png') });
});

test('matched exercises sync within a day containing an unmapped exercise', async ({ page }) => {
  const { remote, writes } = await setup(page);
  await page.evaluate(() => {
    state.exercises.push({ id: 999, name: 'Unmapped lift', cat: 'BACK', tm: 50 });
    state.templates[0].push({ exId: 999, sets: 2, reps: 5, rpe: 8 });
    persist();
    renderHevyDayMappings();
    renderHevyControls();
  });
  const squatBefore = JSON.parse(JSON.stringify(remote.b.exercises[0].sets));
  await page.locator('#hevyRefreshFromSettings').click();
  await expect(page.locator('#hevyStatus')).toContainText('Synced Hevy performance');
  await expect(page.locator('#hevyStatus')).not.toHaveClass(/hevy-warning/);
  await expect(page.locator('#hevyCurrentState')).not.toHaveClass(/hevy-warning/);
  await expect(page.locator('#hevyStatus')).toContainText('Unmapped lift');
  expect(writes).toEqual(['a', 'b']);
  expect(remote.a.exercises).toHaveLength(1);
  expect(remote.a.exercises[0].notes).toContain('LiftTracker target RPE:');
  expect(remote.b.exercises[0].sets).not.toEqual(squatBefore);
  expect(await page.evaluate(() => hevyMeta().syncStatus)).toBe('success');
});

test('ambiguous variants remain neutral and are never saved as automatic matches', async ({ page }) => {
  const { writes } = await setup(page, { ambiguous:true });
  await expect(page.locator('.hevy-map-row.hevy-unmatched')).toHaveCount(1);
  expect(await page.evaluate(() => hevyMeta().exerciseMap['1'])).toBeUndefined();
  await expect(page.locator('#hevyPreview')).toBeDisabled();
  expect(writes).toEqual([]);
});

test('a remote note edit after review is preserved while app prescriptions are sent', async ({ page }) => {
  const { remote, writes } = await setup(page, { prepareOutgoing:true });
  await expect(page.locator('#hevyEnableSync')).toBeVisible();
  remote.a.notes = 'Edited in Hevy after the review';
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Prepared 2 Hevy routines');
  expect(remote.a.notes).toBe('Edited in Hevy after the review');
  expect(writes).toEqual(['a','b']);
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
  await expect(page.locator('.hevy-occurrence-row.hevy-unmatched')).toHaveCount(1);
  await expect(page.locator('#hevyEnableSync')).toBeHidden();
  expect(writes).toEqual([]);
});

test('changed remote notes never require accepting a routine conflict', async ({ page }) => {
  const { remote, writes } = await setup(page, { prepareOutgoing:true });
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Prepared 2 Hevy routines');
  remote.a.exercises[0].notes = 'Updated coach note';
  await page.locator('#hevyPreview').click();
  await expect(page.locator('#hevyReviewRemoteChanges')).toBeHidden();
  await expect(page.locator('#hevyEnableSync')).toBeVisible();
  expect(writes).toHaveLength(2);
  await page.locator('#hevyEnableSync').click();
  await expect(page.locator('#hevyStatus')).toContainText('Prepared 2 Hevy routines');
  expect(remote.a.exercises[0].notes).toContain('Updated coach note');
});
