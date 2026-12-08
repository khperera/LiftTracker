const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

const source = fs.readFileSync("js/hevy.js", "utf8");

function context(extra = {}) {
  const values = new Map();
  const elements = new Map();
  const getElement = (selector) => {
    const id = selector.replace(/^#/, "");
    if (!elements.has(id)) elements.set(id, {
      value: "", textContent: "", checked: true, hidden: false, disabled: false,
      dataset: {}, appendChild() {}, replaceChildren() {}, querySelectorAll() { return []; }, scrollIntoView() {},
    });
    return elements.get(id);
  };
  const ctx = {
    localStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    window: {},
    document: { createElement: () => ({ dataset: {}, appendChild() {}, append() {}, replaceChildren() {}, querySelector() { return null; } }) },
    Option: function (text, value) { return { text, value }; },
    $: getElement,
    state: {
      days: [{ id: 1, name: "Upper 1" }, { id: 2, name: "Upper 2" }],
      templates: { 1: [{ exId: 11, sets: 4 }], 2: [{ exId: 11, sets: 3 }] },
      exercises: [{ id: 11, name: "Bench Press", cat: "CHEST", tm: 100 }],
      unit: "kg", settings: { minJump: 2.5 }, log: [],
    },
    getRPEForExercise: () => 8,
    calculateTargetReps: () => 5,
    prescribeLoad: (_tm, reps) => reps === 13 ? 60 : 80,
    persist() {},
    setTimeout, clearTimeout, console,
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return { ctx, values, getElement };
}

test("closest exercise matching handles word order and gym abbreviations without matching unrelated lifts", () => {
  const h = context();
  h.ctx.matchTemplates = [
    { id: "unrelated", title: "Leg Press" },
    { id: "catalog", title: "Bench Press (Barbell)" },
    { id: "used", title: "Barbell Bench Press" },
  ];
  h.ctx.usedMatches = new Set(["used"]);
  const reordered = vm.runInContext("hevyClosestExerciseMatch('Bench Press Barbell', matchTemplates)", h.ctx);
  const abbreviation = vm.runInContext("hevyClosestExerciseMatch('DB RDL', [{id:'rdl',title:'Dumbbell Romanian Deadlift'}])", h.ctx);
  const unrelated = vm.runInContext("hevyClosestExerciseMatch('Bench Press', [{id:'leg',title:'Leg Press'}])", h.ctx);
  const typo = vm.runInContext("hevyExerciseNameSimilarity('Barbel Bench Press','Barbell Bench Press')", h.ctx);
  const usedPriority = vm.runInContext("hevyClosestExerciseMatch('Bench Press', matchTemplates, usedMatches)", h.ctx);
  assert.equal(reordered.template.id, "catalog");
  assert.equal(reordered.score, 1);
  assert.equal(abbreviation.template.id, "rdl");
  assert.equal(unrelated, null);
  assert.ok(typo > 0.65);
  assert.equal(usedPriority.template.id, "used");
});

test('automatic setup fills unique exercises, days and occurrences without changing its input', () => {
  const h = context();
  vm.runInContext(`hevyRuntimeTemplates = [{id:'bench',title:'Bench Press'}];
    hevyRuntimeRoutines = {
      a:{id:'a',title:'Upper 1',exercises:[{exercise_template_id:'bench'}]},
      b:{id:'b',title:'Upper 2',exercises:[{exercise_template_id:'bench'}]}
    }; profileUnderTest = { exerciseMap:{}, dayRoutines:{}, dayOccurrences:{} };`, h.ctx);
  const draft = JSON.parse(JSON.stringify(vm.runInContext('hevyBuildAutoMappings(profileUnderTest)', h.ctx)));
  assert.deepEqual(draft.exerciseMap, { 11: 'bench' });
  assert.deepEqual(draft.dayRoutines, { 1: 'a', 2: 'b' });
  assert.deepEqual(draft.dayOccurrences, { 1: { 0: 0 }, 2: { 0: 0 } });
  assert.deepEqual(JSON.parse(JSON.stringify(h.ctx.profileUnderTest)), { exerciseMap: {}, dayRoutines: {}, dayOccurrences: {} });
});

test('automatic matching leaves similar exercise variants and competing days for review', () => {
  const h = context();
  vm.runInContext(`hevyRuntimeTemplates = [{id:'barbell',title:'Barbell Bench Press'},{id:'dumbbell',title:'Dumbbell Bench Press'}];
    hevyRuntimeRoutines = {a:{id:'a',title:'Workout',exercises:[{exercise_template_id:'barbell'},{exercise_template_id:'dumbbell'}]}};`, h.ctx);
  const ambiguous = vm.runInContext('hevyBuildAutoMappings({exerciseMap:{},dayRoutines:{},dayOccurrences:{}})', h.ctx);
  assert.equal(ambiguous.exerciseMap['11'], undefined);
  const competing = vm.runInContext("hevyBuildAutoMappings({exerciseMap:{11:'barbell'},dayRoutines:{},dayOccurrences:{}})", h.ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(competing.dayRoutines)), {});
});

test('automatic matching preserves saved choices and leaves repeated occurrences unresolved', () => {
  const h = context();
  vm.runInContext(`hevyRuntimeTemplates = [{id:'confirmed',title:'Smith Machine Bench Press'}];
    hevyRuntimeRoutines = {a:{id:'a',title:'Upper 1',exercises:[{exercise_template_id:'confirmed'},{exercise_template_id:'confirmed'}]}};`, h.ctx);
  const unresolved = vm.runInContext("hevyBuildAutoMappings({exerciseMap:{11:'confirmed'},dayRoutines:{1:'a'},dayOccurrences:{}})", h.ctx);
  assert.equal(unresolved.exerciseMap['11'], 'confirmed');
  assert.equal(unresolved.dayOccurrences['1']['0'], undefined);
  const resolved = vm.runInContext("hevyBuildAutoMappings({exerciseMap:{11:'confirmed'},dayRoutines:{1:'a'},dayOccurrences:{1:{0:1}}})", h.ctx);
  assert.equal(resolved.dayOccurrences['1']['0'], 1);
});

test('automatic day matching never substitutes a different numbered day or upper/lower routine', () => {
  const h = context();
  vm.runInContext(`hevyRuntimeTemplates = [{id:'bench',title:'Bench Press'}];
    hevyRuntimeRoutines = {b:{id:'b',title:'Upper 2',exercises:[{exercise_template_id:'bench'}]},
      lower:{id:'lower',title:'Lower 1',exercises:[{exercise_template_id:'bench'}]}};`, h.ctx);
  const result = vm.runInContext("hevyBuildAutoMappings({exerciseMap:{11:'bench'},dayRoutines:{},dayOccurrences:{}})", h.ctx);
  assert.equal(result.dayRoutines['1'], undefined);
  assert.equal(result.dayRoutines['2'], 'b');
});

test('routine preview marks differences per exercise and includes the target RPE', async () => {
  const h = context();
  h.ctx.state.days = [{ id: 1, name: 'Upper 1' }];
  h.ctx.state.exercises.push({ id: 12, name: 'Row', cat: 'BACK', tm: 100 });
  h.ctx.state.templates = { 1: [{ exId: 11, sets: 1 }, { exId: 12, sets: 1 }] };
  h.getElement('#week').value = '1';
  h.values.set('lifttracker_hevy_setup_v2', JSON.stringify({ activeAccount:'acct', profiles:{acct:{
    accountId:'acct', exerciseMap:{11:'bench',12:'row'},dayRoutines:{1:'a'},dayOccurrences:{1:{0:0,1:1}},routineSnapshots:{}
  }}}));
  vm.runInContext(`hevyRuntimeRoutines = {a:{id:'a',title:'Upper 1',exercises:[
    {exercise_template_id:'bench',sets:[{type:'normal',weight_kg:30,reps:8}]},
    {exercise_template_id:'row',notes:'LiftTracker target RPE: 8 (week 1)',sets:[{type:'normal',weight_kg:80,reps:5}]}
  ]}};hevyRenderPreview=()=>{};`, h.ctx);
  const preview = await vm.runInContext('hevyReviewAllRoutines(false)', h.ctx);
  assert.deepEqual(Array.from(preview.rows[0].targets, target => target.changed), [true, false]);
  assert.deepEqual(Array.from(preview.rows[0].targets, target => target.targetRpe), [8, 8]);
});

test('repeated confirmation cannot start two all-days writes', async () => {
  const h = context();
  h.values.set('lifttracker_hevy_setup_v2', JSON.stringify({ activeAccount:'acct', profiles:{acct:{
    accountId:'acct', exerciseMap:{},dayRoutines:{},dayOccurrences:{}
  }}}));
  let applyCount = 0, finish;
  h.ctx.hevyApplyPreview = () => { applyCount++; return new Promise(resolve => { finish = resolve; }); };
  const first = vm.runInContext('hevyConfirmInitialSync()', h.ctx);
  await vm.runInContext('hevyConfirmInitialSync()', h.ctx);
  assert.equal(applyCount, 1);
  assert.equal(h.getElement('#hevyEnableSync').disabled, true);
  finish({ count:2 });
  await first;
  assert.equal(h.getElement('#hevyEnableSync').disabled, false);
});

test("suggested exercise is preselected but remains unconfirmed until saved by the user", () => {
  const h = context();
  const container = h.getElement("#hevyExerciseMappings");
  container.children = [];
  container.replaceChildren = function (...children) { this.children = children; };
  container.appendChild = function (child) { this.children.push(child); };
  h.ctx.document.createElement = tag => ({
    tag, children: [], dataset: {}, className: "", textContent: "",
    appendChild(child) { this.children.push(child); },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
  });
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({
    activeAccount: "acct",
    profiles: { acct: { accountId: "acct", exerciseMap: {}, dayRoutines: {}, dayOccurrences: {} } },
  }));
  vm.runInContext('hevyRuntimeTemplates = [{id:"bench",title:"Bench Press (Barbell)"},{id:"confirmed",title:"Smith Machine Bench Press"}]', h.ctx);
  vm.runInContext("renderHevyExerciseMappings()", h.ctx);
  const row = container.children[0];
  const hint = row.children.find(child => child.tag === "div");
  const select = row.children.find(child => child.tag === "select");
  assert.equal(select.value, "bench");
  assert.match(hint.textContent, /Closest name match selected/);
  const profile = JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct;
  assert.deepEqual(profile.exerciseMap, {});
  assert.ok(vm.runInContext("hevyValidateSetup(hevyMeta())", h.ctx).some(error => error.includes("Map Bench Press")));

  profile.exerciseMap["11"] = "confirmed";
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({
    activeAccount: "acct", profiles: { acct: profile },
  }));
  vm.runInContext("renderHevyExerciseMappings()", h.ctx);
  const savedRow = container.children[0];
  const savedHint = savedRow.children.find(child => child.tag === "div");
  const savedSelect = savedRow.children.find(child => child.tag === "select");
  assert.equal(savedSelect.value, "confirmed");
  assert.match(savedHint.textContent, /Saved match/);
});

