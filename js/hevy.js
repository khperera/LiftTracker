/* Hevy integration: native Android HTTP, same-origin companion in a browser. */
const HEVY_META_KEY = "lifttracker_hevy_setup_v2";
const HEVY_API_BASE = "https://api.hevyapp.com/v1";
let hevyRuntimeKey = "";
let hevyKeySavedSecurely = null;
let hevySecureStorageIssue = "";
let hevyConnectionSource = "none";
let hevySecureStoreProxy = null;
let hevyRuntimeAccount = null;
let hevyRuntimeTemplates = [];
let hevyRuntimeTemplateNames = {};
let hevyRuntimeRoutines = {};
let hevyPreview = null;
let hevySyncBusy = false;
let hevyImportBusy = false;

function hevyIsAndroid() {
  return window.Capacitor?.getPlatform?.() === "android";
}
function hevyNativeHttp() {
  if (!hevyIsAndroid()) return null;
  if (!window.Capacitor?.isPluginAvailable?.("CapacitorHttp")) return null;
  return window.Capacitor?.Plugins?.CapacitorHttp || null;
}
function hevyStoreRead() {
  try {
    const value = JSON.parse(localStorage.getItem(HEVY_META_KEY) || "{}");
    if (!value.profiles) value.profiles = {};
    return value;
  } catch {
    return { activeAccount: null, profiles: {} };
  }
}
function hevyMeta() {
  const store = hevyStoreRead();
  return store.profiles[store.activeAccount] || null;
}
function hevySave(profile) {
  const store = hevyStoreRead();
  const accountId = String(profile.accountId || store.activeAccount || "");
  if (!accountId) throw new Error("Connect to Hevy before saving setup.");
  profile.accountId = accountId;
  store.activeAccount = accountId;
  store.profiles[accountId] = profile;
  localStorage.setItem(HEVY_META_KEY, JSON.stringify(store));
}
function hevyMappingBackup() {
  const store = hevyStoreRead();
  const profiles = Object.values(store.profiles).map(profile => ({
    accountId: String(profile.accountId || ""),
    exerciseMap: { ...(profile.exerciseMap || {}) },
    dayRoutines: { ...(profile.dayRoutines || {}) },
    dayOccurrences: Object.fromEntries(Object.entries(profile.dayOccurrences || {}).map(([dayId, values]) => [dayId, { ...values }])),
  })).filter(profile => profile.accountId);
  return { version: 1, profiles };
}
function hevyValidateMappingBackup(backup, targetState = state) {
  if (!backup || typeof backup !== "object" || backup.version !== 1 || !Array.isArray(backup.profiles) || backup.profiles.length > 50) {
    throw new Error("This file has an unsupported Hevy mappings backup.");
  }
  const exerciseIds = new Set((targetState.exercises || []).map(exercise => String(exercise.id)));
  const dayIds = new Set((targetState.days || []).map(day => String(day.id)));
  const normalizedProfiles = [];
  const accountIds = new Set();
  let total = 0;
  const stringMap = (value, label, allowedKeys) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid " + label + " mapping data.");
    const result = {};
    for (const [key, mapped] of Object.entries(value)) {
      if (!/^\d+$/.test(key) || !allowedKeys.has(key) || typeof mapped !== "string" || !mapped || mapped.length > 256) {
        throw new Error("The Hevy mappings refer to a missing or invalid " + label + ". Import the matching LiftTracker data backup.");
      }
      result[key] = mapped;
      total++;
      if (total > 10000) throw new Error("The Hevy mappings backup contains too many entries.");
    }
    return result;
  };
  for (const profile of backup.profiles) {
    if (!profile || typeof profile !== "object" || typeof profile.accountId !== "string" || !profile.accountId || profile.accountId.length > 256 || ["__proto__", "constructor", "prototype"].includes(profile.accountId) || accountIds.has(profile.accountId)) {
      throw new Error("The Hevy mappings backup contains an invalid or duplicate account.");
    }
    accountIds.add(profile.accountId);
    const exerciseMap = stringMap(profile.exerciseMap || {}, "exercise", exerciseIds);
    const dayRoutines = stringMap(profile.dayRoutines || {}, "day", dayIds);
    const rawOccurrences = profile.dayOccurrences || {};
    if (!rawOccurrences || typeof rawOccurrences !== "object" || Array.isArray(rawOccurrences)) throw new Error("Invalid Hevy exercise occurrence mappings.");
    const dayOccurrences = {};
    for (const [dayId, values] of Object.entries(rawOccurrences)) {
      if (!/^\d+$/.test(dayId) || !dayIds.has(dayId) || !values || typeof values !== "object" || Array.isArray(values)) {
        throw new Error("The Hevy mappings refer to an invalid training day.");
      }
      dayOccurrences[dayId] = {};
      for (const [itemIndex, routineIndex] of Object.entries(values)) {
        const items = targetState.templates?.[dayId] || [];
        if (!/^\d+$/.test(itemIndex) || Number(itemIndex) >= items.length || !Number.isInteger(routineIndex) || routineIndex < 0) throw new Error("The Hevy occurrence mapping does not match this LiftTracker day template.");
        if (!exerciseMap[String(items[Number(itemIndex)]?.exId)]) throw new Error("A saved Hevy occurrence is missing its exercise mapping.");
        dayOccurrences[dayId][itemIndex] = routineIndex;
        total++;
        if (total > 10000) throw new Error("The Hevy mappings backup contains too many entries.");
      }
    }
    normalizedProfiles.push({ accountId: profile.accountId, exerciseMap, dayRoutines, dayOccurrences });
  }
  return { version: 1, profiles: normalizedProfiles };
}
function hevyRestoreMappingBackup(backup) {
  const normalized = hevyValidateMappingBackup(backup, state);
  const store = hevyStoreRead();
  for (const mapping of normalized.profiles) {
    const existing = store.profiles[mapping.accountId] || { accountId: mapping.accountId, autoSync: false };
    store.profiles[mapping.accountId] = {
      ...existing,
      accountId: mapping.accountId,
      exerciseMap: mapping.exerciseMap,
      dayRoutines: mapping.dayRoutines,
      dayOccurrences: mapping.dayOccurrences,
      routineSnapshots: {},
      routineSummaries: [],
      folderTitles: {},
      templateNames: {},
      enabled: false,
      autoSync: false,
      lastSync: null,
      lastSyncAttempt: null,
      syncStatus: null,
      syncError: null,
    };
  }
  if (!store.activeAccount && normalized.profiles.length === 1) store.activeAccount = normalized.profiles[0].accountId;
  localStorage.setItem(HEVY_META_KEY, JSON.stringify(store));
  return normalized.profiles.length;
}
function hevyRequireMappingReview() {
  const store = hevyStoreRead();
  for (const profile of Object.values(store.profiles)) {
    profile.enabled = false;
    profile.autoSync = false;
    profile.routineSnapshots = {};
    profile.syncStatus = null;
    profile.syncError = null;
  }
  localStorage.setItem(HEVY_META_KEY, JSON.stringify(store));
}
function hevyActivateAccount(accountId) {
  const store = hevyStoreRead();
  const id = String(accountId);
  store.activeAccount = id;
  if (!store.profiles[id]) {
    store.profiles[id] = {
      accountId: id,
      exerciseMap: {},
      dayRoutines: {},
      dayOccurrences: {},
      routineSnapshots: {},
      routineSummaries: [],
      enabled: false,
      autoSync: false,
      lastSync: null,
    };
  }
  localStorage.setItem(HEVY_META_KEY, JSON.stringify(store));
  return store.profiles[id];
}
function hevyErrorMessage(data, status) {
  if (typeof data === "string") return "Hevy returned HTTP " + status + ".";
  return data?.error || data?.message || "Hevy returned HTTP " + status + ".";
}
async function hevyRequest(path, options = {}, keyOverride = null) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : undefined;
  if (hevyIsAndroid()) {
    if (path === "/api/status") {
      return { configured: Boolean(keyOverride || hevyRuntimeKey), source: "session" };
    }
    if (path === "/api/key") throw new Error("Key controls are handled in the app.");
    const plugin = hevyNativeHttp();
    if (!plugin) throw new Error("CapacitorHttp is unavailable in this Android build. Rebuild and sync the Android app.");
    const key = keyOverride || hevyRuntimeKey;
    if (!key) throw new Error("Enter your Hevy API key first.");
    const apiPath = path.replace(/^\/api\/hevy/, "");
    const response = await plugin.request({
      url: HEVY_API_BASE + apiPath,
      method,
      headers: { "api-key": key, "Content-Type": "application/json" },
      data: body,
      connectTimeout: 15000,
      readTimeout: 20000,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(hevyErrorMessage(response.data, response.status));
    }
    return response.data;
  }
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(path, {
        ...options,
        headers: { "content-type": "application/json", ...(options.headers || {}) },
      });
      const data = await response.json();
      if (response.ok) return data;
      lastError = new Error(hevyErrorMessage(data, response.status));
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 2) throw lastError;
      const retryAfter = Math.min(5, Math.max(0, Number(data.retry_after) || 0));
      await new Promise(resolve => setTimeout(resolve, retryAfter ? retryAfter * 1000 : 500 * (2 ** attempt)));
    } catch (error) {
      if (error === lastError || attempt === 2) throw error;
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 500 * (2 ** attempt)));
    }
  }
  throw lastError || new Error("Hevy request failed.");
}
function hevyUserObject(response) {
  return response?.user || response?.data || response;
}
function hevyUnwrapRoutine(response) {
  const routine = response?.routine;
  if (Array.isArray(routine)) return routine[0] || {};
  return routine || response;
}
function hevyNormalizeName(name) {
  return String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function hevyExerciseNameTokens(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\brdl\b/g, "romanian deadlift")
    .replace(/\bohp\b/g, "overhead press")
    .replace(/\bdbs?\b/g, "dumbbell")
    .replace(/\bdumbbells\b/g, "dumbbell")
    .replace(/\bbarbells\b/g, "barbell")
    .replace(/\bbb\b/g, "barbell")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}
