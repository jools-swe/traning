'use strict';

/* =========================================================
   Träning – en vy, en knapp.
   Två pass: AMRAP complex och Eget pass.
   All data sparas lokalt i telefonen (localStorage).
   Ingen nätverkstrafik, inga tredjepartsberoenden.
   ========================================================= */

// Höj vid varje ny version – syns längst ner under inställningar.
const APP_VERSION = '2026-12-14m';

const STORAGE_KEY = 'traning.config.v1';
const HISTORY_KEY = 'traning.history.v1';
const MIGRATED_EX_KEY = 'traning.migrated.ex';
const MAX_IMPORT_BYTES = 200_000;
const MAX_HISTORY = 300;
const REPS_STEP_ESTIMATE_S = 40; // för tidsuppskattning på startskärmen
const TAP_LOCK_MS = 800;          // skydd mot dubbeltryck
const HOLD_TO_QUIT_MS = 700;
const AMRAP_MINUTES = [15, 20, 30];

const LIMITS = { name: 40, items: 40, sets: 20, reps: 999, seconds: 3600, weight: 999, rest: 900, prep: 30, amrapReps: 100 };

const DEFAULT_CONFIG = {
  mode: 'amrap', // 'amrap' | 'custom'
  amrap: {
    minutes: 20,
    weight: 16,
    reps: 10,
    exercises: ['Bent over row', 'Goblet squat', 'Push ups (close grip på KB)', 'Curl', 'KB swing', 'Thruster'],
  },
  custom: {
    warmup: [
      { name: 'Hopprep', type: 'time', sets: 1, reps: 10, seconds: 180, weight: null, rest: 0 },
      { name: 'Armhävningar', type: 'reps', sets: 1, reps: 10, seconds: 30, weight: null, rest: 0 },
    ],
    exercises: [
      { name: 'Knäböj', type: 'reps', sets: 3, reps: 8, seconds: 30, weight: 60, rest: 90 },
      { name: 'Marklyft', type: 'reps', sets: 3, reps: 5, seconds: 30, weight: 80, rest: 120 },
      { name: 'Planka', type: 'time', sets: 3, reps: 10, seconds: 45, weight: null, rest: 60 },
    ],
    restBetween: 120,
  },
  prep: 5,
  sound: 'on', // 'on' | 'always' | 'off'
};

/* ---------- Validering (vid laddning och import) ---------- */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function clampInt(v, min, max, fallback) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (v === null || v === '' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function cleanWeight(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(LIMITS.weight, Math.round(n * 4) / 4);
}

function cleanName(v) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, LIMITS.name);
}

function cleanItem(raw) {
  const o = isObj(raw) ? raw : {};
  return {
    name: cleanName(o.name).trim() || 'Övning',
    type: o.type === 'time' ? 'time' : 'reps',
    sets: clampInt(o.sets, 1, LIMITS.sets, 1),
    reps: clampInt(o.reps, 1, LIMITS.reps, 10),
    seconds: clampInt(o.seconds, 1, LIMITS.seconds, 30),
    weight: cleanWeight(o.weight),
    rest: clampInt(o.rest, 0, LIMITS.rest, 60),
  };
}

function cleanAmrap(raw) {
  const o = isObj(raw) ? raw : DEFAULT_CONFIG.amrap;
  const names = Array.isArray(o.exercises) ? o.exercises : [];
  return {
    minutes: AMRAP_MINUTES.includes(Number(o.minutes)) ? Number(o.minutes) : 20,
    weight: cleanWeight(o.weight),
    reps: clampInt(o.reps, 1, LIMITS.amrapReps, 10),
    exercises: names.slice(0, LIMITS.items).map((n) => cleanName(n).trim()).filter(Boolean),
  };
}

function cleanCustom(raw) {
  const o = isObj(raw) ? raw : DEFAULT_CONFIG.custom;
  const list = (a) => (Array.isArray(a) ? a.slice(0, LIMITS.items).map(cleanItem) : []);
  return {
    warmup: list(o.warmup),
    exercises: list(o.exercises),
    restBetween: clampInt(o.restBetween, 0, LIMITS.rest, 120),
  };
}

function cleanConfig(raw) {
  const o = isObj(raw) ? raw : {};
  // Äldre version hade warmup/exercises direkt på toppnivå → flytta in under "custom".
  const legacy = !isObj(o.custom) && (Array.isArray(o.warmup) || Array.isArray(o.exercises));
  return {
    mode: o.mode === 'custom' ? 'custom' : 'amrap',
    amrap: cleanAmrap(o.amrap),
    custom: cleanCustom(legacy ? o : o.custom),
    prep: clampInt(o.prep, 0, LIMITS.prep, 5),
    sound: ['on', 'always', 'off'].includes(o.sound) ? o.sound : 'on',
  };
}

function cleanResult(o) {
  if (!isObj(o)) return null;
  const t = Date.parse(o.d);
  const min = Number(o.min);
  if (!Number.isFinite(t) || !AMRAP_MINUTES.includes(min)) return null;
  return {
    d: new Date(t).toISOString(),
    min,
    kg: cleanWeight(o.kg),
    r: clampInt(o.r, 0, 999, 0),
    x: clampInt(o.x, 0, 99, 0),
    n: clampInt(o.n, 1, 99, 6),
    e: o.e == null ? null : clampInt(o.e, 1, min * 60, null), // avslutat tidigt efter e sekunder
    reps: o.reps == null ? null : clampInt(o.reps, 1, LIMITS.amrapReps, null),
    // Övningarna som var med. null = äldre resultat från innan detta sparades.
    ex: Array.isArray(o.ex) ? o.ex.slice(0, LIMITS.items).map((n) => cleanName(n).trim()).filter(Boolean) : null,
  };
}

const cleanHistory = (a) => (Array.isArray(a) ? a.slice(-MAX_HISTORY).map(cleanResult).filter(Boolean) : []);

/* ---------- Lagring ---------- */

function loadJSON(key) {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : undefined; } catch { return undefined; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* fullt/privat läge */ }
}

let config = (() => { const raw = loadJSON(STORAGE_KEY); return cleanConfig(raw === undefined ? DEFAULT_CONFIG : raw); })();
let history = cleanHistory(loadJSON(HISTORY_KEY));

