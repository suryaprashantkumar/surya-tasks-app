"use strict";

const STORAGE_KEY = "focus-app-v1";
const PALETTE = ["var(--sadness)", "var(--fear)", "var(--anger)", "var(--disgust)", "var(--joy)"];
const GOAL_COLORS = PALETTE.slice(0, -1);

function colorIndex(list, item) {
  if (item.color == null) {
    const used = GOAL_COLORS.map((_, i) => list.filter((x) => x.color === i).length);
    item.color = used.indexOf(Math.min(...used));
  }
  return item.color % GOAL_COLORS.length;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const $ = (id) => document.getElementById(id);

// ---------- State ----------

const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const startOfToday = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

function defaultState() {
  return {
    version: 1,
    sections: [
      { id: uid(), name: "Today" },
      { id: uid(), name: "Inbox" },
    ],
    tasks: [],
    focus: { day: dayKey(), accumulated: 0, runningSince: null, history: {} },
    activeTimers: [],
    notes: "",
    todayDay: dayKey(),
    collapsed: {},
    habits: [],
    routines: [],
    goals: [],
  };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && saved.version === 1) {
      saved.habits ||= [];
      saved.routines ||= [];
      saved.goals ||= [];
      saved.activeTimers ||= saved.activeTask ? [saved.activeTask] : [];
      delete saved.activeTask;
      return saved;
    }
  } catch (_) {}
  return defaultState();
}

let state = loadState();
let editingId = null;
let lastDeleted = null;
let toastTimer = null;

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

// ---------- Sections ----------

const findSection = (name) => state.sections.find((s) => s.name.toLowerCase() === name.toLowerCase());
const sectionById = (id) => state.sections.find((s) => s.id === id);

function ensureSection(name) {
  const existing = findSection(name);
  if (existing) return existing;
  const section = { id: uid(), name };
  const lower = name.toLowerCase();
  if (lower === "today") {
    state.sections.unshift(section);
  } else if (lower === "inbox") {
    const today = state.sections.findIndex((s) => s.name.toLowerCase() === "today");
    state.sections.splice(today + 1, 0, section);
  } else {
    state.sections.push(section);
  }
  return section;
}

function colorFor(sectionId) {
  const section = sectionById(sectionId);
  if (!section) return "var(--soft)";
  if (section.name.toLowerCase() === "today") return "var(--joy)";
  let hash = 0;
  for (const ch of section.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % (PALETTE.length - 1)];
}

// ---------- Focus & task timers ----------

function focusElapsed() {
  const f = state.focus;
  return f.accumulated + (f.runningSince ? (Date.now() - f.runningSince) / 1000 : 0);
}

function startFocus() {
  if (!state.focus.runningSince) state.focus.runningSince = Date.now();
}

function pauseFocus() {
  const f = state.focus;
  if (!f.runningSince) return;
  f.accumulated += (Date.now() - f.runningSince) / 1000;
  f.runningSince = null;
  stopTaskTimer();
}

const findTask = (id) => state.tasks.find((t) => t.id === id);

const timers = () => (state.activeTimers ||= []);
const timerFor = (id) => timers().find((t) => t.id === id);
const liveSeconds = (id) => {
  const t = timerFor(id);
  return t ? (Date.now() - t.since) / 1000 : 0;
};
const isRunning = (id) => Boolean(timerFor(id));
const taskSeconds = (task) => task.seconds + liveSeconds(task.id);
const habitTodaySeconds = (h) => ((h.seconds || {})[dayKey()] || 0) + liveSeconds(h.id);
const routinePendingSeconds = (r) => (r.pending || 0) + liveSeconds(r.id);

function timerItem(t) {
  if (t.kind === "habit") return findHabit(t.id);
  if (t.kind === "routine") return findRoutine(t.id);
  return findTask(t.id);
}

function timerSeconds(t) {
  const item = timerItem(t);
  if (!item) return 0;
  if (t.kind === "habit") return habitTodaySeconds(item);
  if (t.kind === "routine") return routinePendingSeconds(item);
  return taskSeconds(item);
}

function activeLabel() {
  const names = timers().map((t) => {
    const item = timerItem(t);
    return item ? (t.kind === "task" ? plainText(item.text) : item.name) : null;
  }).filter(Boolean);
  if (names.length <= 2) return names.join(" + ") || null;
  return `${names[0]} + ${names.length - 1} more`;
}

function startTimer(kind, item) {
  if (!isRunning(item.id)) timers().push({ kind, id: item.id, since: Date.now() });
  startFocus();
}

const startTaskTimer = (task) => startTimer("task", task);

function toggleTimer(kind, item) {
  isRunning(item.id) ? stopTaskTimer(item.id) : startTimer(kind, item);
  commit();
}

function bank(t, until) {
  const elapsed = (until - t.since) / 1000;
  const item = timerItem(t);
  if (!item) return;
  if (t.kind === "habit") {
    item.seconds ||= {};
    const key = dayKey(new Date(t.since));
    item.seconds[key] = (item.seconds[key] || 0) + elapsed;
  } else if (t.kind === "routine") {
    item.pending = (item.pending || 0) + elapsed;
  } else {
    item.seconds += elapsed;
  }
}

// With an id, stops that timer; without one, stops them all.
function stopTaskTimer(id) {
  const now = Date.now();
  const stopping = timers().filter((t) => id === undefined || t.id === id);
  state.activeTimers = timers().filter((t) => !stopping.includes(t));
  stopping.forEach((t) => bank(t, now));
}

function flushTimers() {
  const now = Date.now();
  timers().forEach((t) => {
    bank(t, now);
    t.since = now;
  });
}

// ---------- Daily rollover ----------

function rollover() {
  const today = dayKey();
  let changed = false;
  const f = state.focus;

  if (f.day !== today) {
    let total = f.accumulated;
    if (f.runningSince) {
      const endOfThatDay = parseDay(f.day).getTime() + 86400000;
      total += Math.max(0, Math.min(Date.now(), endOfThatDay) - f.runningSince) / 1000;
      f.runningSince = Math.max(f.runningSince, startOfToday());
    }
    if (total >= 1) f.history[f.day] = Math.round(total);
    f.day = today;
    f.accumulated = 0;
    changed = true;
  }

  if (state.todayDay !== today) {
    const todaySection = findSection("Today");
    if (todaySection && state.tasks.some((t) => !t.done && t.sectionId === todaySection.id)) {
      const d = parseDay(state.todayDay);
      todaySection.name = `${pad(d.getDate())} ${MONTHS[d.getMonth()]}`;
    }
    state.todayDay = today;
    changed = true;
  }

  for (const task of state.tasks) {
    if (task.done && !task.sectionName && sectionById(task.sectionId)) {
      task.sectionName = sectionById(task.sectionId).name;
      changed = true;
    }
  }

  const before = state.sections.length;
  state.sections = state.sections.filter((s) =>
    !/^\d{2} [A-Z][a-z]{2}$/.test(s.name) || state.tasks.some((t) => !t.done && t.sectionId === s.id));
  if (state.sections.length !== before) changed = true;

  for (const task of state.tasks) {
    if (!sectionById(task.sectionId)) {
      task.sectionId = ensureSection("Inbox").id;
      changed = true;
    }
  }

  if (changed) save();
  return changed;
}

// ---------- Formatting ----------

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function shortLabel(raw) {
  try {
    const url = new URL(raw);
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.host.endsWith("atlassian.net") && parts[0] === "browse" && parts[1]) return parts[1];
    if (url.host === "github.com" && parts.length >= 4 && ["pull", "issues"].includes(parts[2])) return `${parts[1]} #${parts[3]}`;
    let label = url.host.replace(/^www\./, "") + url.pathname.replace(/\/$/, "");
    return label.length > 40 ? label.slice(0, 39) + "…" : label;
  } catch (_) {
    return raw;
  }
}

function renderText(text) {
  const tokens = [];
  const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
  const link = (url, label) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
  let s = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => keep(link(url, label)));
  s = s.replace(/https?:\/\/[^\s<>()\]]+/g, (url) => keep(link(url, shortLabel(url))));
  s = escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

const plainText = (text) => {
  const div = document.createElement("div");
  div.innerHTML = renderText(text);
  return div.textContent;
};