function hevyEditSimilarity(left, right) {
  if (left === right) return 1;
  if (!left || !right) return 0;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}
function hevyExerciseNameSimilarity(left, right) {
  const leftTokens = [...new Set(hevyExerciseNameTokens(left))];
  const rightTokens = [...new Set(hevyExerciseNameTokens(right))];
  if (!leftTokens.length || !rightTokens.length) return 0;
  const rightSet = new Set(rightTokens);
  const common = leftTokens.filter(token => rightSet.has(token));
  if (!common.length) return 0;

  // A shared generic movement word ("press", "row", "curl") alone is too
  // weak to suggest unrelated exercises such as bench press and leg press.
  const generic = new Set([
    "press", "row", "curl", "squat", "deadlift", "extension", "raise",
    "fly", "pulldown", "pullover", "pushdown", "dip", "crunch", "plank",
  ]);
  const leftSpecific = leftTokens.filter(token => !generic.has(token));
  const rightSpecific = rightTokens.filter(token => !generic.has(token));
  if (leftSpecific.length && rightSpecific.length && !leftSpecific.some(token => rightSpecific.includes(token))) return 0;

  const dice = (2 * common.length) / (leftTokens.length + rightTokens.length);
  const leftSorted = leftTokens.slice().sort().join("");
  const rightSorted = rightTokens.slice().sort().join("");
  return dice * 0.8 + hevyEditSimilarity(leftSorted, rightSorted) * 0.2;
}
function hevyClosestExerciseMatch(name, templates, usedTemplateIds = new Set()) {
  const exact = templates.filter(item => hevyNormalizeName(item.title) === hevyNormalizeName(name));
  if (exact.length) {
    exact.sort((a, b) => Number(usedTemplateIds.has(String(b.id))) - Number(usedTemplateIds.has(String(a.id))) || String(a.title).localeCompare(String(b.title)));
    return { template: exact[0], score: 1, exact: true, used: usedTemplateIds.has(String(exact[0].id)) };
  }
  const scored = templates.map(template => ({
    template,
    score: hevyExerciseNameSimilarity(name, template.title),
    used: usedTemplateIds.has(String(template.id)),
  })).filter(match => match.score >= 0.42);
  scored.sort((a, b) => b.score - a.score || Number(b.used) - Number(a.used) || String(a.template.title).localeCompare(String(b.template.title)));
  return scored.length ? { ...scored[0], exact: false } : null;
}
async function hevyFetchPages(path, key, prop, pageSize, maxPages) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const response = await hevyRequest(path + "?page=" + page + "&pageSize=" + pageSize, {}, key);
    const rows = response?.[prop] || [];
    all.push(...rows);
    if (rows.length < pageSize) return all;
  }
  throw new Error("Hevy returned more pages than the safety limit for " + prop + ".");
}
async function hevyLoadAccountData(key) {
  const rawInfo = await hevyRequest("/api/hevy/user/info", {}, key);
  const user = hevyUserObject(rawInfo);
  const accountId = user?.id || user?.user_id || user?.email;
  if (!accountId) throw new Error("Hevy did not return an account ID; mappings cannot be safely scoped.");
  const [routines, templates, folders] = await Promise.all([
    hevyFetchPages("/api/hevy/routines", key, "routines", 10, 100),
    hevyFetchPages("/api/hevy/exercise_templates", key, "exercise_templates", 100, 100),
    hevyFetchPages("/api/hevy/routine_folders", key, "routine_folders", 10, 100),
  ]);
  const details = {};
  for (let i = 0; i < routines.length; i += 3) {
    await Promise.all(routines.slice(i, i + 3).map(async routine => {
      const id = String(routine.id);
      const detail = Array.isArray(routine.exercises)
        ? routine
        : hevyUnwrapRoutine(await hevyRequest("/api/hevy/routines/" + encodeURIComponent(id), {}, key));
      details[id] = detail;
    }));
  }
  return { rawInfo, user, accountId: String(accountId), routines, templates, folders, details };
}
function hevyActiveDays() {
  return state.days.filter(day => (state.templates[String(day.id)] || []).some(item => state.exercises.some(ex => ex.id === item.exId)));
}
function hevyActiveExercises() {
  const seen = new Set();
  const result = [];
  hevyActiveDays().forEach(day => (state.templates[String(day.id)] || []).forEach(item => {
    const ex = state.exercises.find(candidate => candidate.id === item.exId);
    if (ex && !seen.has(String(ex.id))) { seen.add(String(ex.id)); result.push(ex); }
  }));
  return result;
}
function hevyRoutineTitle(id) {
  return hevyRuntimeRoutines[String(id)]?.title || "Routine " + id;
}
function hevyTemplateTitle(id) {
  return hevyRuntimeTemplateNames[String(id)] || "Unknown Hevy exercise";
}
async function hevyConnect(keyOverride = null) {
  const button = $("#hevyConnect");
  button.disabled = true;
  $("#hevyStatus").textContent = hevyIsAndroid() ? "Connecting directly to Hevy…" : "Connecting through the local companion…";
  try {
    const keyStatus = await hevyRequest("/api/status", {}, keyOverride);
    if (!keyStatus.configured) throw new Error(hevyIsAndroid() ? "Enter your Hevy API key first." : "Enter your Hevy API key above or configure HEVY_API_KEY on the companion.");
    hevyConnectionSource = keyStatus.source || "session";
    const data = await hevyLoadAccountData(keyOverride);
    hevyRuntimeAccount = data.accountId;
    const profile = hevyActivateAccount(data.accountId);
    hevyRuntimeTemplates = data.templates;
    hevyRuntimeTemplateNames = Object.fromEntries(data.templates.map(item => [String(item.id), item.title]));
    hevyRuntimeRoutines = data.details;
    profile.routineSummaries = data.routines.map(r => ({ id: String(r.id), title: r.title, folder_id: r.folder_id ?? null }));
    profile.folderTitles = Object.fromEntries(data.folders.map(folder => [String(folder.id), folder.title]));
    profile.templateNames = hevyRuntimeTemplateNames;
    profile.accountName = data.user?.name || data.user?.username || data.user?.email || "Hevy account";
    hevySave(profile);
    const matchingErrors = hevyAutoMatchSetup(false);
    $("#hevyWizard").hidden = false;
    renderHevyExerciseMappings();
    renderHevyDayMappings();
    renderHevyControls();
    const displayName = data.user?.name || data.user?.username || data.user?.email || "Hevy account";
    hevySetStatus("Connected to " + displayName + (matchingErrors.length
      ? '. Matched exercises are ready; unmatched items will be skipped.' : '. All exercise and day mappings are ready.'));
    hevyPreview = null;
    $('#hevyEnableSync').hidden = true;
    $('#hevyReviewRemoteChanges').hidden = true;
    if (!matchingErrors.length) hevySetStatus('Connected. Sync imports Hevy performance first, then sends the app’s prescriptions to all matched routines.');
    hevyRenderCurrentState();
    return true;
  } catch (error) {
    $("#hevyStatus").textContent = error.message;
    $("#hevyStatus").className = 'tiny hevy-warning';
    $("#hevyWizard").hidden = true;
    hevyRenderCurrentState();
    return false;
  } finally {
    button.disabled = false;
  }
}
function hevyCurrentRoutineOptions() {
  const profile = hevyMeta() || {};
  return (profile.routineSummaries || []).map(routine => {
    const folder = routine.folder_id == null ? "My Routines" : (profile.folderTitles?.[String(routine.folder_id)] || "Routine folder");
    return { ...routine, label: routine.title + " — " + folder };
  });
}
function hevyUsedTemplateIds() {
  const used = new Set();
  Object.values(hevyRuntimeRoutines).forEach(routine => (routine.exercises || []).forEach(exercise => {
    if (exercise.exercise_template_id) used.add(String(exercise.exercise_template_id));
  }));
  return used;
}

// Only unique, strong suggestions become saved mappings. Similar names and
// repeated routine occurrences stay visible for review rather than being guessed.
function hevyAutomaticExerciseMatch(name, templates, used) {
  const exact = templates.filter(template => hevyNormalizeName(template.title) === hevyNormalizeName(name));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const ranked = templates.map(template => ({ template, score: hevyExerciseNameSimilarity(name, template.title) }))
    .sort((a, b) => b.score - a.score);
  const routineMatches = ranked.filter(match => used.has(String(match.template.id)));
  const candidates = routineMatches.length && routineMatches[0].score >= 0.65 ? routineMatches : ranked;
  const threshold = candidates === routineMatches ? 0.65 : 0.85;
  if (!candidates.length || candidates[0].score < threshold ||
      (candidates[1] && candidates[0].score - candidates[1].score < 0.12)) return null;
  return candidates[0].template;
}

function hevyDayNameScore(dayName, routineName) {
  const tokens = value => String(value).toLowerCase().replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2').split(/[^a-z0-9]+/).filter(Boolean);
  const day = tokens(dayName), routine = tokens(routineName);
  if (day.join('') === routine.join('')) return 1;
  if ((day.includes('upper') && routine.includes('lower')) ||
      (day.includes('lower') && routine.includes('upper'))) return -1;
  const numbers = day.filter(token => /^\d+$/.test(token));
  const otherNumbers = routine.filter(token => /^\d+$/.test(token));
  if (numbers.length && otherNumbers.length && !numbers.every(token => otherNumbers.includes(token))) return -1;
  return 2 * day.filter(token => routine.includes(token)).length / Math.max(1, day.length + routine.length);
}