const saveConfig = () => saveJSON(STORAGE_KEY, config);
const saveHistory = () => saveJSON(HISTORY_KEY, history);
const persist = saveConfig;

/* ---------- Hjälpare ---------- */

const $ = (id) => document.getElementById(id);
const now = () => performance.now();

function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined) n.append(c);
  return n;
}

function fmtTime(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const fmtNum = (n) => String(n).replace('.', ',');
const fmtKg = (kg) => (kg ? `${fmtNum(kg)} kg` : '');
const fmtDate = (iso) => new Date(iso).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });
const displayName = (it) => it.name.trim() || 'Övning';
const joinDot = (...parts) => parts.filter(Boolean).join(' · ');

function fmtScore(res) {
  const r = `${res.r} ${res.r === 1 ? 'runda' : 'rundor'}`;
  return res.x > 0 ? `${r} + ${res.x}` : r;
}

/* ---------- AMRAP: resultat ---------- */

const better = (a, b) => !b || a.r > b.r || (a.r === b.r && a.x > b.x);

/* Rekord jämförs bara mellan pass med samma upplägg:
   samma tid, samma vikt, samma reps och samma övningar (ordningen spelar ingen roll). */

const normList = (names) => names.map((n) => n.trim().toLowerCase()).sort().join('\n');

function currentSetup(minutes = config.amrap.minutes) {
  return { min: minutes, kg: config.amrap.weight, reps: config.amrap.reps, ex: amrapNames() };
}

function sameSetup(h, setup) {
  if (h.min !== setup.min || (h.kg || null) !== (setup.kg || null)) return false;
  if (h.reps != null && h.reps !== setup.reps) return false;
  // Äldre resultat utan sparad lista: matcha på antal övningar, mer vet vi inte.
  if (!h.ex) return h.n === setup.ex.length;
  return normList(h.ex) === normList(setup.ex);
}

// Samma upplägg mellan två sparade pass (för rekord som inte gäller nuvarande upplägg).
function sameAs(a, b) {
  if (a.min !== b.min || (a.kg || null) !== (b.kg || null)) return false;
  if (a.reps != null && b.reps != null && a.reps !== b.reps) return false;
  if (a.ex && b.ex) return normList(a.ex) === normList(b.ex);
  return a.n === b.n;
}

// Är passet bäst bland pass med exakt samma upplägg? Vid lika vinner det tidigaste.
function isOwnRecord(h) {
  return !history.some((o) => o !== h && sameAs(o, h) && (better(o, h) || (!better(h, o) && o.d < h.d)));
}

function bestFor(setup) {
  return history.filter((h) => sameSetup(h, setup)).reduce((best, h) => (better(h, best) ? h : best), null);
}

const amrapNames = () => config.amrap.exercises.map((s) => s.trim()).filter(Boolean);

/* ---------- Eget pass: bygg en platt kö av steg ---------- */

function itemMeta(it) {
  const amount = it.type === 'time' ? fmtTime(it.seconds) : String(it.reps);
  let s = it.sets > 1 ? `${it.sets} × ${amount}` : amount;
  if (it.type === 'reps' && it.sets === 1) s += ' reps';
  if (it.weight) s += ` · ${fmtKg(it.weight)}`;
  return s;
}

function stepDescription(step) {
  return joinDot(step.title, step.mode === 'time' ? fmtTime(step.seconds) : `${step.reps} reps`, fmtKg(step.weight));
}

function buildQueue(custom, prep) {
  const items = [
    ...custom.warmup.map((it) => ({ ...it, warmup: true })),
    ...custom.exercises.map((it) => ({ ...it, warmup: false })),
  ];
  const steps = [];

  items.forEach((it, idx) => {
    const name = displayName(it);
    for (let s = 1; s <= it.sets; s++) {
      const setText = it.sets > 1 ? `Set ${s} av ${it.sets}` : '';
      const label = it.warmup ? joinDot('Uppvärmning', setText) : (setText || 'Övning');

      const prev = steps[steps.length - 1];
      if (it.type === 'time' && prep > 0 && (!prev || prev.kind !== 'rest')) {
        steps.push({ kind: 'prep', mode: 'time', label: 'Gör dig redo', title: name, seconds: prep });
      }

      steps.push({ kind: 'work', mode: it.type, label, title: name, reps: it.reps, seconds: it.seconds, weight: it.weight });

      const nextItem = items[idx + 1];
      let rest = 0;
      if (s < it.sets) rest = it.rest;
      else if (nextItem && !nextItem.warmup) rest = custom.restBetween; // ingen vila inom uppvärmningen
      if (rest > 0) steps.push({ kind: 'rest', mode: 'time', label: 'Vila', title: '', seconds: rest });
    }
  });

  steps.forEach((st, i) => {
    const after = steps.slice(i + 1).filter((x) => x.kind === 'work');
    const nxt = st.kind === 'prep' ? after[1] : after[0]; // under "gör dig redo" visas övningen redan
    st.next = nxt ? `Nästa: ${stepDescription(nxt)}` : 'Sista!';
  });
  return steps;
}

const estimateSeconds = (steps) => steps.reduce((sum, st) => sum + (st.mode === 'time' ? st.seconds : REPS_STEP_ESTIMATE_S), 0);

/* ---------- Ljud ---------- */

let audioCtx = null;

function setupAudio() {
  // 'playback' gör att pip hörs även med ljudlöst-knappen på, men kan pausa annan musik.
  try { if (navigator.audioSession) navigator.audioSession.type = config.sound === 'always' ? 'playback' : 'auto'; } catch { /* stöds ej */ }
  if (config.sound === 'off') return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    audioCtx.resume();
    const src = audioCtx.createBufferSource(); // tyst buffert låser upp ljud på iOS
    src.buffer = audioCtx.createBuffer(1, 1, 22050);
    src.connect(audioCtx.destination);
    src.start(0);
  } catch { audioCtx = null; }
}