test("routine merge changes only the mapped exercise's normal sets and preserves special fields", () => {
  const h = context();
  const result = vm.runInContext(`(() => {
    const plan = { routine: { title: "Day", notes: "routine note", exercises: [
      { exercise_template_id: "bench", superset_id: "A", rest_seconds: 90, notes: "keep", sets: [
        { type: "warmup", weight_kg: 20, reps: 5, custom_metric: {x: 1} },
        { type: "normal", weight_kg: 50, reps: 5, custom_metric: {x: 2} },
        { type: "normal", weight_kg: 40, reps: 13, custom_metric: {x: 3} },
        { type: "normal", weight_kg: 30, reps: 15, custom_metric: {x: 4} },
        { type: "normal", weight_kg: 25, reps: 12, custom_metric: {x: 5} },
        { type: "drop", weight_kg: 15, reps: 20, custom_metric: {x: 6} },
      ]}, { exercise_template_id: "other", sets: [{type:"normal", weight_kg:10, reps:10}] }
    ]}, assignments: { 0: { desired: [
      { weight_kg: 80, reps: 5 }, { weight_kg: 60, reps: 5 },
      { weight_kg: 60, reps: 5 }, { weight_kg: 60, reps: 5 }
    ]} } };
    return hevyMergeRoutine(plan);
  })()`, h.ctx);
  const exercise = result.exercises[0];
  assert.deepEqual(Array.from(exercise.sets, s => [s.type, s.weight_kg, s.reps]), [
    ["warmup", 20, 5], ["normal", 80, 5], ["normal", 60, 5],
    ["normal", 60, 5], ["normal", 60, 5], ["drop", 15, 20],
  ]);
  assert.equal(JSON.stringify(exercise.sets[0].custom_metric), '{"x":1}');
  assert.equal(JSON.stringify(exercise.sets[1].custom_metric), '{"x":2}');
  assert.equal(exercise.superset_id, "A");
  assert.equal(result.exercises[1].sets[0].weight_kg, 10);
  assert.equal(result.notes, "routine note");
});