function hevyBuildAutoMappings(profile) {
  const draft = { ...profile, exerciseMap: { ...(profile.exerciseMap || {}) },
    dayRoutines: { ...(profile.dayRoutines || {}) },
    dayOccurrences: Object.fromEntries(Object.entries(profile.dayOccurrences || {}).map(([id, values]) => [id, { ...values }])) };
  const used = hevyUsedTemplateIds();
  for (const exercise of hevyActiveExercises()) {
    const id = String(exercise.id), saved = draft.exerciseMap[id];
    if (saved && hevyRuntimeTemplates.some(template => String(template.id) === String(saved))) continue;
    const suggestion = hevyAutomaticExerciseMatch(exercise.name, hevyRuntimeTemplates, used);
    if (suggestion) draft.exerciseMap[id] = String(suggestion.id);
  }
  const assigned = new Set(Object.values(draft.dayRoutines).map(String));
  const proposals = [];
  for (const day of hevyActiveDays()) {
    if (hevyRuntimeRoutines[String(draft.dayRoutines[String(day.id)])]) continue;
    const required = (state.templates[String(day.id)] || []).map(item => draft.exerciseMap[String(item.exId)]);
    if (required.some(id => !id)) continue;
    const candidates = Object.entries(hevyRuntimeRoutines).filter(([id]) => !assigned.has(id)).map(([id, routine]) => {
      const available = (routine.exercises || []).map(ex => String(ex.exercise_template_id));
      const remaining = [...available];
      let matched = 0;
      for (const template of required) {
        const index = remaining.indexOf(String(template));
        if (index !== -1) { matched++; remaining.splice(index, 1); }
      }
      const coverage = matched / Math.max(1, required.length);
      const name = hevyDayNameScore(day.name, routine.title);
      const exact = hevyNormalizeName(day.name) === hevyNormalizeName(routine.title);
      return { id, score: name < 0 ? 0 : exact ? 2 : coverage === 1 ? 1 + name / 2 : 0 };
    }).filter(candidate => candidate.score >= 1).sort((a, b) => b.score - a.score);
    if (candidates.length && (!candidates[1] || candidates[0].score - candidates[1].score >= 0.15)) {
      proposals.push({ dayId: String(day.id), routineId: candidates[0].id });
    }
  }
  for (const proposal of proposals) {
    if (proposals.filter(other => other.routineId === proposal.routineId).length === 1) {
      draft.dayRoutines[proposal.dayId] = proposal.routineId;
    }
  }
  for (const day of hevyActiveDays()) {
    const dayId = String(day.id), routine = hevyRuntimeRoutines[String(draft.dayRoutines[dayId])];
    if (!routine) continue;
    const previous = draft.dayOccurrences[dayId] || {}, occurrences = {}, taken = new Set();
    (state.templates[dayId] || []).forEach((item, itemIndex) => {
      const template = draft.exerciseMap[String(item.exId)];
      const candidates = (routine.exercises || []).map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => template && String(entry.exercise_template_id) === String(template));
      const saved = previous[String(itemIndex)];
      const index = saved != null && candidates.some(candidate => candidate.index === Number(saved))
        ? Number(saved) : candidates.length === 1 ? candidates[0].index : null;
      if (index != null && !taken.has(index)) { occurrences[String(itemIndex)] = index; taken.add(index); }
    });
    draft.dayOccurrences[dayId] = occurrences;
  }
  return draft;
}

function hevyAutoMatchSetup(render = true) {
  const profile = hevyMeta();
  if (!profile || !hevyRuntimeAccount || String(profile.accountId) !== String(hevyRuntimeAccount)) {
    throw new Error('Connect to Hevy before matching exercises and days.');
  }
  const draft = hevyBuildAutoMappings(profile);
  const mappingFields = value => JSON.stringify([value.exerciseMap, value.dayRoutines, value.dayOccurrences]);
  if (mappingFields(draft) !== mappingFields(profile)) {
    draft.enabled = false;
    hevyPreview = null;
    hevySave(draft);
  }
  if (render) { renderHevyExerciseMappings(); renderHevyDayMappings(); renderHevyControls(); }
  return hevyValidateSetup(draft);
}

async function hevyAutoMatchAndReview() {
  const button = $('#hevyAutoMatch');
  button.disabled = true;
  try {
    const errors = hevyAutoMatchSetup();
    if (errors.length) hevySetStatus('Matching finished. Matched exercises can sync; unmatched items will be skipped. ' + errors[0]);
    else hevySetStatus('Matches ready. Sync all days to import Hevy performance and send the app’s prescriptions.');
  } catch (error) { hevySetStatus(error.message, true); }
  finally { button.disabled = false; }
}