function tone(freq, dur, delay = 0, vol = 0.9) {
  const t = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

function beep(kind = 'short') {
  if (!audioCtx || config.sound === 'off') return;
  try {
    if (kind === 'short') tone(880, 0.12);
    else if (kind === 'long') tone(1320, 0.5);
    else if (kind === 'tick') tone(660, 0.05, 0, 0.35);           // bekräftar tryck
    else if (kind === 'round') { tone(990, 0.08, 0, 0.6); tone(1320, 0.12, 0.1, 0.6); } // ny runda
    else if (kind === 'warn') { tone(880, 0.15); tone(880, 0.15, 0.25); }            // 1 min kvar
    else if (kind === 'near') { tone(1175, 0.1, 0.18, 0.7); tone(1568, 0.16, 0.32, 0.7); } // nära rekord
    else if (kind === 'record') { tone(1047, 0.12, 0.18); tone(1319, 0.12, 0.33); tone(1568, 0.5, 0.48); } // rekord slaget
  } catch { /* ignorera */ }
}

/* ---------- Håll skärmen vaken ---------- */

let wakeLock = null;

async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { wakeLock = null; }
}

function allowSleep() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

/* ---------- Vyer ---------- */

const views = ['home', 'run', 'done', 'settings', 'exercises'];
function show(name) {
  for (const v of views) $(`view-${v}`).hidden = v !== name;
  window.scrollTo(0, 0);
}

function renderHome() {
  if (config.mode === 'amrap') {
    const a = config.amrap;
    const ok = amrapNames().length > 0;
    const best = bestFor(currentSetup());
    $('start').disabled = !ok;
    $('home-summary').textContent = ok ? joinDot(`AMRAP ${a.minutes} min`, fmtKg(a.weight)) : 'Lägg till övningar via kugghjulet';
    $('home-record').textContent = ok && best ? `Rekord: ${fmtScore(best)}` : '';
  } else {
    const steps = buildQueue(config.custom, config.prep);
    const work = steps.filter((s) => s.kind === 'work').length;
    const n = config.custom.warmup.length + config.custom.exercises.length;
    $('start').disabled = work === 0;
    $('home-summary').textContent = work === 0
      ? 'Lägg till övningar via kugghjulet'
      : `${n} övningar · ca ${Math.max(1, Math.round(estimateSeconds(steps) / 60))} min`;
    $('home-record').textContent = '';
  }
}

/* ---------- Gemensamt för båda passtyperna ---------- */

let run = null;
let ticker = null;

function beginRun(state) {
  setupAudio();
  keepAwake();
  run = state;
  show('run');
  clearInterval(ticker);
  ticker = setInterval(() => (run && run.type === 'amrap' ? amrapTick() : customTick()), 100);
}

function showFigure(name) {
  const on = Figures.play(Figures.match(name));
  $('view-run').classList.toggle('has-figure', on);
}

function stopRun() {
  Figures.stop();
  clearInterval(ticker);
  ticker = null;
  allowSleep();
}

function quitWorkout() {
  stopRun();
  run = null;
  renderHome();
  show('home');
}

let doneResult = null;

function showDone({ score = '', summary = '', badge = '', result = null }) {
  doneResult = result;
  $('done-discard').hidden = !result;
  $('done-score').textContent = score;
  $('done-score').hidden = !score;
  $('done-summary').textContent = summary;
  $('done-badge').textContent = badge;
  $('done-badge').hidden = !badge;
  beep('long');
  show('done');
}

function startWorkout() {
  if (config.mode === 'amrap') startAmrap();
  else startCustom();
}

function onStageTap() {
  if (!run || now() < run.lockUntil) return;
  if (run.type === 'amrap') amrapNext();
  else customTap();
}

function onSkip() {
  if (!run || now() < run.lockUntil) return;
  if (run.type === 'amrap') {
    if (run.phase === 'prep') amrapBeginWork();
    else amrapNext();
  } else enterStep(run.i + 1);
}

function onBack() {
  if (!run) return;
  if (run.type === 'amrap') amrapBack();
  else customBack();
}

/* ---------- AMRAP ---------- */

function startAmrap() {
  const names = amrapNames();
  if (!names.length) return;
  const a = config.amrap;
  beginRun({
    type: 'amrap', names, reps: a.reps, weight: a.weight, minutes: a.minutes,
    totalMs: a.minutes * 60_000, phase: 'prep', endAt: now() + config.prep * 1000,
    ex: 0, round: 0, lockUntil: 0, lastBeep: null, shownSec: null, warned: false,
    best: bestFor(currentSetup()),
    pinged: { round: false, one: false, beat: false },
  });
  if (config.prep <= 0) amrapBeginWork();
  else renderAmrap();
}

function amrapBeginWork() {
  run.phase = 'work';
  run.endAt = now() + run.totalMs;
  run.lastBeep = null;
  run.lockUntil = now() + TAP_LOCK_MS;
  renderAmrap();
}

function amrapNext() {
  if (run.phase !== 'work') return;
  run.ex += 1;
  if (run.ex >= run.names.length) { run.ex = 0; run.round += 1; beep('round'); } else beep('tick');
  run.lockUntil = now() + TAP_LOCK_MS;
  renderAmrap();
  renderBanner(true);
}

function amrapBack() {
  if (run.phase !== 'work') return;
  if (run.ex > 0) run.ex -= 1;
  else if (run.round > 0) { run.round -= 1; run.ex = run.names.length - 1; }
  renderAmrap();
}

function renderAmrap() {
  const v = $('view-run');
  const prep = run.phase === 'prep';
  const n = run.names.length;
  v.dataset.kind = prep ? 'prep' : 'amrap';
  v.classList.remove('paused');
  v.classList.add('amrap-layout');

  // Överst: passets ramar + tiden. I mitten: runda, övning och nästa.
  $('run-count').textContent = joinDot(`AMRAP ${run.minutes} min`, `${run.reps} reps`, fmtKg(run.weight));
  $('run-clock').hidden = false;
  $('run-title').hidden = false;
  $('run-value').hidden = !prep; // stor siffra bara under nedräkningen innan start
  $('run-next').textContent = '';

  if (prep) {
    $('run-label').textContent = 'Gör dig redo';
    $('run-title').textContent = run.names[0];
    $('run-sub').textContent = n > 1 ? `Sedan: ${run.names[1]}` : '';
    $('run-hint').textContent = '';
  } else {
    $('run-label').textContent = `Runda ${run.round + 1} · ${run.ex + 1}/${n}`;
    $('run-title').textContent = run.names[run.ex];
    $('run-sub').textContent = `Nästa: ${run.names[(run.ex + 1) % n]}`;
    $('run-hint').textContent = run.round === 0 && run.ex === 0 ? 'Tryck när du är klar' : '';
  }
  $('run-back').classList.toggle('invisible', prep || (run.round === 0 && run.ex === 0));
  showFigure(prep ? run.names[0] : run.names[run.ex]);
  renderBanner(false);
  run.shownSec = null;
  renderAmrapClock();
}