test("routine exercise notes show each day's target RPE without duplicating or replacing user notes", () => {
  const h = context({ getRPEForExercise: (_week, dayId) => dayId === 1 ? 7.5 : 8.5 });
  vm.runInContext(`hevyRuntimeRoutines = {
    a: {id:"a",title:"Upper 1",exercises:[{exercise_template_id:"bench",notes:"Keep my cue\\nElbows under bar",sets:[]}]},
    b: {id:"b",title:"Upper 2",exercises:[{exercise_template_id:"bench",notes:"Pause on chest",sets:[]}]}
  }`, h.ctx);
  const profile = {
    exerciseMap: { 11: "bench" }, dayRoutines: { 1: "a", 2: "b" },
    dayOccurrences: { 1: { 0: 0 }, 2: { 0: 0 } },
  };
  const notes = (dayId, week) => vm.runInContext(
    `hevyMergeRoutine(hevyPlanForDay(state.days.find(d => d.id === ${dayId}), ${week}, ${JSON.stringify(profile)})).exercises[0].notes`,
    h.ctx,
  );

  const upper1 = notes(1, 2);
  const upper2 = notes(2, 2);
  assert.equal(upper1, "Keep my cue\nElbows under bar\nLiftTracker target RPE: 7.5 (week 2)");
  assert.equal(upper2, "Pause on chest\nLiftTracker target RPE: 8.5 (week 2)");
  assert.equal(notes(1, 2), upper1, "rebuilding the same plan is idempotent");
  assert.equal(notes(1, 3), "Keep my cue\nElbows under bar\nLiftTracker target RPE: 7.5 (week 3)", "a new week replaces the managed line");
  assert.equal(vm.runInContext('hevyWithTargetRpeNote("Personal note\\nLiftTracker target RPE: 6 (week 1)", 2, 8)', h.ctx),
    "Personal note\nLiftTracker target RPE: 8 (week 2)");
});

test("setup validation gates all writes until every active exercise, day, and occurrence is mapped", () => {
  const h = context();
  const profile = {
    accountId: "acct", exerciseMap: {}, dayRoutines: {}, dayOccurrences: {},
  };
  vm.runInContext(`hevyRuntimeRoutines = {
    a: {id:"a", title:"Upper A", exercises:[{exercise_template_id:"bench"}]},
    b: {id:"b", title:"Upper B", exercises:[{exercise_template_id:"bench"}]}
  }`, h.ctx);
  h.ctx.profileUnderTest = profile;
  let errors = vm.runInContext("hevyValidateSetup(profileUnderTest)", h.ctx);
  assert.ok(errors.some(error => error.includes("Map Bench Press")));
  assert.ok(errors.some(error => error.includes("Map Upper 1")));
  profile.exerciseMap[11] = "bench";
  profile.dayRoutines = { 1: "a", 2: "b" };
  profile.dayOccurrences = { 1: { 0: 0 }, 2: { 0: 0 } };
  errors = vm.runInContext("hevyValidateSetup(profileUnderTest)", h.ctx);
  assert.deepEqual(Array.from(errors), []);
  profile.dayRoutines[2] = "a";
  errors = vm.runInContext("hevyValidateSetup(profileUnderTest)", h.ctx);
  assert.ok(errors.some(error => error.includes("assigned to multiple days")));
});

test("Android requests use the session key in native HTTP and never call companion fetch", async () => {
  const calls = [];
  const h = context({
    window: { Capacitor: {
      getPlatform: () => "android",
      isPluginAvailable: name => name === "CapacitorHttp",
      Plugins: { CapacitorHttp: { request: async request => { calls.push(request); return { status: 200, data: { user: { id: "acct" } } }; } } },
    } },
    fetch: async () => { throw new Error("companion should not be used on Android"); },
  });
  vm.runInContext('hevyRuntimeKey = "session-secret"', h.ctx);
  const data = await vm.runInContext('hevyRequest("/api/hevy/user/info")', h.ctx);
  assert.equal(data.user.id, "acct");
  assert.equal(calls[0].url, "https://api.hevyapp.com/v1/user/info");
  assert.equal(calls[0].headers["api-key"], "session-secret");
  assert.equal(h.values.size, 0);
});

test("recent workout import maps only recent eligible sets and retains source IDs for reconciliation", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  const h = context({ state: { unit: "lb" } });
  vm.runInContext(fs.readFileSync("js/calculations.js", "utf8"), h.ctx);
  const profile = {
    accountId: "acct/1", exerciseMap: { 11: "bench" }, dayRoutines: { 1: "routine-a" },
    templateNames: { bench: "Barbell Bench Press" },
  };
  const workouts = [
    { id: "workout-1", title: "Recent", start_time: "2026-10-20T12:00:00Z", routine_id: "routine-a", exercises: [
      { exercise_template_id: "bench", sets: [
        { type: "warmup", weight_kg: 20, reps: 5, rpe: 5 },
        { type: "normal", weight_kg: 100, reps: 3, rpe: 8 },
        { type: "normal", weight_kg: 90, reps: 5 },
      ] },
      { exercise_template_id: "unmapped", sets: [{ weight_kg: 200, reps: 1 }] },
    ] },
    { id: "old", title: "Outside window", start_time: "2026-10-19T11:59:59Z", exercises: [
      { exercise_template_id: "bench", sets: [{ weight_kg: 200, reps: 1 }] },
    ] },
    { id: "future", start_time: "2026-10-28T12:00:00Z", exercises: [
      { exercise_template_id: "bench", sets: [{ weight_kg: 200, reps: 1 }] },
    ] },
  ];
  h.ctx.workoutsUnderTest = workouts;
  h.ctx.profileUnderTest = profile;
  h.ctx.nowUnderTest = now;
  const imported = vm.runInContext("hevyBuildImportedLog(workoutsUnderTest, profileUnderTest, nowUnderTest, 1)", h.ctx);
  assert.equal(imported.workoutCount, 1);
  assert.equal(imported.entries.length, 2);
  assert.equal(imported.entries[0].weight.toFixed(2), (100 * 2.2046226218).toFixed(2));
  assert.equal(imported.entries[0].rpe, 8);
  assert.equal(imported.entries[0].targetRpe, null);
  assert.equal(imported.entries[0].day, 1);
  assert.equal(imported.entries[1].rpe, 10, "missing Hevy RPE uses the documented RPE 10 fallback");
  assert.match(imported.entries[0].hevySourceKey, /^hevy:acct%2F1:workout-1:bench:0:1$/);
  assert.ok(imported.best.bench);
});

test('history matches ad hoc and unrelated routines without changing outgoing mappings', () => {
  const h = context({ calculateE1RM: (weight, reps) => weight * (1 + reps / 30) });
  h.ctx.state.exercises.push({ id: 12, name: 'Back Squat', cat: 'QUADS', tm: 100 });
  h.ctx.profileUnderTest = { accountId: 'acct', exerciseMap: { 11: 'saved-bench' }, dayRoutines: {} };
  h.ctx.workoutsUnderTest = [
    { id: 'ad-hoc', start_time: new Date().toISOString(), exercises: [
      { exercise_template_id: 'new-squat', title: 'Back Squat', sets: [{ weight_kg: 80, reps: 5 }] },
      { exercise_template_id: 'unknown', title: 'Unknown Movement', sets: [{ weight_kg: 20, reps: 8 }] },
    ] },
    { id: 'other-routine', routine_id: 'not-mapped', start_time: new Date().toISOString(), exercises: [
      { exercise_template_id: 'saved-bench', title: 'Renamed in Hevy', sets: [{ weight_kg: 60, reps: 5 }] },
    ] },
  ];
  const result = vm.runInContext('hevyBuildImportedLog(workoutsUnderTest, profileUnderTest)', h.ctx);
  assert.deepEqual(Array.from(result.entries, entry => entry.exId), [12, 11]);
  assert.ok(result.entries.every(entry => entry.day === null));
  assert.deepEqual(h.ctx.profileUnderTest.exerciseMap, { 11: 'saved-bench' });
  h.ctx.state.exercises.push({ id: 13, name: 'Back Squat', cat: 'QUADS', tm: 50 });
  const ambiguous = vm.runInContext('hevyBuildImportedLog(workoutsUnderTest, profileUnderTest)', h.ctx);
  assert.equal(ambiguous.entries.length, 1, 'duplicate local names must not be guessed');
});