function renderHevyExerciseMappings() {
  const container = $("#hevyExerciseMappings");
  container.replaceChildren();
  const profile = hevyMeta();
  if (!profile) return;
  const used = hevyUsedTemplateIds();
  const activeExercises = hevyActiveExercises();
  activeExercises.forEach(exercise => {
    const row = document.createElement("div");
    row.className = "card hevy-map-row";
    const title = document.createElement("strong");
    title.textContent = exercise.name + " (" + exercise.cat + ")";
    const savedId = String(profile.exerciseMap?.[String(exercise.id)] || "");
    const savedMatch = hevyRuntimeTemplates.find(item => String(item.id) === savedId);
    const suggestion = savedMatch ? null : hevyClosestExerciseMatch(exercise.name, hevyRuntimeTemplates, used);
    const displayedMatch = savedMatch || suggestion?.template;
    const hint = document.createElement("div");
    hint.className = savedMatch ? "tiny" : "tiny hevy-note";
    if (!savedMatch) row.className += " hevy-unmatched";
    hint.textContent = savedMatch
      ? "Saved match: " + savedMatch.title + ". Change it below if this is not the same movement."
      : suggestion
        ? (suggestion.exact ? "Exact title match selected: " : "Closest name match selected: ") + suggestion.template.title +
          (suggestion.used ? " (used in your Hevy routines). Check it and change it below if needed." : " (catalog match). Check it and change it below if needed.")
        : "No close name match found. Choose the same movement from Hevy's exercise catalog.";
    const select = document.createElement("select");
    select.dataset.exerciseId = exercise.id;
    select.appendChild(new Option("Choose a Hevy exercise", ""));
    const options = [...hevyRuntimeTemplates].sort((a, b) => Number(used.has(String(b.id))) - Number(used.has(String(a.id))) || String(a.title).localeCompare(String(b.title)));
    options.forEach(item => {
      const descriptor = [item.equipment_category, item.muscle_group].filter(Boolean).join(" · ");
      const option = new Option(item.title + (descriptor ? " — " + descriptor : "") + (used.has(String(item.id)) ? " · used in routine" : ""), String(item.id));
      select.appendChild(option);
    });
    select.value = String(displayedMatch?.id || "");
    select.onchange = () => {
      hint.textContent = select.value ? 'Selection changed. Save matches to update the day review.' : 'Choose the same movement from Hevy.';
      hint.className = 'tiny hevy-note';
      row.className = 'card hevy-map-row hevy-unmatched';
    };
    row.append(title, hint, select);
    container.appendChild(row);
  });
  $("#hevySaveExerciseMap").disabled = activeExercises.length === 0;
}
function renderHevyDayMappings() {
  const container = $("#hevyDayMappings");
  container.replaceChildren();
  const profile = hevyMeta();
  if (!profile) return;
  const routines = hevyCurrentRoutineOptions();
  const activeDays = hevyActiveDays();
  activeDays.forEach(day => {
    const card = document.createElement("div");
    card.className = "card hevy-day-map";
    const heading = document.createElement("strong");
    heading.textContent = day.name;
    const select = document.createElement("select");
    select.dataset.dayId = day.id;
    select.appendChild(new Option("Choose a Hevy routine", ""));
    routines.forEach(routine => select.appendChild(new Option(routine.label, String(routine.id))));
    select.value = String(profile.dayRoutines?.[String(day.id)] || "");
    if (!select.value || !hevyRuntimeRoutines[select.value]) card.className += ' hevy-unmatched';
    select.onchange = () => renderHevyOccurrenceRows(card, day, select.value);
    card.append(heading, select);
    container.appendChild(card);
    if (select.value) renderHevyOccurrenceRows(card, day, select.value);
  });
  $("#hevySaveDayMap").disabled = activeDays.length === 0;
}
function renderHevyOccurrenceRows(card, day, routineId) {
  card.className = 'card hevy-day-map';
  const old = card.querySelector(".hevy-occurrences");
  if (old) old.remove();
  if (!routineId) { card.className += ' hevy-unmatched'; return; }
  const routine = hevyRuntimeRoutines[String(routineId)];
  if (!routine) { card.className += ' hevy-unmatched'; return; }
  const profile = hevyMeta();
  const rows = document.createElement("div");
  rows.className = "hevy-occurrences";
  const existingMap = profile.dayOccurrences?.[String(day.id)] || {};
  const usedIndices = new Set();
  const dayItems = state.templates[String(day.id)] || [];
  dayItems.forEach((item, itemIndex) => {
    const liftExercise = state.exercises.find(ex => ex.id === item.exId);
    if (!liftExercise) return;
    const hevyId = profile.exerciseMap?.[String(liftExercise.id)];
    const repeatedInLiftTracker = dayItems.filter(candidate => {
      const candidateExercise = state.exercises.find(ex => ex.id === candidate.exId);
      return candidateExercise && String(profile.exerciseMap?.[String(candidateExercise.id)]) === String(hevyId);
    }).length > 1;
    const candidates = (routine.exercises || []).map((exercise, index) => ({ exercise, index }))
      .filter(entry => String(entry.exercise.exercise_template_id) === String(hevyId));
    const line = document.createElement("div");
    line.className = "row hevy-occurrence-row";
    const label = document.createElement("span");
    label.textContent = liftExercise.name + " → ";
    line.appendChild(label);
    const select = document.createElement("select");
    select.dataset.itemIndex = itemIndex;
    select.dataset.dayId = day.id;
    select.appendChild(new Option("Choose routine occurrence", ""));
    candidates.forEach((entry, occurrence) => {
      const note = entry.exercise.notes ? " — " + entry.exercise.notes : "";
      select.appendChild(new Option("Occurrence " + (occurrence + 1) + note, String(entry.index)));
    });
    const saved = existingMap[String(itemIndex)];
    if (saved != null && candidates.some(candidate => candidate.index === Number(saved))) select.value = String(saved);
    else if (candidates.length === 1) select.value = String(candidates[0].index);
    if (select.value) {
      if (usedIndices.has(select.value)) select.value = "";
      else usedIndices.add(select.value);
    }
    if (!hevyId) {
      line.className += ' hevy-unmatched';
      const message = document.createElement("span");
      message.className = "tiny hevy-note";
      message.textContent = "Map this LiftTracker exercise first.";
      line.appendChild(message);
    } else if (candidates.length === 0) {
      line.className += ' hevy-unmatched';
      card.className = 'card hevy-day-map hevy-unmatched';
      const message = document.createElement("span");
      message.className = "tiny hevy-note";
      message.textContent = "Not in this routine. Add the exercise in Hevy, then reconnect to refresh.";
      line.appendChild(message);
    } else if (candidates.length === 1 && repeatedInLiftTracker) {
      line.className += ' hevy-unmatched';
      card.className = 'card hevy-day-map hevy-unmatched';
      const message = document.createElement("span");
      message.className = "tiny hevy-note";
      message.textContent = "This exercise appears more than once in LiftTracker but only once in this Hevy routine. Add another Hevy occurrence or change the exercise mapping.";
      line.appendChild(message);
    } else if (candidates.length === 1) {
      const message = document.createElement("span");
      message.className = "tiny";
      message.textContent = "Unique match: " + hevyTemplateTitle(hevyId);
      line.appendChild(message);
    } else {
      if (!select.value) {
        line.className += ' hevy-unmatched';
        card.className = 'card hevy-day-map hevy-unmatched';
      }
      line.appendChild(select);
      const message = document.createElement("span");
      message.className = select.value ? "tiny" : "tiny hevy-note";
      message.textContent = candidates.length + " occurrences. Choose the one for this LiftTracker entry.";
      line.appendChild(message);
    }
    if (candidates.length === 1) {
      select.hidden = true;
      line.appendChild(select);
    }
    rows.appendChild(line);
  });
  card.appendChild(rows);
}
function hevySaveExerciseMappings() {
  const profile = hevyMeta();
  if (!profile) throw new Error("Connect to Hevy first.");
  const proposed = { ...(profile.exerciseMap || {}) };
  $("#hevyExerciseMappings").querySelectorAll("select[data-exercise-id]").forEach(select => {
    if (select.value) proposed[String(select.dataset.exerciseId)] = String(select.value);
    else delete proposed[String(select.dataset.exerciseId)];
  });
  const missing = hevyActiveExercises().filter(ex => !proposed[String(ex.id)]);
  if (missing.length) throw new Error("Choose a Hevy exercise for: " + missing.map(ex => ex.name).join(", ") + ".");
  profile.exerciseMap = proposed;
  profile.enabled = false;
  hevySave(profile);
  hevyAutoMatchSetup(false);
  renderHevyExerciseMappings();
  renderHevyDayMappings();
  renderHevyControls();
  hevySetStatus("Exercise matches saved. Sync all days to import Hevy performance and send the app’s prescriptions.");
}
function hevySaveDayMappings() {
  const profile = hevyMeta();
  if (!profile) throw new Error("Connect to Hevy first.");
  const dayRoutines = {};
  const dayOccurrences = {};
  const selectedRoutineIds = new Set();
  for (const day of hevyActiveDays()) {
    const card = [...$("#hevyDayMappings").children].find(element => Number(element.querySelector("select[data-day-id]")?.dataset.dayId) === Number(day.id));
    const routineSelect = card?.querySelector("select[data-day-id]");
    const routineId = routineSelect?.value;
    if (!routineId) throw new Error("Choose a Hevy routine for " + day.name + ".");
    if (selectedRoutineIds.has(String(routineId))) throw new Error("Each active LiftTracker day needs a distinct Hevy routine. " + hevyRoutineTitle(routineId) + " is selected more than once.");
    selectedRoutineIds.add(String(routineId));
    const routine = hevyRuntimeRoutines[String(routineId)];
    if (!routine) throw new Error("Reconnect to load the selected Hevy routine.");
    dayRoutines[String(day.id)] = String(routineId);
    const mappings = {};
    const usedIndices = new Set();
    for (let itemIndex = 0; itemIndex < (state.templates[String(day.id)] || []).length; itemIndex++) {
      const item = state.templates[String(day.id)][itemIndex];
      const exercise = state.exercises.find(ex => ex.id === item.exId);
      if (!exercise) throw new Error(day.name + " has a template row whose LiftTracker exercise is missing.");
      const hevyId = profile.exerciseMap?.[String(exercise.id)];
      if (!hevyId) throw new Error("Map " + exercise.name + " to a Hevy exercise before saving day mappings.");
      const candidates = (routine.exercises || []).map((entry, index) => ({ entry, index })).filter(match => String(match.entry.exercise_template_id) === String(hevyId));
      if (!candidates.length) throw new Error(hevyTemplateTitle(hevyId) + " is missing from the Hevy routine " + routine.title + ". Add it in Hevy and reconnect.");
      let index;
      if (candidates.length === 1) index = candidates[0].index;
      else {
        const occurrenceSelect = card.querySelector('select[data-item-index="' + itemIndex + '"]');
        index = occurrenceSelect?.value === "" ? null : Number(occurrenceSelect?.value);
        if (!Number.isInteger(index) || !candidates.some(candidate => candidate.index === index)) throw new Error("Choose the exact Hevy occurrence for " + exercise.name + " in " + day.name + ".");
      }
      if (usedIndices.has(index)) throw new Error("Two LiftTracker entries in " + day.name + " point to the same Hevy occurrence. Assign distinct occurrences.");
      usedIndices.add(index);
      mappings[String(itemIndex)] = index;
    }
    dayOccurrences[String(day.id)] = mappings;
  }
  profile.dayRoutines = dayRoutines;
  profile.dayOccurrences = dayOccurrences;
  profile.enabled = false;
  profile.routineSnapshots = {};
  hevySave(profile);
  renderHevyDayMappings();
  renderHevyControls();
  hevySetStatus("Day and occurrence matches saved. Sync all days to import Hevy performance and send the app’s prescriptions.");
}
function hevySetStatus(message, error = false) {
  $("#hevyStatus").textContent = message;
  $("#hevyStatus").className = error ? 'tiny hevy-warning' : 'tiny';
  hevyRenderCurrentState();
}
function hevySecureStore() {
  if (!hevyIsAndroid()) return null;
  if (hevySecureStoreProxy) return hevySecureStoreProxy;
  const capacitor = window.Capacitor;
  if (capacitor?.registerPlugin) {
    hevySecureStoreProxy = capacitor.registerPlugin("HevySecureStore");
    return hevySecureStoreProxy;
  }
  return capacitor?.Plugins?.HevySecureStore || null;
}
async function hevyRestoreSavedKey() {
  const secureStore = hevySecureStore();
  if (!secureStore) {
    hevySecureStorageIssue = "Secure key storage is unavailable in this Android build.";
    hevySetStatus("Secure key storage is unavailable in this Android build. Update or reinstall the app.");
    return;
  }
  try {
    const saved = await secureStore.getApiKey();
    hevySecureStorageIssue = "";
    hevyKeySavedSecurely = Boolean(saved?.saved && saved.apiKey);
    if (hevyKeySavedSecurely) {
      hevyRuntimeKey = saved.apiKey;
      hevyRenderCurrentState();
      await hevyConnect(); // Read-only account refresh; syncing remains a user action.
    } else {
      hevyRuntimeKey = "";
      hevyKeySavedSecurely = false;
      hevySetStatus("No API key is saved. Enter it once to connect.");
    }
  } catch (error) {
    hevyKeySavedSecurely = false;
    hevySecureStorageIssue = error.message || "Saved key could not be read.";
    hevySetStatus(error.message || "The saved API key could not be read. Enter it again.");
  }
}
function hevyRenderCurrentState() {
  const profile = hevyMeta();
  const keyState = $("#hevyKeyState");
  if (hevyIsAndroid()) {
    keyState.textContent = hevyKeySavedSecurely === true
      ? "API key saved securely on this device."
      : hevySecureStorageIssue ? hevySecureStorageIssue
        : hevyKeySavedSecurely === false ? "No saved API key on this device." : "Checking secure key storage…";
  } else {
    keyState.textContent = hevyConnectionSource === "session" || hevyConnectionSource === "environment"
      ? "Browser key is held by the local companion."
      : "Browser key is not connected to the local companion.";
  }
  if (!profile) {
    $("#hevyCurrentState").textContent = "No saved Hevy mappings on this device.";
    $("#hevyCurrentState").className = 'tiny hevy-warning';
    return;
  }
  const activeExercises = hevyActiveExercises();
  const activeDays = hevyActiveDays();
  const mappedExercises = activeExercises.filter(ex => profile.exerciseMap?.[String(ex.id)]).length;
  const mappedDays = activeDays.filter(day => profile.dayRoutines?.[String(day.id)]).length;
  const currentAccount = hevyRuntimeAccount && String(profile.accountId) === String(hevyRuntimeAccount);
  const pieces = ["Saved mappings for account " + profile.accountId + ": " + mappedExercises + "/" + activeExercises.length + " exercises, " + mappedDays + "/" + activeDays.length + " days."];
  if (currentAccount) {
    const errors = hevyValidateSetup(profile);
    pieces.push(errors.length ? "Connected; matched exercises can sync. Unmatched items need attention: " + errors[0] : "Connected and ready to sync Hevy performance and app prescriptions.");
  } else {
    pieces.push("Not connected; saved mappings remain on this device and will be checked when you reconnect.");
  }
  if (profile.syncStatus === "failed" && profile.lastSyncAttempt) {
    pieces.push("Last sync failed at " + new Date(profile.lastSyncAttempt).toLocaleString() + (profile.syncError ? ": " + profile.syncError : "."));
  } else if (profile.syncStatus === "partial" && profile.syncError) {
    pieces.push("Last Hevy sync was partial: " + profile.syncError);
  } else if (profile.syncStatus === "syncing" && profile.lastSyncAttempt) {
    pieces.push("Last sync is pending since " + new Date(profile.lastSyncAttempt).toLocaleString() + ".");
  } else if (profile.lastSync) pieces.push("Last successful sync: " + new Date(profile.lastSync).toLocaleString() + ".");
  else pieces.push("No successful sync yet.");
  if (profile.syncNotice) pieces.push(profile.syncNotice);
  if (profile.lastImportAt) {
    pieces.push("Last Hevy history import: " + new Date(profile.lastImportAt).toLocaleString() + ", " + (profile.lastImportedSetCount || 0) + " sets; " + (profile.lastImportProgressed ? "Close Week was confirmed." : "Close Week progression was not applied."));
  }
  $("#hevyCurrentState").textContent = pieces.join(" ");
  $("#hevyCurrentState").className = profile.syncStatus === 'failed' || profile.syncStatus === 'partial'
    ? 'tiny hevy-warning' : 'tiny';
}
function hevyValidateSetup(profile = hevyMeta()) {
  const errors = [];
  if (!profile) return ["Connect to Hevy first."];
  const exercises = hevyActiveExercises();
  for (const exercise of exercises) {
    const mappedId = profile.exerciseMap?.[String(exercise.id)];
    if (!mappedId) errors.push("Map " + exercise.name + " to a Hevy exercise.");
    else if (hevyRuntimeTemplates.length && !hevyRuntimeTemplates.some(template => String(template.id) === String(mappedId))) {
      errors.push("Reconnect and refresh the Hevy exercise mapping for " + exercise.name + ".");
    }
  }
  const activeDays = hevyActiveDays();
  const usedRoutines = new Set();
  for (const day of activeDays) {
    const dayKey = String(day.id);
    const routineId = profile.dayRoutines?.[dayKey];
    if (!routineId) { errors.push("Map " + day.name + " to a Hevy routine."); continue; }
    if (usedRoutines.has(String(routineId))) errors.push("Routine " + hevyRoutineTitle(routineId) + " is assigned to multiple days.");
    usedRoutines.add(String(routineId));
    const routine = hevyRuntimeRoutines[String(routineId)];
    if (!routine) { errors.push("Reconnect to refresh " + hevyRoutineTitle(routineId) + "."); continue; }
    const occurrences = profile.dayOccurrences?.[dayKey] || {};
    const usedIndices = new Set();
    const items = state.templates[dayKey] || [];
    items.forEach((item, itemIndex) => {
      const exercise = state.exercises.find(ex => ex.id === item.exId);
      const templateId = exercise && profile.exerciseMap?.[String(exercise.id)];
      if (!exercise || !templateId) { errors.push("Map every exercise used in " + day.name + "."); return; }
      const index = Number(occurrences[String(itemIndex)]);
      const entry = (routine.exercises || [])[index];
      if (!Number.isInteger(index) || !entry || String(entry.exercise_template_id) !== String(templateId)) {
        errors.push("Confirm the Hevy occurrence for " + exercise.name + " in " + day.name + ".");
        return;
      }
      if (usedIndices.has(index)) errors.push("Two LiftTracker entries use the same Hevy occurrence in " + day.name + ".");
      usedIndices.add(index);
    });
  }
  if (!activeDays.length) errors.push("There are no active LiftTracker days to sync.");
  return [...new Set(errors)];
}
function hevyPlanForDay(day, week, profile, matchedItems = null) {
  const routineId = profile.dayRoutines[String(day.id)];
  const routine = hevyRuntimeRoutines[String(routineId)];
  const assignments = {};
  (state.templates[String(day.id)] || []).forEach((item, itemIndex) => {
    if (matchedItems && !matchedItems.has(String(itemIndex))) return;
    const exercise = state.exercises.find(ex => ex.id === item.exId);
    const rpe = getRPEForExercise(week, day.id, exercise.cat);
    const reps = calculateTargetReps(exercise.id, week, day.id, exercise.cat);
    const topWeight = prescribeLoad(exercise.tm, reps, rpe, state.unit, state.settings.minJump);
    const miniWeight = prescribeLoad(exercise.tm, 13, rpe, state.unit, state.settings.minJump);
    const totalSets = Math.max(1, Math.floor(Number(item.sets) || 1));
    assignments[Number(profile.dayOccurrences[String(day.id)][String(itemIndex)])] = {
      name: exercise.name,
      templateId: profile.exerciseMap[String(exercise.id)],
      targetRpe: rpe,
      notes: hevyWithTargetRpeNote(
        routine.exercises[Number(profile.dayOccurrences[String(day.id)][String(itemIndex)])]?.notes,
        week,
        rpe,
      ),
      totalSets,
      desired: [
        { weight_kg: state.unit === "lb" ? topWeight / 2.2046226218 : topWeight, reps },
        ...Array.from({ length: totalSets - 1 }, () => ({ weight_kg: state.unit === "lb" ? miniWeight / 2.2046226218 : miniWeight, reps: 5 })),
      ],
    };
  });
  return { dayId: String(day.id), dayName: day.name, routineId: String(routineId), routine, assignments };
}
function hevyWithTargetRpeNote(existingNotes, week, rpe) {
  const marker = "LiftTracker target RPE:";
  const retained = String(existingNotes || "")
    .split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith(marker));
  while (retained.length && retained[retained.length - 1] === "") retained.pop();
  const note = marker + " " + rpe + " (week " + week + ")";
  return retained.length ? retained.join("\n") + "\n" + note : note;
}
function stableHevy(value) {
  if (Array.isArray(value)) return value.map(stableHevy);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).filter(key => !["id", "created_at", "updated_at"].includes(key)).sort().map(key => [key, stableHevy(value[key])]));
  }
  return value;
}
function hevyStableString(value) { return JSON.stringify(stableHevy(value)); }
function hevyRoutineWriteProjection(routine) {
  return {
    title: routine.title,
    notes: routine.notes,
    exercises: (routine.exercises || []).map(exercise => ({
      exercise_template_id: exercise.exercise_template_id,
      superset_id: exercise.superset_id ?? exercise.supersets_id ?? null,
      rest_seconds: exercise.rest_seconds,
      notes: exercise.notes,
      sets: (exercise.sets || []).map(set => ({
        type: set.type,
        weight_kg: set.weight_kg,
        reps: set.reps,
        distance_meters: set.distance_meters,
        duration_seconds: set.duration_seconds,
        custom_metric: set.custom_metric,
      })),
    })),
  };
}
function hevyMergeRoutine(dayPlan) {
  const routine = dayPlan.routine;
  const exercises = (routine.exercises || []).map((exercise, index) => {
    const target = dayPlan.assignments[index];
    if (!target) return exercise;
    const existing = exercise.sets || [];
    const normals = existing.filter(set => String(set.type || "normal").toLowerCase() === "normal");
    const desiredNormals = target.desired.map((set, setIndex) => ({ ...(normals[setIndex] || { type: "normal" }), ...set }));
    let nextNormal = 0;
    const sets = existing.flatMap(set => {
      if (String(set.type || "normal").toLowerCase() !== "normal") return [set];
      if (nextNormal >= desiredNormals.length) return [];
      return [desiredNormals[nextNormal++]];
    });
    while (nextNormal < desiredNormals.length) sets.push(desiredNormals[nextNormal++]);
    return { ...exercise, notes: target.notes, sets };
  });
  return { ...routine, exercises };
}
async function hevyFetchRoutineFresh(routineId) {
  return hevyUnwrapRoutine(await hevyRequest("/api/hevy/routines/" + encodeURIComponent(routineId)));
}
function hevyRenderPreview(rows, conflicts, complete = false) {
  const container = $("#hevyPreviewResults");
  container.replaceChildren();
  const heading = document.createElement("div");
  heading.textContent = complete ? 'All mapped days are up to date.' : conflicts.length
    ? "Review stopped: remote edits need your attention." : "Review all days. Red exercises differ from Hevy and will be updated:";
  heading.className = conflicts.length ? 'hevy-warning' : '';
  container.appendChild(heading);
  rows.forEach(row => {
    const card = document.createElement("div");
    card.className = row.changed && !complete ? 'card hevy-issue' : 'card';
    const title = document.createElement("strong");
    title.textContent = row.plan.routine.title + " — " + row.plan.dayName;
    const list = document.createElement("ul");
    row.targets.forEach(target => {
      const li = document.createElement("li");
      li.className = target.changed && !complete ? 'hevy-warning' : 'good';
      const setsText = target.desired.map(set => set.weight_kg.toFixed(1) + " kg × " + set.reps).join("; ");
      li.textContent = target.name + ": target RPE " + target.targetRpe + "; " + setsText + (target.changed && !complete ? " — differs from Hevy; will update" : " — up to date");
      list.appendChild(li);
    });
    if (!row.targets.length) {
      const li = document.createElement("li");
      li.textContent = "No mapped exercise set changes.";
      list.appendChild(li);
    }
    card.append(title, list);
    container.appendChild(card);
  });
  conflicts.forEach(message => {
    const p = document.createElement("p");
    p.className = "hevy-warning";
    p.textContent = message;
    container.appendChild(p);
  });
  $("#hevyEnableSync").hidden = complete || conflicts.length > 0;
  $('#hevyReviewRemoteChanges').hidden = complete || conflicts.length === 0;
  $("#hevyEnableSync").textContent = 'Sync all ' + rows.length + ' days for week ' + (Number($('#week').value) || 1);
}
async function hevyReviewAllRoutines(refresh = true) {
  hevyPreview = null;
  $('#hevyEnableSync').hidden = true;
  $('#hevyReviewRemoteChanges').hidden = true;
  const profile = hevyMeta();
  if (!profile) throw new Error('Connect to Hevy first.');
  const week = Number($("#week").value) || 1;
  if (refresh) {
    await hevyImportHistoryForSync(profile);
    hevyUpdatePerformanceReferences(profile);
    for (const day of hevyActiveDays()) {
      const id = profile.dayRoutines?.[String(day.id)];
      if (!id) continue;
      const routine = await hevyFetchRoutineFresh(id);
      hevyRuntimeRoutines[id] = routine;
      hevyReconcileOccurrences(profile, day, routine);
    }
    hevySave(profile);
    const refreshedErrors = hevyValidateSetup(profile);
    if (refreshedErrors.length) {
      renderHevyExerciseMappings(); renderHevyDayMappings(); renderHevyControls();
      throw new Error('Hevy routine contents changed. Review the red mapping items. ' + refreshedErrors[0]);
    }
    // Plan against the freshly loaded notes and exercise order, not a stale
    // cached routine, so a new review cannot overwrite newer coaching notes.
  }
  const errors = hevyValidateSetup(profile);
  if (errors.length) throw new Error(errors.join(' '));
  const plans = hevyActiveDays().map(day => hevyPlanForDay(day, week, profile));
  const rows = [];
  const conflicts = [];
  for (const plan of plans) {
    const current = plan.routine;
    plan.routine = current;
    const merged = hevyMergeRoutine(plan);
    const projectedCurrent = hevyRoutineWriteProjection(current);
    const projectedMerged = hevyRoutineWriteProjection(merged);
    const targets = Object.entries(plan.assignments).map(([index, target]) => ({
      name: target.name,
      targetRpe: target.targetRpe,
      desired: target.desired,
      changed: hevyStableString(projectedMerged.exercises[index]) !== hevyStableString(projectedCurrent.exercises[index]),
    }));
    rows.push({ plan, merged, current, targets, changed: hevyStableString(projectedMerged) !== hevyStableString(projectedCurrent) });
  }
  hevyPreview = { week, rows, conflicts };
  hevyRenderPreview(rows, conflicts);
  hevySetStatus("Preview ready. No routine has been changed yet.");
  return hevyPreview;
}