function clock(seconds) {
  const t = Math.floor(seconds);
  if (t <= 0) return "";
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function hoursMinutes(seconds) {
  const t = Math.floor(seconds);
  return `${Math.floor(t / 3600)}h ${pad(Math.floor((t % 3600) / 60))}m`;
}

function focusLabel(seconds) {
  const t = Math.floor(seconds);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? `${h}h ${pad(m)}m ${pad(s)}s` : `${m}m ${pad(s)}s`;
}

function encouragement(seconds, running) {
  if (!running) return seconds < 60 ? "Ready when you are" : "Paused";
  if (seconds < 15 * 60) return "Warming up";
  if (seconds < 60 * 60) return "In the zone";
  if (seconds < 2 * 3600) return "Making core memories";
  if (seconds < 4 * 3600) return "Big focus day";
  return "Legendary focus";
}

// ---------- Rendering ----------

function render() {
  renderFocus();
  renderTasks();
  renderHabits();
  renderRoutines();
  renderGoals();
  renderToday();
  renderStatsLine();
  renderReview();
  document.body.classList.toggle("calm", Boolean(state.settings?.calm));
  updateBadge();
}

let reviewMode = "day";
let reviewOffset = 0;

function renderFocus() {
  const running = Boolean(state.focus.runningSince);
  const elapsed = focusElapsed();
  $("focus-time").textContent = focusLabel(elapsed);
  $("focus-time").classList.toggle("long", elapsed >= 3600);
  $("focus-icon").textContent = running ? "🔥" : "🌙";
  const label = activeLabel();
  $("focus-message").textContent = label ? `Now: ${label}` : encouragement(elapsed, running);
  $("focus-button").textContent = running ? "Pause" : "Start";
  document.querySelector(".focus-card").classList.toggle("running", running);
  const pill = $("review-focus");
  if (pill) pill.textContent = `${running ? "🔥" : "🌙"} ${hoursMinutes(elapsed)}`;
  const play = $("review-play");
  if (play) play.textContent = running ? "Pause" : "Start";
}

function renderTasks() {
  const open = state.tasks.filter((t) => !t.done);
  const html = state.sections
    .map((section) => {
      const tasks = open.filter((t) => t.sectionId === section.id);
      const collapsed = Boolean(state.collapsed[section.id]);
      const color = colorFor(section.id);
      const header = `
        <button class="section-header ${collapsed ? "collapsed" : ""}" data-action="toggle-section" data-id="${section.id}" style="--c:${color}">
          <span class="chev">▾</span><span class="section-dot"></span>${escapeHtml(section.name)} <span class="count">${tasks.length}</span>
        </button>`;
      return header + (collapsed ? "" : tasks.map((t) => taskRow(t, color)).join(""));
    })
    .join("");
  $("task-list").innerHTML = html + (open.length ? "" : `<div class="empty">Nothing here. Add a task above ✨</div>`) + renderCompleted();

  const box = document.querySelector(".edit-box");
  if (box) {
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    autosize(box);
  }
}

function taskRow(task, color) {
  const running = isRunning(task.id);
  const time = clock(taskSeconds(task));
  const timer = `${running ? "⏸" : "▶"}${time ? " " + time : ""}`;
  const body = task.id === editingId
    ? `<textarea class="edit-box" rows="1" data-id="${task.id}">${escapeHtml(task.text)}</textarea>`
    : `<div class="row-text" data-action="edit">${renderText(task.text)}${goalChip(task)}</div>`;
  return `
    <div class="row ${running ? "running" : ""}" data-id="${task.id}" style="--c:${color}">
      <button class="orb" data-action="complete" aria-label="Complete"></button>
      ${body}
      <button class="timer" data-action="timer" ${running ? `data-live="${task.id}"` : ""} aria-label="Task timer">${timer}</button>
      <button class="more" data-action="more" aria-label="More">⋯</button>
    </div>`;
}

function renderCompleted() {
  const done = state.tasks.filter((t) => t.done).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  if (!done.length) return "";
  const open = state.collapsed.__done === false;
  const header = `
    <button class="section-header done-header ${open ? "" : "collapsed"}" data-action="toggle-done" style="--c:var(--soft)">
      <span class="chev">▾</span><span class="section-dot"></span>Completed <span class="count">${done.length}</span>
    </button>`;
  if (!open) return header;
  return header + done.map((t) => {
    const when = t.completedAt
      ? new Date(t.completedAt).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
      : "—";
    const section = t.sectionName || sectionById(t.sectionId)?.name || "—";
    const spent = clock(t.seconds);
    return `
      <div class="done-row" data-id="${t.id}" data-action="done-more" style="--c:${colorFor(t.sectionId)}">
        <span class="memory"></span>
        <div class="done-body">
          <div class="row-text">${renderText(t.text)}</div>
          <div class="done-meta">${escapeHtml(section)} · ${escapeHtml(when)}${spent ? ` · ⏱ ${spent}` : ""}</div>
        </div>
      </div>`;
  }).join("");
}

function tick() {
  if (drag.active) return;
  if (rollover()) {
    render();
    return;
  }
  renderFocus();
  for (const t of timers()) {
    const label = `⏸ ${clock(timerSeconds(t))}`;
    document.querySelectorAll(`[data-live="${t.id}"]`).forEach((b) => (b.textContent = label));
  }
}

// ---------- Sheets & toasts ----------

function openSheet(title, buttons) {
  const sheet = $("sheet");
  sheet.innerHTML =
    (title ? `<div class="sheet-title">${escapeHtml(title)}</div>` : "") +
    buttons
      .map((b, i) => b.note
        ? `<div class="sheet-note">${escapeHtml(b.note)}</div>`
        : `<button class="sheet-button ${b.danger ? "danger" : ""}" data-index="${i}">${b.html || escapeHtml(b.label)}</button>`)
      .join("") +
    `<button class="sheet-button cancel" data-index="cancel">Cancel</button>`;
  sheet.onclick = (event) => {
    const button = event.target.closest("[data-index]");
    if (!button) return;
    closeSheet();
    const index = button.dataset.index;
    if (index !== "cancel") buttons[Number(index)].run();
  };
  sheet.hidden = false;
  $("sheet-backdrop").hidden = false;
}

function closeSheet() {
  $("sheet").hidden = true;
  $("review-sheet").hidden = true;
  $("sheet-backdrop").hidden = true;
}

function toast(message, action) {
  const el = $("toast");
  el.innerHTML = `<span>${escapeHtml(message)}</span>${action ? `<button>${escapeHtml(action.label)}</button>` : ""}`;
  el.hidden = false;
  if (action) el.querySelector("button").onclick = () => { el.hidden = true; action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), action ? 6000 : 2500);
}

// ---------- Actions ----------

function commit() {
  save();
  render();
}

function addTask(raw) {
  const text = raw.trim();
  if (!text) return;
  const match = text.match(/^\s*([^-:*`\[]{1,30}?)\s*[-:]\s+(.+)$/);
  if (match) {
    const name = match[1].trim();
    const rest = match[2].trim();
    const target = findSection(name) || (name.toLowerCase() === "today" ? ensureSection("Today") : null);
    if (target) return pushTask(rest, target);
    if (name.split(/\s+/).length <= 3) {
      openSheet(`There's no "${name}" section yet`, [
        { label: `Create "${name}" and add the task there`, run: () => pushTask(rest, ensureSection(name)) },
        { label: "Add to Inbox as typed", run: () => pushTask(text, ensureSection("Inbox")) },
      ]);
      return;
    }
  }
  pushTask(text, ensureSection("Inbox"));
}

function pushTask(text, section) {
  state.tasks.push({ id: uid(), text, sectionId: section.id, done: false, createdAt: Date.now(), completedAt: null, seconds: 0 });
  state.collapsed[section.id] = false;
  commit();
}

function completeTask(task, orb) {
  stopTaskTimer(task.id);
  const finish = () => {
    task.done = true;
    task.sectionName = sectionById(task.sectionId)?.name || "";
    task.completedAt = Date.now();
    const achieved = syncStepFromTask(task);
    commit();
    toast(achieved ? `🏆 Goal achieved: ${achieved.name}` : "Completed ✨");
  };
  if (orb) {
    orb.classList.add("pop");
    setTimeout(finish, 380);
  } else {
    finish();
  }
}

function reopenTask(task) {
  task.done = false;
  delete task.sectionName;
  task.completedAt = null;
  if (!sectionById(task.sectionId)) task.sectionId = ensureSection("Inbox").id;
  syncStepFromTask(task);
  commit();
}

function deleteTask(task) {
  stopTaskTimer(task.id);
  const index = state.tasks.indexOf(task);
  state.tasks.splice(index, 1);
  lastDeleted = { task, index };
  commit();
  toast("Task deleted", { label: "Undo", run: undoDelete });
}

function undoDelete() {
  if (!lastDeleted) return;
  const { task, index } = lastDeleted;
  lastDeleted = null;
  if (!sectionById(task.sectionId)) task.sectionId = ensureSection("Inbox").id;
  state.tasks.splice(Math.min(index, state.tasks.length), 0, task);
  commit();
}

function moveTask(task, section) {
  task.sectionId = section.id;
  state.collapsed[section.id] = false;
  commit();
}

function finishEdit(save = true) {
  const box = document.querySelector(".edit-box");
  const task = editingId && findTask(editingId);
  editingId = null;
  if (save && box && task) {
    const text = box.value.replace(/\s*\n\s*/g, " ").trim();
    if (text) task.text = text;
  }
  commit();
}

function autosize(box) {
  box.style.height = "auto";
  box.style.height = box.scrollHeight + "px";
}

function taskMenu(task) {
  const running = isRunning(task.id);
  const buttons = [
    { label: running ? "Pause timer" : "Start timer", run: () => { running ? stopTaskTimer(task.id) : startTaskTimer(task); commit(); } },
    { label: "Edit", run: () => { editingId = task.id; render(); } },
    { label: "Move to…", run: () => moveMenu(task) },
    { label: "Remind me… (Apple Reminders)", run: () => remindMe(task) },
    { label: "Mark done", run: () => completeTask(task) },
    { label: "Delete", danger: true, run: () => deleteTask(task) },
  ];
  openSheet(plainText(task.text), buttons);
}

const SHORTCUT_NAME = "Focus Reminder";
const SHORTCUT_STEPS = [
  `1. Open the Shortcuts app and tap + to make a new shortcut. Name it "${SHORTCUT_NAME}".`,
  "2. Add \"Ask for Input\". Set the type to Date and Time and the prompt to \"Remind me when?\".",
  "3. Add \"Add New Reminder\". Set the title to Shortcut Input and turn on Remind Me with the Provided Input date.",
  "4. Tap the (i) at the bottom, turn on Show in Share Sheet and allow Text, then tap Done.",
];

function remindMe(task) {
  if (localStorage.getItem("focus-shortcut-ready")) return runReminderShortcut(task);
  openSheet("One-time setup", [
    ...SHORTCUT_STEPS.map((note) => ({ note })),
    { label: "Done, remind me now", run: () => { localStorage.setItem("focus-shortcut-ready", "1"); runReminderShortcut(task); } },
  ]);
}

function remindText(text) {
  remindMe({ text });
}