test('Today imports history with incomplete mappings and no mapped routines', async () => {
  const h = context({ calculateE1RM: weight => weight, renderToday() {}, renderHistory() {} });
  h.values.set('lifttracker_hevy_setup_v2', JSON.stringify({ activeAccount: 'acct', profiles: {
    acct: { accountId: 'acct', exerciseMap: {}, dayRoutines: {}, dayOccurrences: {} },
  } }));
  vm.runInContext('hevyRuntimeAccount = "acct"', h.ctx);
  h.ctx.hevyFetchPages = async () => [{ id: 'free-workout', start_time: new Date(Date.now() - 1000).toISOString(), exercises: [
    { exercise_template_id: 'bench', title: 'Bench Press', sets: [{ weight_kg: 60, reps: 5 }] },
  ] }];
  await vm.runInContext('hevyTodayImport()', h.ctx);
  assert.equal(h.ctx.state.log.length, 1);
  assert.equal(h.ctx.state.log[0].exId, 11);
  assert.equal(h.ctx.state.log[0].day, null);
});

test("reimport replaces edits and deletions for the covered account/date range without touching manual logs", () => {
  const h = context({ state: { log: [
    { exId: 11, date: "2026-10-20T12:00:00Z", weight: 90, reps: 5, rpe: 9 },
    { exId: 11, date: "2026-10-20T12:00:00Z", weight: 80, reps: 5, rpe: 10, hevySourceKey: "hevy:acct:workout-1:bench:0:0" },
    { exId: 11, date: "2026-08-01T12:00:00Z", weight: 70, reps: 5, rpe: 9, hevySourceKey: "hevy:acct:old:bench:0:0" },
    { exId: 11, date: "2026-10-20T12:00:00Z", weight: 60, reps: 5, rpe: 8, hevySourceKey: "hevy:other:workout:bench:0:0" },
  ] } });
  const next = [
    { exId: 11, date: "2026-10-20T12:00:00Z", weight: 100, reps: 5, rpe: 8, hevySourceKey: "hevy:acct:workout-1:bench:0:0" },
  ];
  h.ctx.nextImported = next;
  vm.runInContext('hevyReplaceImportedLog(nextImported, "acct", "2026-10-01T00:00:00Z")', h.ctx);
  const rows = Array.from(h.ctx.state.log, row => [row.weight, row.hevySourceKey || "manual"])
    .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  assert.deepEqual(rows, [
    [100, "hevy:acct:workout-1:bench:0:0"],
    [70, "hevy:acct:old:bench:0:0"],
    [90, "manual"],
    [60, "hevy:other:workout:bench:0:0"],
  ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))));
  vm.runInContext('hevyReplaceImportedLog(nextImported, "acct", "2026-10-01T00:00:00Z")', h.ctx);
  assert.equal(h.ctx.state.log.filter(row => row.hevySourceKey === "hevy:acct:workout-1:bench:0:0").length, 1);
});

test("imported Hevy sets progress TMs through the same Close Week log rule as manual sets", () => {
  const h = context({
    state: {
      exercises: [{ id: 11, cat: "CHEST", tm: 85 }], settings: {
        upUpperStrong: 1.5, upUpperSmall: 0.5, downUpper: 2.5,
        upLowerStrong: 1, upLowerSmall: 1, downLower: 2.5,
      },
      log: [],
    },
    isLowerBody: () => false,
  });
  vm.runInContext(fs.readFileSync("js/calculations.js", "utf8"), h.ctx);
  const date = new Date().toISOString();
  const logged = { exId: 11, date, weight: 100, reps: 3, rpe: 8, e1rm: vm.runInContext("calculateE1RM(100, 3, 8)", h.ctx), targetRpe: null };
  h.ctx.manualLog = [logged];
  h.ctx.state.log = [logged];
  vm.runInContext("progressTrainingMax(state.exercises[0])", h.ctx);
  const manualResult = h.ctx.state.exercises[0].tm;
  h.ctx.state.exercises[0].tm = 85;
  h.ctx.state.log = [{ ...logged, hevySourceKey: "hevy:acct:workout:bench:0:0" }];
  vm.runInContext("progressTrainingMax(state.exercises[0])", h.ctx);
  assert.equal(h.ctx.state.exercises[0].tm, manualResult);
  assert.ok(manualResult > 85);
  vm.runInContext("progressTrainingMax(state.exercises[0])", h.ctx);
  assert.equal(h.ctx.state.exercises[0].tm, manualResult, "repeating Close Week with the same imported sets is idempotent");
});

test("declining the Close Week confirmation leaves TMs unchanged", () => {
  const h = context({
    state: { exercises: [{ id: 11, cat: "CHEST", tm: 85 }], log: [] },
    confirm: () => false,
    persist() {}, saveLastSession() {}, alert() {}, renderExercises() {}, renderToday() {},
  });
  vm.runInContext(fs.readFileSync("js/data-io.js", "utf8"), h.ctx);
  assert.equal(vm.runInContext('closeWeek("Import recent Hevy sets?")', h.ctx), false);
  assert.equal(h.ctx.state.exercises[0].tm, 85);
});