/* ---------- AMRAP: rekordjakt ---------- */

const amrapDone = () => run.round * run.names.length + run.ex;           // klara övningar totalt
const amrapTarget = () => run.best.r * run.names.length + run.best.x;    // rekordet i samma mått

// Under timern: rekordet och om du ligger före/efter rekordtakten (jämn takt över hela passet).
function renderRecordInfo() {
  const box = $('run-record');
  if (!run.best) { box.hidden = true; return; }
  box.hidden = false;
  const done = amrapDone();
  const target = amrapTarget();
  const elapsed = run.phase === 'work' ? run.totalMs - Math.max(0, run.endAt - now()) : 0;
  let pace = null;
  if (done > target) pace = el('span', { class: 'pace ahead', text: 'slaget!' });
  else if (elapsed >= 30_000) {
    const d = Math.round(done - (target * elapsed) / run.totalMs);
    if (d === 0) pace = el('span', { class: 'pace', text: 'i rekordtakt' });
    else pace = el('span', { class: `pace ${d > 0 ? 'ahead' : 'behind'}`, text: d > 0 ? `▲ ${d} före` : `▼ ${-d} efter` });
  }
  box.replaceChildren(`Rekord ${fmtScore(run.best)}`, ...(pace ? [' · ', pace] : []));
}

// Banner i mitten när du närmar dig rekordet + ping vid varje tröskel (en gång per pass).
function renderBanner(fromTap) {
  const b = $('run-banner');
  if (!run.best || run.phase !== 'work') { b.hidden = true; return; }
  const n = run.names.length;
  const done = amrapDone();
  const target = amrapTarget();
  const left = target + 1 - done; // övningar kvar tills rekordet är slaget
  let text = '';
  let level = '';
  if (left <= 0) { text = `Nytt rekord! +${done - target}`; level = 'beat'; }
  else if (left === 1) { text = 'En till – så är rekordet ditt!'; level = 'strong'; }
  else if (left <= n) { text = `${left} övningar kvar till rekord`; level = 'near'; }
  b.hidden = !text;
  b.textContent = text;
  b.dataset.level = level;
  if (!fromTap || !text) return;
  b.classList.remove('pulse');
  void b.offsetWidth; // starta om animationen
  b.classList.add('pulse');
  if (left <= 0 && !run.pinged.beat) { run.pinged.beat = true; beep('record'); }
  else if (left === 1 && !run.pinged.one) { run.pinged.one = true; beep('near'); }
  else if (left > 1 && !run.pinged.round) { run.pinged.round = true; beep('near'); }
}

function renderAmrapClock() {
  const rem = Math.max(0, run.endAt - now());
  const sec = Math.ceil(rem / 1000);
  if (sec === run.shownSec) return;
  run.shownSec = sec;
  const work = run.phase === 'work';
  if (work) {
    $('run-clock').textContent = fmtTime(sec);
  } else {
    $('run-clock').textContent = fmtTime(run.totalMs / 1000);
    $('run-value').textContent = String(sec);
  }
  $('view-run').classList.toggle('final', work && rem <= 60_000);
  renderRecordInfo();
}

function amrapTick() {
  const rem = run.endAt - now();
  const sec = Math.ceil(rem / 1000);
  if (run.phase === 'work' && !run.warned && rem <= 60_000 && run.totalMs > 60_000) { run.warned = true; beep('warn'); }
  if (sec <= 3 && sec >= 1 && sec !== run.lastBeep) { run.lastBeep = sec; beep('short'); }
  if (rem <= 0) {
    if (run.phase === 'prep') { beep('long'); amrapBeginWork(); } else finishAmrap();
    return;
  }
  renderAmrapClock();
}

function finishAmrap(early = false) {
  const elapsedS = Math.round((run.totalMs - Math.max(0, run.endAt - now())) / 1000);
  const result = { d: new Date().toISOString(), min: run.minutes, kg: run.weight, r: run.round, x: run.ex, n: run.names.length, e: early ? Math.max(1, elapsedS) : null, reps: run.reps, ex: run.names.slice() };
  const prevBest = run.best;
  history.push(result);
  if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
  saveHistory();
  stopRun();
  run = null;
  let badge = '';
  if (!prevBest) badge = 'Första resultatet med det här upplägget';
  else if (better(result, prevBest)) badge = 'Nytt rekord!';
  else badge = `Rekord: ${fmtScore(prevBest)}`;
  showDone({ score: fmtScore(result), summary: joinDot(`AMRAP ${result.min} min`, fmtKg(result.kg), early && `avslutat efter ${fmtTime(result.e)}`), badge, result });
}

/* ---------- Eget pass ---------- */

function startCustom() {
  const steps = buildQueue(config.custom, config.prep);
  if (!steps.some((s) => s.kind === 'work')) return;
  beginRun({ type: 'custom', steps, i: 0, endAt: 0, remainingMs: 0, paused: false, lockUntil: 0, lastBeep: null, startedAt: Date.now() });
  enterStep(0);
}

function enterStep(i) {
  if (!run) return;
  if (i >= run.steps.length) return finishCustom();
  run.i = Math.max(0, i);
  const st = run.steps[run.i];
  run.paused = false;
  run.lastBeep = null;
  run.lockUntil = now() + TAP_LOCK_MS;
  if (st.mode === 'time') {
    run.remainingMs = st.seconds * 1000;
    run.endAt = now() + run.remainingMs;
  }
  renderStep();
}