function runReminderShortcut(task) {
  location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${encodeURIComponent(task.text)}`;
}

function moveMenu(task) {
  const buttons = state.sections
    .filter((s) => s.id !== task.sectionId)
    .map((s) => ({
      html: `<span class="section-dot" style="--c:${colorFor(s.id)}"></span>${escapeHtml(s.name)}`,
      run: () => moveTask(task, s),
    }));
  if (!findSection("Today")) buttons.unshift({ label: "Today", run: () => moveTask(task, ensureSection("Today")) });
  buttons.push({
    label: "New section…",
    run: () => {
      const name = (prompt("New section name") || "").trim();
      if (name) moveTask(task, ensureSection(name));
    },
  });
  openSheet("Move to", buttons);
}

function doneMenu(task) {
  openSheet(plainText(task.text), [
    { label: "Mark not done", run: () => reopenTask(task) },
    { label: "Delete", danger: true, run: () => deleteTask(task) },
  ]);
}

function sectionMenu(section) {
  openSheet(section.name, [
    {
      label: "Rename section…",
      run: () => {
        const name = (prompt("Section name", section.name) || "").trim();
        if (name) { section.name = name; commit(); }
      },
    },
    {
      label: "Delete section (tasks go to Inbox)",
      danger: true,
      run: () => {
        const inbox = ensureSection("Inbox");
        if (inbox.id === section.id) return;
        state.tasks.forEach((t) => { if (t.sectionId === section.id) t.sectionId = inbox.id; });
        state.sections = state.sections.filter((s) => s.id !== section.id);
        commit();
      },
    },
  ]);
}

// ---------- Habits ----------

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const HABIT_IDEAS = [["Workout", 4], ["Self care", 7], ["Clean up", 7], ["Journal", 7]];
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const findHabit = (id) => state.habits.find((h) => h.id === id);
let lastDeletedHabit = null;

function habitColor(habit) {
  return GOAL_COLORS[colorIndex(state.habits, habit)];
}

function habitStats(habit) {
  const done = (d) => Boolean(habit.days[dayKey(d)]);
  const keys = Object.keys(habit.days).sort();
  const total = keys.length;
  const today = parseDay(dayKey());
  const thisMonday = mondayOf(today);
  let weekCount = 0;
  for (let i = 0; i < 7; i++) if (done(addDays(thisMonday, i))) weekCount++;
  if (!total) return { total, current: 0, best: 0, unit: habit.perWeek === 7 ? "days" : "weeks", weekCount };

  if (habit.perWeek === 7) {
    let best = 0, run = 0, prev = null;
    for (const key of keys) {
      const d = parseDay(key);
      run = prev && dayKey(addDays(prev, 1)) === key ? run + 1 : 1;
      best = Math.max(best, run);
      prev = d;
    }
    let current = 0;
    for (let d = done(today) ? today : addDays(today, -1); done(d); d = addDays(d, -1)) current++;
    return { total, current, best, unit: "days", weekCount };
  }

  const perWeek = {};
  for (const key of keys) {
    const w = dayKey(mondayOf(parseDay(key)));
    perWeek[w] = (perWeek[w] || 0) + 1;
  }
  const hit = (monday) => (perWeek[dayKey(monday)] || 0) >= habit.perWeek;
  let best = 0, run = 0;
  for (let w = mondayOf(parseDay(keys[0])); w <= thisMonday; w = addDays(w, 7)) {
    run = hit(w) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let current = hit(thisMonday) ? 1 : 0;
  for (let w = addDays(thisMonday, -7); hit(w); w = addDays(w, -7)) current++;
  return { total, current, best, unit: "weeks", weekCount };
}

function renderHabits() {
  if (state.habits.some((h) => h.color == null)) {
    state.habits.forEach(habitColor);
    save();
  }
  if (!state.habits.length) {
    $("habit-list").innerHTML = `
      <div class="empty">Habits reset every day. Tap one to start:</div>
      <div class="habit-ideas">${HABIT_IDEAS.map(([name, n]) =>
        `<button class="idea" data-name="${name}" data-per="${n}">${name}${n < 7 ? ` · ${n}×/wk` : ""}</button>`).join("")}</div>`;
    return;
  }
  const today = parseDay(dayKey());
  const monday = mondayOf(today);
  $("habit-list").innerHTML = state.habits.map((h) => {
    const st = habitStats(h);
    const doneToday = Boolean(h.days[dayKey(today)]);
    const dots = WEEKDAYS.map((label, i) => {
      const d = addDays(monday, i);
      const key = dayKey(d);
      const cls = [h.days[key] ? "on" : "", key === dayKey(today) ? "today" : "", d > today ? "future" : ""].join(" ");
      return `<button class="dot ${cls}" data-action="day" data-day="${key}" ${d > today ? "disabled" : ""} aria-label="${key}">${label}</button>`;
    }).join("");
    const goal = h.perWeek === 7 ? "Daily" : `${Math.min(st.weekCount, h.perWeek)}/${h.perWeek} this week${st.weekCount >= h.perWeek ? " ✓" : ""}`;
    const unit = (n) => `${n} ${st.unit === "days" ? (n === 1 ? "day" : "days") : (n === 1 ? "week" : "weeks")}`;
    const running = isRunning(h.id);
    const time = clock(habitTodaySeconds(h));
    return `
      <div class="habit ${doneToday ? "done" : ""} ${running ? "running" : ""}" data-id="${h.id}" style="--c:${habitColor(h)}">
        <div class="habit-top">
          <button class="orb ${doneToday ? "filled" : ""}" data-action="today" aria-label="Done today"></button>
          <div class="habit-name">${escapeHtml(h.name)}</div>
          <button class="timer" data-action="habit-timer" ${running ? `data-live="${h.id}"` : ""} aria-label="Habit timer">${running ? "⏸" : "▶"}${time ? " " + time : ""}</button>
          <button class="more" data-action="habit-more" aria-label="More">⋯</button>
        </div>
        <div class="week">${dots}<span class="habit-goal">${goal}</span></div>
        <div class="habit-stats">
          <div><b>${unit(st.current)}</b><span>Current Streak</span></div>
          <div><b>${unit(st.best)}</b><span>Longest Streak</span></div>
          <div><b>${st.total}</b><span>Total Days</span></div>
        </div>
      </div>`;
  }).join("") + renderSummary();
  restoreCarousel();
}

// ---------- Habit summary ----------

const summary = { mode: "month", offset: 0, page: 0 };
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function summaryRange() {
  const now = new Date();
  if (summary.mode === "month") {
    const start = new Date(now.getFullYear(), now.getMonth() + summary.offset, 1);
    return { start, end: new Date(start.getFullYear(), start.getMonth() + 1, 1), label: `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}` };
  }
  const start = new Date(now.getFullYear() + summary.offset, 0, 1);
  return { start, end: new Date(start.getFullYear() + 1, 0, 1), label: String(start.getFullYear()) };
}

function periodStats(habits, start, end) {
  const tomorrow = addDays(parseDay(dayKey()), 1);
  const stop = end < tomorrow ? end : tomorrow;
  let checkins = 0, active = 0, expected = 0, seconds = 0;
  const byMonth = new Array(12).fill(0);
  for (let d = start; d < stop; d = addDays(d, 1)) {
    const key = dayKey(d);
    const n = habits.filter((h) => h.days[key]).length;
    checkins += n;
    if (n) active++;
    byMonth[d.getMonth()] += n;
    seconds += habits.reduce((sum, h) => sum + ((h.seconds || {})[key] || 0), 0);
    expected += habits.reduce((sum, h) => sum + h.perWeek / 7, 0);
  }
  const completion = expected ? Math.min(100, Math.round((checkins / expected) * 100)) : 0;
  const bestMonth = byMonth.some(Boolean) ? byMonth.indexOf(Math.max(...byMonth)) : -1;
  return { checkins, active, completion, bestMonth, seconds };
}

function dayCell(habits, d, today, withNumber) {
  if (!d) return `<span class="cell blank"></span>`;
  const key = dayKey(d);
  const n = habits.filter((h) => h.days[key]).length;
  const p = habits.length ? Math.round((n / habits.length) * 100) : 0;
  const cls = ["cell", d > today ? "future" : "", key === dayKey(today) ? "today" : "", n ? "on" : ""].join(" ");
  return `<span class="${cls}" style="--p:${Math.max(p, n ? 25 : 0)}%" title="${key}: ${n}/${habits.length}">${withNumber ? d.getDate() : ""}</span>`;
}

function summaryCard(title, color, habits, range) {
  const today = parseDay(dayKey());
  const st = periodStats(habits, range.start, range.end);
  let grid;
  if (summary.mode === "month") {
    const lead = (range.start.getDay() + 6) % 7;
    const cells = new Array(lead).fill(null);
    for (let d = range.start; d < range.end; d = addDays(d, 1)) cells.push(d);
    grid = `<div class="cal-head">${WEEKDAYS.map((w) => `<span>${w}</span>`).join("")}</div>
      <div class="cal">${cells.map((d) => dayCell(habits, d, today, true)).join("")}</div>`;
  } else {
    const y = range.start.getFullYear();
    grid = `<div class="year">${MONTHS.map((m, mi) => {
      const days = new Date(y, mi + 1, 0).getDate();
      let row = "";
      for (let i = 1; i <= 31; i++) row += i <= days ? dayCell(habits, new Date(y, mi, i), today, false) : `<span class="cell blank"></span>`;
      return `<span class="year-label">${m[0]}</span>${row}`;
    }).join("")}</div>`;
  }
  const single = habits.length === 1;
  const stats = [
    [single ? "Days Done" : "Check-ins", st.checkins],
    ...(single ? [] : [["Active Days", st.active]]),
    ["Completion", `${st.completion}%`],
    ...(st.seconds >= 60 ? [["Time", hoursMinutes(st.seconds)]] : []),
    ...(summary.mode === "year" ? [["Best Month", st.bestMonth >= 0 ? MONTHS[st.bestMonth] : "—"]] : []),
  ];
  return `
    <div class="summary-card" style="--c:${color}">
      <div class="summary-title"><span class="section-dot"></span>${escapeHtml(title)}</div>
      ${grid}
      <div class="habit-stats summary-stats">${stats.map(([l, v]) => `<div><b>${v}</b><span>${l}</span></div>`).join("")}</div>
    </div>`;
}

function renderSummary() {
  const range = summaryRange();
  const cards = [summaryCard("All habits", "var(--joy)", state.habits, range),
    ...state.habits.map((h) => summaryCard(h.name, habitColor(h), [h], range))];
  summary.page = Math.min(summary.page, cards.length - 1);
  return `
    <div class="summary">
      <div class="summary-head">
        <span class="summary-heading">Summary</span>
        <div class="seg">
          <button class="${summary.mode === "month" ? "active" : ""}" data-summary-mode="month">Month</button>
          <button class="${summary.mode === "year" ? "active" : ""}" data-summary-mode="year">Year</button>
        </div>
      </div>
      <div class="period">
        <button data-summary-nav="-1" aria-label="Previous">‹</button>
        <span>${range.label}</span>
        <button data-summary-nav="1" aria-label="Next" ${summary.offset >= 0 ? "disabled" : ""}>›</button>
      </div>
      <div class="carousel" id="summary-carousel">${cards.join("")}</div>
      <div class="pager">${cards.map((_, i) => `<span class="${i === summary.page ? "active" : ""}"></span>`).join("")}</div>
    </div>`;
}

function restoreCarousel() {
  const c = $("summary-carousel");
  if (!c) return;
  c.scrollLeft = summary.page * c.clientWidth;
  c.addEventListener("scroll", () => {
    const page = Math.round(c.scrollLeft / c.clientWidth);
    if (page === summary.page) return;
    summary.page = page;
    document.querySelectorAll(".pager span").forEach((dot, i) => dot.classList.toggle("active", i === page));
  }, { passive: true });
}

function addHabit(raw) {
  let name = raw.trim();
  if (!name) return;
  let perWeek = 7;
  const m = name.match(/\s+(\d)\s*(?:x|×|times)?\s*(?:\/\s*w(?:ee)?k|a week|per week)?$/i);
  if (m && +m[1] >= 1 && +m[1] <= 7) {
    perWeek = +m[1];
    name = name.slice(0, m.index).trim();
  }
  if (!name) return;
  state.habits.push({ id: uid(), name, perWeek, days: {}, createdAt: Date.now() });
  commit();
}

function toggleHabitDay(habit, key) {
  const before = habitStats(habit);
  if (habit.days[key]) delete habit.days[key];
  else habit.days[key] = true;
  commit();
  const after = habitStats(habit);
  if (habit.perWeek < 7 && before.weekCount < habit.perWeek && after.weekCount >= habit.perWeek) toast(`${habit.name}: week goal hit 🎉`);
  else if (after.current > before.current && after.current > 1 && after.current === after.best) toast(`${habit.name}: new best streak 🏆`);
}

function habitMenu(habit) {
  openSheet(habit.name, [
    { label: "Rename", run: () => {
      const name = (prompt("Habit name", habit.name) || "").trim();
      if (name) { habit.name = name; commit(); }
    } },
    { label: `Times per week (now ${habit.perWeek === 7 ? "daily" : habit.perWeek})`, run: () => openSheet("Times per week", [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      label: n === 7 ? "Every day" : `${n}× a week`,
      run: () => { habit.perWeek = n; commit(); },
    }))) },
    { label: "Move up", run: () => moveHabit(habit, -1) },
    { label: "Move down", run: () => moveHabit(habit, 1) },
    { label: "Delete", danger: true, run: () => {
      const index = state.habits.indexOf(habit);
      stopTaskTimer(habit.id);
      state.habits.splice(index, 1);
      lastDeletedHabit = { habit, index };
      commit();
      toast("Habit deleted", { label: "Undo", run: () => {
        if (!lastDeletedHabit) return;
        state.habits.splice(Math.min(lastDeletedHabit.index, state.habits.length), 0, lastDeletedHabit.habit);
        lastDeletedHabit = null;
        commit();
      } });
    } },
  ]);
}

function moveHabit(habit, delta) {
  const i = state.habits.indexOf(habit);
  const j = i + delta;
  if (j < 0 || j >= state.habits.length) return;
  [state.habits[i], state.habits[j]] = [state.habits[j], state.habits[i]];
  commit();
}

// ---------- Routines ----------

const INTERVALS = [[1, "week"], [2, "week"], [1, "month"], [3, "month"], [6, "month"], [1, "year"]];
const findRoutine = (id) => state.routines.find((r) => r.id === id);
let lastDeletedRoutine = null;

function addMonths(d, n) {
  const first = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last));
}

function addInterval(d, every, unit) {
  if (unit === "day") return addDays(d, every);
  if (unit === "week") return addDays(d, every * 7);
  if (unit === "month") return addMonths(d, every);
  return addMonths(d, every * 12);
}

function intervalLabel(every, unit) {
  if (every === 1) return { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[unit];
  return `Every ${every} ${unit}s`;
}

const routineLast = (r) => (r.history.length ? [...r.history].sort().at(-1) : null);
const routineNext = (r) => addInterval(parseDay(routineLast(r) || r.start), r.every, r.unit);
const daysUntil = (d) => Math.round((d - parseDay(dayKey())) / 86400000);

function shortDate(d) {
  const opts = { day: "numeric", month: "short" };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
}

function routineStatus(r) {
  const next = routineNext(r);
  const days = daysUntil(next);
  if (days < 0) return { key: "overdue", text: `Overdue ${-days === 1 ? "1 day" : `${-days} days`}`, days, next };
  if (days === 0) return { key: "overdue", text: "Due today", days, next };
  if (days <= 7) return { key: "soon", text: days === 1 ? "Due tomorrow" : `Due in ${days} days`, days, next };
  return { key: "ok", text: `Due ${shortDate(next)}`, days, next };
}

function renderRoutines() {
  const list = state.routines
    .map((r) => ({ r, st: routineStatus(r) }))
    .sort((a, b) => a.st.days - b.st.days);
  const due = list.filter((x) => x.st.key === "overdue").length;
  $("routine-badge").textContent = due;
  $("routine-badge").hidden = !due;
  if (!list.length) {
    $("routine-list").innerHTML = `<div class="empty">Things you do every so often, like<br>"Clean fridge every month" or "Check water heater every year" ✨</div>`;
    return;
  }
  if (state.routines.some((r) => r.color == null)) {
    state.routines.forEach((r) => colorIndex(state.routines, r));
    save();
  }
  $("routine-list").innerHTML = list.map(({ r, st }) => {
    const last = routineLast(r);
    return `
      <div class="routine ${st.key} ${isRunning(r.id) ? "running" : ""}" data-id="${r.id}" style="--c:${GOAL_COLORS[colorIndex(state.routines, r)]}">
        <button class="orb" data-action="routine-done" aria-label="Done"></button>
        <div class="routine-body">
          <div class="routine-name">${escapeHtml(r.name)}</div>
          <div class="routine-meta"><span class="routine-due">${st.text}</span> · ${intervalLabel(r.every, r.unit)} · ${last ? `Last done ${shortDate(parseDay(last))}` : "Not done yet"}</div>
        </div>
        <button class="timer" data-action="routine-timer" ${isRunning(r.id) ? `data-live="${r.id}"` : ""} aria-label="Routine timer">${isRunning(r.id) ? "⏸" : "▶"}${clock(routinePendingSeconds(r)) ? " " + clock(routinePendingSeconds(r)) : ""}</button>
        <button class="more" data-action="routine-more" aria-label="More">⋯</button>
      </div>`;
  }).join("");
}

function parseInterval(text) {
  const words = { daily: [1, "day"], weekly: [1, "week"], monthly: [1, "month"], yearly: [1, "year"], annually: [1, "year"], quarterly: [3, "month"] };
  let m = text.match(/\s*[-,]?\s*every\s+(\d+|other)?\s*(day|week|month|year)s?\s*$/i);
  if (m) return { name: text.slice(0, m.index).trim(), every: m[1] === "other" ? 2 : Number(m[1] || 1), unit: m[2].toLowerCase() };
  m = text.match(/\s*[-,]?\s*(daily|weekly|monthly|yearly|annually|quarterly)\s*$/i);
  if (m) {
    const [every, unit] = words[m[1].toLowerCase()];
    return { name: text.slice(0, m.index).trim(), every, unit };
  }
  return { name: text.trim() };
}

function pickInterval(title, run) {
  openSheet(title, [
    ...INTERVALS.map(([every, unit]) => ({ label: intervalLabel(every, unit), run: () => run(every, unit) })),
    { label: "Other…", run: () => {
      const answer = (prompt('How often? e.g. "10 days", "4 months"') || "").trim();
      const m = answer.match(/^(\d+)\s*(day|week|month|year)s?$/i);
      if (m) run(Number(m[1]), m[2].toLowerCase());
      else if (answer) alert("Try something like \"10 days\" or \"4 months\".");
    } },
  ]);
}

function addRoutine(raw) {
  const parsed = parseInterval(raw);
  if (!parsed.name) return;
  const create = (every, unit) => {
    state.routines.push({ id: uid(), name: parsed.name, every, unit, start: dayKey(), history: [] });
    commit();
  };
  if (parsed.unit) create(parsed.every, parsed.unit);
  else pickInterval(`How often for "${parsed.name}"?`, create);
}

function markRoutineDone(r, key = dayKey()) {
  if (r.history.includes(key)) return toast("Already logged for that day");
  stopTaskTimer(r.id);
  const spent = r.pending || 0;
  r.history.push(key);
  r.spent ||= {};
  if (spent) r.spent[key] = (r.spent[key] || 0) + spent;
  r.pending = 0;
  commit();
  toast(`Next: ${shortDate(routineNext(r))}`, { label: "Undo", run: () => {
    r.history = r.history.filter((k) => k !== key);
    if (spent) {
      r.spent[key] -= spent;
      if (r.spent[key] < 1) delete r.spent[key];
      r.pending = (r.pending || 0) + spent;
    }
    commit();
  } });
}

function pickDate(run, { max = dayKey(), min = "", value = "" } = {}) {
  const input = Object.assign(document.createElement("input"), { type: "date", max, min, value });
  input.style.cssText = "position:fixed;left:0;bottom:0;opacity:0;width:1px;height:1px";
  document.body.appendChild(input);
  input.addEventListener("change", () => {
    if (input.value) run(input.value);
    input.remove();
  });
  input.addEventListener("blur", () => setTimeout(() => input.remove(), 1500));
  try { input.showPicker(); } catch (_) { input.focus(); input.click(); }
}

function routineMenu(r) {
  const history = [...r.history].sort().reverse();
  openSheet(r.name, [
    { label: "Done on another day…", run: () => pickDate((key) => markRoutineDone(r, key)) },
    { label: "Remind me… (Apple Reminders)", run: () => remindText(`${r.name} (due ${shortDate(routineNext(r))})`) },
    { label: `How often (now ${intervalLabel(r.every, r.unit).toLowerCase()})`, run: () => pickInterval("How often?", (every, unit) => {
      Object.assign(r, { every, unit });
      commit();
    }) },
    { label: "Rename", run: () => {
      const name = (prompt("Routine name", r.name) || "").trim();
      if (name) { r.name = name; commit(); }
    } },
    { label: `History (${history.length})`, run: () => openSheet(`${r.name}: history`, [
      ...(history.length ? history.slice(0, 24).map((k) => ({ note: parseDay(k).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) + ((r.spent || {})[k] >= 1 ? ` · ⏱ ${clock(r.spent[k])}` : "") })) : [{ note: "Not done yet." }]),
      ...(history.length ? [{ label: "Remove the latest entry", danger: true, run: () => {
        r.history = r.history.filter((k) => k !== history[0]);
        commit();
      } }] : []),
    ]) },
    { label: "Delete", danger: true, run: () => {
      const index = state.routines.indexOf(r);
      stopTaskTimer(r.id);
      state.routines.splice(index, 1);
      lastDeletedRoutine = { r, index };
      commit();
      toast("Routine deleted", { label: "Undo", run: () => {
        if (!lastDeletedRoutine) return;
        state.routines.splice(Math.min(lastDeletedRoutine.index, state.routines.length), 0, lastDeletedRoutine.r);
        lastDeletedRoutine = null;
        commit();
      } });
    } },
  ]);
}

// ---------- Goals ----------

const findGoal = (id) => state.goals.find((g) => g.id === id);
let focusStepGoal = null;
let lastDeletedGoal = null;

function goalColor(goal) {
  return GOAL_COLORS[colorIndex(state.goals, goal)];
}

function goalChip(task) {
  const goal = task.link && findGoal(task.link.goalId);
  return goal ? ` <span class="goal-chip" style="--c:${goalColor(goal)}">🎯 ${escapeHtml(goal.name)}</span>` : "";
}

const goalHabits = (g) => (g.habits || []).map(findHabit).filter(Boolean);

function goalProgress(g) {
  const done = g.steps.filter((s) => s.done).length;
  const habits = goalHabits(g);
  let pct = 0;
  if (g.achievedAt) pct = 100;
  else if (g.steps.length) pct = Math.round((done / g.steps.length) * 100);
  else if (habits.length) pct = periodStats(habits, parseDay(dayKey(new Date(g.createdAt))), addDays(parseDay(dayKey()), 1)).completion;
  return { done, total: g.steps.length, pct, byHabits: !g.steps.length && habits.length > 0 };
}

function checkAchieved(g) {
  const { done, total } = goalProgress(g);
  if (total && done === total && !g.achievedAt) {
    g.achievedAt = Date.now();
    return g;
  }
  if (done < total && g.achievedAt && !g.manual) g.achievedAt = null;
  return null;
}

function syncStepFromTask(task) {
  const goal = task.link && findGoal(task.link.goalId);
  const step = goal && goal.steps.find((s) => s.id === task.link.stepId);
  if (!step) return null;
  step.done = task.done;
  step.doneAt = task.done ? Date.now() : null;
  return checkAchieved(goal);
}

function dueText(g) {
  if (!g.due) return "";
  const days = daysUntil(parseDay(g.due));
  const when = `By ${shortDate(parseDay(g.due))}`;
  if (g.achievedAt) return when;
  if (days < 0) return `<span class="late">${when} · ${-days === 1 ? "1 day" : `${-days} days`} late</span>`;
  if (days === 0) return `<span class="late">Due today</span>`;
  return `${when} · ${days === 1 ? "1 day" : `${days} days`} left`;
}

function goalCard(g) {
  const { done, total, pct } = goalProgress(g);
  const open = g.open !== false && !g.achievedAt ? true : g.open === true;
  const habits = goalHabits(g);
  const progress = goalProgress(g);
  const meta = [total ? `${done} of ${total} steps` : progress.byHabits ? `Habits kept ${pct}% since ${shortDate(new Date(g.createdAt))}` : "No steps yet", g.achievedAt ? `Achieved ${shortDate(new Date(g.achievedAt))}` : dueText(g)].filter(Boolean).join(" · ");
  const steps = open ? `
    <div class="steps">
      ${g.steps.map((st) => `
        <div class="step ${st.done ? "done" : ""}" data-step="${st.id}">
          <button class="step-check" data-action="step-toggle" aria-label="Done">${st.done ? "✓" : ""}</button>
          <div class="step-text">${renderText(st.text)}</div>
          <button class="more" data-action="step-more" aria-label="More">⋯</button>
        </div>`).join("")}
      ${g.achievedAt ? "" : `<form class="step-form" data-goal="${g.id}" autocomplete="off"><input class="step-input" type="text" placeholder="Add a step" enterkeyhint="done"></form>`}
    </div>` : "";
  const habitRows = habits.length ? `
    <div class="goal-habits">${habits.map((h) => {
      const st = habitStats(h);
      const doneToday = Boolean(h.days[dayKey()]);
      const week = h.perWeek === 7 ? `${st.current} ${st.current === 1 ? "day" : "days"} streak` : `${Math.min(st.weekCount, h.perWeek)}/${h.perWeek} this week · ${st.current} ${st.current === 1 ? "week" : "weeks"} streak`;
      return `<div class="goal-habit" data-habit="${h.id}" style="--c:${habitColor(h)}">
        <button class="orb ${doneToday ? "filled" : ""}" data-action="goal-habit-today" aria-label="Done today"></button>
        <span class="goal-habit-name">${escapeHtml(h.name)}</span>
        <span class="goal-habit-stat">${week}</span>
      </div>`;
    }).join("")}</div>` : "";
  return `
    <div class="goal ${g.achievedAt ? "achieved" : ""}" data-id="${g.id}" style="--c:${goalColor(g)}">
      <div class="goal-top" data-action="goal-toggle">
        <span class="chev ${open ? "" : "shut"}">▾</span>
        <div class="goal-name">${g.achievedAt ? "🏆 " : ""}${escapeHtml(g.name)}</div>
        <span class="goal-pct">${pct}%</span>
        <button class="more" data-action="goal-more" aria-label="More">⋯</button>
      </div>
      <div class="bar"><span style="width:${pct}%"></span></div>
      <div class="goal-meta">${meta}</div>
      ${habitRows}
      ${steps}
    </div>`;
}

function renderGoals() {
  if (state.goals.some((g) => g.color == null)) {
    state.goals.forEach(goalColor);
    save();
  }
  const active = state.goals.filter((g) => !g.achievedAt);
  const achieved = state.goals.filter((g) => g.achievedAt).sort((a, b) => b.achievedAt - a.achievedAt);
  let html = active.map(goalCard).join("");
  if (!state.goals.length) html = `<div class="empty">Big things you're working towards.<br>Add a goal, then break it into steps ✨</div>`;
  else if (!active.length) html = `<div class="empty">All goals achieved. Add a new one ✨</div>`;
  if (achieved.length) {
    const open = state.collapsed.__achieved === false;
    html += `<button class="section-header ${open ? "" : "collapsed"}" data-action="toggle-achieved" style="--c:var(--joy)">
      <span class="chev">▾</span><span class="section-dot"></span>Achieved <span class="count">${achieved.length}</span></button>`;
    if (open) html += achieved.map(goalCard).join("");
  }
  $("goal-list").innerHTML = html;
  if (focusStepGoal) {
    const input = document.querySelector(`.step-form[data-goal="${focusStepGoal}"] .step-input`);
    focusStepGoal = null;
    input?.focus();
  }
}