test("sync imports performance before planning and sends local sets despite changed Hevy targets", async () => {
  const requests = [];
  let workoutWeight = 30;
  const remote = {
    a: { id:'a', title:'Upper 1', notes:'Fresh routine note', exercises:[{ exercise_template_id:'bench', notes:'Fresh cue', sets:[{ type:'warmup', weight_kg:5, reps:8 }, { type:'normal', weight_kg:1, reps:12 }] }] },
    b: { id:'b', title:'Upper 2', exercises:[{ exercise_template_id:'bench', sets:[{ type:'normal', weight_kg:999, reps:50 }] }] },
  };
  const h = context({
    state: {
      days: [{ id: 1, name: "Upper 1" }, { id: 2, name: "Upper 2" }],
      templates: { 1: [{ exId: 11, sets: 2 }], 2: [{ exId: 11, sets: 1 }] },
      exercises: [{ id: 11, name: "Bench Press", cat: "CHEST", tm: 100 }],
      unit: "lb", settings: { minJump: 2.5 }, log: [],
    },
    persist() {}, calculateE1RM: (weight, reps) => weight * (1 + reps / 30),
    prescribeLoad: (tm, reps) => Math.round(tm * (reps === 13 ? 0.6 : 0.8)),
    fetch: async (url, options = {}) => {
      requests.push({ url, method: options.method || "GET" });
      if (url.includes("/workouts?")) return { ok: true, status: 200, json: async () => ({ workouts: [{
        id: "workout-1", title: "Recent", start_time: new Date().toISOString(), routine_id: "a",
        exercises: [{ exercise_template_id: "bench", sets: [{ type: "normal", weight_kg: workoutWeight, reps: 5 }] }],
      }] }) };
      const id = url.split('/').at(-1);
      if (remote[id]) {
        if (options.method === 'PUT') remote[id] = JSON.parse(options.body).routine;
        return { ok:true, status:200, json:async () => ({ routine:remote[id] }) };
      }
      throw new Error("Unexpected request " + url);
    },
    hevyRenderCurrentState() {}, renderToday() {}, renderHistory() {},
  });
  const profile = {
    accountId: "acct", exerciseMap: { 11: "bench" }, dayRoutines: { 1: "a", 2: "b" },
    dayOccurrences: { 1: { 0: 0 }, 2: { 0: 0 } }, enabled: false, routineTargets: {},
    routineSnapshots: { a:{ title:'Stale local snapshot' } }, syncStatus:'failed', syncError:'Old conflict',
  };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({ activeAccount: "acct", profiles: { acct: profile } }));
  vm.runInContext('hevyRuntimeAccount = "acct"', h.ctx);
  h.getElement("#hevyLookbackWeeks").value = "6";
  await vm.runInContext("hevySyncAll()", h.ctx);
  let saved = JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct;
  assert.equal(saved.syncStatus, 'success');
  assert.equal(saved.routineTargets, undefined, 'old inbound routine targets are removed');
  assert.equal(h.ctx.state.exercises[0].tm, 30 * 2.2046226218 * (1 + 5 / 30));
  const normals = remote.a.exercises[0].sets.filter(s => s.type === 'normal');
  assert.deepEqual(normals.map(s => s.reps), [5, 5], 'set count and reps come from the app template');
  assert.equal(normals[0].weight_kg, Math.round(h.ctx.state.exercises[0].tm * 0.8) / 2.2046226218);
  assert.match(remote.a.exercises[0].notes, /Fresh cue/);
  assert.equal(remote.a.exercises[0].sets[0].type, 'warmup');
  assert.match(requests[0].url, /workouts/, 'history is read before any routine update');
  assert.equal(h.ctx.state.log.length, 1);
  workoutWeight = 32;
  await vm.runInContext("hevySyncAll()", h.ctx);
  assert.equal(h.ctx.state.log.length, 1, "reimport replaces the same workout set rather than duplicating it");
  assert.equal(h.ctx.state.log[0].weight, 32 * 2.2046226218, "edited workout PR data refreshes the existing imported log");
  assert.equal(requests.filter(r => r.method === 'PUT').length, 4);
  const count = requests.length;
  await vm.runInContext('hevySyncAll()', h.ctx);
  assert.ok(requests.slice(count).every(r => r.method === 'GET'), 'unchanged sync sends no duplicate updates');
});

for (const issue of ['unmapped', 'missing', 'ambiguous', 'duplicate', 'deleted']) {
  test(`sync updates matched exercises when another exercise is ${issue}`, async () => {
    const h = context({ renderToday() {}, renderHistory() {} });
    const remote = {
      a: { id: 'a', title: 'Upper 1', notes: 'Routine cue', exercises: [
        { exercise_template_id: 'bench', notes: 'Bench cue', sets: [{ type: 'normal', weight_kg: 20, reps: 8 }] },
        { exercise_template_id: 'other', notes: 'Leave alone', sets: [{ type: 'normal', weight_kg: 15, reps: 12 }] },
      ] },
      b: { id: 'b', title: 'Upper 2', exercises: [
        { exercise_template_id: 'bench', sets: [{ type: 'normal', weight_kg: 20, reps: 8 }] },
      ] },
    };
    if (issue === 'ambiguous') remote.a.exercises.push({ exercise_template_id: 'other', sets: [] });
    h.ctx.state.exercises.push({ id: 12, name: 'Other lift', cat: 'BACK', tm: 50 });
    h.ctx.state.templates[1].push({ exId: issue === 'deleted' ? 99 : 12, sets: 2 });
    const profile = {
      accountId: 'acct', exerciseMap: { 11: 'bench', ...(issue === 'unmapped' ? {} : { 12: issue === 'duplicate' ? 'bench' : issue === 'missing' ? 'absent' : 'other' }) },
      dayRoutines: { 1: 'a', 2: 'b' }, dayOccurrences: { 1: { 0: 0 }, 2: { 0: 0 } },
    };
    const untouched = remote.a.exercises.slice(1).map(exercise => ({ ...exercise, superset_id: null }));
    const writes = [];
    h.ctx.hevyFetchRoutineFresh = async id => JSON.parse(JSON.stringify(remote[id]));
    h.ctx.hevyRequest = async (url, options) => {
      const id = url.split('/').at(-1);
      writes.push(id);
      remote[id] = JSON.parse(options.body).routine;
      return {};
    };
    h.ctx.hevyImportHistoryForSync = async () => {};
    h.values.set('lifttracker_hevy_setup_v2', JSON.stringify({ activeAccount: 'acct', profiles: { acct: profile } }));
    vm.runInContext('hevyRuntimeAccount = "acct"', h.ctx);
    await vm.runInContext('hevySyncAll()', h.ctx);
    assert.deepEqual(writes, ['a', 'b']);
    assert.equal(remote.a.exercises[0].sets[0].weight_kg, 80);
    assert.equal(remote.a.exercises[0].sets.length, 4);
    assert.deepEqual(remote.a.exercises.slice(1), untouched);
    const saved = JSON.parse(h.values.get('lifttracker_hevy_setup_v2')).profiles.acct;
    assert.equal(saved.syncStatus, 'success');
    assert.equal(saved.syncError, null);
    assert.equal(h.getElement('#hevyStatus').className, 'tiny');
    assert.equal(h.getElement('#hevyCurrentState').className, 'tiny');
    assert.match(saved.syncNotice, /Skipped unmatched exercises/);
    assert.deepEqual(saved.dayOccurrences[1], { 0: 0 });
    writes.length = 0;
    await vm.runInContext('hevySyncAll()', h.ctx);
    assert.deepEqual(writes, [], 'unchanged partial sync sends no redundant writes');
  });
}

test('a day with no matched exercises sends no write and other days still sync', async () => {
  const h = context();
  const writes = [];
  h.ctx.profile = { accountId: 'acct', exerciseMap: { 11: 'bench' }, dayRoutines: { 1: 'a', 2: 'b' }, dayOccurrences: {} };
  h.ctx.hevyFetchRoutineFresh = async id => ({ id, title: id, exercises: [
    { exercise_template_id: id === 'a' ? 'other' : 'bench', sets: [] },
  ] });
  h.ctx.hevyRequest = async url => { writes.push(url.split('/').at(-1)); return {}; };
  const outcomes = await vm.runInContext('hevySyncPrescriptions(profile)', h.ctx);
  assert.deepEqual(writes, ['b']);
  assert.match(outcomes[0].skipped, /Match Bench Press/);
  assert.equal(outcomes[1].error, undefined);
});

