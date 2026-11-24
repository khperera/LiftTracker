/* ---------- Day Management ---------- */
function updateDayDropdown() {
  const week = Number($('#week').value) || 1;
  const daySelect = $('#day');
  const previousDayId = daySelect.value ? getDayIdFromDayValue(daySelect.value) : NaN;
  daySelect.innerHTML = '';

  state.days.forEach(day => {
    const option = document.createElement('option');
    option.value = `${week}-${day.id}`;
    option.textContent = `Week ${week} - ${day.name}`;
    daySelect.appendChild(option);
  });

  if (state.days.some(day => day.id === previousDayId)) {
    daySelect.value = `${week}-${previousDayId}`;
  }
}

function getDayIdFromDayValue(dayValue) {
  const parts = dayValue.split('-');
  return Number(parts[1]);
}

function getDayName(dayId) {
  const day = state.days.find(d => d.id === dayId);
  return day ? day.name : '?';
}

function getCurrentDayIndex() {
  const dayValue = $('#day').value;
  const dayId = getDayIdFromDayValue(dayValue);
  return state.days.findIndex(d => d.id === dayId);
}

function advanceDay() {
  let week = Number($('#week').value);
  let currentIndex = getCurrentDayIndex();

  if (currentIndex === state.days.length - 1) { // Last day
    const cycleLength = state.cycleLength || 6;
    week = week === cycleLength ? 1 : week + 1;
    $('#week').value = week;
    updateDayDropdown();
    $('#day').value = `${week}-${state.days[0].id}`;
  } else {
    currentIndex++;
    $('#day').value = `${week}-${state.days[currentIndex].id}`;
  }

  renderToday();
  saveLastSession();
}