function addGoal(raw) {
  const name = raw.trim();
  if (!name) return;
  const goal = { id: uid(), name, due: null, steps: [], createdAt: Date.now(), achievedAt: null, open: true };
  state.goals.push(goal);
  focusStepGoal = goal.id;
  commit();
}

function addStep(goal, raw) {
  const text = raw.trim();
  if (!text) return;
  goal.steps.push({ id: uid(), text, done: false, doneAt: null });
  if (goal.achievedAt && !goal.manual) goal.achievedAt = null;
  focusStepGoal = goal.id;
  commit();
}

function toggleStep(goal, step) {
  step.done = !step.done;
  step.doneAt = step.done ? Date.now() : null;
  for (const task of state.tasks) {
    if (task.link?.stepId !== step.id || task.done === step.done) continue;
    stopTaskTimer(task.id);
    task.done = step.done;
    task.completedAt = step.done ? Date.now() : null;
    task.sectionName = step.done ? sectionById(task.sectionId)?.name || "" : undefined;
  }
  const achieved = checkAchieved(goal);
  commit();
  if (achieved) toast(`🏆 Goal achieved: ${goal.name}`);
}

function stepMenu(goal, step) {
  const index = goal.steps.indexOf(step);
  const linked = state.tasks.find((t) => t.link?.stepId === step.id && !t.done);
  openSheet(plainText(step.text), [
    linked
      ? { note: "This step is in your Tasks. Finishing the task ticks this step." }
      : { label: "Add to Today's tasks", run: () => {
          const section = ensureSection("Today");
          state.tasks.push({ id: uid(), text: step.text, sectionId: section.id, done: false, createdAt: Date.now(), completedAt: null, seconds: 0, link: { goalId: goal.id, stepId: step.id } });
          state.collapsed[section.id] = false;
          commit();
          toast("Added to Today");
        } },
    { label: "Edit", run: () => {
      const text = (prompt("Step", step.text) || "").trim();
      if (!text) return;
      step.text = text;
      for (const t of state.tasks) if (t.link?.stepId === step.id) t.text = text;
      commit();
    } },
    ...(index > 0 ? [{ label: "Move up", run: () => { goal.steps.splice(index - 1, 0, goal.steps.splice(index, 1)[0]); commit(); } }] : []),
    ...(index < goal.steps.length - 1 ? [{ label: "Move down", run: () => { goal.steps.splice(index + 1, 0, goal.steps.splice(index, 1)[0]); commit(); } }] : []),
    { label: "Delete step", danger: true, run: () => {
      goal.steps.splice(goal.steps.indexOf(step), 1);
      for (const t of state.tasks) if (t.link?.stepId === step.id) delete t.link;
      checkAchieved(goal);
      commit();
      toast("Step deleted", { label: "Undo", run: () => {
        goal.steps.splice(Math.min(index, goal.steps.length), 0, step);
        checkAchieved(goal);
        commit();
      } });
    } },
  ]);
}