test("a history read failure prevents every routine write and leaves strength references unchanged", async () => {
  const requests = [];
  const h = context({
    state: {
      days: [{ id: 1, name: "Upper 1" }, { id: 2, name: "Upper 2" }],
      templates: { 1: [{ exId: 11, sets: 2 }], 2: [{ exId: 11, sets: 1 }] },
      exercises: [{ id: 11, name: "Bench Press", cat: "CHEST", tm: 100 }],
      unit: "kg", settings: { minJump: 2.5 }, log: [],
    },
    fetch: async url => {
      requests.push(url);
      if (url.includes("/routines/a")) return { ok: true, status: 200, json: async () => ({ routine: {
        id: "a", exercises: [{ exercise_template_id: "bench", sets: [{ weight_kg: 40, reps: 5 }] }],
      } }) };
      if (url.includes("/routines/b")) return { ok: false, status: 503, json: async () => ({ error: "offline" }) };
      if (url.includes("/workouts?")) return { ok: false, status: 503, json: async () => ({ error: "offline" }) };
      throw new Error("Unexpected request " + url);
    },
    persist() {}, hevyRenderCurrentState() {}, renderToday() {}, renderHistory() {},
  });
  const prior = [{ weight: 30, reps: 8 }];
  const profile = {
    accountId: "acct", exerciseMap: { 11: "bench" }, dayRoutines: { 1: "a", 2: "b" },
    dayOccurrences: { 1: { 0: 0 }, 2: { 0: 0 } }, enabled: true,
    routineTargets: { 1: { 0: [{ weight: 35, reps: 5 }] }, 2: { 0: prior } },
  };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({ activeAccount: "acct", profiles: { acct: profile } }));
  vm.runInContext('hevyRuntimeAccount = "acct"', h.ctx);
  h.getElement("#hevyLookbackWeeks").value = "6";
  await vm.runInContext("hevySyncAll()", h.ctx);
  const saved = JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct;
  assert.deepEqual(saved.routineTargets["1"]["0"], [{ weight: 35, reps: 5 }]);
  assert.deepEqual(saved.routineTargets["2"]["0"], prior);
  assert.equal(saved.syncStatus, "failed");
  assert.equal(h.ctx.state.exercises[0].tm, 100);
  assert.ok(requests.every(url => url.includes('/workouts?')));
});

test('Hevy strength references track weekly changes and ignore routine targets, manual PRs and old sets', () => {
  const now = Date.now();
  const entry = (days, e1rm, key = 'hevy:acct:workout:bench:0:0') => ({ exId:11, date:new Date(now - days * 86400000).toISOString(), e1rm, hevySourceKey:key });
  const h = context({ persist() {}, state:{
    days:[{id:1,name:'Upper'}], templates:{1:[{exId:11}]},
    exercises:[{id:11,name:'Bench',tm:999}],
    log:[entry(1,120), entry(8,110), entry(20,115), entry(43,300), entry(1,900,''), entry(1,500,'hevy:other:w')],
  } });
  h.ctx.profileUnderTest = { accountId:'acct', importedRangeStart:new Date(now - 42 * 86400000).toISOString(), routineTargets:{1:{0:[{weight:999,reps:1}]}} };
  h.ctx.nowUnderTest = now;
  vm.runInContext('hevyUpdatePerformanceReferences(profileUnderTest, nowUnderTest)', h.ctx);
  assert.equal(h.ctx.state.exercises[0].tm, 120);
  assert.ok(Math.abs(h.ctx.profileUnderTest.performance[11].changePercent - 9.090909) < 0.00001);
  h.ctx.state.log[0].e1rm = 100;
  vm.runInContext('hevyUpdatePerformanceReferences(profileUnderTest, nowUnderTest)', h.ctx);
  assert.equal(h.ctx.state.exercises[0].tm, 115, 'edited or declining performance can lower the rolling reference');
  assert.ok(h.ctx.profileUnderTest.performance[11].changePercent < 0);
  h.ctx.state.log = [];
  vm.runInContext('hevyUpdatePerformanceReferences(profileUnderTest, nowUnderTest)', h.ctx);
  assert.equal(h.ctx.state.exercises[0].tm, 115, 'no measurements keep the last reference');
});

test("Today sync runs without the legacy review approval", async () => {
  let refreshes = 0;
  const h = context();
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({
    activeAccount: "acct", profiles: { acct: { accountId: "acct", exerciseMap: {}, dayRoutines: {}, dayOccurrences: {}, enabled: false } },
  }));
  vm.runInContext('hevyRuntimeAccount = "acct"', h.ctx);
  h.ctx.hevySyncAll = async () => { refreshes++; };
  h.getElement("#hevyWizard").hidden = true;
  vm.runInContext("initHevy()", h.ctx);
  await h.getElement("#hevyTodaySync").onclick();
  assert.equal(refreshes, 1);
  assert.equal(h.getElement("#hevyTodaySync").disabled, false);
  assert.equal(h.getElement("#hevyTodaySync").textContent, 'Sync all days with Hevy');
});

test('history refresh preserves imported sets outside the requested lookback window', async () => {
  const date = new Date(Date.now() - 7 * 7 * 86400000).toISOString();
  const old = { exId:11, date, weight:90, reps:5, rpe:8, e1rm:120, hevySourceKey:'hevy:acct:old:bench:0:0' };
  const h = context({ persist() {}, state:{ unit:'kg', log:[old] },
    fetch:async () => ({ ok:true, status:200, json:async () => ({ workouts:[] }) }) });
  const profile = { accountId:'acct', exerciseMap:{11:'bench'}, dayRoutines:{},
    importedRangeStart:new Date(Date.now() - 8 * 7 * 86400000).toISOString() };
  h.values.set('lifttracker_hevy_setup_v2',JSON.stringify({activeAccount:'acct',profiles:{acct:profile}}));
  h.getElement('#hevyLookbackWeeks').value = '6';
  h.ctx.profileUnderTest = profile;
  await vm.runInContext('hevyImportHistoryForSync(profileUnderTest)',h.ctx);
  assert.equal(h.ctx.state.log.length,1);
  assert.equal(h.ctx.state.log[0].hevySourceKey,old.hevySourceKey);
  assert.equal(JSON.parse(h.values.get('lifttracker_hevy_setup_v2')).profiles.acct.importedSummary.setCount,0);
});