async function hevyReviewRemoteChanges() {
  if (!hevyPreview?.conflicts.length) return;
  const profile = hevyMeta();
  const snapshots = { ...(profile.routineSnapshots || {}) };
  for (const row of hevyPreview.rows) snapshots[row.plan.routineId] = row.current;
  profile.routineSnapshots = snapshots;
  profile.enabled = false;
  hevySave(profile);
  await hevyReviewAllRoutines(false);
  renderHevyControls();
  hevySetStatus('Latest Hevy versions loaded for review. Check the red differences, then sync all days. No routines have been changed.');
}
async function hevyApplyPreview(enable) {
  const profile = hevyMeta();
  const errors = hevyValidateSetup(profile);
  if (errors.length) throw new Error(errors.join(" "));
  if (!hevyPreview) throw new Error("Review the full routine update before syncing.");
  if (Number($("#week").value) !== hevyPreview.week) throw new Error("The selected week changed. Review the routines again.");
  if (hevyPreview.conflicts.length) throw new Error("Resolve the listed Hevy conflicts before syncing.");
  const currentPlans = hevyActiveDays().map(day => hevyPlanForDay(day, hevyPreview.week, profile));
  if (currentPlans.length !== hevyPreview.rows.length || currentPlans.some((plan, index) => {
    const reviewed = hevyPreview.rows[index].plan;
    return plan.dayId !== reviewed.dayId || plan.routineId !== reviewed.routineId ||
      hevyStableString(plan.assignments) !== hevyStableString(reviewed.assignments);
  })) throw new Error("The plan or mappings changed after preview. Review the routines again before syncing.");
  const fresh = [];
  for (const row of hevyPreview.rows) {
    const current = await hevyFetchRoutineFresh(row.plan.routineId);
    hevyRuntimeRoutines[row.plan.routineId] = current;
    const day = hevyActiveDays().find(day => String(day.id) === row.plan.dayId);
    const issues = hevyReconcileOccurrences(profile, day, current);
    if (issues.length) throw new Error(issues.join(' '));
    const plan = hevyPlanForDay(day, hevyPreview.week, profile);
    const merged = hevyMergeRoutine(plan);
    fresh.push({ ...row, plan, current, merged, changed: hevyStableString(hevyRoutineWriteProjection(current)) !== hevyStableString(hevyRoutineWriteProjection(merged)) });
  }
  const newSnapshots = { ...(profile.routineSnapshots || {}) };
  let changedCount = 0;
  for (const row of fresh) {
    if (row.changed) {
      await hevyRequest("/api/hevy/routines/" + encodeURIComponent(row.plan.routineId), {
        method: "PUT",
        body: JSON.stringify({ routine: hevyRoutineWriteProjection(row.merged) }),
      });
      const updated = await hevyFetchRoutineFresh(row.plan.routineId);
      newSnapshots[row.plan.routineId] = updated;
      changedCount++;
    } else {
      newSnapshots[row.plan.routineId] = row.current;
    }
    profile.routineSnapshots = { ...newSnapshots };
    hevySave(profile);
  }
  profile.enabled = enable || profile.enabled;
  profile.autoSync = false;
  profile.lastSync = new Date().toISOString();
  profile.syncStatus = "success";
  profile.syncError = null;
  hevySave(profile);
  hevyRenderPreview(fresh, [], true);
  hevyPreview = null;
  $("#hevyEnableSync").hidden = true;
  renderHevyControls();
  hevySetStatus("Prepared " + fresh.length + " Hevy routines for week " + (Number($("#week").value) || 1) + ". " + changedCount + " changed.");
  return { count: fresh.length, changedCount };
}
async function hevyConfirmInitialSync() {
  if (hevySyncBusy) return;
  hevySyncBusy = true;
  renderHevyControls();
  const profile = hevyMeta();
  if (profile) {
    profile.syncStatus = "syncing";
    profile.syncError = null;
    profile.lastSyncAttempt = new Date().toISOString();
    hevySave(profile);
    hevyRenderCurrentState();
  }
  try {
    return await hevyApplyPreview(true);
  } catch (error) {
    if (profile) {
      profile.syncStatus = "failed";
      profile.syncError = error.message;
      profile.lastSyncAttempt = profile.lastSyncAttempt || new Date().toISOString();
      hevySave(profile);
    }
    throw error;
  } finally {
    hevySyncBusy = false;
    renderHevyControls();
  }
}
async function hevySyncAll(reason = "manual") {
  if (hevySyncBusy) return;
  hevySyncBusy = true;
  renderHevyControls();
  $("#hevyTodaySync").disabled = true;
  $("#hevyTodaySync").textContent = "Syncing Hevy…";
  try {
    const profile = hevyMeta();
    if (!profile) throw new Error('Connect to Hevy before refreshing.');
    if (!hevyRuntimeAccount || String(profile.accountId) !== String(hevyRuntimeAccount)) throw new Error("Connect to the mapped Hevy account before refreshing.");
    profile.syncStatus = "syncing";
    profile.syncError = null;
    profile.lastSyncAttempt = new Date().toISOString();
    hevySave(profile);
    hevyRenderCurrentState();
    hevyPreview = null;
    $('#hevyEnableSync').hidden = true;
    $('#hevyReviewRemoteChanges').hidden = true;
    hevySetStatus("Importing Hevy performance before calculating prescriptions…");
    // Do not send prescriptions based on stale performance if history fails.
    await hevyImportHistoryForSync(profile);
    hevyUpdatePerformanceReferences(profile);
    delete profile.routineTargets; // Migrate the obsolete inbound-prescription cache.
    hevySave(profile);
    hevySetStatus('Sending the app’s prescriptions to matched Hevy routines…');
    const outcomes = await hevySyncPrescriptions(profile);
    const failures = outcomes.filter(result => result.error).map(result => result.error);
    const skipped = outcomes.filter(result => result.skipped).map(result => result.skipped);
    profile.syncNotice = skipped.length ? skipped.join(" ") : null;
    profile.lastSync = new Date().toISOString();
    profile.syncStatus = failures.length ? "partial" : "success";
    profile.syncError = failures.length ? failures.join(" ") : null;
    hevySave(profile);
    hevyRenderCurrentState();
    renderToday();
    renderHistory();
    renderHevyDayMappings();
    const message = failures.length ? "Sync partially completed. " + failures.join(" ") : "Synced Hevy performance and sent the app’s prescriptions to matched exercises.";
    hevySetStatus(message + (skipped.length ? " " + skipped.join(" ") : ""), failures.length > 0);
  } catch (error) {
    const profile = hevyMeta();
    if (profile) {
      profile.syncStatus = "failed";
      profile.syncError = error.message;
      profile.lastSyncAttempt = profile.lastSyncAttempt || new Date().toISOString();
      hevySave(profile);
    }
    hevySetStatus(error.message, true);
  } finally {
    hevySyncBusy = false;
    renderHevyControls();
  }
}
// Only completed Hevy sets establish the strength reference. Routine targets
// are output from this app, and must never become its training input.
function hevyUpdatePerformanceReferences(profile, now = Date.now()) {
  const prefix = 'hevy:' + encodeURIComponent(String(profile.accountId)) + ':';
  const cutoff = Date.parse(profile.importedRangeStart);
  const performance = {};
  for (const exercise of hevyActiveExercises()) {
    const weeklyBest = Array(6).fill(null);
    for (const set of state.log) {
      const date = Date.parse(set.date), estimate = Number(set.e1rm);
      if (set.exId !== exercise.id || !String(set.hevySourceKey || '').startsWith(prefix) ||
          date < cutoff || date > now || !Number.isFinite(date) || !(estimate > 0) || !Number.isFinite(estimate)) continue;
      const week = Math.floor((now - date) / (7 * 86400000));
      if (week < 6) weeklyBest[week] = Math.max(weeklyBest[week] || 0, estimate);
    }
    const reference = Math.max(...weeklyBest.map(value => value || 0));
    if (!reference) continue; // No recent measurements: preserve the existing TM.
    exercise.tm = reference;
    performance[String(exercise.id)] = { reference, weeklyBest,
      changePercent: weeklyBest[0] && weeklyBest[1] ? (weeklyBest[0] / weeklyBest[1] - 1) * 100 : null };
  }
  profile.performance = performance;
  persist();
  hevySave(profile);
}