function linkHabitsMenu(goal) {
  if (!state.habits.length) return openSheet("No habits yet", [{ note: "Add habits in the Habits tab first, then link them here." }]);
  goal.habits ||= [];
  openSheet(`Habits for "${goal.name}"`, [
    ...state.habits.map((h) => {
      const linked = goal.habits.includes(h.id);
      return {
        html: `<span class="link-box">${linked ? "✓" : ""}</span>${escapeHtml(h.name)}`,
        run: () => {
          goal.habits = linked ? goal.habits.filter((id) => id !== h.id) : [...goal.habits, h.id];
          commit();
          linkHabitsMenu(goal);
        },
      };
    }),
    { note: "Linked habits show on the goal with their streaks. A goal without steps tracks how well you keep them." },
  ]);
}

function goalMenu(goal) {
  openSheet(goal.name, [
    { label: goal.due ? `Target date (${shortDate(parseDay(goal.due))})` : "Set a target date", run: () =>
      pickDate((key) => { goal.due = key; commit(); }, { max: "", value: goal.due || "" }) },
    ...(goal.due ? [{ label: "Remove target date", run: () => { goal.due = null; commit(); } }] : []),
    { label: (goal.habits || []).length ? `Linked habits (${goalHabits(goal).length})` : "Link habits", run: () => linkHabitsMenu(goal) },
    { label: "Rename", run: () => {
      const name = (prompt("Goal", goal.name) || "").trim();
      if (name) { goal.name = name; commit(); }
    } },
    goal.achievedAt
      ? { label: "Not achieved yet", run: () => { goal.achievedAt = null; goal.manual = false; goal.open = true; commit(); } }
      : { label: "Mark achieved", run: () => { goal.achievedAt = Date.now(); goal.manual = true; commit(); toast(`🏆 Goal achieved: ${goal.name}`); } },
    { label: "Delete goal", danger: true, run: () => {
      const index = state.goals.indexOf(goal);
      state.goals.splice(index, 1);
      lastDeletedGoal = { goal, index };
      commit();
      toast("Goal deleted", { label: "Undo", run: () => {
        if (!lastDeletedGoal) return;
        state.goals.splice(Math.min(lastDeletedGoal.index, state.goals.length), 0, lastDeletedGoal.goal);
        lastDeletedGoal = null;
        commit();
      } });
    } },
  ]);
}

// ---------- Weekly review ----------

const RANGE_SECTIONS = { day: ["today"], week: ["today", "this week"], month: ["today", "this week", "this month"] };
const RANGE_TARGET = { day: "Today", week: "This week", month: "This month" };

function periodRange(mode, offset) {
  const today = parseDay(dayKey());
  if (mode === "day") {
    const start = addDays(today, offset);
    return { start, end: addDays(start, 1) };
  }
  if (mode === "week") {
    const start = addDays(mondayOf(today), offset * 7);
    return { start, end: addDays(start, 7) };
  }
  const start = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  return { start, end: new Date(start.getFullYear(), start.getMonth() + 1, 1) };
}

function reviewRange(offset = reviewOffset) {
  return periodRange(reviewMode, offset);
}

function periodLabel(mode, offset, start) {
  if (mode === "day") {
    if (offset === 0) return "Today";
    if (offset === -1) return "Yesterday";
    return start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }
  if (mode === "week") {
    if (offset === 0) return "This week";
    if (offset === -1) return "Last week";
    return `Week of ${shortDate(start)}`;
  }
  if (offset === 0) return "This month";
  if (offset === -1) return "Last month";
  return `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}`;
}

function reviewData(start, end) {
  const inRange = (ms) => ms >= start.getTime() && ms < end.getTime();
  const inDays = (key) => key >= dayKey(start) && key < dayKey(end);
  const today = dayKey();
  const tomorrow = addDays(parseDay(today), 1);
  let focus = 0;
  for (let d = start; d < end && d < tomorrow; d = addDays(d, 1)) {
    const key = dayKey(d);
    focus += key === today ? focusElapsed() : state.focus.history[key] || 0;
  }
  const tasks = state.tasks.filter((t) => t.done && t.completedAt && inRange(t.completedAt)).sort((a, b) => a.completedAt - b.completedAt);
  const habits = periodStats(state.habits, start, end);
  const routines = state.routines.flatMap((r) => r.history.filter(inDays).map((key) => ({ r, key })));
  const steps = state.goals.flatMap((g) => g.steps.filter((st) => st.done && st.doneAt && inRange(st.doneAt)).map((st) => ({ g, st })));
  const achieved = state.goals.filter((g) => g.achievedAt && inRange(g.achievedAt));
  let streak = null;
  for (const h of state.habits) {
    const st = habitStats(h);
    if (st.current && (!streak || st.current > streak.n)) streak = { name: h.name, n: st.current, unit: st.unit };
  }
  return { tasks, focus, taskTime: tasks.reduce((sum, t) => sum + t.seconds, 0), habits, routines, steps, achieved, streak };
}


function openReview() {
  reviewOffset = 0;
  $("review-sheet").hidden = false;
  $("sheet-backdrop").hidden = false;
  renderReview();
}