test("failed initial sync confirmation persists its failure state and timestamp", async () => {
  const h = context();
  const profile = { accountId: "acct", exerciseMap: {}, dayRoutines: {}, dayOccurrences: {}, enabled: true };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({ activeAccount: "acct", profiles: { acct: profile } }));
  await assert.rejects(vm.runInContext("hevyConfirmInitialSync()", h.ctx), /Map Bench Press/);
  const saved = JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct;
  assert.equal(saved.syncStatus, "failed");
  assert.ok(saved.lastSyncAttempt);
  vm.runInContext("hevyRenderCurrentState()", h.ctx);
  assert.match(h.getElement("#hevyCurrentState").textContent, /Last sync failed at/);
});

test("editing prescribed values after review requires a new preview", async () => {
  const h = context({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ routine: { id: "a", title: "A", exercises: [{ exercise_template_id: "bench", sets: [] }] } }) }) });
  h.ctx.prescribeLoad = (tm, reps) => reps === 13 ? 60 : tm * 0.8;
  const profile = { accountId: "acct", exerciseMap: { 11: "bench" }, dayRoutines: { 1: "a", 2: "b" }, dayOccurrences: { 1: { 0: 0 }, 2: { 0: 0 } }, routineSnapshots: {} };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({ activeAccount: "acct", profiles: { acct: profile } }));
  vm.runInContext('hevyRuntimeAccount = "acct"; hevyRuntimeRoutines = {a:{id:"a",title:"A",exercises:[{exercise_template_id:"bench"}]},b:{id:"b",title:"B",exercises:[{exercise_template_id:"bench"}]}}', h.ctx);
  h.getElement("#week").value = "1";
  await vm.runInContext("hevyReviewAllRoutines()", h.ctx);
  h.ctx.state.exercises[0].tm = 110;
  await assert.rejects(vm.runInContext("hevyApplyPreview(true)", h.ctx), /plan or mappings changed after preview/);
});

test("Android key entry validates directly, connects without companion storage, and forget clears session", async () => {
  const calls = [];
  let storedKey = "";
  const h = context({
    window: { Capacitor: {
      getPlatform: () => "android", isPluginAvailable: () => true,
      Plugins: { CapacitorHttp: { request: async request => {
        calls.push(request);
        if (request.url.endsWith("/user/info")) return { status: 200, data: { user: { id: "acct", name: "Test" } } };
        if (request.url.includes("/routines?")) return { status: 200, data: { routines: [] } };
        if (request.url.includes("/exercise_templates?")) return { status: 200, data: { exercise_templates: [] } };
        if (request.url.includes("/routine_folders?")) return { status: 200, data: { routine_folders: [] } };
        throw new Error("Unexpected request " + request.url);
      } }, HevySecureStore: {
        getApiKey: async () => ({ apiKey: storedKey, saved: Boolean(storedKey) }),
        saveApiKey: async ({ apiKey }) => { storedKey = apiKey; return { saved: true }; },
        deleteApiKey: async () => { storedKey = ""; return { deleted: true }; },
      } },
    } },
    fetch: async () => { throw new Error("No companion calls expected"); },
  });
  await vm.runInContext("initHevy()", h.ctx);
  h.getElement("#hevyApiKey").value = "private-key-value";
  await vm.runInContext("$('#hevySaveKey').onclick()", h.ctx);
  assert.equal(h.getElement("#hevyApiKey").value, "");
  assert.equal(storedKey, "private-key-value");
  assert.ok(calls.length >= 5);
  assert.ok(calls.every(call => call.headers["api-key"] === "private-key-value"));
  assert.equal([...h.values.values()].some(value => String(value).includes("private-key-value")), false);
  await vm.runInContext("$('#hevyForgetKey').onclick()", h.ctx);
  assert.equal(storedKey, "");
  assert.equal(vm.runInContext("hevyRuntimeKey", h.ctx), "");
});

test("saved Android key reconnects read-only and restores this account's mappings and status", async () => {
  const calls = [];
  const storedKey = "secure-device-key";
  const routines = [
    { id: "routine-a", title: "Upper 1", exercises: [{ exercise_template_id: "bench", notes: "cue", sets: [] }] },
    { id: "routine-b", title: "Upper 2", exercises: [{ exercise_template_id: "bench", notes: "pause", sets: [] }] },
  ];
  const h = context({
    window: { Capacitor: {
      getPlatform: () => "android", isPluginAvailable: () => true,
      Plugins: {
        HevySecureStore: { getApiKey: async () => ({ apiKey: storedKey, saved: true }) },
        CapacitorHttp: { request: async request => {
          calls.push(request);
          if (request.url.endsWith("/user/info")) return { status: 200, data: { user: { id: "acct", name: "Test" } } };
          if (request.url.includes("/routines?page=")) return { status: 200, data: { routines } };
          if (request.url.includes("/exercise_templates?page=")) return { status: 200, data: { exercise_templates: [{ id: "bench", title: "Bench Press" }] } };
          if (request.url.includes("/routine_folders?page=")) return { status: 200, data: { routine_folders: [] } };
          throw new Error("Unexpected request " + request.url);
        } },
      },
    } },
    fetch: async () => { throw new Error("Android should not use companion fetch"); },
  });
  const profile = {
    accountId: "acct", exerciseMap: { 11: "bench" },
    dayRoutines: { 1: "routine-a", 2: "routine-b" }, dayOccurrences: { 1: { 0: 0 }, 2: { 0: 0 } },
    routineSnapshots: {}, enabled: true, autoSync: true, lastSync: "2026-10-26T10:00:00.000Z", syncStatus: "success",
  };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({ activeAccount: "acct", profiles: { acct: profile } }));
  await vm.runInContext("initHevy()", h.ctx);

  assert.equal(vm.runInContext("hevyRuntimeKey", h.ctx), storedKey);
  assert.equal(vm.runInContext("hevyRuntimeAccount", h.ctx), "acct");
  assert.ok(calls.length > 0 && calls.every(call => call.headers["api-key"] === storedKey));
  assert.equal(calls.some(call => call.method === "PUT"), false, "startup reconnect must never sync");
  const restored = JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct;
  assert.deepEqual(restored.exerciseMap, { 11: "bench" });
  assert.deepEqual(restored.dayRoutines, { 1: "routine-a", 2: "routine-b" });
  assert.equal(restored.autoSync, false);
  assert.match(h.getElement("#hevyKeyState").textContent, /saved securely/);
  assert.match(h.getElement("#hevyCurrentState").textContent, /1\/1 exercises, 2\/2 days/);
  assert.match(h.getElement("#hevyCurrentState").textContent, /Connected and ready to sync Hevy performance/);
  assert.match(h.getElement("#hevyCurrentState").textContent, /Last successful sync/);
  assert.equal([...h.values.values()].some(value => String(value).includes(storedKey)), false);
});