/* ---------- Page Rendering Functions ---------- */
function renderToday() {
  $('#unit').value = state.unit;

  const week = Number($('#week').value) || 1;
  const dayValue = $('#day').value;
  const dayId = getDayIdFromDayValue(dayValue);
  const dayName = getDayName(dayId);

  $('#todayTitle').textContent = `Week ${week} - ${dayName}`;

  const container = $('#todayList');
  container.innerHTML = '';

  const templateItems = state.templates[String(dayId)] || [];

  if (templateItems.length === 0) {
    container.innerHTML = '<div class="tiny">No exercises in this template yet.</div>';
    return;
  }

  templateItems.forEach((item, itemIndex) => {
    const exercise = state.exercises.find(ex => ex.id === item.exId);
    if (!exercise) return;

    // Get RPE from schedule (overrides template RPE)
    const scheduledRPE = getRPEForExercise(week, dayId, exercise.cat);

    // Get target reps from rep progression
    let targetReps = calculateTargetReps(exercise.id, week, dayId, exercise.cat);

    let prescribedLoad = prescribeLoad(exercise.tm, targetReps, scheduledRPE, state.unit, state.settings.minJump);
    let prescribedSets = item.sets;
    const hevyTarget = typeof hevyRoutineTargetForDay === 'function' ? hevyRoutineTargetForDay(dayId, itemIndex) : null;
    const formatHevyWeight = weight => String(Number(weight.toFixed(2)));
    const hevyTargetSummary = hevyTarget?.length ? hevyTarget.map(set => formatHevyWeight(set.weight) + ' x ' + set.reps).join('; ') : '';
    if (hevyTarget?.length) {
      prescribedLoad = hevyTarget[0].weight;
      targetReps = hevyTarget[0].reps;
      prescribedSets = hevyTarget.length;
    }

    let prescribedSets_myo = 13;
    let prescribedLoad_myo = prescribeLoad(exercise.tm, prescribedSets_myo, scheduledRPE, state.unit, state.settings.minJump);

const exerciseCard = document.createElement('div');
    exerciseCard.className = 'card';
    exerciseCard.innerHTML = `
      <div class="row" style="justify-content: space-between; align-items: center;">
      <div>
        <div><strong>${exercise.name}</strong> <span class="pill">${exercise.cat}</span></div>
        <div class="tiny">TM ${fmt(exercise.tm)} ${state.unit} - ${hevyTarget?.length ? 'Hevy routine sets' : 'Expected'}: <b>${hevyTarget?.length ? hevyTargetSummary : fmt(prescribedLoad) + ' x ' + targetReps + ' x ' + prescribedSets}</b> ${hevyTarget?.length ? '(synced from Hevy)' : '@ RPE ' + scheduledRPE}</div>
        <div class="tiny">${hevyTarget?.length ? 'Local myorep suggestion' : 'Myorep load'}: <b>${fmt(prescribedLoad_myo)}</b> @ RPE ${scheduledRPE}</div>
      </div>
      <div class="row">
        <div><label>Weight</label><input type="number" step="0.5" value="${hevyTarget?.length ? formatHevyWeight(prescribedLoad) : fmt(prescribedLoad)}" style="width: 110px;" class="weight-input"></div>
        <div><label>Reps</label><input type="number" value="${targetReps}" style="width: 80px;" class="reps-input"></div>
        <div><label>RPE</label><input type="number" step="0.5" value="${scheduledRPE}" style="width: 80px;" class="rpe-input"></div>
        <div><label>&nbsp;</label><button class="log-btn">Add Set</button></div>
      </div>
      </div>
      <div class="tiny feedback" style="margin-top: 6px;" hidden></div>
    `;

    // Add event listener for logging sets
    exerciseCard.querySelector('.log-btn').onclick = () => {
      const weight = Number(exerciseCard.querySelector('.weight-input').value);
      const reps = Number(exerciseCard.querySelector('.reps-input').value);
      const rpe = Number(exerciseCard.querySelector('.rpe-input').value);

      const feedback = exerciseCard.querySelector('.feedback');
      if (!Number.isFinite(weight) || weight <= 0 || !Number.isInteger(reps) || reps <= 0 ||
          !Number.isFinite(rpe) || rpe < 1 || rpe > 10) {
        feedback.hidden = false;
        feedback.textContent = 'Enter a positive weight, whole reps, and RPE from 1 to 10.';
        return;
      }

      const e1rm = calculateE1RM(weight, reps, rpe);
      if (!Number.isFinite(e1rm)) {
        feedback.hidden = false;
        feedback.textContent = 'These values are too large. Check the weight and reps.';
        return;
      }

      // Log the set
      state.log.unshift({
        date: new Date().toISOString(),
        exId: exercise.id,
        weight: weight,
        reps: reps,
        rpe: rpe,
        e1rm: e1rm,
        week: week,
        day: dayId,
        targetRpe: scheduledRPE // Store target for progression analysis
      });

      persist();

      // Calculate next set suggestion using scheduled RPE as target
      const adjustmentFactor = getNextSetAdjustment(scheduledRPE, rpe, reps, targetReps);
      const nextWeight = roundToPlates(weight * adjustmentFactor, state.unit, state.settings.minJump);

      // Show feedback
      feedback.hidden = false;
      feedback.innerHTML = `Logged! e1RM: <b>${e1rm.toFixed(1)}</b>. Next set suggestion: <b>${fmt(nextWeight)}</b> ${state.unit}`;

      // Update weight input for next set
      exerciseCard.querySelector('.weight-input').value = fmt(nextWeight);

      renderHistory();
    };

    container.appendChild(exerciseCard);
  });
}