function renderStatsLine() {
  const { start, end } = reviewRange(0);
  const d = reviewData(start, end);
  const bits = [`${d.tasks.length} done`, `${hoursMinutes(d.focus)} well spent`];
  if (state.habits.length) bits.push(`habits ${d.habits.completion}%`);
  if (d.streak) bits.push(`🔥 ${d.streak.name} ${d.streak.n}${d.streak.unit === "days" ? "d" : "w"}`);
  $("stats-line").innerHTML = `<b>${periodLabel(reviewMode, 0, start)}</b> · ${escapeHtml(bits.join(" · "))} <span class="chev-right">›</span>`;
}

function renderReview() {
  if ($("review-sheet").hidden) return;
  const { start, end } = reviewRange();
  const d = reviewData(start, end);
  const running = Boolean(state.focus.runningSince);
  const today = dayKey();
  const todaySection = findSection("Today");
  const doneToday = state.tasks.filter((t) => t.done && t.completedAt && dayKey(new Date(t.completedAt)) === today).length;
  const habitsToday = state.habits.filter((h) => h.days[today]).length;
  const due = state.routines.filter((r) => routineStatus(r).key === "overdue").length;
  const openToday = todaySection ? state.tasks.filter((t) => !t.done && t.sectionId === todaySection.id).length : 0;
  const tile = (value, label, color) => `<div class="tile" style="--c:${color}"><b>${value}</b><span>${label}</span></div>`;
  const todayBits = [
    `${doneToday} done${openToday ? `, ${openToday} to go` : ""}`,
    state.habits.length ? `${habitsToday}/${state.habits.length} habits` : "",
    due ? `${due} routine${due === 1 ? "" : "s"} due` : "",
  ].filter(Boolean).join(" · ");
  $("review").innerHTML = `
    <div class="review-head">
      <span class="review-title">Review</span>
      <div class="review-nav">
        <button data-review="prev" aria-label="Previous">‹</button>
        <span>${periodLabel(reviewMode, reviewOffset, start)}</span>
        <button data-review="next" aria-label="Next" ${reviewOffset >= 0 ? "disabled" : ""}>›</button>
      </div>
    </div>
    <div class="review-grid">
      ${tile(d.tasks.length, "Tasks done", "var(--sadness)")}
      ${tile(hoursMinutes(d.focus), "Well spent", "var(--joy)")}
      ${tile(state.habits.length ? `${d.habits.completion}%` : "—", "Habits kept", "var(--disgust)")}
      ${tile(d.routines.length, "Routines done", "var(--fear)")}
      ${tile(d.steps.length, d.achieved.length ? `Goal steps · 🏆 ${d.achieved.length}` : "Goal steps", "var(--anger)")}
      ${tile(d.streak ? `${d.streak.n}${d.streak.unit === "days" ? "d" : "w"}` : "—", d.streak ? `🔥 ${escapeHtml(d.streak.name)}` : "Top streak", "var(--joy)")}
    </div>
    <div class="review-foot">
      <span>Today: ${todayBits}</span>
      <button data-review="share">Share</button>
    </div>
    <button class="sheet-button cancel" data-review="close">Close</button>`;
}

function shareReview() {
  const { start, end } = reviewRange();
  const d = reviewData(start, end);
  const last = addDays(end, -1);
  const range = `${shortDate(start)} – ${shortDate(last)}`;
  const title = periodLabel(reviewMode, reviewOffset, start);
  const lines = [`# ${title} (${reviewMode === "day" ? shortDate(start) : range})`, "",
    `- Tasks completed: ${d.tasks.length}${d.taskTime >= 60 ? ` (${hoursMinutes(d.taskTime)} tracked)` : ""}`,
    `- Focus time: ${hoursMinutes(d.focus)}`,
    ...(state.habits.length ? [`- Habits kept: ${d.habits.completion}% (${d.habits.checkins} check-ins)`] : []),
    `- Routines done: ${d.routines.length}`,
    `- Goal steps done: ${d.steps.length}${d.achieved.length ? `, goals achieved: ${d.achieved.map((g) => g.name).join(", ")}` : ""}`,
    ""];
  if (d.tasks.length) {
    lines.push("## Completed tasks", "");
    for (const t of d.tasks) {
      const when = new Date(t.completedAt).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
      const section = t.sectionName || sectionById(t.sectionId)?.name || "";
      lines.push(`- ${when}${section ? ` · ${section}` : ""} · ${t.text}${clock(t.seconds) ? ` (⏱ ${clock(t.seconds)})` : ""}`);
    }
    lines.push("");
  }
  if (d.steps.length) lines.push("## Goal progress", "", ...d.steps.map(({ g, st }) => `- ${g.name}: ${st.text}`), "");
  if (d.routines.length) lines.push("## Routines", "", ...d.routines.map(({ r, key }) => `- ${r.name} (${shortDate(parseDay(key))})`), "");
  if (state.habits.length) {
    lines.push("## Habits", "");
    for (const h of state.habits) {
      const p = periodStats([h], start, end);
      const st = habitStats(h);
      lines.push(`- ${h.name}: ${p.checkins} ${p.checkins === 1 ? "day" : "days"}, streak ${st.current} ${st.unit}`);
    }
    lines.push("");
  }
  shareFile(`review-${dayKey(start)}.md`, lines.join("\n"), "text/markdown");
}

// ---------- Search ----------

let searchResults = [];

function openSearch() {
  $("search").hidden = false;
  $("search-input").value = "";
  renderSearch();
  $("search-input").focus();
}

function closeSearch() {
  $("search").hidden = true;
  $("search-input").blur();
}

function flashItem(selector) {
  requestAnimationFrame(() => {
    const el = document.querySelector(selector);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1800);
  });
}

function goTo(tab, selector, prepare) {
  closeSearch();
  prepare?.();
  selectTab(tab);
  commit();
  flashItem(selector);
}

function renderSearch() {
  const q = $("search-input").value.trim().toLowerCase();
  searchResults = [];
  if (q) {
    const has = (text) => text.toLowerCase().includes(q);
    for (const t of state.tasks) {
      if (!has(plainText(t.text))) continue;
      if (t.done) {
        searchResults.push({ group: "Completed", label: plainText(t.text), sub: t.completedAt ? shortDate(new Date(t.completedAt)) : "",
          go: () => goTo("tasks", `.done-row[data-id="${t.id}"]`, () => { state.collapsed.__done = false; }) });
      } else {
        searchResults.push({ group: "Tasks", label: plainText(t.text), sub: sectionById(t.sectionId)?.name || "",
          go: () => goTo("tasks", `#task-list .row[data-id="${t.id}"]`, () => { state.collapsed[t.sectionId] = false; }) });
      }
    }
    for (const h of state.habits) if (has(h.name)) searchResults.push({ group: "Habits", label: h.name, sub: h.perWeek === 7 ? "Daily" : `${h.perWeek}×/week`, go: () => goTo("habits", `.habit[data-id="${h.id}"]`) });
    for (const r of state.routines) if (has(r.name)) searchResults.push({ group: "Routines", label: r.name, sub: routineStatus(r).text, go: () => goTo("routines", `.routine[data-id="${r.id}"]`) });
    for (const g of state.goals) {
      const reveal = () => { g.open = true; if (g.achievedAt) state.collapsed.__achieved = false; };
      if (has(g.name)) searchResults.push({ group: "Goals", label: g.name, sub: `${goalProgress(g).pct}%`, go: () => goTo("goals", `.goal[data-id="${g.id}"]`, reveal) });
      for (const st of g.steps) if (has(plainText(st.text))) searchResults.push({ group: "Goal steps", label: plainText(st.text), sub: g.name, go: () => goTo("goals", `.step[data-step="${st.id}"]`, reveal) });
    }
  }
  searchResults = searchResults.slice(0, 60);
  let html = "";
  let group = "";
  searchResults.forEach((r, i) => {
    if (r.group !== group) { group = r.group; html += `<div class="search-group">${group}</div>`; }
    html += `<button class="search-row" data-result="${i}"><span>${escapeHtml(r.label)}</span><small>${escapeHtml(r.sub)}</small></button>`;
  });
  $("search-results").innerHTML = html || `<div class="empty">${q ? "Nothing found" : "Type to search everything"}</div>`;
}

// ---------- Badge ----------

function badgeCount() {
  const today = findSection("Today");
  const tasks = today ? state.tasks.filter((t) => !t.done && t.sectionId === today.id).length : 0;
  return tasks + state.routines.filter((r) => routineStatus(r).key === "overdue").length;
}

function updateBadge() {
  if (!state.settings?.badge || !navigator.setAppBadge) return;
  const n = badgeCount();
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}

async function toggleBadge() {
  if (state.settings?.badge) {
    state.settings = { ...state.settings, badge: false };
    navigator.clearAppBadge?.().catch(() => {});
    commit();
    return toast("Badge off");
  }
  if (!navigator.setAppBadge) return toast("Open the app from your Home Screen to use the badge");
  if ("Notification" in window && Notification.permission !== "granted") {
    const result = await Notification.requestPermission().catch(() => "denied");
    if (result !== "granted") return toast("iOS needs notifications allowed for the badge");
  }
  state.settings = { ...state.settings, badge: true };
  commit();
  toast(`Badge on: ${badgeCount()} now`);
}

// ---------- Today ----------

function todayItems(mode = reviewMode) {
  const today = dayKey();
  const { end } = periodRange(mode, 0);
  const wanted = RANGE_SECTIONS[mode];
  const groups = [];
  for (const section of state.sections.filter((s) => wanted.includes(s.name.toLowerCase()))) {
    const tasks = state.tasks.filter((t) => !t.done && t.sectionId === section.id);
    if (tasks.length) groups.push({ title: section.name, color: colorFor(section.id), items: tasks.map((t) => ({ kind: "task", item: t, name: plainText(t.text), html: renderText(t.text) + goalChip(t), sub: "", color: colorFor(section.id), done: false, seconds: taskSeconds(t) })) });
  }
  const habits = state.habits
    .map((h) => ({ h, st: habitStats(h), doneToday: Boolean(h.days[today]) }))
    .filter(({ h, st, doneToday }) => h.perWeek === 7 || doneToday || st.weekCount < h.perWeek)
    .sort((a, b) => a.doneToday - b.doneToday);
  if (habits.length) groups.push({ title: "Habits", color: "var(--disgust)", items: habits.map(({ h, st, doneToday }) => ({
    kind: "habit", item: h, name: h.name, html: escapeHtml(h.name), color: habitColor(h), done: doneToday, seconds: habitTodaySeconds(h),
    sub: h.perWeek === 7 ? (st.current ? `🔥 ${st.current} ${st.current === 1 ? "day" : "days"}` : "Daily") : `${Math.min(st.weekCount, h.perWeek)}/${h.perWeek} this week`,
  })) });
  const routines = state.routines
    .map((r) => ({ r, st: routineStatus(r) }))
    .filter(({ st }) => st.next < end)
    .sort((a, b) => a.st.days - b.st.days);
  if (routines.length) groups.push({ title: "Routines", color: "var(--fear)", items: routines.map(({ r, st }) => ({
    kind: "routine", item: r, name: r.name, html: escapeHtml(r.name), color: GOAL_COLORS[colorIndex(state.routines, r)], done: false, seconds: routinePendingSeconds(r),
    sub: `<span class="due-${st.key}">${st.text}</span>`,
  })) });
  if (mode !== "day") {
    const goals = state.goals.filter((g) => !g.achievedAt && g.due && parseDay(g.due) < end);
    if (goals.length) groups.push({ title: "Goals", color: "var(--anger)", items: goals.map((g) => ({
      kind: "goal", item: g, name: g.name, html: escapeHtml(g.name), color: goalColor(g), done: false, seconds: 0,
      sub: `${goalProgress(g).pct}% · ${dueText(g)}`,
    })) });
  }
  return groups;
}