test("standard JSON backup exports only account-bound Hevy mappings and never the key or routine snapshots", () => {
  const h = context();
  const profile = {
    accountId: "acct", exerciseMap: { 11: "bench-template" }, dayRoutines: { 1: "routine-a", 2: "routine-b" },
    dayOccurrences: { 1: { 0: 2 }, 2: { 0: 1 } }, enabled: true,
    apiKey: "must-not-export", routineSnapshots: { a: { notes: "private snapshot" } },
    imports: { private: "cached workout" },
  };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify({ activeAccount: "acct", profiles: { acct: profile } }));
  vm.runInContext('hevyRuntimeKey = "runtime-api-key-sentinel"', h.ctx);
  vm.runInContext(fs.readFileSync("js/data-io.js", "utf8"), h.ctx);
  const payload = JSON.parse(JSON.stringify(vm.runInContext("buildExportPayload()", h.ctx)));
  assert.equal(payload.hevyMappings.version, 1);
  assert.deepEqual(payload.hevyMappings.profiles, [{
    accountId: "acct", exerciseMap: { 11: "bench-template" },
    dayRoutines: { 1: "routine-a", 2: "routine-b" }, dayOccurrences: { 1: { 0: 2 }, 2: { 0: 1 } },
  }]);
  assert.equal(JSON.stringify(payload).includes("must-not-export"), false);
  assert.equal(JSON.stringify(payload).includes("private snapshot"), false);
  assert.equal(JSON.stringify(payload).includes("cached workout"), false);
  assert.equal(JSON.stringify(payload).includes("apiKey"), false);
  assert.equal(JSON.stringify(payload).includes("runtime-api-key-sentinel"), false);
});

test("normal JSON import round-trips mappings but resets sync approval and routine snapshots", async () => {
  const h = context({ DEFAULT_STATE: {
    rpeSchedule: { defaults: {}, overrides: {} }, repProgression: { defaults: {}, overrides: {} }, exerciseRepRanges: {},
  } });
  const oldStore = { activeAccount: "acct", profiles: { acct: {
    accountId: "acct", exerciseMap: { 11: "old" }, dayRoutines: { 1: "old-routine" },
    dayOccurrences: { 1: { 0: 0 } }, enabled: true, routineSnapshots: { stale: {} }, lastSync: "yesterday",
  } } };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify(oldStore));
  vm.runInContext('hevyRuntimeKey = "secure-device-key-sentinel"', h.ctx);
  vm.runInContext(fs.readFileSync("js/data-io.js", "utf8"), h.ctx);
  h.ctx.persist = () => {};
  h.ctx.renderSettings = h.ctx.renderExercises = h.ctx.renderTemplates = h.ctx.updateDayDropdown = () => {};
  h.ctx.renderToday = h.ctx.renderHistory = h.ctx.renderProgression = () => {};
  h.ctx.alert = message => { h.ctx.lastAlert = message; };
  h.ctx.fileImportEvent = { target: { files: [{ text: async () => JSON.stringify({
    unit: "kg", exercises: [{ id: 11, name: "Bench Press", tm: 100 }], days: [{ id: 1, name: "Upper 1" }, { id: 2, name: "Upper 2" }],
    templates: { 1: [{ exId: 11, sets: 3 }], 2: [{ exId: 11, sets: 2 }] }, log: [],
    hevyMappings: { version: 1, profiles: [{ accountId: "acct", exerciseMap: { 11: "bench-template" },
      dayRoutines: { 1: "routine-a", 2: "routine-b" }, dayOccurrences: { 1: { 0: 2 }, 2: { 0: 1 } }, apiKey: "must-be-ignored" }] },
  }) }], value: "selected" } };
  await vm.runInContext("importData(fileImportEvent)", h.ctx);
  const imported = JSON.parse(h.values.get("lifttracker_hevy_setup_v2"));
  assert.equal(imported.profiles.acct.exerciseMap[11], "bench-template");
  assert.deepEqual(imported.profiles.acct.dayRoutines, { 1: "routine-a", 2: "routine-b" });
  assert.deepEqual(imported.profiles.acct.dayOccurrences, { 1: { 0: 2 }, 2: { 0: 1 } });
  assert.deepEqual(imported.profiles.acct.routineSnapshots, {});
  assert.equal(imported.profiles.acct.enabled, false);
  assert.equal(imported.profiles.acct.lastSync, null);
  assert.equal(JSON.stringify(imported).includes("must-be-ignored"), false);
  assert.equal(vm.runInContext("hevyRuntimeKey", h.ctx), "secure-device-key-sentinel", "mapping restore must not modify the API key");
  assert.match(h.ctx.lastAlert, /Reconnect to Hevy and review/);
});

test("legacy JSON imports preserve mappings; malformed mapping imports roll back without persisting", async () => {
  const h = context({ DEFAULT_STATE: {
    rpeSchedule: { defaults: {}, overrides: {} }, repProgression: { defaults: {}, overrides: {} }, exerciseRepRanges: {},
  } });
  const mappings = { activeAccount: "acct", profiles: { acct: { accountId: "acct", exerciseMap: { 11: "saved" }, dayRoutines: {}, dayOccurrences: {} } } };
  h.values.set("lifttracker_hevy_setup_v2", JSON.stringify(mappings));
  vm.runInContext(fs.readFileSync("js/data-io.js", "utf8"), h.ctx);
  let writes = 0;
  h.ctx.persist = () => { writes++; };
  h.ctx.renderSettings = h.ctx.renderExercises = h.ctx.renderTemplates = h.ctx.updateDayDropdown = () => {};
  h.ctx.renderToday = h.ctx.renderHistory = h.ctx.renderProgression = () => {};
  h.ctx.alert = message => { h.ctx.lastAlert = message; };
  const legacy = { unit: "kg", exercises: [{ id: 11, tm: 95 }], days: [{ id: 1, name: "Upper 1" }], templates: { 1: [] }, log: [] };
  h.ctx.fileImportEvent = { target: { files: [{ text: async () => JSON.stringify(legacy) }], value: "" } };
  await vm.runInContext("importData(fileImportEvent)", h.ctx);
  assert.equal(JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct.exerciseMap[11], "saved");
  assert.match(h.ctx.lastAlert, /Existing Hevy mappings were kept/);
  assert.equal(JSON.parse(h.values.get("lifttracker_hevy_setup_v2")).profiles.acct.enabled, false,
    "existing mappings remain but their previous sync approval is invalidated after state import");

  const beforeState = JSON.stringify(h.ctx.state);
  const beforeStore = h.values.get("lifttracker_hevy_setup_v2");
  writes = 0;
  h.ctx.fileImportEvent = { target: { files: [{ text: async () => JSON.stringify({
    ...legacy,
    hevyMappings: { version: 1, profiles: [{ accountId: "acct", exerciseMap: { 99: "bad" }, dayRoutines: {}, dayOccurrences: {} }] },
  }) }], value: "" } };
  await vm.runInContext("importData(fileImportEvent)", h.ctx);
  assert.equal(JSON.stringify(h.ctx.state), beforeState);
  assert.equal(h.values.get("lifttracker_hevy_setup_v2"), beforeStore);
  assert.equal(writes, 0);
  assert.match(h.ctx.lastAlert, /missing or invalid exercise/);
});