function hevyReconcileOccurrences(profile, day, routine) {
  const dayId = String(day.id), occurrences = {}, taken = new Set(), issues = [];
  (state.templates[dayId] || []).forEach((item, itemIndex) => {
    const exercise = state.exercises.find(ex => ex.id === item.exId);
    const expected = profile.exerciseMap?.[String(item.exId)];
    const candidates = (routine.exercises || []).map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => expected && String(entry.exercise_template_id) === String(expected));
    const saved = profile.dayOccurrences?.[dayId]?.[String(itemIndex)];
    const occurrence = saved != null && candidates.some(candidate => candidate.index === Number(saved)) ? Number(saved)
      : candidates.length === 1 ? candidates[0].index : null;
    if (!exercise || occurrence == null || taken.has(occurrence)) {
      issues.push('Match ' + (exercise?.name || 'the missing exercise') + ' in ' + day.name + ' manually.');
      return;
    }
    taken.add(occurrence);
    occurrences[String(itemIndex)] = occurrence;
  });
  profile.dayOccurrences = { ...(profile.dayOccurrences || {}), [dayId]: occurrences };
  return issues;
}

async function hevySyncPrescriptions(profile) {
  const days = hevyActiveDays();
  const week = Number($('#week').value) || 1;
  const outcomes = [];
  for (const day of days) {
    const dayId = String(day.id);
    const routineId = String(profile.dayRoutines?.[dayId]);
    try {
      if (!profile.dayRoutines?.[dayId]) {
        outcomes.push({ dayId, changed: false, skipped: 'Skipped ' + day.name + ': no matched Hevy routine.' });
        continue;
      }
      if (days.some(other => String(other.id) !== dayId && String(profile.dayRoutines?.[String(other.id)]) === routineId)) {
        throw new Error('Assign ' + day.name + ' its own Hevy routine.');
      }
      const routine = await hevyFetchRoutineFresh(routineId);
      hevyRuntimeRoutines[routineId] = routine;
      const issues = hevyReconcileOccurrences(profile, day, routine);
      const matchedItems = new Set(Object.keys(profile.dayOccurrences[dayId]));
      if (!matchedItems.size) {
        hevySave(profile);
        outcomes.push({ dayId, changed: false, skipped: 'Skipped ' + day.name + ': no matched exercises. ' + issues.join(' ') });
        continue;
      }
      const plan = hevyPlanForDay(day, week, profile, matchedItems);
      const merged = hevyMergeRoutine(plan);
      const changed = hevyStableString(hevyRoutineWriteProjection(routine)) !== hevyStableString(hevyRoutineWriteProjection(merged));
      if (changed) await hevyRequest('/api/hevy/routines/' + encodeURIComponent(routineId), {
        method: 'PUT', body: JSON.stringify({ routine: hevyRoutineWriteProjection(merged) }),
      });
      hevyRuntimeRoutines[routineId] = changed ? await hevyFetchRoutineFresh(routineId) : routine;
      profile.routineSnapshots = { ...(profile.routineSnapshots || {}), [routineId]: hevyRuntimeRoutines[routineId] };
      hevySave(profile);
      outcomes.push({ dayId, changed, ...(issues.length ? { skipped: 'Skipped unmatched exercises in ' + day.name + ': ' + issues.join(' ') } : {}) });
    } catch (error) {
      outcomes.push({ dayId, error: 'Could not sync ' + day.name + ': ' + error.message });
    }
  }
  return outcomes;
}