function renderToday() {
  document.querySelectorAll("#review-seg [data-range]").forEach((b) => b.classList.toggle("active", b.dataset.range === reviewMode));
  $("today-input").placeholder = `Add a task for ${{ day: "today", week: "this week", month: "this month" }[reviewMode]}`;
  const groups = todayItems();
  if (!groups.length) {
    $("today-list").innerHTML = `<div class="empty">Nothing due ${{ day: "today", week: "this week", month: "this month" }[reviewMode]} ✨<br>Add a task above, or check your other tabs.</div>`;
    return;
  }
  $("today-list").innerHTML = groups.map((g) => `
    <div class="today-group" style="--c:${g.color}"><span class="section-dot"></span>${escapeHtml(g.title)} <span class="count">${g.items.length}</span></div>
    ${g.items.map((x) => {
      const running = isRunning(x.item.id);
      const time = clock(x.seconds);
      return `
      <div class="row today-row ${x.done ? "is-done" : ""} ${running ? "running" : ""}" data-kind="${x.kind}" data-id="${x.item.id}" style="--c:${x.color}">
        ${x.kind === "goal" ? `<span class="goal-dot"></span>` : `<button class="orb ${x.done ? "filled" : ""}" data-today="done" aria-label="Done"></button>`}
        <div class="today-body">
          <div class="row-text">${x.html}</div>
          ${x.sub ? `<div class="today-sub">${x.sub}</div>` : ""}
        </div>
        ${x.kind === "goal" ? `<button class="timer" data-today="open" aria-label="Open goal">›</button>` : `<button class="timer" data-today="timer" ${running ? `data-live="${x.item.id}"` : ""} aria-label="Timer">${running ? "⏸" : "▶"}${time ? " " + time : ""}</button>`}
      </div>`;
    }).join("")}`).join("");
}

function todayAction(row, action, orb) {
  const kind = row.dataset.kind;
  if (kind === "goal") return goTo("goals", `.goal[data-id="${row.dataset.id}"]`, () => { const g = findGoal(row.dataset.id); if (g) g.open = true; });
  const item = kind === "task" ? findTask(row.dataset.id) : kind === "habit" ? findHabit(row.dataset.id) : findRoutine(row.dataset.id);
  if (!item) return;
  if (action === "timer") return toggleTimer(kind, item);
  if (kind === "task") return completeTask(item, orb);
  if (kind === "habit") return toggleHabitDay(item, dayKey());
  orb.classList.add("pop");
  setTimeout(() => markRoutineDone(item), 380);
}

// ---------- Backup & export ----------

function exportMarkdown() {
  const line = (t) => {
    let s = `- [${t.done ? "x" : " "}] ${t.text}`;
    const secs = Math.floor(t.seconds);
    if (secs > 0) s += ` ⏱ ${Math.floor(secs / 3600)}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`;
    if (t.done && t.completedAt) {
      const d = new Date(t.completedAt);
      s += ` ✓ ${dayKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    return s;
  };
  const parts = ["# Tasks", ""];
  for (const section of state.sections) {
    const tasks = state.tasks.filter((t) => !t.done && t.sectionId === section.id);
    if (tasks.length) parts.push(`## ${section.name}`, "", ...tasks.map(line), "");
  }
  const done = state.tasks.filter((t) => t.done).sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));
  if (done.length) parts.push("## Done", "", ...done.map(line), "");
  const days = Object.entries(state.focus.history).sort();
  if (days.length) parts.push("## Focus", "", ...days.map(([d, s]) => `- ${d}  ${hoursMinutes(s)}`), "");
  if (state.habits.length) {
    parts.push("## Habits", "");
    for (const h of state.habits) {
      const st = habitStats(h);
      parts.push(`- ${h.name} (${h.perWeek === 7 ? "daily" : `${h.perWeek}x/week`}): ${st.total} days, best streak ${st.best} ${st.unit}${Object.values(h.seconds || {}).reduce((a, b) => a + b, 0) >= 60 ? `, ${hoursMinutes(Object.values(h.seconds).reduce((a, b) => a + b, 0))} total` : ""}`);
    }
    parts.push("");
  }
  if (state.routines.length) {
    parts.push("## Routines", "");
    for (const r of state.routines) {
      const last = routineLast(r);
      parts.push(`- ${r.name} (${intervalLabel(r.every, r.unit).toLowerCase()}): last done ${last || "never"}, next ${dayKey(routineNext(r))}`);
    }
    parts.push("");
  }
  if (state.goals.length) {
    parts.push("## Goals", "");
    for (const g of state.goals) {
      const due = g.due ? ` (by ${g.due})` : "";
      parts.push(`- ${g.name}${due}${g.achievedAt ? ` ✓ achieved ${dayKey(new Date(g.achievedAt))}` : ""}`);
      for (const st of g.steps) parts.push(`  - [${st.done ? "x" : " "}] ${st.text}`);
    }
    parts.push("");
  }
  if (state.notes.trim()) parts.push("## Notes", "", state.notes.trim(), "");
  shareFile(`focus-${dayKey()}.md`, parts.join("\n"), "text/markdown");
}

function backup() {
  flushTimers();
  save();
  shareFile(`focus-backup-${dayKey()}.json`, JSON.stringify(state, null, 2), "application/json");
}

async function shareFile(name, content, type) {
  const file = new File([content], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function restore() {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: "application/json,.json" });
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.version !== 1 || !Array.isArray(data.tasks)) throw new Error("bad file");
      if (!confirm(`Replace everything here with this backup (${data.tasks.length} tasks, ${(data.habits || []).length} habits, ${(data.routines || []).length} routines, ${(data.goals || []).length} goals)?`)) return;
      state = data;
      state.habits ||= [];
      state.routines ||= [];
      state.goals ||= [];
      state.activeTimers ||= state.activeTask ? [state.activeTask] : [];
      delete state.activeTask;
      rollover();
      commit();
      toast("Backup restored");
    } catch (_) {
      alert("That file isn't a Focus backup.");
    }
  };
  input.click();
}

async function appMenu() {
  let persisted = false;
  try { persisted = await navigator.storage?.persisted?.(); } catch (_) {}
  openSheet("Your data stays on this device", [
    { label: "Export as Markdown", run: exportMarkdown },
    { label: "Back up everything (JSON)", run: backup },
    { label: "Restore from backup…", run: restore },
    { label: `Calm mode: ${state.settings?.calm ? "On" : "Off"}`, run: () => {
      state.settings = { ...state.settings, calm: !state.settings?.calm };
      commit();
    } },
    { label: `Home Screen badge: ${state.settings?.badge ? "On" : "Off"}`, run: toggleBadge },
    { label: "Apple Reminders setup", run: () => openSheet("Apple Reminders setup", SHORTCUT_STEPS.map((note) => ({ note }))) },
    { note: "The backup has all your tasks (open and completed), habits with their full history, routines, goals and focus time." },
    { note: persisted ? "Storage is marked persistent." : "Tip: back up now and then. iOS can clear data for apps you don't open for weeks." },
  ]);
}

// ---------- Drag & drop ----------

const drag = { pending: null, timer: null, active: false, task: null, row: null, ghost: null, target: null, startX: 0, startY: 0, offsetY: 0, pointerY: 0, raf: 0 };
let suppressClick = false;

function beginDrag(row, x, y) {
  const kind = row.classList.contains("habit") ? "habit" : row.classList.contains("goal") ? "goal" : "task";
  const task = kind === "habit" ? findHabit(row.dataset.id) : kind === "goal" ? findGoal(row.dataset.id) : findTask(row.dataset.id);
  if (!task || editingId) return;
  drag.kind = kind;
  const rect = row.getBoundingClientRect();
  const ghost = row.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.removeAttribute("id");
  Object.assign(ghost.style, { width: `${rect.width}px`, left: `${rect.left}px`, top: `${rect.top}px` });
  document.body.appendChild(ghost);
  Object.assign(drag, { active: true, task, row, ghost, offsetY: y - rect.top, pointerY: y });
  row.classList.add("dragging");
  document.body.classList.add("is-dragging");
  navigator.vibrate?.(10);
  autoScroll();
}

function clearDropMarks() {
  document.querySelectorAll(".drop-before, .drop-after, .drop-into").forEach((el) => el.classList.remove("drop-before", "drop-after", "drop-into"));
}

function moveDrag(x, y) {
  drag.pointerY = y;
  drag.ghost.style.top = `${y - drag.offsetY}px`;
  clearDropMarks();
  const el = document.elementFromPoint(x, y);
  const header = drag.kind === "task" && el && el.closest("#task-list .section-header:not(.done-header)");
  const row = el && el.closest({ habit: "#habit-list .habit", goal: "#goal-list .goal:not(.achieved)", task: "#task-list .row" }[drag.kind]);
  if (header) {
    header.classList.add("drop-into");
    drag.target = { sectionId: header.dataset.id };
  } else if (row && row !== drag.row) {
    const r = row.getBoundingClientRect();
    const after = y > r.top + r.height / 2;
    row.classList.add(after ? "drop-after" : "drop-before");
    drag.target = { taskId: row.dataset.id, after };
  } else {
    drag.target = null;
  }
}

function autoScroll() {
  if (!drag.active) return;
  const edge = 80;
  if (drag.pointerY < edge) window.scrollBy(0, -Math.ceil((edge - drag.pointerY) / 6));
  else if (drag.pointerY > innerHeight - edge) window.scrollBy(0, Math.ceil((drag.pointerY - (innerHeight - edge)) / 6));
  drag.raf = requestAnimationFrame(autoScroll);
}

function applyDrop(task, target) {
  if (drag.kind === "habit" || drag.kind === "goal") {
    const habits = drag.kind === "habit" ? state.habits : state.goals;
    habits.splice(habits.indexOf(task), 1);
    const other = habits.find((h) => h.id === target.taskId);
    if (!other) return habits.push(task);
    const i = habits.indexOf(other);
    habits.splice(target.after ? i + 1 : i, 0, task);
    return;
  }
  const tasks = state.tasks;
  tasks.splice(tasks.indexOf(task), 1);
  if (target.sectionId) {
    task.sectionId = target.sectionId;
    state.collapsed[target.sectionId] = false;
    let last = -1;
    tasks.forEach((t, i) => { if (!t.done && t.sectionId === target.sectionId) last = i; });
    tasks.splice(last + 1, 0, task);
  } else {
    const other = findTask(target.taskId);
    if (!other) return tasks.push(task);
    task.sectionId = other.sectionId;
    const i = tasks.indexOf(other);
    tasks.splice(target.after ? i + 1 : i, 0, task);
  }
}