function renderStep() {
  const st = run.steps[run.i];
  const view = $('view-run');
  view.dataset.kind = st.kind;
  view.classList.toggle('paused', run.paused);
  view.classList.remove('final', 'amrap-layout');
  $('run-clock').hidden = true;
  $('run-record').hidden = true;
  $('run-banner').hidden = true;
  $('run-value').hidden = false;

  const workTotal = run.steps.filter((s) => s.kind === 'work').length;
  let pos = run.steps.slice(0, run.i + 1).filter((s) => s.kind === 'work').length;
  if (st.kind !== 'work') pos += 1; // under vila: visa numret på det som kommer
  $('run-count').textContent = `${Math.min(pos, workTotal)} / ${workTotal}`;

  $('run-label').textContent = st.label;
  $('run-title').textContent = st.title;
  $('run-title').hidden = st.kind === 'rest';
  $('run-sub').textContent = st.kind === 'work' ? fmtKg(st.weight) : '';
  $('run-next').textContent = st.next;
  $('run-back').classList.toggle('invisible', run.i === 0);
  showFigure(st.kind === 'rest' ? null : st.title);
  renderValue();
}

function renderValue() {
  const st = run.steps[run.i];
  if (st.mode === 'time') {
    $('run-value').textContent = fmtTime(run.remainingMs / 1000);
    $('run-hint').textContent = run.paused ? 'Pausad – tryck för att fortsätta' : '';
  } else {
    $('run-value').replaceChildren(String(st.reps), el('small', { text: 'reps' }));
    $('run-hint').textContent = 'Tryck när du är klar';
  }
}

function customTick() {
  const st = run.steps[run.i];
  if (st.mode !== 'time' || run.paused) return;
  const prevSec = Math.ceil(run.remainingMs / 1000);
  run.remainingMs = Math.max(0, run.endAt - now());
  const sec = Math.ceil(run.remainingMs / 1000);
  if (sec <= 3 && sec >= 1 && sec !== run.lastBeep) { run.lastBeep = sec; beep('short'); }
  if (run.remainingMs <= 0) { beep('long'); enterStep(run.i + 1); return; }
  if (sec !== prevSec) renderValue();
}

function customTap() {
  const st = run.steps[run.i];
  if (st.mode === 'reps') { enterStep(run.i + 1); return; }
  // tidssteg: tryck = paus / fortsätt
  if (run.paused) {
    run.paused = false;
    run.endAt = now() + run.remainingMs;
  } else {
    run.paused = true;
    run.remainingMs = Math.max(0, run.endAt - now());
  }
  $('view-run').classList.toggle('paused', run.paused);
  renderValue();
}

function customBack() {
  if (run.i === 0) return;
  let j = run.i - 1;
  while (j > 0 && run.steps[j].kind === 'prep') j--;
  enterStep(j);
}

function finishCustom() {
  const minutes = Math.max(1, Math.round((Date.now() - run.startedAt) / 60000));
  const sets = run.steps.filter((s) => s.kind === 'work').length;
  stopRun();
  run = null;
  showDone({ summary: `${minutes} min · ${sets} set` });
}

/* Avsluta kräver att man håller inne X – så man inte råkar avbryta. */
// AMRAP: avsluta tidigt och spara det du hunnit. Annars: avbryt utan att spara.
function onQuit() {
  if (!run) return;
  if (run.type === 'amrap' && run.phase === 'work' && (run.round > 0 || run.ex > 0)) finishAmrap(true);
  else quitWorkout();
}

function setupHoldToQuit() {
  const btn = $('run-quit');
  let timer = null;
  const cancel = () => { clearTimeout(timer); timer = null; btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.classList.add('holding');
    timer = setTimeout(() => { cancel(); onQuit(); }, HOLD_TO_QUIT_MS);
  });
  btn.addEventListener('pointerup', () => {
    if (timer && run) $('run-hint').textContent = 'Håll inne för att avsluta';
    cancel();
  });
  btn.addEventListener('pointerleave', cancel);
  btn.addEventListener('pointercancel', cancel);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && run) {
    keepAwake();
    if (audioCtx) audioCtx.resume().catch(() => {});
  }
});

/* ---------- Inställningar: byggstenar ---------- */

function textField(label, get, set) {
  const input = el('input', { type: 'text', value: get(), maxlength: LIMITS.name, autocomplete: 'off', enterkeyhint: 'done' });
  input.addEventListener('input', () => { set(cleanName(input.value)); persist(); });
  return el('label', { class: 'field' }, el('span', { text: label }), input);
}

function numField(label, get, set, { min, max, decimal = false, optional = false }) {
  const input = el('input', {
    type: 'text',
    inputmode: decimal ? 'decimal' : 'numeric',
    value: get() === null ? '' : fmtNum(get()),
    placeholder: optional ? '–' : null,
    autocomplete: 'off',
    enterkeyhint: 'done',
  });
  const parse = () => {
    const raw = input.value.trim();
    if (raw === '') return optional ? null : undefined;
    return decimal ? cleanWeight(raw) : clampInt(raw, min, max, undefined);
  };
  input.addEventListener('input', () => {
    const v = parse();
    if (v !== undefined) { set(v); persist(); }
  });
  input.addEventListener('change', () => {
    const v = get();
    input.value = v === null ? '' : fmtNum(v);
  });
  return el('label', { class: 'field' }, el('span', { text: label }), input);
}

function segmented(options, get, set) {
  const wrap = el('div', { class: 'seg', role: 'group' });
  for (const [value, text] of options) {
    wrap.append(el('button', {
      type: 'button', text, 'aria-pressed': String(get() === value),
      onclick: (e) => {
        set(value); persist();
        for (const b of wrap.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      },
    }));
  }
  return wrap;
}

/* ---------- Inställningar: flikar och aktivt pass ---------- */

let settingsTab = config.mode;

function renderTabs() {
  for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.tab === settingsTab));
  $('panel-amrap').hidden = settingsTab !== 'amrap';
  $('panel-custom').hidden = settingsTab !== 'custom';
  for (const b of document.querySelectorAll('.active-btn')) {
    const active = b.dataset.mode === config.mode;
    b.classList.toggle('active', active);
    b.textContent = active ? '✓ Körs när du trycker Starta' : 'Kör det här passet';
  }
}

/* ---------- Inställningar: AMRAP ---------- */