async function hevyImportHistoryForSync(profile) {
  const weeks = hevyImportLookbackWeeks();
  const importTime = Date.now();
  const workouts = await hevyFetchPages("/api/hevy/workouts", null, "workouts", 10, 100);
  const fullHistory = [];
  for (const listed of workouts) {
    const listedAt = Date.parse(listed.start_time || listed.created_at || "");
    if (Number.isFinite(listedAt) && (listedAt < importTime - weeks * 7 * 86400000 || listedAt > importTime)) continue;
    const detail = Array.isArray(listed.exercises) ? listed : await hevyRequest("/api/hevy/workouts/" + encodeURIComponent(listed.id));
    const workout = detail.workout || detail;
    fullHistory.push({ ...workout, id: workout.id || listed.id });
  }
  const imported = hevyBuildImportedLog(fullHistory, profile, importTime, weeks);
  const rangeStart = new Date(imported.cutoff).toISOString();
  hevyReplaceImportedLog(imported.entries, profile.accountId, rangeStart);
  persist();
  profile.imports = imported.recentWorkouts;
  profile.importedSummary = { best: imported.best, count: imported.workoutCount, setCount: imported.entries.length };
  hevyRenderImport(imported.best, imported.workoutCount, imported.entries.length);
  profile.importedRangeStart = new Date(imported.cutoff).toISOString();
  profile.importedLookbackWeeks = weeks;
  profile.lastImportAt = new Date(importTime).toISOString();
  profile.lastImportedSetCount = imported.entries.length;
  profile.lastImportProgressed = false;
  hevySave(profile);
}

function hevyTodaySync() {
  const profile = hevyMeta();
  if (!hevyRuntimeAccount || !profile) {
    document.querySelector?.('.tab[data-page="settings"]')?.click?.();
    $("#hevyWizard").hidden = false;
    hevySetStatus(!hevyRuntimeAccount
      ? "Connect your Hevy account and finish setup here before syncing."
      : "Connect to Hevy before refreshing.");
    $("#hevySettings").scrollIntoView?.({ behavior: "smooth", block: "start" });
    return;
  }
  return hevySyncAll("manual");
}
function hevyTodayImport() {
  const profile = hevyMeta();
  if (!hevyRuntimeAccount || !profile || String(profile.accountId) !== String(hevyRuntimeAccount)) {
    $("#hevyWizard").hidden = false;
    hevySetStatus("Connect to Hevy and finish exercise/day mapping before importing training history.");
    $("#hevySettings").scrollIntoView?.({ behavior: "smooth", block: "start" });
    return;
  }
  return hevyImport();
}
function renderHevyControls() {
  const profile = hevyMeta();
  const errors = hevyValidateSetup(profile);
  $("#hevyPreview").disabled = errors.length > 0;
  $('#hevyEnableSync').disabled = hevySyncBusy;
  $('#hevyAutoMatch').disabled = hevySyncBusy;
  $('#hevyPreview').disabled = hevySyncBusy || errors.length > 0;
  $("#hevyTodaySync").disabled = hevySyncBusy;
  $("#hevyTodaySync").textContent = hevySyncBusy ? "Syncing Hevy…" : "Sync all days with Hevy";
  $('#hevyRefreshFromSettings').disabled = hevySyncBusy;
  const summary = $('#hevyAutoMatchSummary');
  summary.textContent = errors.length ? errors.length + ' unmatched setup items. Matched exercises can sync; unmatched items will be skipped.' :
    hevyActiveExercises().length + ' exercises and ' + hevyActiveDays().length + ' days matched. Sync imports performance, then sends app prescriptions.';
  summary.className = errors.length ? 'tiny hevy-note' : 'tiny good';
}
function hevySaveImportSummary(records, summary, count, setCount) {
  const profile = hevyMeta();
  if (!profile) return;
  profile.imports = records;
  profile.importedSummary = { best: summary, count, setCount };
  hevySave(profile);
}
function hevyRenderImport(summary, count, setCount = 0) {
  const lines = Object.values(summary || {}).map(item => item.name + ": " + item.value.toFixed(1) + " " + state.unit + " from " + item.weight.toFixed(1) + " " + state.unit + " × " + item.reps + " @ RPE " + item.rpe + " (" + item.workout + ", " + (item.date || "date unavailable") + ")");
  $("#hevyResults").textContent = "Imported " + setCount + " mapped working sets from " + count + " recent workouts into the LiftTracker log. Best imported estimated 1RM by exercise:\n" + (lines.join("\n") || "No eligible mapped sets found.");
}
function hevyImportLookbackWeeks() {
  const requested = Number($("#hevyLookbackWeeks").value);
  const weeks = Number.isInteger(requested) ? Math.min(6, Math.max(1, requested)) : 6;
  $("#hevyLookbackWeeks").value = String(weeks);
  return weeks;
}
function hevyBuildImportedLog(workouts, profile, now = Date.now(), weeks = 6) {
  const cutoff = now - weeks * 7 * 86400000;
  const localByTemplate = new Map(Object.entries(profile.exerciseMap || {}).map(([localId, templateId]) => [String(templateId), Number(localId)]));
  const localExercises = (state.exercises || []).map(exercise => ({ id: exercise.id, title: exercise.name }));
  const dayByRoutine = new Map(Object.entries(profile.dayRoutines || {}).map(([dayId, routineId]) => [String(routineId), Number(dayId)]));
  const entries = [];
  const recentWorkouts = {};
  const best = {};
  for (const workout of workouts) {
    const timestamp = Date.parse(workout.start_time || workout.created_at || "");
    if (!Number.isFinite(timestamp) || timestamp < cutoff || timestamp > now) continue;
    const workoutId = String(workout.id || "");
    if (!workoutId) continue;
    recentWorkouts[workoutId] = workout;
    const occurrences = new Map();
    for (const exercise of workout.exercises || []) {
      const templateId = String(exercise.exercise_template_id || exercise.id || "");
      if (!templateId) continue;
      // History can come from any routine or an ad hoc workout. Keep these
      // name matches local to importing; they must not change outgoing mappings.
      if (!localByTemplate.has(templateId)) {
        const name = exercise.title || exercise.name || profile.templateNames?.[templateId];
        const match = name && hevyAutomaticExerciseMatch(name, localExercises, new Set());
        if (match) localByTemplate.set(templateId, Number(match.id));
      }
      if (!localByTemplate.has(templateId)) continue;
      const localId = localByTemplate.get(templateId);
      const occurrence = occurrences.get(templateId) || 0;
      occurrences.set(templateId, occurrence + 1);
      (exercise.sets || []).forEach((set, setIndex) => {
        const reps = Number(set.reps);
        const weightKg = Number(set.weight_kg);
        const type = String(set.type || "normal").toLowerCase();
        if (!Number.isInteger(reps) || reps < 1 || !(weightKg > 0) || type === "warmup" || !["normal", "failure", "drop", "dropset", "myorep"].includes(type)) return;
        const providedRpe = Number(set.rpe);
        const rpe = Number.isFinite(providedRpe) && providedRpe >= 1 && providedRpe <= 10 ? providedRpe : 10;
        const weight = state.unit === "lb" ? weightKg * 2.2046226218 : weightKg;
        const id = templateId;
        const e1rm = calculateE1RM(weight, reps, rpe);
        const name = profile.templateNames?.[id] || exercise.title || exercise.name || id;
        const sourcePrefix = "hevy:" + encodeURIComponent(String(profile.accountId)) + ":";
        entries.push({
          exId: localId,
          date: new Date(timestamp).toISOString(),
          weight,
          reps,
          rpe,
          e1rm,
          targetRpe: null,
          day: dayByRoutine.get(String(workout.routine_id || workout.routine_template_id)) ?? null,
          hevySourceKey: sourcePrefix + workoutId + ":" + id + ":" + occurrence + ":" + setIndex,
        });
        if (!best[id] || e1rm > best[id].value) best[id] = {
          value: e1rm, name, date: workout.start_time || workout.created_at || "", rpe, weight, reps,
          workout: workout.title || "Hevy workout",
        };
      });
    }
  }
  return { entries, recentWorkouts, best, workoutCount: Object.keys(recentWorkouts).length, cutoff };
}
function hevyReplaceImportedLog(entries, accountId, rangeStart) {
  const prefix = "hevy:" + encodeURIComponent(String(accountId)) + ":";
  const cutoff = Date.parse(rangeStart);
  state.log = state.log.filter(entry => {
    if (!String(entry.hevySourceKey || "").startsWith(prefix)) return true;
    const timestamp = Date.parse(entry.date);
    return !Number.isFinite(cutoff) || !Number.isFinite(timestamp) || timestamp < cutoff;
  });
  state.log.push(...entries);
  state.log.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}