function endDrag(drop) {
  clearTimeout(drag.timer);
  drag.timer = null;
  drag.pending = null;
  if (!drag.active) return;
  cancelAnimationFrame(drag.raf);
  if (drop && drag.target) applyDrop(drag.task, drag.target);
  drag.ghost.remove();
  drag.row.classList.remove("dragging");
  clearDropMarks();
  document.body.classList.remove("is-dragging");
  Object.assign(drag, { active: false, task: null, row: null, ghost: null, target: null });
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 80);
  commit();
}

const draggableRow = (target) => !target.closest("button, textarea, a, input, form, .step") && target.closest("#task-list .row, #habit-list .habit, #goal-list .goal:not(.achieved)");

for (const list of [$("task-list"), $("habit-list"), $("goal-list")]) {
list.addEventListener("touchstart", (event) => {
  const row = draggableRow(event.target);
  if (!row || event.touches.length > 1) return;
  const t = event.touches[0];
  drag.startX = t.clientX;
  drag.startY = t.clientY;
  drag.timer = setTimeout(() => beginDrag(row, drag.startX, drag.startY), 350);
}, { passive: true });

list.addEventListener("touchmove", (event) => {
  const t = event.touches[0];
  if (drag.active) {
    event.preventDefault();
    moveDrag(t.clientX, t.clientY);
  } else if (drag.timer && Math.hypot(t.clientX - drag.startX, t.clientY - drag.startY) > 8) {
    clearTimeout(drag.timer);
    drag.timer = null;
  }
}, { passive: false });

list.addEventListener("touchend", (event) => {
  if (drag.active) event.preventDefault();
  endDrag(true);
});
list.addEventListener("touchcancel", () => endDrag(false));

list.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  const row = draggableRow(event.target);
  if (!row) return;
  drag.pending = row;
  drag.startX = event.clientX;
  drag.startY = event.clientY;
});
}
document.addEventListener("mousemove", (event) => {
  if (drag.active) {
    event.preventDefault();
    moveDrag(event.clientX, event.clientY);
  } else if (drag.pending && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6) {
    beginDrag(drag.pending, drag.startX, drag.startY);
    drag.pending = null;
    if (drag.active) moveDrag(event.clientX, event.clientY);
  }
});
document.addEventListener("mouseup", () => endDrag(true));
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && drag.active) endDrag(false); });
document.addEventListener("click", (event) => {
  if (suppressClick) {
    event.stopPropagation();
    event.preventDefault();
  }
}, true);

// ---------- Events ----------

function selectTab(name) {
  if (editingId) finishEdit();
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  for (const n of ["today", "tasks", "habits", "routines", "goals"]) $(`tab-${n}`).hidden = n !== name;
  if (name === "habits") renderHabits();
}

document.querySelector(".tabs").addEventListener("click", (event) => {
  const tab = event.target.closest(".tab");
  if (tab) selectTab(tab.dataset.tab);
});

$("stats-line").addEventListener("click", openReview);

$("today-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = $("today-input").value.trim();
  $("today-input").value = "";
  if (!value) return;
  if (/^\s*[^-:*`\[]{1,30}?\s*[-:]\s+\S/.test(value)) addTask(value);
  else pushTask(value, ensureSection(RANGE_TARGET[reviewMode]));
});

$("review-seg").addEventListener("click", (event) => {
  const button = event.target.closest("[data-range]");
  if (!button) return;
  reviewMode = button.dataset.range;
  render();
});

$("today-list").addEventListener("click", (event) => {
  if (event.target.closest("a")) return;
  const button = event.target.closest("[data-today]");
  const row = event.target.closest(".today-row");
  if (button && row) todayAction(row, button.dataset.today, event.target.closest(".orb"));
});

$("review").addEventListener("click", (event) => {
  const target = event.target.closest("[data-review]");
  if (!target) return;
  const action = target.dataset.review;
  if (action === "close") closeSheet();
  if (action === "prev") { reviewOffset -= 1; renderReview(); }
  if (action === "next") { reviewOffset = Math.min(0, reviewOffset + 1); renderReview(); }
  if (action === "share") shareReview();
});

$("search-button").addEventListener("click", openSearch);
$("search-close").addEventListener("click", closeSearch);
$("search-input").addEventListener("input", renderSearch);
$("search-input").addEventListener("keydown", (event) => { if (event.key === "Escape") closeSearch(); });
$("search-results").addEventListener("click", (event) => {
  const row = event.target.closest("[data-result]");
  if (row) searchResults[Number(row.dataset.result)]?.go();
});

$("menu-button").addEventListener("click", appMenu);

$("focus-button").addEventListener("click", () => {
  state.focus.runningSince ? pauseFocus() : startFocus();
  commit();
});

$("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  addTask($("add-input").value);
  $("add-input").value = "";
});

$("task-list").addEventListener("click", (event) => {
  if (event.target.closest("a")) return;
  if (event.target.closest("[data-action='toggle-done']")) {
    state.collapsed.__done = state.collapsed.__done === false;
    commit();
    return;
  }
  const doneRow = event.target.closest("[data-action='done-more']");
  if (doneRow) {
    const task = findTask(doneRow.dataset.id);
    if (task) doneMenu(task);
    return;
  }
  const header = event.target.closest("[data-action='toggle-section']");
  if (header) {
    state.collapsed[header.dataset.id] = !state.collapsed[header.dataset.id];
    commit();
    return;
  }
  const row = event.target.closest(".row");
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!row || !action) return;
  const task = findTask(row.dataset.id);
  if (!task) return;
  if (action === "complete") completeTask(task, event.target.closest(".orb"));
  if (action === "timer") {
    isRunning(task.id) ? stopTaskTimer(task.id) : startTaskTimer(task);
    commit();
  }
  if (action === "more") taskMenu(task);
  if (action === "edit") {
    if (editingId) finishEdit();
    editingId = task.id;
    render();
  }
});

$("task-list").addEventListener("contextmenu", (event) => {
  const header = event.target.closest("[data-action='toggle-section']");
  if (!header) return;
  event.preventDefault();
  const section = sectionById(header.dataset.id);
  if (section) sectionMenu(section);
});

let pressTimer = null;
$("task-list").addEventListener("touchstart", (event) => {
  const header = event.target.closest("[data-action='toggle-section']");
  if (!header) return;
  pressTimer = setTimeout(() => {
    pressTimer = "fired";
    const section = sectionById(header.dataset.id);
    if (section) sectionMenu(section);
  }, 550);
}, { passive: true });
$("task-list").addEventListener("touchend", (event) => {
  if (pressTimer === "fired") event.preventDefault();
  clearTimeout(pressTimer);
  pressTimer = null;
});
$("task-list").addEventListener("touchmove", () => { clearTimeout(pressTimer); pressTimer = null; }, { passive: true });

$("task-list").addEventListener("keydown", (event) => {
  if (!event.target.classList.contains("edit-box")) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    finishEdit(true);
  } else if (event.key === "Escape") {
    finishEdit(false);
  }
});

$("task-list").addEventListener("input", (event) => {
  if (event.target.classList.contains("edit-box")) autosize(event.target);
});

$("task-list").addEventListener("focusout", (event) => {
  if (event.target.classList.contains("edit-box") && editingId) finishEdit(true);
});

$("habit-form").addEventListener("submit", (event) => {
  event.preventDefault();
  addHabit($("habit-input").value);
  $("habit-input").value = "";
});

$("habit-list").addEventListener("click", (event) => {
  const mode = event.target.closest("[data-summary-mode]");
  if (mode) { summary.mode = mode.dataset.summaryMode; summary.offset = 0; renderHabits(); return; }
  const nav = event.target.closest("[data-summary-nav]");
  if (nav) { summary.offset = Math.min(0, summary.offset + Number(nav.dataset.summaryNav)); renderHabits(); return; }
  const idea = event.target.closest(".idea");
  if (idea) {
    state.habits.push({ id: uid(), name: idea.dataset.name, perWeek: +idea.dataset.per, days: {}, createdAt: Date.now() });
    commit();
    return;
  }
  const card = event.target.closest(".habit");
  const action = event.target.closest("[data-action]");
  const habit = card && findHabit(card.dataset.id);
  if (!habit || !action) return;
  if (action.dataset.action === "today") toggleHabitDay(habit, dayKey());
  if (action.dataset.action === "day") toggleHabitDay(habit, action.dataset.day);
  if (action.dataset.action === "habit-more") habitMenu(habit);
  if (action.dataset.action === "habit-timer") toggleTimer("habit", habit);
});

$("goal-form").addEventListener("submit", (event) => {
  event.preventDefault();
  addGoal($("goal-input").value);
  $("goal-input").value = "";
});

$("goal-list").addEventListener("submit", (event) => {
  const form = event.target.closest(".step-form");
  if (!form) return;
  event.preventDefault();
  const goal = findGoal(form.dataset.goal);
  if (goal) addStep(goal, form.querySelector("input").value);
});

$("goal-list").addEventListener("click", (event) => {
  if (event.target.closest("a, input, form")) return;
  if (event.target.closest("[data-action='toggle-achieved']")) {
    state.collapsed.__achieved = state.collapsed.__achieved === false;
    commit();
    return;
  }
  const card = event.target.closest(".goal");
  const goal = card && findGoal(card.dataset.id);
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!goal || !action) return;
  const stepEl = event.target.closest(".step");
  const step = stepEl && goal.steps.find((s) => s.id === stepEl.dataset.step);
  if (action === "goal-more") return goalMenu(goal);
  if (action === "goal-habit-today") {
    const habit = findHabit(event.target.closest(".goal-habit").dataset.habit);
    if (habit) toggleHabitDay(habit, dayKey());
    return;
  }
  if (action === "step-toggle" && step) return toggleStep(goal, step);
  if (action === "step-more" && step) return stepMenu(goal, step);
  if (action === "goal-toggle") {
    const open = goal.open !== false && !goal.achievedAt ? true : goal.open === true;
    goal.open = !open;
    commit();
  }
});

$("routine-form").addEventListener("submit", (event) => {
  event.preventDefault();
  addRoutine($("routine-input").value);
  $("routine-input").value = "";
});

$("routine-list").addEventListener("click", (event) => {
  const row = event.target.closest(".routine");
  const action = event.target.closest("[data-action]")?.dataset.action;
  const r = row && findRoutine(row.dataset.id);
  if (!r || !action) return;
  if (action === "routine-done") {
    const orb = event.target.closest(".orb");
    orb.classList.add("pop");
    setTimeout(() => markRoutineDone(r), 380);
  }
  if (action === "routine-more") routineMenu(r);
  if (action === "routine-timer") toggleTimer("routine", r);
});

$("sheet-backdrop").addEventListener("click", closeSheet);

// Tick only while visible, so the app does no work in the background.
let ticker = null;
function startTicking() {
  clearInterval(ticker);
  ticker = setInterval(tick, 1000);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearInterval(ticker);
    if (editingId) finishEdit(true);
    save();
  } else {
    state = loadState();
    rollover();
    render();
    startTicking();
  }
});

// ---------- Boot ----------

rollover();
render();
startTicking();
navigator.storage?.persist?.().catch(() => {});
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