function renderAmrapSettings() {
  const a = config.amrap;
  $('amrap-settings').replaceChildren(
    el('div', { class: 'field' },
      el('span', { text: 'Tid' }),
      segmented(AMRAP_MINUTES.map((m) => [m, `${m} min`]), () => a.minutes, (v) => { a.minutes = v; renderAmrapHistory(); }),
    ),
    el('div', { class: 'grid-2' },
      numField('Vikt kettlebell (kg)', () => a.weight, (v) => { a.weight = v; renderAmrapHistory(); }, { decimal: true, optional: true }),
      numField('Reps per övning', () => a.reps, (v) => { a.reps = v; renderAmrapHistory(); }, { min: 1, max: LIMITS.amrapReps }),
    ),
  );
}

// Övningslistan i inställningarna är bara en lista. Ändringar görs via kugghjulet.
function renderAmrapList() {
  const names = amrapNames();
  $('amrap-list').replaceChildren(...(names.length
    ? names.map((name, i) => el('div', { class: 'ex-row' },
        el('span', { class: 'name-num', text: String(i + 1) }),
        el('span', { class: 'ex-name', text: name }),
      ))
    : [el('p', { class: 'empty', text: 'Inga övningar än – tryck på kugghjulet för att lägga till.' })]));
}

/* ---------- Redigera AMRAP-övningar (eget läge med Avbryt/Spara) ---------- */

let exDraft = null;
let settingsScrollY = 0;

function openExerciseEditor() {
  exDraft = config.amrap.exercises.map((n) => n.trim()).filter(Boolean);
  settingsScrollY = window.scrollY;
  renderExDraft();
  show('exercises');
}

function renderExDraft(focusLast = false) {
  const list = exDraft;
  $('ex-edit-list').replaceChildren(...(list.length ? list.map((name, i) => {
    const input = el('input', { type: 'text', value: name, maxlength: LIMITS.name, autocomplete: 'off', enterkeyhint: 'done', placeholder: 'Namn på övning', 'aria-label': `Övning ${i + 1}` });
    input.addEventListener('input', () => { list[i] = cleanName(input.value); });
    return el('div', { class: 'name-row' },
      el('span', { class: 'name-num', text: String(i + 1) }),
      input,
      el('button', { type: 'button', class: 'mini-btn', text: '↑', 'aria-label': 'Flytta upp', disabled: i === 0,
        onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; renderExDraft(); } }),
      el('button', { type: 'button', class: 'mini-btn del', text: '✕', 'aria-label': 'Ta bort',
        onclick: () => { list.splice(i, 1); renderExDraft(); } }),
    );
  }) : [el('p', { class: 'empty', text: 'Inga övningar. Lägg till minst en.' })]));
  if (focusLast) $('ex-edit-list').lastElementChild?.querySelector('input')?.focus();
}

function closeExerciseEditor() {
  exDraft = null;
  renderSettings();
  show('settings');
  window.scrollTo(0, settingsScrollY);
}

function saveExercises() {
  const cleaned = exDraft.map((n) => cleanName(n).trim()).filter(Boolean);
  if (!cleaned.length) { alert('Lägg till minst en övning.'); return; }
  config.amrap.exercises = cleaned;
  persist();
  closeExerciseEditor();
}

function cancelExercises() {
  const before = normList(amrapNames()) + '|' + amrapNames().join('|');
  const after = normList(exDraft.map((n) => n.trim()).filter(Boolean)) + '|' + exDraft.map((n) => n.trim()).filter(Boolean).join('|');
  if (before !== after && !confirm('Släng ändringarna?')) return;
  closeExerciseEditor();
}

function histRow(left, right) {
  return el('div', { class: 'hist-row' }, el('span', { text: left }), el('span', { text: right }));
}

const HISTORY_PAGE = 10;
let showAllHistory = false;

// Ett pass i historiken: tryck för att se upplägget. star = 'active' (grön) | 'old' (grå) | null
function historyItem(h, star) {
  const body = el('div', { class: 'hist-body' },
    el('p', { class: 'muted', text: joinDot(`${h.min} min`, h.reps && `${h.reps} reps`, fmtKg(h.kg) || 'ingen vikt angiven', h.e && `avslutat efter ${fmtTime(h.e)}`) }),
    h.ex
      ? el('ol', { class: 'hist-ex' }, ...h.ex.map((n) => el('li', { text: n })))
      : el('p', { class: 'muted', text: `${h.n} övningar – vilka sparades inte för det här passet.` }),
    el('button', { type: 'button', class: 'link-btn danger', text: 'Radera det här passet', onclick: () => {
      if (!confirm('Radera det här passet ur historiken?')) return;
      history = history.filter((x) => x !== h);
      saveHistory();
      renderAmrapHistory();
    } }),
  );
  return el('details', { class: 'hist-item' },
    el('summary', {},
      el('span', { class: `hist-mark${star ? ` ${star}` : ''}`, 'aria-label': star === 'active' ? 'Rekord' : star === 'old' ? 'Rekord (annat upplägg)' : null, text: star ? '★' : '' }),
      el('span', { class: 'hist-date', text: joinDot(fmtDate(h.d), `${h.min} min`) }),
      el('span', { class: 'hist-score', text: fmtScore(h) }),
    ),
    body,
  );
}

const setupLabel = (h) => joinDot(`${h.ex ? h.ex.length : h.n} övningar`, h.reps && `${h.reps} reps`, fmtKg(h.kg) || 'ingen vikt');
const setupKey = (h) => [h.kg || 0, h.reps ?? '', h.ex ? normList(h.ex) : `n${h.n}`].join('|');

// Rekordkort: en ruta per tid (15/20/30) för det upplägg du har inställt nu.
function renderAmrapRecords() {
  const box = $('amrap-records');
  if (!box) return;
  const a = config.amrap;
  const tiles = AMRAP_MINUTES.map((m) => {
    const b = bestFor(currentSetup(m));
    const active = m === a.minutes;
    return el('div', { class: `record-tile${active ? ' active' : ''}${b ? '' : ' empty-tile'}` },
      el('span', { class: 'tile-min' }, b ? el('span', { class: 'tile-star', text: '★ ' }) : null, `${m} min`),
      b
        ? el('span', { class: 'tile-score' }, String(b.r), b.x ? el('small', { text: ` + ${b.x}` }) : null)
        : el('span', { class: 'tile-score', text: '–' }),
      el('span', { class: 'tile-sub', text: b ? (b.r === 1 ? 'runda' : 'rundor') : 'inget än' }),
      el('span', { class: 'tile-date', text: b ? fmtDate(b.d) : '' }),
    );
  });
  box.replaceChildren(
    el('div', { class: 'record-tiles' }, ...tiles),
    el('p', { class: 'muted small records-setup', text: `Upplägg: ${joinDot(`${amrapNames().length} övningar`, `${a.reps} reps`, fmtKg(a.weight) || 'ingen vikt')}` }),
  );
}