async function hevyImport() {
  if (hevyImportBusy) return;
  const output = $("#hevyResults");
  const profile = hevyMeta();
  if (!profile || !hevyRuntimeAccount || String(profile.accountId) !== String(hevyRuntimeAccount)) {
    output.textContent = "Connect to the mapped Hevy account first.";
    return;
  }
  const weeks = hevyImportLookbackWeeks();
  const importTime = Date.now();
  hevyImportBusy = true;
  $("#hevyImport").disabled = true;
  $("#hevyTodayImport").disabled = true;
  $("#hevyImport").textContent = "Importing recent history…";
  $("#hevyTodayImport").textContent = "Importing Hevy history…";
  output.textContent = "Loading Hevy workout history for the last " + weeks + " weeks…";
  try {
    const workouts = await hevyFetchPages("/api/hevy/workouts", null, "workouts", 10, 100);
    const fullHistory = [];
    for (const listed of workouts) {
      const listedAt = Date.parse(listed.start_time || listed.created_at || "");
      if (Number.isFinite(listedAt) && (listedAt < importTime - weeks * 7 * 86400000 || listedAt > importTime)) continue;
      const detail = Array.isArray(listed.exercises) ? listed : await hevyRequest("/api/hevy/workouts/" + encodeURIComponent(listed.id));
      const workout = detail.workout || detail;
      fullHistory.push({ ...workout, id: workout.id || listed.id });
    }
    const imported = hevyBuildImportedLog(fullHistory, profile, importTime, weeks);
    const previousRange = Date.parse(profile.importedRangeStart || "");
    const rangeStart = new Date(Math.min(imported.cutoff, Number.isFinite(previousRange) ? previousRange : imported.cutoff)).toISOString();
    hevyReplaceImportedLog(imported.entries, profile.accountId, rangeStart);
    persist();
    hevySaveImportSummary(imported.recentWorkouts, imported.best, imported.workoutCount, imported.entries.length);
    profile.importedRangeStart = new Date(imported.cutoff).toISOString();
    profile.importedLookbackWeeks = weeks;
    profile.lastImportAt = new Date(importTime).toISOString();
    profile.lastImportedSetCount = imported.entries.length;
    profile.lastImportProgressed = false;
    hevySave(profile);
    hevyRenderImport(imported.best, imported.workoutCount, imported.entries.length);
    if (imported.entries.length && typeof closeWeek === "function") {
      profile.lastImportProgressed = closeWeek("Import added " + imported.entries.length + " mapped sets from the last " + weeks + " weeks. Close this week and progress Training Maxes using LiftTracker's existing rules?") === true;
    }
    hevySave(profile);
    hevyRenderCurrentState();
  } catch (error) {
    output.textContent = error.message;
  } finally {
    hevyImportBusy = false;
    $("#hevyImport").disabled = false;
    $("#hevyTodayImport").disabled = false;
    $("#hevyImport").textContent = "Import recent Hevy sets & close week";
    $("#hevyTodayImport").textContent = "Import Hevy history & close week";
  }
}
function hevyRenderCachedImport() {
  const profile = hevyMeta();
  if (profile?.importedSummary) hevyRenderImport(profile.importedSummary.best, profile.importedSummary.count, profile.importedSummary.setCount || 0);
}
function renderHevy() {
  const profile = hevyMeta();
  if (!profile || !hevyRuntimeAccount || profile.accountId !== hevyRuntimeAccount) {
    $("#hevyWizard").hidden = true;
    $("#hevyStatus").textContent = "Connect to load account-specific mappings.";
    return;
  }
  $("#hevyWizard").hidden = false;
  hevyRuntimeTemplateNames = profile.templateNames || hevyRuntimeTemplateNames;
  renderHevyExerciseMappings();
  renderHevyDayMappings();
  renderHevyControls();
  hevyRenderCachedImport();
}
function initHevy() {
  $("#hevyConnect").onclick = () => hevyConnect();
  $('#hevyAutoMatch').onclick = hevyAutoMatchAndReview;
  $('#hevyReviewRemoteChanges').onclick = () => hevyReviewRemoteChanges().catch(error => hevySetStatus(error.message, true));
  $("#hevySaveKey").onclick = async () => {
    const field = $("#hevyApiKey");
    const candidate = field.value.trim();
    if (!candidate) return hevySetStatus("Enter your Hevy API key first.");
    if (hevyIsAndroid()) {
      try {
        await hevyRequest("/api/hevy/user/info", {}, candidate);
        const secureStore = hevySecureStore();
        if (!secureStore) throw new Error("Secure key storage is unavailable in this Android build. Update or reinstall the app.");
        await secureStore.saveApiKey({ apiKey: candidate });
        hevyRuntimeKey = candidate;
        hevyKeySavedSecurely = true;
        hevySecureStorageIssue = "";
        field.value = "";
        await hevyConnect();
      } catch (error) {
        field.value = "";
        hevySetStatus(error.message, true);
      }
    } else {
      try {
        await hevyRequest("/api/key", { method: "POST", body: JSON.stringify({ api_key: candidate }) });
        field.value = "";
        await hevyConnect();
      } catch (error) { hevySetStatus(error.message, true); }
    }
  };
  $("#hevyForgetKey").onclick = async () => {
    if (hevyIsAndroid()) {
      try {
        const secureStore = hevySecureStore();
        if (!secureStore) throw new Error("Secure key storage is unavailable in this Android build.");
        await secureStore.deleteApiKey();
        hevyRuntimeKey = "";
        hevyKeySavedSecurely = false;
        hevySecureStorageIssue = "";
        hevyConnectionSource = "none";
        hevyRuntimeAccount = null;
        $("#hevyApiKey").value = "";
        $("#hevyWizard").hidden = true;
        hevySetStatus("Saved key removed. Enter it again to reconnect; mappings remain saved on this device.");
      } catch (error) { hevySetStatus(error.message, true); }
      return;
    }
    try {
      const status = await hevyRequest("/api/key", { method: "DELETE", body: "{}" });
      $("#hevyApiKey").value = "";
      if (status.configured) await hevyConnect();
      else { hevyRuntimeAccount = null; $("#hevyWizard").hidden = true; hevySetStatus("Entered key forgotten. No companion key is configured."); }
    } catch (error) { hevySetStatus(error.message, true); }
  };
  $("#hevySaveExerciseMap").onclick = () => {
    try { hevySaveExerciseMappings(); } catch (error) { hevySetStatus(error.message, true); }
  };
  $("#hevySaveDayMap").onclick = () => {
    try { hevySaveDayMappings(); } catch (error) { hevySetStatus(error.message, true); }
  };
  $("#hevyPreview").onclick = () => hevyReviewAllRoutines().catch(error => hevySetStatus(error.message, true));
  $("#hevyEnableSync").onclick = () => hevyConfirmInitialSync().catch(error => hevySetStatus(error.message, true));
  $("#hevyTodaySync").onclick = hevyTodaySync;
  $('#hevyRefreshFromSettings').onclick = hevyTodaySync;
  $("#hevyResetSetup").onclick = () => {
    const profile = hevyMeta();
    if (!profile) return;
    profile.exerciseMap = {};
    profile.dayRoutines = {};
    profile.dayOccurrences = {};
    profile.routineSnapshots = {};
    profile.enabled = false;
    profile.lastSync = null;
    hevySave(profile);
    renderHevy();
    hevySetStatus("Mappings cleared. Reconfirm exercises and days before syncing.");
  };
  $("#hevyImport").onclick = hevyImport;
  $("#hevyTodayImport").onclick = hevyTodayImport;
  renderHevy();
  hevyRenderCurrentState();
  // Ignore legacy auto-sync preferences from earlier versions. Sync is command-only.
  const profile = hevyMeta();
  if (profile?.autoSync) { profile.autoSync = false; hevySave(profile); }
  const oldRenderToday = window.renderToday;
  if (typeof oldRenderToday === "function" && !oldRenderToday._hevyWrapped) {
    const wrapped = function () {
      hevyPreview = null;
      const result = oldRenderToday.apply(this, arguments);
      hevyRenderCurrentState();
      return result;
    };
    wrapped._hevyWrapped = true;
    window.renderToday = wrapped;
  }
  const oldPersist = window.persist;
  if (typeof oldPersist === "function" && !oldPersist._hevyWrapped) {
    const wrapped = function () {
      hevyPreview = null;
      const result = oldPersist.apply(this, arguments);
      hevyRenderCurrentState();
      return result;
    };
    wrapped._hevyWrapped = true;
    window.persist = wrapped;
  }
  if (hevyIsAndroid()) return hevyRestoreSavedKey();
}