function renderTemplates() {
  const container = $('#templatesContainer');
  if (!container) return;
  container.innerHTML = '';

  state.days.forEach(day => {
    const card = document.createElement('div');
    card.className = 'card';

    // Header with editable name and delete button
    const header = document.createElement('div');
    header.className = 'row';
    header.style.cssText = 'justify-content:space-between;align-items:center;margin-bottom:8px;';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.value = day.name;
    nameInput.style.cssText = 'font-size:1.1em;font-weight:bold;background:transparent;border:1px solid var(--muted);color:var(--text);padding:4px 8px;border-radius:6px;width:200px;';
    nameInput.onchange = () => {
      const newName = nameInput.value.trim();
      if (newName) {
        day.name = newName;
        persist();
        updateDayDropdown();
      } else {
        nameInput.value = day.name;
      }
    };

    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = 'Delete Day';
    deleteBtn.style.cssText = 'color:var(--bad);border-color:var(--bad);';
    deleteBtn.onclick = () => {
      if (state.days.length <= 1) {
        alert('You must have at least one day.');
        return;
      }
      if (confirm(`Delete "${day.name}" and all its exercises?`)) {
        state.days = state.days.filter(d => d.id !== day.id);
        delete state.templates[String(day.id)];
        persist();
        renderTemplates();
        updateDayDropdown();
        renderToday();
      }
    };

    header.appendChild(nameInput);
    header.appendChild(deleteBtn);
    card.appendChild(header);

    // Exercise rows
    const exercisesContainer = document.createElement('div');
    const templateItems = state.templates[String(day.id)] || [];

    templateItems.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.style.marginBottom = '8px';
      row.innerHTML = `
        <div>
          <label>Exercise</label>
          <select class="exercise-select"></select>
        </div>
        <div><label>Reps</label><input class="reps-input" type="number" value="${item.reps}" style="width: 80px;"></div>
        <div><label>RPE</label><input class="rpe-input" type="number" step="0.5" value="${item.rpe}" style="width: 80px;"></div>
        <div><label>Sets</label><input class="sets-input" type="number" value="${item.sets}" style="width: 80px;"></div>
        <div><label>&nbsp;</label><button class="delete-btn">Delete</button></div>
      `;

      // Populate exercise dropdown
      const exerciseSelect = row.querySelector('.exercise-select');
      state.exercises.forEach(ex => {
        const option = document.createElement('option');
        option.value = ex.id;
        option.textContent = ex.name;
        if (ex.id === item.exId) option.selected = true;
        exerciseSelect.appendChild(option);
      });

      // Add event listeners
      exerciseSelect.onchange = () => {
        item.exId = Number(exerciseSelect.value);
        persist();
      };

      row.querySelector('.reps-input').onchange = (e) => {
        item.reps = Number(e.target.value);
        persist();
      };

      row.querySelector('.rpe-input').onchange = (e) => {
        item.rpe = Number(e.target.value);
        persist();
      };

      row.querySelector('.sets-input').onchange = (e) => {
        item.sets = Number(e.target.value);
        persist();
      };

      row.querySelector('.delete-btn').onclick = () => {
        templateItems.splice(index, 1);
        persist();
        renderTemplates();
      };

      exercisesContainer.appendChild(row);
    });

    card.appendChild(exercisesContainer);

    // Add exercise button
    const addBtn = document.createElement('button');
    addBtn.textContent = '+ Add Exercise';
    addBtn.onclick = () => addTemplateRow(String(day.id));
    card.appendChild(addBtn);

    container.appendChild(card);
  });
}

function renderExercises() {
  const tbody = $('#exTable tbody');
  tbody.innerHTML = '';

  state.exercises.forEach(exercise => {
    const row = document.createElement('tr');
    const repRange = getExerciseRepRange(exercise.id);
    row.innerHTML = `
      <td>${exercise.name}</td>
      <td>${exercise.cat}</td>
      <td><input type="number" step="0.5" value="${exercise.tm}" style="width: 100px;"></td>
      <td>${repRange.min}-${repRange.max} reps</td>
      <td><button class="delete-btn">Delete</button></td>
    `;

    // Add event listeners
    row.querySelector('input').onchange = (e) => {
      exercise.tm = Number(e.target.value);
      persist();
    };

    row.querySelector('.delete-btn').onclick = () => {
      if (confirm('Delete exercise and remove from templates?')) {
        // Remove from templates
        Object.keys(state.templates).forEach(templateKey => {
          state.templates[templateKey] = state.templates[templateKey].filter(item => item.exId !== exercise.id);
        });

        // Remove exercise and rep ranges
        state.exercises = state.exercises.filter(ex => ex.id !== exercise.id);
        delete state.exerciseRepRanges[exercise.id];

        persist();
        renderExercises();
        renderTemplates();
        renderToday();
      }
    };

    tbody.appendChild(row);
  });
}

function renderHistory() {
  const tbody = $('#logTable tbody');
  tbody.innerHTML = '';

  // Show last 100 sets
  state.log.map((set, idx) => ({ set, idx }))
    .sort((a, b) => Date.parse(b.set.date) - Date.parse(a.set.date) || a.idx - b.idx)
    .slice(0, 100).forEach(({ set, idx }) => {
    const exercise = state.exercises.find(ex => ex.id === set.exId);
    const row = document.createElement('tr');
    const date = new Date(set.date);

    row.innerHTML = `
      <td>${date.toLocaleDateString()} ${date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}</td>
      <td>${exercise?.name || '?'}</td>
      <td>${fmt(set.weight)}×${set.reps}@${set.rpe}</td>
      <td>${set.e1rm.toFixed(1)}</td>
      <td><button class="del-set-btn tiny" style="padding:2px 8px; color:var(--bad); border-color:var(--bad);">✕</button></td>
    `;

    row.querySelector('.del-set-btn').onclick = () => {
      if (confirm('Delete this logged set?')) {
        state.log.splice(idx, 1);
        persist();
        renderHistory();
      }
    };

    tbody.appendChild(row);
  });
}