// Alla pass, grupperat: nuvarande upplägg överst, andra upplägg ihopfällda och grupperade per upplägg.
function renderAmrapHistory() {
  renderAmrapRecords();
  const box = $('amrap-history');
  if (!box) return;
  if (!history.length) {
    box.replaceChildren(el('p', { class: 'empty', text: 'Inga pass än. Kör ett!' }));
    return;
  }
  const newest = history.slice().reverse();
  const current = newest.filter((h) => sameSetup(h, currentSetup(h.min)));
  const others = newest.filter((h) => !sameSetup(h, currentSetup(h.min)));
  const a = config.amrap;

  // Nuvarande upplägg
  const shown = showAllHistory ? current : current.slice(0, HISTORY_PAGE);
  const currentGroup = el('div', { class: 'hist-group current' },
    el('div', { class: 'group-head' },
      el('span', { class: 'group-title', text: 'Nuvarande upplägg' }),
      el('span', { class: 'group-sub', text: joinDot(`${amrapNames().length} övningar`, `${a.reps} reps`, fmtKg(a.weight) || 'ingen vikt') }),
    ),
    current.length
      ? el('div', { class: 'hist-list' }, ...shown.map((h) => historyItem(h, bestFor(currentSetup(h.min)) === h ? 'active' : null)))
      : el('p', { class: 'empty', text: 'Inga pass med det här upplägget än.' }),
    current.length > HISTORY_PAGE
      ? el('button', { type: 'button', class: 'link-btn', text: showAllHistory ? 'Visa färre' : `Visa alla (${current.length})`,
          onclick: () => { showAllHistory = !showAllHistory; renderAmrapHistory(); } })
      : null,
  );

  // Andra upplägg – en grupp per upplägg, ihopfällt
  let otherBlock = null;
  if (others.length) {
    const groups = new Map();
    for (const h of others) {
      const k = setupKey(h);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(h);
    }
    otherBlock = el('details', { class: 'other-setups', open: otherSetupsOpen || null },
      el('summary', { text: `Andra upplägg (${others.length} pass)` }),
      ...[...groups.values()].map((list) => el('div', { class: 'hist-group' },
        el('div', { class: 'group-head' }, el('span', { class: 'group-sub', text: setupLabel(list[0]) })),
        el('div', { class: 'hist-list' }, ...list.map((h) => historyItem(h, isOwnRecord(h) ? 'old' : null))),
      )),
    );
    otherBlock.addEventListener('toggle', () => { otherSetupsOpen = otherBlock.open; });
  }

  box.replaceChildren(...[
    currentGroup,
    otherBlock,
  ].filter(Boolean));
}

let otherSetupsOpen = false;

/* ---------- Sheets (bottenpaneler) ---------- */

let openSheetEl = null;

function openSheet(id) {
  const wrap = $(id);
  wrap.hidden = false;
  requestAnimationFrame(() => wrap.classList.add('open'));
  openSheetEl = wrap;
  wrap.querySelector('.sheet-btn')?.focus();
}

function closeSheet() {
  const wrap = openSheetEl;
  if (!wrap) return;
  openSheetEl = null;
  wrap.classList.remove('open');
  setTimeout(() => { wrap.hidden = true; }, 220);
}

function setupSheets() {
  for (const n of document.querySelectorAll('.sheet-wrap [data-close]')) n.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  $('history-menu').addEventListener('click', () => openSheet('sheet-history'));
  $('clear-history').addEventListener('click', () => {
    if (!history.length) { closeSheet(); return; }
    if (!confirm(`Radera alla ${history.length} sparade pass? Det går inte att ångra.`)) return;
    history = [];
    saveHistory();
    closeSheet();
    renderAmrapHistory();
    renderHome();
  });
}

/* ---------- Inställningar: Eget pass ---------- */

const openItems = new WeakSet();
const listEl = (listKey) => $(listKey === 'warmup' ? 'list-warmup' : 'list-exercises');

function renderItem(listKey, it, index, list) {
  const nameEl = el('span', { class: 'item-name', text: displayName(it) });
  const metaEl = el('span', { class: 'item-meta', text: itemMeta(it) });
  const refreshSummary = () => { nameEl.textContent = displayName(it); metaEl.textContent = itemMeta(it); };

  const body = el('div', { class: 'item-body' });
  const details = el('details', { class: 'item' }, el('summary', {}, nameEl, metaEl), body);
  details.open = openItems.has(it);
  details.addEventListener('toggle', () => (details.open ? openItems.add(it) : openItems.delete(it)));

  const upd = (key) => (v) => { it[key] = v; refreshSummary(); };

  const buildBody = () => {
    const amountField = it.type === 'time'
      ? numField('Tid (sek)', () => it.seconds, upd('seconds'), { min: 1, max: LIMITS.seconds })
      : numField('Reps', () => it.reps, upd('reps'), { min: 1, max: LIMITS.reps });

    body.replaceChildren(
      textField('Namn', () => it.name, upd('name')),
      segmented([['reps', 'Reps'], ['time', 'Tid']], () => it.type, (v) => { it.type = v; refreshSummary(); buildBody(); }),
      el('div', { class: 'grid-2' },
        numField('Set', () => it.sets, upd('sets'), { min: 1, max: LIMITS.sets }),
        amountField,
        numField('Vikt (kg)', () => it.weight, upd('weight'), { decimal: true, optional: true }),
        numField('Vila mellan set (sek)', () => it.rest, upd('rest'), { min: 0, max: LIMITS.rest }),
      ),
      el('div', { class: 'item-actions' },
        el('button', { type: 'button', text: '↑', 'aria-label': 'Flytta upp', disabled: index === 0, onclick: () => move(listKey, index, -1) }),
        el('button', { type: 'button', text: '↓', 'aria-label': 'Flytta ner', disabled: index === list.length - 1, onclick: () => move(listKey, index, 1) }),
        el('button', { type: 'button', class: 'del', text: 'Ta bort', onclick: () => removeItem(listKey, index) }),
      ),
    );
  };
  buildBody();
  return details;
}