function renderSettings() {
  $('#themeSelect').value = document.documentElement.dataset.theme || 'forest';
  $('#unit').value = state.unit;
  $('#minJump').value = state.settings.minJump;
  $('#upUpperStrong').value = state.settings.upUpperStrong;
  $('#upUpperSmall').value = state.settings.upUpperSmall;
  $('#downUpper').value = state.settings.downUpper;
  $('#upLowerStrong').value = state.settings.upLowerStrong;
  $('#upLowerSmall').value = state.settings.upLowerSmall;
  $('#downLower').value = state.settings.downLower;
  $('#cycleLength').value = state.cycleLength || 6;
  $('#week').max = state.cycleLength || 6;
}

// Legacy stubs — these tables were merged into the Progression tab
function renderRepProgression() { if (!$('#page-progression').hidden) renderProgression(); }
function renderRepProgressionTable() {}
function renderRepOverrideTable() {}

function updateRepPercentageFromTable(week, dayId, bodyPart, value) {
  const percentage = Number(value);
  const defaultPercentage = state.repProgression.defaults[bodyPart] || 0.5;

  if (percentage === defaultPercentage) {
    // Remove override if setting back to default
    removeRepPercentageOverride(week, dayId, bodyPart);
  } else {
    // Set override
    setRepPercentageOverride(week, dayId, bodyPart, percentage);
  }

  if (!$('#page-progression').hidden) renderProgression();
  if (!$('#page-today').hidden) {
    renderToday();
  }
}

// Legacy stubs — these tables were merged into the Progression tab
function renderRPESchedule() { if (!$('#page-progression').hidden) renderProgression(); }
function renderRPEScheduleTable() {}
function renderRPEOverrideTable() {}

function updateRPEFromTable(week, dayId, bodyPart, value) {
  const rpe = Number(value);
  const defaultRPE = state.rpeSchedule.defaults[bodyPart] || 8.0;

  if (rpe === defaultRPE) {
    // Remove override if setting back to default
    removeRPEOverride(week, dayId, bodyPart);
  } else {
    // Set override
    setRPEOverride(week, dayId, bodyPart, rpe);
  }

  if (!$('#page-progression').hidden) renderProgression();
  if (!$('#page-today').hidden) renderToday();
}

/* ---------- Action Functions ---------- */
function addTemplateRow(dayIdStr) {
  if (!state.templates[dayIdStr]) {
    state.templates[dayIdStr] = [];
  }

  state.templates[dayIdStr].push({
    exId: state.exercises[0]?.id || 0,
    reps: 5,
    rpe: 8.5,
    sets: 3
  });

  persist();
  renderTemplates();
}

function addDay() {
  const name = prompt('Enter day name:');
  if (!name || !name.trim()) return;

  const dayId = state.nextDayId++;
  state.days.push({ id: dayId, name: name.trim() });
  state.templates[String(dayId)] = [];
  persist();

  renderTemplates();
  updateDayDropdown();
}

function addExercise() {
  const name = $('#exName').value.trim();
  if (!name) return;

  const category = $('#exCat').value;
  const trainingMax = Number($('#exTM').value) || 0;
  if (trainingMax <= 0) {
    alert('Training Max must be greater than 0');
    return;
  }
  const minReps = Number($('#exMinReps').value) || 3;
  const maxReps = Number($('#exMaxReps').value) || 10;

  if (minReps >= maxReps) {
    alert('Min reps must be less than max reps');
    return;
  }

  const exerciseId = state.nextId++;

  state.exercises.push({
    id: exerciseId,
    name: name,
    cat: category,
    tm: trainingMax
  });

  // Set rep range for this exercise
  setExerciseRepRange(exerciseId, minReps, maxReps);

  // Clear form
  $('#exName').value = '';
  $('#exTM').value = '';
  $('#exMinReps').value = '3';
  $('#exMaxReps').value = '10';

  persist();
  renderExercises();
  renderTemplates();
}

function addRPEOverride() { /* removed with old UI */ }
function addRepPercentageOverride() { /* removed with old UI */ }