function renderList(listKey) {
  const list = config.custom[listKey];
  listEl(listKey).replaceChildren(
    ...(list.length ? list.map((it, i) => renderItem(listKey, it, i, list)) : [el('p', { class: 'empty', text: 'Inget här än.' })]),
  );
}

function move(listKey, index, dir) {
  const list = config.custom[listKey];
  const j = index + dir;
  if (j < 0 || j >= list.length) return;
  [list[index], list[j]] = [list[j], list[index]];
  persist();
  renderList(listKey);
}

function removeItem(listKey, index) {
  const it = config.custom[listKey][index];
  if (!confirm(`Ta bort ${displayName(it)}?`)) return;
  config.custom[listKey].splice(index, 1);
  persist();
  renderList(listKey);
}

function addItem(listKey) {
  const list = config.custom[listKey];
  if (list.length >= LIMITS.items) return;
  const it = cleanItem({ type: 'reps', sets: listKey === 'warmup' ? 1 : 3, reps: 10, rest: 90 });
  it.name = '';
  list.push(it);
  openItems.add(it);
  persist();
  renderList(listKey);
  listEl(listKey).lastElementChild?.querySelector('input')?.focus();
}

/* ---------- Inställningar: allmänt ---------- */

function renderGeneral() {
  $('custom-general').replaceChildren(
    numField('Vila mellan övningar (sek)', () => config.custom.restBetween, (v) => { config.custom.restBetween = v; }, { min: 0, max: LIMITS.rest }),
  );
  $('general').replaceChildren(
    numField('Nedräkning före start / tidsövning (sek)', () => config.prep, (v) => { config.prep = v; }, { min: 0, max: LIMITS.prep }),
    el('div', { class: 'field' },
      el('span', { text: 'Pip' }),
      segmented([['on', 'På'], ['always', 'Även ljudlöst'], ['off', 'Av']], () => config.sound, (v) => { config.sound = v; }),
    ),
  );
}

function renderSettings() {
  renderTabs();
  renderAmrapSettings();
  renderAmrapList();
  renderAmrapHistory();
  renderList('warmup');
  renderList('exercises');
  renderGeneral();
}

/* ---------- Backup ---------- */

async function exportData() {
  const json = JSON.stringify({ app: 'traning', version: 2, config, history }, null, 2);
  const filename = `traning-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([json], filename, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Träning – backup' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  const url = URL.createObjectURL(file);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function importData(file) {
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) { alert('Filen är för stor.'); return; }
  try {
    const data = JSON.parse(await file.text());
    const hasWrapper = isObj(data) && isObj(data.config);
    const next = cleanConfig(hasWrapper ? data.config : data);
    const nextHistory = hasWrapper && Array.isArray(data.history) ? cleanHistory(data.history) : null;
    const empty = !next.amrap.exercises.length && !next.custom.warmup.length && !next.custom.exercises.length;
    if (empty) { alert('Hittade inga övningar i filen.'); return; }
    if (!confirm(nextHistory ? 'Ersätta pass och resultat med filens innehåll?' : 'Ersätta passen med filens innehåll?')) return;
    config = next;
    saveConfig();
    if (nextHistory) { history = nextHistory; saveHistory(); }
    settingsTab = config.mode;
    renderSettings();
  } catch {
    alert('Kunde inte läsa filen.');
  }
}

/* ---------- Start ---------- */

// Engångsfix: äldre pass sparades utan övningslista. Fyll i nuvarande lista + reps
// för de pass som hade lika många övningar. Körs bara en gång per telefon.
function migrateOldResults() {
  try {
    if (localStorage.getItem(MIGRATED_EX_KEY)) return;
    const names = amrapNames();
    let changed = false;
    for (const h of history) {
      if (!h.ex && names.length && h.n === names.length) {
        h.ex = names.slice();
        if (h.reps == null) h.reps = config.amrap.reps;
        changed = true;
      }
    }
    if (changed) saveHistory();
    localStorage.setItem(MIGRATED_EX_KEY, '1');
  } catch { /* ignorera */ }
}

function init() {
  migrateOldResults();
  $('app-version').textContent = `Version ${APP_VERSION}`;
  Figures.mount($('run-figure'));
  $('start').addEventListener('click', startWorkout);
  $('open-settings').addEventListener('click', () => { settingsTab = config.mode; renderSettings(); show('settings'); });
  $('close-settings').addEventListener('click', () => { saveConfig(); renderHome(); show('home'); });
  $('done-close').addEventListener('click', () => { renderHome(); show('home'); });
  $('done-discard').addEventListener('click', () => {
    if (doneResult && confirm('Radera resultatet från det här passet?')) {
      history = history.filter((h) => h !== doneResult);
      saveHistory();
      doneResult = null;
      renderHome();
      show('home');
    }
  });

  $('run-stage').addEventListener('click', onStageTap);
  $('run-skip').addEventListener('click', onSkip);
  $('run-back').addEventListener('click', onBack);
  setupHoldToQuit();
  setupSheets();

  for (const b of $('tabs').children) b.addEventListener('click', () => { settingsTab = b.dataset.tab; renderTabs(); });
  for (const b of document.querySelectorAll('.active-btn')) {
    b.addEventListener('click', () => { config.mode = b.dataset.mode; persist(); renderTabs(); });
  }
  for (const b of document.querySelectorAll('[data-add]')) b.addEventListener('click', () => addItem(b.dataset.add));
  $('edit-exercises').addEventListener('click', openExerciseEditor);
  $('ex-save').addEventListener('click', saveExercises);
  $('ex-cancel').addEventListener('click', cancelExercises);
  $('ex-add').addEventListener('click', () => {
    if (exDraft.length >= LIMITS.items) return;
    exDraft.push('');
    renderExDraft(true);
  });

  $('export').addEventListener('click', exportData);
  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', (e) => {
    importData(e.target.files[0]);
    e.target.value = '';
  });

  renderHome();
  show('home');

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', init);
