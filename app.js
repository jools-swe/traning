'use strict';

/* =========================================================
   Träning – en vy, en knapp.
   Två pass: AMRAP complex och Eget pass.
   All data sparas lokalt i telefonen (localStorage).
   Ingen nätverkstrafik, inga tredjepartsberoenden.
   ========================================================= */

// Höj vid varje ny version – syns längst ner under inställningar.
const APP_VERSION = '2026-12-29d';

const STORAGE_KEY = 'traning.config.v1';
const HISTORY_KEY = 'traning.history.v1';
const MIGRATED_EX_KEY = 'traning.migrated.ex';
const MIGRATED_LIB_KEY = 'traning.migrated.lib1';
const MAX_IMPORT_BYTES = 200_000;
const MAX_HISTORY = 300;
const REPS_STEP_ESTIMATE_S = 40; // för tidsuppskattning på startskärmen
const TAP_LOCK_MS = 800;          // skydd mot dubbeltryck
const HOLD_TO_QUIT_MS = 700;
const AMRAP_MINUTES = [15, 20, 30];

const LIMITS = { ownExercises: 300, passes: 30, name: 40, items: 40, sets: 20, reps: 999, seconds: 3600, weight: 999, rest: 900, prep: 30, amrapReps: 100 };

const DEFAULT_AMRAP = {
  minutes: 20,
  weight: 16,
  reps: 10,
  exercises: ['Bent over row', 'Goblet squat', 'Push ups (close grip på KB)', 'Curl', 'KB swing', 'Thruster'],
};

const DEFAULT_SETS = {
  warmup: [
    { name: 'Jump rope', type: 'time', sets: 1, reps: 10, seconds: 180, weight: null, rest: 0 },
    { name: 'Push-up', type: 'reps', sets: 1, reps: 10, seconds: 30, weight: null, rest: 0 },
  ],
  exercises: [
    { name: 'Back squat', type: 'reps', sets: 3, reps: 8, seconds: 30, weight: 60, rest: 90 },
    { name: 'Deadlift', type: 'reps', sets: 3, reps: 5, seconds: 30, weight: 80, rest: 120 },
    { name: 'Plank', type: 'time', sets: 3, reps: 10, seconds: 45, weight: null, rest: 60 },
  ],
  restBetween: 120,
};

// Fasta id:n för passen som skapas vid flytt från den gamla strukturen (AMRAP + Eget pass).
const LEGACY_AMRAP_ID = 'p-amrap';
const LEGACY_SETS_ID = 'p-sets';

/* Datamodell:
   config = { activeId, passes: [pass, …], prep, sound }
   pass   = { id, name, type: 'amrap', minutes, reps, exercises: [namn], kgs: [vikt|null], repsList: [reps] }
            (reps = standard för nya övningar, repsList/kgs = per övning) 
          | { id, name, type: 'sets', warmup: [övning], exercises: [övning], restBetween }
   history = [{ pid, … }]  – varje resultat hör till ett pass via pid. */
const DEFAULT_CONFIG = {
  activeId: null,
  passes: [], // ny användare börjar utan pass – Starta blir "Lägg till pass"
  prep: 5,
  sound: 'on', // 'on' | 'always' | 'off'
  weekGoal: 1,
  ownExercises: [], // egna övningar utöver biblioteket
};

// Mallar som går att välja när man skapar ett pass.
const TEMPLATES = {
  kb: { name: 'KB-komplex', type: 'amrap', ...DEFAULT_AMRAP,
    exercises: ['Bent over row', 'Goblet squat', 'Close-grip push-up', 'Kettlebell curl', 'Kettlebell swing', 'Thruster'] },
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

// Egna övningar: unika namn som inte finns i biblioteket. Namn som redan
// används i ett pass men saknas i biblioteket läggs till automatiskt.
function cleanOwnExercises(list, passes) {
  const names = Array.isArray(list) ? list.map((n) => cleanName(n).trim()) : [];
  for (const p of passes) {
    if (p.type === 'amrap') names.push(...p.exercises);
    else names.push(...p.warmup.map((it) => it.name), ...p.exercises.map((it) => it.name));
  }
  const seen = new Set();
  return names.filter((n) => {
    const k = n.toLowerCase();
    if (!n || n === 'Övning' || seen.has(k) || Library.find(n)) return false;
    seen.add(k);
    return true;
  }).slice(0, LIMITS.ownExercises);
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
  const o = isObj(raw) ? raw : DEFAULT_AMRAP;
  const names = Array.isArray(o.exercises) ? o.exercises : [];
  // Vikt per övning. Äldre pass hade en vikt för hela passet – den gäller då alla övningar.
  // Samma för reps: äldre pass hade samma antal på alla övningar.
  const kgs = Array.isArray(o.kgs) && o.kgs.length === names.length ? o.kgs : null;
  const rl = Array.isArray(o.repsList) && o.repsList.length === names.length ? o.repsList : null;
  const base = cleanWeight(o.weight);
  const reps = clampInt(o.reps, 1, LIMITS.amrapReps, 10);
  const rows = names.slice(0, LIMITS.items)
    .map((n, i) => [cleanName(n).trim(), kgs ? cleanWeight(kgs[i]) : base, rl ? clampInt(rl[i], 1, LIMITS.amrapReps, reps) : reps])
    .filter(([n]) => n);
  return {
    minutes: AMRAP_MINUTES.includes(Number(o.minutes)) ? Number(o.minutes) : 20,
    reps,
    exercises: rows.map(([n]) => n),
    kgs: rows.map(([, k]) => k),
    repsList: rows.map(([, , r]) => r),
  };
}

function cleanCustom(raw) {
  const o = isObj(raw) ? raw : DEFAULT_SETS;
  const list = (a) => (Array.isArray(a) ? a.slice(0, LIMITS.items).map(cleanItem) : []);
  return {
    warmup: list(o.warmup),
    exercises: list(o.exercises),
    restBetween: clampInt(o.restBetween, 0, LIMITS.rest, 120),
  };
}

const cleanId = (v) => (typeof v === 'string' && /^[a-z0-9-]{1,40}$/i.test(v) ? v : null);
const newId = () => `p-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function cleanPass(raw) {
  const o = isObj(raw) ? raw : {};
  const type = o.type === 'sets' ? 'sets' : 'amrap';
  const base = { id: cleanId(o.id) || newId(), name: cleanName(o.name).trim() || (type === 'amrap' ? 'AMRAP' : 'Pass'), type };
  return type === 'amrap' ? { ...base, ...cleanAmrap(o) } : { ...base, ...cleanCustom(o) };
}

function cleanConfig(raw) {
  const o = isObj(raw) ? raw : {};
  let passes;
  let activeId = o.activeId;
  if (Array.isArray(o.passes)) {
    passes = o.passes.slice(0, LIMITS.passes).map(cleanPass);
  } else {
    // Gammal struktur: amrap + custom (eller ännu äldre: warmup/exercises på toppnivå) → två pass.
    const veryOld = !isObj(o.custom) && (Array.isArray(o.warmup) || Array.isArray(o.exercises));
    passes = [
      cleanPass({ id: LEGACY_AMRAP_ID, name: 'KB-komplex', type: 'amrap', ...(isObj(o.amrap) ? o.amrap : DEFAULT_AMRAP) }),
      cleanPass({ id: LEGACY_SETS_ID, name: 'Eget pass', type: 'sets', ...(veryOld ? o : isObj(o.custom) ? o.custom : DEFAULT_SETS) }),
    ];
    activeId = o.mode === 'custom' ? LEGACY_SETS_ID : LEGACY_AMRAP_ID;
  }
  const seen = new Set();
  passes = passes.filter((p) => !seen.has(p.id) && seen.add(p.id));
  return {
    activeId: passes.some((p) => p.id === activeId) ? activeId : (passes[0]?.id ?? null),
    passes,
    prep: clampInt(o.prep, 0, LIMITS.prep, 5),
    sound: ['on', 'always', 'off'].includes(o.sound) ? o.sound : 'on',
    weekGoal: clampInt(o.weekGoal, 1, 7, 1), // pass per vecka för streaken
    ownExercises: cleanOwnExercises(o.ownExercises, passes),
  };
}

function cleanResult(o) {
  if (!isObj(o)) return null;
  const t = Date.parse(o.d);
  if (!Number.isFinite(t)) return null;
  const pid = cleanId(o.pid) || LEGACY_AMRAP_ID; // äldre resultat saknar pid – de var alla AMRAP
  if (o.kind === 'sets') {
    return { kind: 'sets', pid, d: new Date(t).toISOString(), dur: clampInt(o.dur, 0, 86_400, 0), sets: clampInt(o.sets, 0, 999, 0) };
  }
  const min = Number(o.min);
  if (!AMRAP_MINUTES.includes(min)) return null;
  return {
    pid,
    d: new Date(t).toISOString(),
    min,
    kg: cleanWeight(o.kg),
    r: clampInt(o.r, 0, 999, 0),
    x: clampInt(o.x, 0, 99, 0),
    n: clampInt(o.n, 1, 99, 6),
    e: o.e == null ? null : clampInt(o.e, 1, min * 60, null), // avslutat tidigt efter e sekunder
    reps: o.reps == null ? null : clampInt(o.reps, 1, LIMITS.amrapReps, null),
    ...cleanResultEx(o),
  };
}

// Övningarna som var med (null = äldre resultat från innan detta sparades), vikt och reps
// per övning (null = äldre resultat, då gäller kg och reps för alla).
function cleanResultEx(o) {
  if (!Array.isArray(o.ex)) return { ex: null, kgs: null, repsList: null };
  const kgs = Array.isArray(o.kgs) && o.kgs.length === o.ex.length ? o.kgs : null;
  const rl = Array.isArray(o.repsList) && o.repsList.length === o.ex.length ? o.repsList : null;
  const rows = o.ex.slice(0, LIMITS.items)
    .map((n, i) => [cleanName(n).trim(), kgs ? cleanWeight(kgs[i]) : null, rl ? clampInt(rl[i], 1, LIMITS.amrapReps, 1) : null])
    .filter(([n]) => n);
  return {
    ex: rows.map(([n]) => n),
    kgs: kgs ? rows.map(([, k]) => k) : null,
    repsList: rl ? rows.map(([, , r]) => r) : null,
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
// Datumformaterare skapas en gång – toLocaleDateString bygger en ny för varje anrop.
const DATE_FMT = {
  short: new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short' }),
  weekday: new Intl.DateTimeFormat('sv-SE', { weekday: 'long' }),
  full: new Intl.DateTimeFormat('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }),
};
const fmtDate = (iso) => DATE_FMT.short.format(new Date(iso));
const displayName = (it) => it.name.trim() || 'Övning';
const joinDot = (...parts) => parts.filter(Boolean).join(' · ');
const nOvn = (n) => `${n} ${n === 1 ? 'övning' : 'övningar'}`;

function fmtScore(res) {
  const r = `${res.r} ${res.r === 1 ? 'runda' : 'rundor'}`;
  return res.x > 0 ? `${r} + ${res.x}` : r;
}

/* ---------- AMRAP: resultat ---------- */

const better = (a, b) => !b || a.r > b.r || (a.r === b.r && a.x > b.x);

/* Rekord jämförs bara mellan pass med samma upplägg:
   samma tid, samma vikt, samma reps och samma övningar (ordningen spelar ingen roll). */

const normList = (names) => names.map((n) => n.trim().toLowerCase()).sort().join('\n');

const activePass = () => config.passes.find((p) => p.id === config.activeId) || config.passes[0] || null;
const passHistory = (p = activePass()) => (p ? history.filter((h) => h.pid === p.id) : []);

function currentSetup(minutes, p = activePass()) {
  return { pid: p.id, min: minutes ?? p.minutes, ex: amrapNames(p), kgs: amrapKgs(p), repsList: amrapReps(p) };
}

/* Vikter: en per övning. Äldre resultat har bara kg (samma för alla). */
const resultKgs = (h) => h.kgs || (h.ex ? h.ex.map(() => h.kg || null) : [h.kg || null]);
// Samma vikt på alla övningar → den vikten (eller null). Olika → undefined.
const uniformKg = (kgs) => (kgs.every((k) => (k || null) === (kgs[0] || null)) ? kgs[0] || null : undefined);
// "16 kg" när alla viktade övningar har samma, annars spannet "12–24 kg".
function fmtKgs(kgs) {
  const v = kgs.filter(Boolean);
  if (!v.length) return '';
  const lo = Math.min(...v), hi = Math.max(...v);
  return lo === hi ? fmtKg(lo) : `${fmtNum(lo)}–${fmtNum(hi)} kg`;
}
/* Reps: en per övning. Äldre resultat har bara reps (samma för alla) eller inget alls (null). */
const resultReps = (h) => h.repsList || (h.reps == null ? null : (h.ex || [0]).map(() => h.reps));
const uniformReps = (list) => (list.every((r) => r === list[0]) ? list[0] : undefined);
// "10 reps" eller "5–10 reps"
function fmtReps(list) {
  if (!list || !list.length) return '';
  const lo = Math.min(...list), hi = Math.max(...list);
  return lo === hi ? `${lo} reps` : `${lo}–${hi} reps`;
}

// Upplägget som jämförs i rekorden: vilka övningar, vikt och reps på var och en (ordningen spelar ingen roll).
// Resultat utan reps sparade (mycket gamla) jämförs utan reps.
const sigs = [new WeakMap(), new WeakMap()];
function setupSig(o, withReps = true) {
  const cache = sigs[withReps ? 1 : 0];
  let k = cache.get(o);
  if (k === undefined) {
    const kgs = resultKgs(o), reps = withReps ? resultReps(o) : null;
    k = o.ex.map((n, i) => `${n.trim().toLowerCase()}@${kgs[i] || 0}${reps ? `x${reps[i]}` : ''}`).sort().join('\n');
    cache.set(o, k);
  }
  return k;
}

function sameSetup(h, setup) {
  if (h.kind === 'sets' || h.pid !== setup.pid) return false;
  if (h.min !== setup.min) return false;
  const withReps = !!resultReps(h);
  // Resultat utan sparade reps kördes med samma reps på alla övningar.
  if (!withReps && uniformReps(setup.repsList) === undefined) return false;
  // Äldre resultat utan sparad lista: matcha på antal övningar, vikt och reps, mer vet vi inte.
  if (!h.ex) return h.n === setup.ex.length && uniformKg(setup.kgs) === (h.kg || null) && (!withReps || uniformReps(setup.repsList) === h.reps);
  return setupSig(h, withReps) === setupSig(setup, withReps);
}

// Samma upplägg mellan två sparade pass (för rekord som inte gäller nuvarande upplägg).
function sameAs(a, b) {
  if (a.pid !== b.pid || a.kind === 'sets' || b.kind === 'sets') return false;
  if (a.min !== b.min) return false;
  const withReps = !!resultReps(a) && !!resultReps(b);
  if (!withReps && [a, b].some((x) => resultReps(x) && uniformReps(resultReps(x)) === undefined)) return false;
  if (a.ex && b.ex) return setupSig(a, withReps) === setupSig(b, withReps);
  if (withReps && uniformReps(resultReps(a)) !== uniformReps(resultReps(b))) return false;
  return a.n === b.n && uniformKg(resultKgs(a)) === uniformKg(resultKgs(b));
}

// Är passet bäst bland pass med exakt samma upplägg? Vid lika vinner det tidigaste.
function isOwnRecord(h) {
  return !history.some((o) => o !== h && sameAs(o, h) && (better(o, h) || (!better(h, o) && o.d < h.d)));
}

function bestFor(setup) {
  return history.filter((h) => sameSetup(h, setup)).reduce((best, h) => (better(h, best) ? h : best), null);
}

const amrapNames = (p = activePass()) => (p.exercises || []).map((s) => String(s).trim()).filter(Boolean);
const amrapKgs = (p = activePass()) => (p.exercises || []).map((_, i) => (p.kgs && p.kgs[i]) || null);
const amrapReps = (p = activePass()) => (p.exercises || []).map((_, i) => (p.repsList && p.repsList[i]) || p.reps);
// Kroppsvikt och kondition får ingen vikt av snabbvalet.
const isBodyweight = (name) => { const it = Library.find(name); return !!it && (it.eq === 'bw' || it.eq === 'cardio'); };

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

const views = ['home', 'run', 'done', 'settings', 'global', 'stats'];
/*
 * Vybyten. Som i iOS:
 *   'push' / 'pop' – navigering in från höger och tillbaka (passredigering, övningar)
 * Utan anim (eller med reducerad rörelse) byts vyn direkt.
 */
const NAV_EASE = 'cubic-bezier(.32,.72,0,1)';
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/*
 * Blad som kort (Statistik, Inställningar), som ett iOS-sheet: stannar under statusfältet,
 * startskärmen bakom krymper och tonas ner. Rörelsen drivs av en fjäder, och bladet
 * kan dras ner med fingret – släpper man med fart eller långt nog stängs det.
 */
const modal = { el: null, y: 0, top: 0, h: 0, raf: 0, closing: false, onClose: null };

function setModalY(y) {
  modal.y = y;
  const home = $('view-home');
  const p = Math.max(0, Math.min(1, 1 - y / modal.h)); // 1 = helt öppet
  modal.el.style.transform = Math.abs(y) > 0.5 ? `translate3d(0, ${y}px, 0)` : '';
  const on = p > 0.001;
  home.style.transform = on ? `translateY(${((modal.top - 10) * p).toFixed(2)}px) scale(${(1 - 0.075 * p).toFixed(4)})` : '';
  home.style.borderRadius = on ? `${(14 * p).toFixed(1)}px` : '';
  home.style.opacity = on ? String(1 - 0.45 * p) : '';
}

function springModal(target, v0, done) {
  cancelAnimationFrame(modal.raf);
  modal.raf = 0;
  if (reduceMotion()) { setModalY(target); done?.(); return; }
  const k = 520, c = 2 * Math.sqrt(k); // kritiskt dämpad: ingen studs, inget segt slut
  let x = modal.y, v = v0, last = performance.now();
  const step = (now) => {
    let dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      v += (-k * (x - target) - c * v) * h;
      x += v * h;
      dt -= h;
    }
    if (Math.abs(x - target) < 0.5 && Math.abs(v) < 20) { modal.raf = 0; setModalY(target); done?.(); return; }
    setModalY(x);
    modal.raf = requestAnimationFrame(step);
  };
  modal.raf = requestAnimationFrame(step);
}

function openModal(name, onClose) {
  if (modal.el) return;
  const el = $(`view-${name}`);
  modal.el = el;
  modal.onClose = onClose;
  modal.closing = false;
  el.querySelector('.modal-body').scrollTop = 0;
  document.documentElement.classList.add('modal-open');
  $('view-home').classList.add('behind');
  el.hidden = false;
  modal.top = el.getBoundingClientRect().top;
  modal.h = window.innerHeight - modal.top + 40;
  setModalY(modal.h);
  springModal(0, 0);
}

function closeModal(v = 0) {
  if (!modal.el || modal.closing) return;
  modal.closing = true;
  modal.onClose?.();
  springModal(modal.h, v, () => {
    const home = $('view-home');
    modal.el.hidden = true;
    modal.el.style.transform = '';
    home.classList.remove('behind');
    home.style.transform = home.style.borderRadius = home.style.opacity = '';
    document.documentElement.classList.remove('modal-open');
    modal.el = null;
    modal.closing = false;
  });
}

function setupModalDrag(el) {
  const body = el.querySelector('.modal-body');
  let d = null;
  el.addEventListener('touchstart', (e) => {
    d = null;
    if (modal.el !== el || modal.closing || e.touches.length > 1) return;
    const t = e.touches[0];
    d = {
      x0: t.clientX, y0: t.clientY, from: modal.y, samples: [],
      // I innehållet går det bara att dra ner när det är scrollat högst upp.
      can: !body.contains(e.target) || body.scrollTop <= 0,
      decided: false, active: false,
    };
    if (modal.raf) { // fånga bladet mitt i rörelsen
      cancelAnimationFrame(modal.raf);
      modal.raf = 0;
      d.decided = d.active = true;
    }
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!d) return;
    const t = e.touches[0];
    const dx = t.clientX - d.x0, dy = t.clientY - d.y0;
    if (!d.decided) {
      d.decided = true;
      d.active = d.can && dy > 0 && Math.abs(dy) >= Math.abs(dx);
    }
    if (!d.active) return;
    e.preventDefault();
    let y = d.from + dy;
    if (y < 0) y = -Math.sqrt(-y) * 2; // motstånd uppåt
    setModalY(y);
    const now = performance.now();
    d.samples.push([now, y]);
    if (d.samples.length > 8) d.samples.shift();
  }, { passive: false });
  const end = () => {
    const g = d;
    d = null;
    if (!g || !g.active) return;
    // Bara en kort beröring av ett blad i rörelse: låt det fortsätta öppnas.
    if (!g.samples.length) { springModal(0, 0); return; }
    // Farten precis före släppet. Har fingret stått still en stund blir den noll.
    let v = 0;
    const s = g.samples;
    const [t1, y1] = s[s.length - 1];
    if (performance.now() - t1 < 120 && s.length >= 2) {
      let i = s.length - 2;
      while (i > 0 && t1 - s[i][0] < 50) i--;
      const [t0, y0] = s[i];
      if (t1 > t0) v = ((y1 - y0) / (t1 - t0)) * 1000;
    }
    if (modal.y > modal.h * 0.33 || v > 500) closeModal(Math.max(v, 0));
    else springModal(0, v);
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
}
let navCleanup = null;

function show(name, anim) {
  if (navCleanup) navCleanup();
  const to = $(`view-${name}`);
  const from = views.map((v) => $(`view-${v}`)).find((el) => !el.hidden && el !== to);
  const reduce = reduceMotion();
  const hideOthers = () => { for (const v of views) $(`view-${v}`).hidden = v !== name; };
  if (!anim || !from || reduce || !to.animate) {
    hideOthers();
    window.scrollTo(0, 0);
    return;
  }

  const forward = anim === 'push';
  const vertical = false;
  const mover = forward ? to : from; // vyn som glider, ligger överst under animationen
  const under = forward ? from : to;
  const off = vertical ? 'translateY(100%)' : 'translateX(100%)';

  // Den glidande vyn lyfts ur flödet och scrollar själv, den undre står kvar.
  const y = window.scrollY;
  mover.classList.add('view-layer');
  to.hidden = false;
  if (!forward) { mover.scrollTop = y; window.scrollTo(0, 0); }
  // iOS placerar sticky-element fel i en vy som flyttas med transform. Under animationen
  // är rubriken ett vanligt element, förskjutet så att den ligger kvar överst.
  const head = mover.querySelector('.settings-top');
  if (head) head.style.transform = mover.scrollTop ? `translateY(${mover.scrollTop}px)` : '';

  const opts = { duration: forward ? 420 : 340, easing: NAV_EASE };
  const anims = [mover.animate(
    forward ? [{ transform: off }, { transform: 'none' }] : [{ transform: 'none' }, { transform: off }], opts)];
  // Lätt parallax och nedtoning av vyn under
  const back = vertical
    ? [{ opacity: 1 }, { opacity: 0.55 }]
    : [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-22%)', opacity: 0.7 }];
  anims.push(under.animate(forward ? back : [...back].reverse(), opts));

  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    navCleanup = null;
    for (const a of anims) a.cancel();
    mover.classList.remove('view-layer');
    if (head) head.style.transform = '';
    mover.scrollTop = 0;
    hideOthers();
    if (forward) window.scrollTo(0, 0);
  };
  navCleanup = cleanup;
  anims[0].onfinish = cleanup;
}

function passSummary(p) {
  if (p.type === 'amrap') {
    return amrapNames(p).length ? joinDot(`AMRAP ${p.minutes} min`, fmtKgs(amrapKgs(p))) : 'AMRAP · inga övningar än';
  }
  const steps = buildQueue(p, config.prep);
  const n = p.warmup.length + p.exercises.length;
  return steps.some((st) => st.kind === 'work')
    ? `Set & reps · ${nOvn(n)} · ca ${Math.max(1, Math.round(estimateSeconds(steps) / 60))} min`
    : 'Set & reps · inga övningar än';
}

/* ---------- Peppkommentar (på skoj) ---------- */

const PEP = {
  newUser: [
    'Välkommen. Nu finns inga ursäkter kvar.',
    'Ny här? Skapa ett pass innan du hittar på en ursäkt.',
    'Steg ett: lägg till ett pass. Steg två: svettas.',
    'Appen är tom. Precis som din träningsdagbok.',
  ],
  any: [
    'Dags att kötta, svagis!',
    'Fan, du ser ut att vara 60.',
    'Soffan har saknat dig. Den får fortsätta sakna.',
    'Kettlebellen undrar om du har flyttat.',
    'Dina muskler har gjort en saknadsanmälan.',
    'Börja innan du hinner komma på en ursäkt.',
    'Ingen ursäkt är bra nog idag. Inte ens din.',
    'Mormor lyfter tyngre än du. Bevisa motsatsen.',
    'Garaget är kallt. Bli varm på riktigt.',
    'Svettas nu, gnäll sen.',
    'Du är inte trött. Du är bekväm.',
    'Ryggen tackar dig om 20 år. Kanske.',
    'Dina muskler är som tomten. Alla pratar om dem, ingen har sett dem.',
    'Bygg muskler. Personligheten är det redan kört med.',
    'Svett är bara fett som gråter.',
    'Du blir inte starkare av att titta på appen.',
    'Spänn magen. Jo, den finns där någonstans.',
    'Din kondition ringde. Den var andfådd.',
    'Kettlebellen är ingen dörrstopp.',
    'Du har potential. Den sover, men den finns.',
    'Fem minuter in kommer du hata mig. Kör.',
    'Starka människor gnäller inte. Testa.',
    'Du kallar det uppvärmning. Andra kallar det hela passet.',
    'Det heter träning. Inte att scrolla i soffan.',
    'Skynda, innan du kommer på att du är trött.',
  ],
  december: [
    'Nu har du ätit för mycket lussebullar. Dags att svettas!',
    'Julskinkan väntar. Förtjäna den.',
    'Pepparkakor räknas inte som träningskost.',
    'Tomten är fet. Var inte som tomten.',
    'Glögg räknas inte som vätskeintag.',
    'Rudolf drar en hel släde. Du orkar inte ens bära in disken.',
    'Tomten tränar en natt om året. Du har ingen ursäkt.',
  ],
  doneToday: [
    'Bra kört idag. Du får äta en lussebulle. En.',
    'Redan tränat? Kolla på dig, nästan en atlet.',
    'Godkänt för idag. Gå och duscha, du luktar.',
    'Ett pass idag. Låt det inte gå åt huvudet.',
    'Snyggt. Nu får du vara lite självgod. Lite.',
    'Klart för idag. Soffan har förlåtit dig.',
  ],
  longAgo: [
    'En vecka utan pass? Kettlebellen har börjat rosta.',
    'Välkommen tillbaka. Vi trodde du hade dött.',
    'Länge sen sist. Musklerna har redan gett upp på dig.',
    'Hej främling. Kettlebellen har frågat efter dig.',
    'Din streak har dött. Vi höll en fin ceremoni.',
  ],
};

function pickPep() {
  const today = dayKey(new Date());
  const last = history.reduce((a, h) => (!a || h.d > a ? h.d : a), null);
  const daysSince = last ? Math.floor((Date.now() - new Date(last).getTime()) / DAY_MS) : null;
  let pool = PEP.any;
  if (!config.passes.length) return PEP.newUser[Math.floor(Math.random() * PEP.newUser.length)];
  if (last && dayKey(last) === today) pool = PEP.doneToday;
  else if (daysSince !== null && daysSince >= 7) pool = PEP.longAgo;
  else if (new Date().getMonth() === 11) pool = [...PEP.any, ...PEP.december, ...PEP.december];
  return pool[Math.floor(Math.random() * pool.length)];
}

let pepText = null; // slumpas en gång per gång appen öppnas (och efter ett pass)

function renderHome() {
  const p = activePass();
  if (!pepText) pepText = pickPep();
  $('home-pep').textContent = pepText;
  // Inga pass ännu: Starta blir "Lägg till pass"
  const empty = !p;
  document.querySelector('.start-bar').classList.toggle('is-empty', empty);
  $('pass-picker').hidden = empty;
  $('start-title').textContent = empty ? 'Lägg till pass' : 'Börja kötta!';
  if (empty) {
    $('start').disabled = false;
    $('home-summary').textContent = 'Skapa ditt första pass';
    return;
  }
  // Pass utan övningar: Starta blir "Lägg till övningar" och öppnar redigeringen
  const ok = passReady(p);
  $('start').disabled = false;
  $('start-title').textContent = ok ? 'Börja kötta!' : 'Lägg till övningar';
  $('home-summary').textContent = joinDot(p.name, ok ? shortSummary(p) : 'inga övningar än');
}

const passReady = (p) => (p.type === 'amrap' ? amrapNames(p).length > 0 : buildQueue(p, config.prep).some((st) => st.kind === 'work'));

function shortSummary(p) {
  if (p.type === 'amrap') return joinDot(`${p.minutes} min`, fmtKgs(amrapKgs(p)));
  const steps = buildQueue(p, config.prep);
  return `ca ${Math.max(1, Math.round(estimateSeconds(steps) / 60))} min`;
}

/* ---------- Dashboard ---------- */

const DAY_MS = 86_400_000;
const WEEKDAYS = ['M', 'T', 'O', 'T', 'F', 'L', 'S'];

// Måndag 00:00 lokal tid för veckan som innehåller datumet.
function weekStart(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
const dayKey = (date) => { const d = new Date(date); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

// Veckor i rad där målet nåddes. Innevarande vecka bryter inte streaken förrän den är slut.
function weekStreak() {
  const goal = config.weekGoal;
  const counts = new Map();
  for (const h of history) {
    const k = weekStart(h.d).getTime();
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const thisWeek = weekStart(new Date());
  const thisCount = counts.get(thisWeek.getTime()) || 0;
  let streak = 0;
  const w = new Date(thisWeek);
  if (thisCount < goal) w.setDate(w.getDate() - 7);
  while ((counts.get(w.getTime()) || 0) >= goal) {
    streak += 1;
    w.setDate(w.getDate() - 7);
  }
  return { streak, thisCount, goal };
}

function relDay(iso) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const diff = Math.round((today - d) / DAY_MS);
  if (diff === 0) return 'Idag';
  if (diff === 1) return 'I går';
  if (diff < 7) { const w = DATE_FMT.weekday.format(d); return w.charAt(0).toUpperCase() + w.slice(1); }
  return fmtDate(iso);
}

const fmtMin = (sec) => `${Math.max(1, Math.round(sec / 60))} min`;
const resultText = (h) => (h.kind === 'sets' ? joinDot(fmtMin(h.dur), `${h.sets} set`) : joinDot(fmtScore(h), fmtKgs(resultKgs(h))));

function dashCard(title, right, ...body) {
  return el('article', { class: 'dash-card' },
    el('header', { class: 'dc-head' }, el('h2', { text: title }), right ? el('span', { class: 'dc-right', text: right }) : null),
    ...body,
  );
}

function weekCard() {
  const { streak, thisCount, goal } = weekStreak();
  const start = weekStart(new Date());
  const trained = new Set(history.map((h) => dayKey(h.d)));
  const todayKey = dayKey(new Date());
  const dots = WEEKDAYS.map((label, i) => {
    const day = new Date(start); day.setDate(start.getDate() + i);
    const k = dayKey(day);
    return el('div', { class: 'wd' },
      el('span', { class: `wd-dot${trained.has(k) ? ' done' : ''}${k === todayKey ? ' today' : ''}` }),
      el('span', { class: 'wd-label', text: label }),
    );
  });
  const left = Math.max(0, goal - thisCount);
  let line;
  if (streak > 0) line = joinDot(`${streak} ${streak === 1 ? 'vecka' : 'veckor'} i rad`, left > 0 && `${left} pass kvar den här veckan`);
  else line = left > 0 ? `Kör ${left} pass den här veckan för att starta en streak` : 'Veckans mål klart!';
  return dashCard('Den här veckan', `${thisCount}/${goal} pass`,
    el('div', { class: 'week-dots' }, ...dots),
    el('p', { class: `dc-line${streak > 0 ? ' accent' : ''}`, text: line }),
  );
}

// Rekordkortet: alla pass med sitt rekord (nuvarande upplägg och tid). Aktivt pass får suffixet "Aktivt".
function recordsCard() {
  const rows = config.passes.map((p) => {
    const active = p.id === config.activeId;
    let main;
    let sub;
    if (p.type === 'amrap') {
      const best = bestFor(currentSetup(p.minutes, p));
      main = best ? el('span', { class: 'rec-score' }, String(best.r), best.x ? el('small', { text: ` + ${best.x}` }) : null) : el('span', { class: 'rec-score none', text: '–' });
      sub = joinDot(`AMRAP ${p.minutes} min`, fmtKgs(amrapKgs(p)), best && relDay(best.d).toLowerCase());
    } else {
      const n = passHistory(p).filter((h) => h.kind === 'sets').length;
      main = el('span', { class: 'rec-score none', text: '–' });
      sub = joinDot('Set & reps', n ? `${n} pass gjorda` : 'inga pass än');
    }
    return el('button', { type: 'button', class: `rec-row${active ? ' active' : ''}`, onclick: () => openInsight(p.id) },
      el('span', { class: 'rec-text' },
        el('span', { class: 'rec-name' }, el('span', { class: 'rec-name-text', text: p.name }), active ? el('span', { class: 'rec-active', text: 'Aktivt' }) : null),
        el('span', { class: 'rec-sub', text: sub }),
      ),
      main,
      el('span', { class: 'rec-chev', 'aria-hidden': 'true', text: '›' }),
    );
  });
  return dashCard('Rekord', null, rows.length ? el('div', { class: 'rec-list' }, ...rows) : el('p', { class: 'dc-line muted', text: 'Inga pass än.' }));
}

function lastCard() {
  const last = history.reduce((a, h) => (!a || h.d > a.d ? h : a), null);
  if (!last) return null;
  const p = config.passes.find((x) => x.id === last.pid);
  const line = joinDot(relDay(last.d), p ? p.name : 'Borttaget pass', resultText(last));
  return dashCard('Senaste pass', null, p
    ? el('button', { type: 'button', class: 'dc-line dc-link', onclick: () => openInsight(p.id) }, line, el('span', { class: 'rec-chev', 'aria-hidden': 'true', text: '›' }))
    : el('p', { class: 'dc-line', text: line }));
}

function todayText() {
  const d = DATE_FMT.full.format(new Date());
  return d.charAt(0).toUpperCase() + d.slice(1);
}

/* Passets sida i Statistik: rekord per tid och all historik. */
let insightPid = null;
let dashScroll = 0;
const insightPass = () => config.passes.find((p) => p.id === insightPid) || null;

function renderInsight() {
  const p = insightPass();
  if (!p) return;
  $('stats-title').textContent = p.name;
  $('pi-sub').textContent = passSummary(p);
  $('pi-records-group').hidden = p.type !== 'amrap';
  if (p.type === 'amrap') {
    renderAmrapRecords($('pi-records'), p);
    renderAmrapHistory($('pi-history'), p);
  } else {
    renderSetsHistory($('pi-history'), p);
  }
}

function slideIn(node, from) {
  if (reduceMotion() || !node.animate) return;
  node.animate([{ transform: `translateX(${from}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: NAV_EASE });
}

function openInsight(pid) {
  insightPid = pid;
  showAllHistory = false;
  otherSetupsOpen = false;
  const body = $('view-stats').querySelector('.modal-body');
  dashScroll = body.scrollTop;
  renderInsight();
  $('dash').hidden = true;
  $('pass-insight').hidden = false;
  $('stats-back').hidden = false;
  body.scrollTop = 0;
  slideIn($('pass-insight'), 30);
}

function closeInsight(animate = true) {
  insightPid = null;
  $('stats-title').textContent = 'Statistik';
  $('stats-back').hidden = true;
  $('pass-insight').hidden = true;
  $('dash').hidden = false;
  renderDash();
  if (!animate) return;
  $('view-stats').querySelector('.modal-body').scrollTop = dashScroll;
  slideIn($('dash'), -30);
}

function renderDash() {
  const dash = $('dash');
  const date = el('p', { class: 'dash-date', text: todayText() });
  if (!history.length) {
    dash.replaceChildren(
      date,
      weekCard(),
      dashCard('Välkommen', null, el('p', { class: 'dc-line', text: 'Här ser du din vecka, senaste pass och rekord när du kört ditt första pass.' })),
    );
    return;
  }
  dash.replaceChildren(...[date, weekCard(), lastCard(), recordsCard()].filter(Boolean));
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
  ticker = setInterval(() => {
    if (!run) return;
    if (run.type === 'amrap') amrapTick();
    else customTick();
  }, 100);
}

function showFigure(name) {
  Figures.mount($('run-figure'));
  const on = Figures.play(Figures.match(name));
  const glow = !on && !!name; // övning utan animation: appens glöd i stället
  $('run-glow').hidden = !glow;
  $('view-run').classList.toggle('has-figure', on || glow);
}

function stopRun() {
  Figures.stop();
  clearInterval(ticker);
  ticker = null;
  allowSleep();
}

let doneResult = null;     // sparat resultat som kan ångras med "Spara inte resultatet"
let pendingResult = null;  // avbrutet pass som väntar på Spara / Spara inte

function saveResult(result) {
  history.push(result);
  if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
  saveHistory();
}

function showDone({ score = '', summary = '', badge = '', result = null, aborted = false }) {
  doneResult = aborted ? null : result;
  pendingResult = aborted ? result : null;
  $('done-title').textContent = aborted ? 'Avbrutet' : 'Klart.';
  $('done-choice').hidden = !aborted;
  $('done-save').hidden = !result; // inget att spara om inget hann göras
  $('done-skip').textContent = result ? 'Spara inte' : 'Till start';
  $('done-close').hidden = aborted;
  $('done-discard').hidden = aborted || !result;
  $('done-score').textContent = score;
  $('done-score').hidden = !score;
  $('done-summary').textContent = summary;
  $('done-badge').textContent = badge;
  $('done-badge').hidden = !badge;
  beep('long');
  show('done');
}

function startWorkout() {
  const p = activePass();
  if (!p) { openSheet('sheet-new'); return; }
  if (!passReady(p)) { openPassSettings(); return; }
  if (p.type === 'amrap') startAmrap();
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
  const a = activePass();
  const names = amrapNames(a);
  if (!names.length) return;
  beginRun({
    type: 'amrap', pid: a.id, names, repsList: amrapReps(a), kgs: amrapKgs(a), minutes: a.minutes,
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
  $('run-count').textContent = joinDot(`AMRAP ${run.minutes} min`, fmtReps(run.repsList), fmtKgs(run.kgs));
  // Olika reps/vikter: visa dem vid varje övning. Samma: de står redan överst.
  const kgAt = (i) => joinDot(
    uniformReps(run.repsList) === undefined && `${run.repsList[i]} reps`,
    uniformKg(run.kgs) === undefined && fmtKg(run.kgs[i]));
  const withKg = (i) => joinDot(run.names[i], kgAt(i));
  $('run-clock').hidden = false;
  $('run-title').hidden = false;
  $('run-value').hidden = !prep; // stor siffra bara under nedräkningen innan start
  $('run-next').textContent = '';

  if (prep) {
    $('run-label').textContent = joinDot('Gör dig redo', kgAt(0));
    $('run-title').textContent = run.names[0];
    $('run-sub').textContent = n > 1 ? `Sedan: ${withKg(1)}` : '';
    $('run-hint').textContent = '';
  } else {
    $('run-label').textContent = joinDot(`Runda ${run.round + 1}`, `${run.ex + 1}/${n}`, kgAt(run.ex));
    $('run-title').textContent = run.names[run.ex];
    $('run-sub').textContent = `Nästa: ${withKg((run.ex + 1) % n)}`;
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
  if (!run.best || run.phase !== 'work') { b.hidden = true; $('view-run').classList.remove('chase'); return; }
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
  $('view-run').classList.toggle('chase', !!text); // glöden pulserar fortare när rekordet är nära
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

// early = avbrutet med Avsluta. Då sparas inget förrän du väljer Spara passet.
function finishAmrap(early = false) {
  const working = run.phase === 'work';
  const elapsedS = working ? Math.round((run.totalMs - Math.max(0, run.endAt - now())) / 1000) : 0;
  const didSomething = working && (run.round > 0 || run.ex > 0);
  const result = didSomething || !early
    ? { pid: run.pid, d: new Date().toISOString(), min: run.minutes, kg: uniformKg(run.kgs) ?? null, kgs: run.kgs.slice(), r: run.round, x: run.ex, n: run.names.length, e: early ? Math.max(1, elapsedS) : null, reps: uniformReps(run.repsList) ?? null, repsList: run.repsList.slice(), ex: run.names.slice() }
    : null;
  const prevBest = run.best;
  stopRun();
  run = null;
  if (result && !early) saveResult(result);
  let badge = '';
  if (result) {
    const wouldBeRecord = !prevBest || better(result, prevBest);
    if (!prevBest) badge = early ? 'Blir första resultatet med det här upplägget' : 'Första resultatet med det här upplägget';
    else if (wouldBeRecord) badge = early ? 'Blir nytt rekord om du sparar!' : 'Nytt rekord!';
    else badge = `Rekord: ${fmtScore(prevBest)}`;
  }
  showDone({
    score: result ? fmtScore(result) : '',
    summary: result ? joinDot(`AMRAP ${result.min} min`, fmtReps(result.repsList), fmtKgs(result.kgs), early && `avbrutet efter ${fmtTime(result.e)}`) : 'Inget hann göras – inget att spara.',
    badge, result, aborted: early,
  });
}

/* ---------- Eget pass ---------- */

function startCustom() {
  const p = activePass();
  const steps = buildQueue(p, config.prep);
  if (!steps.some((s) => s.kind === 'work')) return;
  beginRun({ type: 'custom', pid: p.id, steps, i: 0, endAt: 0, remainingMs: 0, paused: false, lockUntil: 0, lastBeep: null, startedAt: Date.now() });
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

function finishCustom(early = false) {
  const dur = Math.round((Date.now() - run.startedAt) / 1000);
  // Avbrutet: räkna bara set som hunnit klaras (steg före det nuvarande).
  const doneSteps = early ? run.steps.slice(0, run.i) : run.steps;
  const sets = doneSteps.filter((s) => s.kind === 'work').length;
  const result = sets > 0 ? { kind: 'sets', pid: run.pid, d: new Date().toISOString(), dur, sets } : null;
  stopRun();
  run = null;
  if (result && !early) saveResult(result);
  showDone({
    summary: result ? joinDot(`${Math.max(1, Math.round(dur / 60))} min`, `${sets} set`, early && 'avbrutet') : 'Inget hann göras – inget att spara.',
    result, aborted: early,
  });
}

/* Avsluta kräver att man håller inne X – så man inte råkar avbryta. */
// AMRAP: avsluta tidigt och spara det du hunnit. Annars: avbryt utan att spara.
// Avsluta i förtid: visa vad du hann och låt dig välja Spara passet / Spara inte.
function onQuit() {
  if (!run) return;
  if (run.type === 'amrap') finishAmrap(true);
  else finishCustom(true);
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

/* ---------- Inställningar: passet ---------- */

function renderPassName() {
  const p = activePass();
  $('pass-name-field').replaceChildren(
    textField('Namn', () => p.name, (v) => { p.name = v; $('settings-title').textContent = v.trim() || 'Pass'; }),
    el('p', { class: 'muted small', text: p.type === 'amrap' ? 'Typ: AMRAP – så många rundor som möjligt på tid' : 'Typ: Set & reps – uppvärmning, set och vila' }),
  );
}

/* ---------- Inställningar: AMRAP ---------- */

function renderAmrapSettings() {
  const a = activePass();
  $('amrap-settings').replaceChildren(
    el('div', { class: 'field' },
      el('span', { text: 'Tid' }),
      segmented(AMRAP_MINUTES.map((m) => [m, `${m} min`]), () => a.minutes, (v) => { a.minutes = v; }),
    ),
    el('div', { class: 'grid-2' },
      allRepsField(a),
      allKgField(a),
    ),
    el('p', { class: 'muted small', text: 'Rekord räknas per tid, vikt, reps och övningar. Ändrar du något av det börjar en ny rekordserie. De gamla resultaten finns kvar i Statistik.' }),
  );
}

// Snabbval: samma reps på alla övningar. Blir också standard för nya övningar.
function allRepsField(a) {
  const shown = () => (a.repsList.length ? uniformReps(a.repsList) ?? null : a.reps);
  const f = numField('Reps, alla', shown, (v) => {
    a.reps = v;
    a.repsList = a.repsList.map(() => v);
    renderAmrapList();
  }, { min: 1, max: LIMITS.amrapReps });
  f.id = 'all-reps';
  f.querySelector('input').placeholder = shown() === null ? 'Olika' : '';
  return f;
}

// Snabbval: samma vikt på alla övningar som har vikt (kroppsviktsövningar lämnas ifred).
// Visar vikten när alla är lika, annars "Olika".
function allKgField(a) {
  const shown = () => { const k = a.kgs.filter(Boolean); return k.length && k.every((x) => x === k[0]) ? k[0] : null; };
  const mixed = () => new Set(a.kgs.filter(Boolean)).size > 1;
  const f = numField('Vikt, alla (kg)', shown, (v) => {
    let idx = a.exercises.map((n, i) => i).filter((i) => a.kgs[i] || !isBodyweight(a.exercises[i]));
    if (!idx.length) idx = a.exercises.map((n, i) => i);
    for (const i of (v === null ? a.exercises.map((n, j) => j) : idx)) a.kgs[i] = v;
    renderAmrapList();
  }, { decimal: true, optional: true });
  f.id = 'all-kg';
  f.querySelector('input').placeholder = mixed() ? 'Olika' : '–';
  return f;
}

// AMRAP-övningarna: samma utfällbara kort som i Set & reps. Ändringar sparas direkt.
let amrapOpen = new Set(); // index på utfällda kort

function renderAmrapList() {
  const a = activePass();
  $('amrap-list').replaceChildren(...a.exercises.map((name, i) => amrapItem(a, i)));
}

// Snabbvalen följer med: visar värdet om alla är lika, annars "Olika".
const refreshAllKg = (a) => {
  const k = $('all-kg'); if (k) k.replaceWith(allKgField(a));
  const r = $('all-reps'); if (r) r.replaceWith(allRepsField(a));
};

function amrapItem(a, i) {
  const name = a.exercises[i];
  const meta = () => joinDot(`${a.repsList[i]} reps`, fmtKg(a.kgs[i]));
  const metaEl = el('span', { class: 'item-meta', text: meta() });
  const details = el('details', { class: 'item' },
    el('summary', {}, el('span', { class: 'item-name', text: `${i + 1}. ${name}` }), metaEl),
    el('div', { class: 'item-body' },
      el('div', { class: 'field' },
        el('span', { text: 'Övning' }),
        el('button', { type: 'button', class: 'pick-field', onclick: () => openPicker({ title: 'Byt övning', onPick: (n) => { a.exercises[i] = n; persist(); renderAmrapList(); } }) },
          el('span', { text: name }), animDot(name), el('span', { class: 'pick-chev', 'aria-hidden': 'true', text: '›' })),
      ),
      el('div', { class: 'grid-2' },
        numField('Reps', () => a.repsList[i], (v) => { a.repsList[i] = v; metaEl.textContent = meta(); refreshAllKg(a); }, { min: 1, max: LIMITS.amrapReps }),
        numField('Vikt (kg)', () => a.kgs[i], (v) => { a.kgs[i] = v; metaEl.textContent = meta(); refreshAllKg(a); }, { decimal: true, optional: true }),
      ),
      el('div', { class: 'item-actions' },
        el('button', { type: 'button', text: '↑', 'aria-label': 'Flytta upp', disabled: i === 0, onclick: () => moveAmrap(a, i, -1) }),
        el('button', { type: 'button', text: '↓', 'aria-label': 'Flytta ner', disabled: i === a.exercises.length - 1, onclick: () => moveAmrap(a, i, 1) }),
        el('button', { type: 'button', class: 'del', text: 'Ta bort', onclick: () => removeAmrap(a, i) }),
      ),
    ),
  );
  details.open = amrapOpen.has(i);
  details.addEventListener('toggle', () => (details.open ? amrapOpen.add(i) : amrapOpen.delete(i)));
  return details;
}

function moveAmrap(a, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= a.exercises.length) return;
  for (const arr of [a.exercises, a.kgs, a.repsList]) [arr[i], arr[j]] = [arr[j], arr[i]];
  const oi = amrapOpen.has(i), oj = amrapOpen.has(j);
  amrapOpen.delete(i); amrapOpen.delete(j);
  if (oi) amrapOpen.add(j);
  if (oj) amrapOpen.add(i);
  persist();
  renderAmrapList();
}

function removeAmrap(a, i) {
  if (!confirm(`Ta bort ${a.exercises[i]}?`)) return;
  a.exercises.splice(i, 1);
  a.kgs.splice(i, 1);
  a.repsList.splice(i, 1);
  amrapOpen = new Set([...amrapOpen].filter((k) => k !== i).map((k) => (k > i ? k - 1 : k)));
  persist();
  renderAmrapList();
  refreshAllKg(a);
}

// Nya övningar får snabbvalens reps och vikt (vikt inte på kroppsviktsövningar).
function addAmrap() {
  const a = activePass();
  const room = LIMITS.items - a.exercises.length;
  if (room <= 0) { alert('Max antal övningar nått.'); return; }
  openPicker({
    title: 'Lägg till övningar', multi: true, max: room,
    onDone: (names) => {
      const common = uniformKg(a.kgs.filter(Boolean)) ?? null;
      const reps = uniformReps(a.repsList) ?? a.reps;
      for (const n of names) { a.exercises.push(n); a.kgs.push(isBodyweight(n) ? null : common); a.repsList.push(reps); }
      if (names.length === 1) amrapOpen.add(a.exercises.length - 1);
      persist();
      renderAmrapList();
      refreshAllKg(a);
    },
  });
}


const HISTORY_PAGE = 10;
let showAllHistory = false;

// Ett pass i historiken: tryck för att se upplägget. star = 'active' (orange) | 'old' (grå) | null
function historyItem(h, star) {
  const body = el('div', { class: 'hist-body' },
    el('p', { class: 'muted', text: joinDot(`${h.min} min`, fmtReps(resultReps(h)), fmtKgs(resultKgs(h)) || 'ingen vikt angiven', h.e && `avslutat efter ${fmtTime(h.e)}`) }),
    h.ex
      ? el('ol', { class: 'hist-ex' }, ...h.ex.map((n, i) => el('li', { text: histExLine(h, n, i) })))
      : el('p', { class: 'muted', text: `${h.n} övningar – vilka sparades inte för det här passet.` }),
    el('button', { type: 'button', class: 'link-btn danger', text: 'Radera det här passet', onclick: () => {
      if (!confirm('Radera det här passet ur historiken?')) return;
      history = history.filter((x) => x !== h);
      saveHistory();
      renderInsight();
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

// En övning i historiken: reps och vikt visas vid övningen när de skilde sig åt i passet.
function histExLine(h, n, i) {
  const reps = resultReps(h), kgs = resultKgs(h);
  return joinDot(n, reps && uniformReps(reps) === undefined && `${reps[i]} reps`, uniformKg(kgs) === undefined && fmtKg(kgs[i]));
}
const setupLabel = (h) => joinDot(nOvn(h.ex ? h.ex.length : h.n), fmtReps(resultReps(h)), fmtKgs(resultKgs(h)) || 'ingen vikt');
const setupKey = (h) => (h.ex ? setupSig(h, !!resultReps(h)) : `n${h.n}@${h.kg || 0}x${h.reps ?? ''}`);

// Rekordkort: en ruta per tid (15/20/30) för det upplägg du har inställt nu.
function renderAmrapRecords(box, a) {
  const tiles = AMRAP_MINUTES.map((m) => {
    const b = bestFor(currentSetup(m, a));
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
    el('p', { class: 'muted small records-setup', text: `Upplägg: ${joinDot(nOvn(amrapNames(a).length), fmtReps(amrapReps(a)), fmtKgs(amrapKgs(a)) || 'ingen vikt')}` }),
  );
}

// Alla pass, grupperat: nuvarande upplägg överst, andra upplägg ihopfällda och grupperade per upplägg.
function renderAmrapHistory(box, a) {
  const mine = passHistory(a).filter((h) => h.kind !== 'sets');
  if (!mine.length) {
    box.replaceChildren(el('p', { class: 'empty', text: 'Inga pass än. Kör ett!' }));
    return;
  }
  const newest = mine.slice().sort((x, y) => y.d.localeCompare(x.d));
  const current = newest.filter((h) => sameSetup(h, currentSetup(h.min, a)));
  const others = newest.filter((h) => !sameSetup(h, currentSetup(h.min, a)));

  // Nuvarande upplägg
  const shown = showAllHistory ? current : current.slice(0, HISTORY_PAGE);
  const currentGroup = el('div', { class: 'hist-group current' },
    el('div', { class: 'group-head' },
      el('span', { class: 'group-title', text: 'Nuvarande upplägg' }),
      el('span', { class: 'group-sub', text: joinDot(nOvn(amrapNames(a).length), fmtReps(amrapReps(a)), fmtKgs(amrapKgs(a)) || 'ingen vikt') }),
    ),
    current.length
      ? el('div', { class: 'hist-list' }, ...shown.map((h) => historyItem(h, bestFor(currentSetup(h.min, a)) === h ? 'active' : null)))
      : el('p', { class: 'empty', text: 'Inga pass med det här upplägget än.' }),
    current.length > HISTORY_PAGE
      ? el('button', { type: 'button', class: 'link-btn', text: showAllHistory ? 'Visa färre' : `Visa alla (${current.length})`,
          onclick: () => { showAllHistory = !showAllHistory; renderInsight(); } })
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

// Dra ner ett blad för att stänga det, som korten för Statistik och Inställningar.
// I en lista som är scrollad längre ner scrollar man i stället.
function setupSheetDrag(wrap) {
  const sheet = wrap.querySelector('.sheet');
  const backdrop = wrap.querySelector('.sheet-backdrop');
  let d = null;
  const scrollerOf = (t) => {
    for (let n = t; n && n !== wrap; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
    return null;
  };
  sheet.addEventListener('touchstart', (e) => {
    d = null;
    if (openSheetEl !== wrap || e.touches.length > 1) return;
    const t = e.touches[0];
    const sc = scrollerOf(e.target);
    d = { x0: t.clientX, y0: t.clientY, can: !sc || sc.scrollTop <= 0, decided: false, active: false, dy: 0, samples: [] };
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!d) return;
    const t = e.touches[0];
    const dx = t.clientX - d.x0, dy = t.clientY - d.y0;
    if (!d.decided) {
      d.decided = true;
      d.active = d.can && dy > 0 && Math.abs(dy) >= Math.abs(dx);
      if (d.active) { sheet.style.transition = 'none'; backdrop.style.transition = 'none'; document.activeElement?.blur?.(); }
    }
    if (!d.active) return;
    e.preventDefault();
    d.dy = Math.max(0, dy);
    sheet.style.transform = `translateY(${d.dy}px)`;
    backdrop.style.opacity = String(Math.max(0, 1 - d.dy / (sheet.offsetHeight * 0.8)));
    const now = performance.now();
    d.samples.push([now, d.dy]);
    if (d.samples.length > 6) d.samples.shift();
  }, { passive: false });
  const end = () => {
    const g = d;
    d = null;
    if (!g || !g.active) return;
    let v = 0;
    const s = g.samples;
    if (s.length >= 2 && performance.now() - s[s.length - 1][0] < 120) {
      const [t0, y0] = s[0], [t1, y1] = s[s.length - 1];
      if (t1 > t0) v = ((y1 - y0) / (t1 - t0)) * 1000;
    }
    sheet.style.transition = '';
    backdrop.style.transition = '';
    sheet.style.transform = '';
    backdrop.style.opacity = '';
    if (g.dy > 110 || v > 500) closeSheet();
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
}

function setupSheets() {
  for (const w of document.querySelectorAll('.sheet-wrap')) setupSheetDrag(w);
  for (const n of document.querySelectorAll('.sheet-wrap [data-close]')) n.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  for (const b of document.querySelectorAll('[data-history-menu]')) b.addEventListener('click', () => openSheet('sheet-history'));
  $('clear-history').addEventListener('click', () => {
    const p = insightPass();
    const n = p ? passHistory(p).length : 0;
    if (!n) { closeSheet(); return; }
    if (!confirm(`Radera alla ${n} sparade pass för ${p.name}? Det går inte att ångra.`)) return;
    history = history.filter((h) => h.pid !== p.id);
    saveHistory();
    closeSheet();
    renderInsight();
    renderHome();
  });

  // Passväljaren på startskärmen
  $('pass-picker').addEventListener('click', () => { renderPassList(); openSheet('sheet-passes'); });
  $('new-pass').addEventListener('click', () => { closeSheet(); setTimeout(() => openSheet('sheet-new'), 230); });
  for (const b of document.querySelectorAll('[data-new-type]')) b.addEventListener('click', () => createPass(b.dataset.newType));
  for (const b of document.querySelectorAll('[data-template]')) b.addEventListener('click', () => createFromTemplate(b.dataset.template));

  // Duplicera / Ta bort – knappar längst ner i passvyn
  $('duplicate-pass').addEventListener('click', duplicatePass);
  $('delete-pass').addEventListener('click', deletePass);
}

/* ---------- Pass: välja, skapa, duplicera, ta bort ---------- */

const PEN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/></svg>';

// Passlistan: bock till vänster på det valda, penna till höger för att redigera.
function renderPassList() {
  $('pass-list').replaceChildren(...config.passes.map((p) => {
    const active = p.id === config.activeId;
    const pen = el('button', { type: 'button', class: 'icon-btn po-edit', 'aria-label': `Redigera ${p.name}`,
      onclick: () => { config.activeId = p.id; persist(); closeSheet(); renderHome(); setTimeout(() => openPassSettings(), 230); } });
    pen.innerHTML = PEN_SVG; // fast, egen SVG-sträng – ingen användardata
    return el('div', { class: `pass-option${active ? ' active' : ''}` },
      el('button', { type: 'button', class: 'po-select', 'aria-pressed': String(active),
        onclick: () => { config.activeId = p.id; persist(); closeSheet(); renderHome(); } },
        el('span', { class: 'po-check', 'aria-hidden': 'true', text: active ? '✓' : '' }),
        el('span', { class: 'po-text' },
          el('span', { class: 'po-name', text: p.name }),
          el('span', { class: 'po-sub', text: passSummary(p) }),
        ),
      ),
      pen,
    );
  }));
}

function openPassSettings({ focusName = false } = {}) {
  amrapOpen = new Set(); // nytt pass: alla kort stängda
  renderSettings();
  show('settings', 'push');
  if (focusName) {
    const input = $('pass-name-field').querySelector('input');
    if (input) { input.focus({ preventScroll: true }); input.select(); }
  }
}

function createPass(type) {
  if (config.passes.length >= LIMITS.passes) { alert('Max antal pass nått.'); return; }
  const p = type === 'sets'
    ? cleanPass({ id: newId(), name: 'Nytt pass', type: 'sets', warmup: [], exercises: [], restBetween: 120 })
    : cleanPass({ id: newId(), name: 'Nytt AMRAP', type: 'amrap', minutes: 20, reps: 10, exercises: [], kgs: [], repsList: [] });
  addPass(p, { focusName: true });
}

function createFromTemplate(key) {
  if (config.passes.length >= LIMITS.passes) { alert('Max antal pass nått.'); return; }
  const t = TEMPLATES[key];
  if (!t) return;
  addPass(cleanPass({ ...JSON.parse(JSON.stringify(t)), id: newId() }), { focusName: false });
}

function addPass(p, { focusName }) {
  config.passes.push(p);
  config.activeId = p.id;
  persist();
  pepText = null;
  closeSheet();
  renderHome();
  // Direkt, i samma tryck: iOS visar bara tangentbordet om fältet fokuseras i tryckets händelse
  openPassSettings({ focusName });
}

function duplicatePass() {
  if (config.passes.length >= LIMITS.passes) { alert('Max antal pass nått.'); return; }
  const src = activePass();
  const copy = cleanPass({ ...JSON.parse(JSON.stringify(src)), id: newId(), name: `${src.name} (kopia)`.slice(0, LIMITS.name) });
  config.passes.splice(config.passes.indexOf(src) + 1, 0, copy);
  config.activeId = copy.id;
  persist();
  closeSheet();
  openPassSettings({ focusName: true });
}

function deletePass() {
  const p = activePass();
  const n = passHistory(p).length;
  if (!confirm(`Ta bort ${p.name}?${n ? ` Passets ${n} sparade resultat raderas också.` : ''}`)) return;
  config.passes = config.passes.filter((x) => x !== p);
  config.activeId = config.passes[0]?.id ?? null;
  history = history.filter((h) => h.pid !== p.id);
  pepText = null;
  persist();
  saveHistory();
  closeSheet();
  renderHome();
  show('home', 'pop');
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
      el('div', { class: 'field' },
        el('span', { text: 'Övning' }),
        el('button', { type: 'button', class: 'pick-field', onclick: () => openPicker({ title: 'Byt övning', onPick: (n) => { it.name = n; persist(); refreshSummary(); buildBody(); } }) },
          el('span', { text: displayName(it) }), animDot(it.name), el('span', { class: 'pick-chev', 'aria-hidden': 'true', text: '›' })),
      ),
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
  const list = activePass()[listKey];
  listEl(listKey).replaceChildren(
    ...list.map((it, i) => renderItem(listKey, it, i, list)),
  );
}

function move(listKey, index, dir) {
  const list = activePass()[listKey];
  const j = index + dir;
  if (j < 0 || j >= list.length) return;
  [list[index], list[j]] = [list[j], list[index]];
  persist();
  renderList(listKey);
}

function removeItem(listKey, index) {
  const list = activePass()[listKey];
  const it = list[index];
  if (!confirm(`Ta bort ${displayName(it)}?`)) return;
  list.splice(index, 1);
  persist();
  renderList(listKey);
}

function addItem(listKey) {
  const list = activePass()[listKey];
  const room = LIMITS.items - list.length;
  if (room <= 0) { alert('Max antal övningar nått.'); return; }
  openPicker({
    title: listKey === 'warmup' ? 'Lägg till uppvärmning' : 'Lägg till övningar', multi: true, max: room,
    onDone: (names) => {
      for (const name of names) {
        const it = cleanItem({ name, type: 'reps', sets: listKey === 'warmup' ? 1 : 3, reps: 10, rest: 90 });
        list.push(it);
        if (names.length === 1) openItems.add(it); // en ny: öppna kortet direkt
      }
      persist();
      renderList(listKey);
    },
  });
}

/* ---------- Övningsväljaren ---------- */

// Ett val (Byt övning): onPick(namn) och bladet stängs.
// Flera (Lägg till): tryck för att bocka i/ur, "Lägg till N" ger onDone([namn…]) i vald ordning.
let picker = null; // { title, multi, max, onPick, onDone, selected }

// Senaste filtret i väljaren sparas, så den som mest kör kettlebell slipper välja varje gång
const PICKER_FILTER_KEY = 'traning.picker.filter';
let pickerFilter = (() => { try { return localStorage.getItem(PICKER_FILTER_KEY) || 'all'; } catch { return 'all'; } })();

function renderPickerFilters() {
  const opts = [['all', 'Alla'], ...(config.ownExercises.length ? [['own', 'Mina']] : []), ...Library.GROUPS];
  if (!opts.some(([v]) => v === pickerFilter)) pickerFilter = 'all';
  $('picker-filters').replaceChildren(...opts.map(([v, label]) => el('button', {
    type: 'button', class: 'chip', text: label, 'aria-pressed': String(v === pickerFilter),
    onclick: () => {
      pickerFilter = v;
      try { localStorage.setItem(PICKER_FILTER_KEY, v); } catch { /* ignorera */ }
      renderPickerFilters();
      renderPicker();
      $('picker-list').scrollTop = 0;
    },
  })));
}

// Liten markering på egna övningar som fått en animation (biblioteket har animation för alla)
const animDot = (name) => (!Library.find(name) && Figures.match(name) ? el('span', { class: 'anim-dot', title: 'Har animation', 'aria-label': 'Har animation' }) : null);

function openPicker(opts) {
  picker = { selected: [], max: LIMITS.items, ...opts };
  $('picker-title').textContent = opts.title;
  $('picker-foot').hidden = !opts.multi;
  renderPickerFoot();
  $('picker-search').value = '';
  // Bladet täcker nästan hela skärmen, så det behöver alltid en knapp för att stängas
  $('picker-done').hidden = false;
  renderPickerFilters();
  renderPicker();
  openSheet('sheet-picker');
  $('picker-list').scrollTop = 0;
}

const pickIndex = (name) => (picker ? picker.selected.findIndex((n) => n.toLowerCase() === name.toLowerCase()) : -1);

// keep = bocka bara i (t.ex. nyss skapad egen övning), aldrig ur.
function pickExercise(name, keep = false) {
  if (!picker) return;
  if (!picker.multi) { const p = picker; closeSheet(); p.onPick(name); return; }
  const i = pickIndex(name);
  if (i >= 0) { if (!keep) picker.selected.splice(i, 1); }
  else if (picker.selected.length >= picker.max) { alert('Max antal övningar nått.'); return; }
  else picker.selected.push(name);
  if (navigator.vibrate) navigator.vibrate(6);
  renderPicker();
  renderPickerFoot();
}

function renderPickerFoot() {
  const n = picker ? picker.selected.length : 0;
  $('picker-add').disabled = n === 0;
  $('picker-add').textContent = n ? `Lägg till ${n}` : 'Välj övningar';
}

function confirmPicker() {
  if (!picker || !picker.selected.length) return;
  const { selected, onDone } = picker;
  closeSheet();
  onDone(selected.slice());
}

function addOwnExercise(raw) {
  const name = cleanName(raw).trim();
  if (!name) return;
  const lib = Library.find(name);
  if (lib) { pickExercise(lib.name, true); return; }
  const own = config.ownExercises.find((n) => n.toLowerCase() === name.toLowerCase());
  if (!own) {
    if (config.ownExercises.length >= LIMITS.ownExercises) { alert('Max antal egna övningar nått.'); return; }
    config.ownExercises.push(name);
    persist();
    renderPickerFilters();
  }
  $('picker-search').value = '';
  pickExercise(own || name, true);
}

function removeOwnExercise(name) {
  const used = config.passes.find((p) => (p.type === 'amrap' ? p.exercises : [...p.warmup, ...p.exercises].map((it) => it.name))
    .some((n) => n.toLowerCase() === name.toLowerCase()));
  if (used) { alert(`${name} används i ${used.name} och kan inte tas bort.`); return; }
  if (!confirm(`Ta bort ${name} från dina övningar?`)) return;
  config.ownExercises = config.ownExercises.filter((n) => n !== name);
  persist();
  renderPickerFilters();
  renderPicker();
}

// Långt tryck på en rad visar animationen innan man väljer
const LONG_PRESS_MS = 420;

function longPress(node, onLong, onTap) {
  let timer = 0, fired = false, start = null;
  const clear = () => { clearTimeout(timer); timer = 0; };
  node.addEventListener('pointerdown', (e) => {
    fired = false;
    start = [e.clientX, e.clientY];
    clear();
    timer = setTimeout(() => { fired = true; onLong(); }, LONG_PRESS_MS);
  });
  node.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 8) clear(); // scroll, inte långt tryck
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(ev, clear);
  node.addEventListener('contextmenu', (e) => e.preventDefault());
  node.addEventListener('click', (e) => { if (fired) { e.preventDefault(); fired = false; return; } onTap(); });
}

let previewName = null;

function openPreview(name) {
  previewName = name;
  const lib = Library.find(name);
  $('preview-name').textContent = name;
  $('preview-sub').textContent = lib ? Library.GROUPS.find(([v]) => v === lib.eq)[1] : 'Egen övning';
  const id = Figures.match(name);
  Figures.mount($('preview-figure'));
  const on = Figures.play(id);
  $('preview-none').hidden = on;
  $('preview-add').textContent = picker && picker.multi && pickIndex(name) >= 0 ? 'Avmarkera' : 'Välj';
  $('ex-preview').hidden = false;
  requestAnimationFrame(() => $('ex-preview').classList.add('open'));
  if (navigator.vibrate) navigator.vibrate(8);
}

function closePreview() {
  previewName = null;
  Figures.stop();
  $('ex-preview').classList.remove('open');
  setTimeout(() => { if (!previewName) $('ex-preview').hidden = true; }, 180);
}

// Ibockade övningar visar sin plats i urvalet (1, 2, 3 …) – så blir ordningen i passet.
function pickerRow(name, own) {
  const at = picker && picker.multi ? pickIndex(name) : -1;
  const main = el('button', { type: 'button', class: 'pick-main', 'aria-pressed': picker && picker.multi ? String(at >= 0) : null },
    el('span', { class: 'pick-name', text: name }), animDot(name),
    at >= 0 ? el('span', { class: 'pick-check', text: String(at + 1) }) : null);
  longPress(main, () => openPreview(name), () => pickExercise(name));
  return el('div', { class: `pick-row${at >= 0 ? ' selected' : ''}` },
    main,
    own ? el('button', { type: 'button', class: 'mini-btn del', text: '✕', 'aria-label': `Ta bort ${name} från dina övningar`, onclick: () => removeOwnExercise(name) }) : null,
  );
}

function renderPicker() {
  const q = $('picker-search').value.trim();
  const res = Library.search(q, config.ownExercises);
  const f = pickerFilter;
  const own = f === 'all' || f === 'own' ? res.own : [];
  const lib = f === 'own' ? [] : res.lib.filter((it) => f === 'all' || it.eq === f);
  const out = [];
  const group = (title, rows) => { if (rows.length) out.push(el('h3', { class: 'pick-group', text: title }), el('div', { class: 'pick-list' }, ...rows)); };
  const exact = q && [...own, ...lib].some((it) => it.name.toLowerCase() === q.toLowerCase());
  const create = q && !exact ? el('button', { type: 'button', class: 'pick-create', onclick: () => addOwnExercise(q) },
    el('span', { text: 'Skapa egen: ' }), el('strong', { text: cleanName(q).trim() })) : null;
  if (q) {
    // Finns det träffar hamnar "Skapa egen" sist, så att man inte skapar dubbletter i onödan
    const hits = [...own.map((it) => pickerRow(it.name, true)), ...lib.map((it) => pickerRow(it.name, false))];
    if (!hits.length && create) out.push(create);
    group('Träffar', hits);
    if (hits.length && create) out.push(create);
  } else if (f === 'all') {
    group('Dina övningar', own.map((it) => pickerRow(it.name, true)));
    for (const [eq, title] of Library.GROUPS) group(title, lib.filter((it) => it.eq === eq).map((it) => pickerRow(it.name, false)));
  } else {
    const title = f === 'own' ? 'Dina övningar' : Library.GROUPS.find(([v]) => v === f)[1];
    group(title, [...own.map((it) => pickerRow(it.name, true)), ...lib.map((it) => pickerRow(it.name, false))]);
  }
  if (!out.length) out.push(el('p', { class: 'empty', text: 'Inga träffar.' }));
  $('picker-list').replaceChildren(...out);
}

/* ---------- Inställningar: allmänt ---------- */

function renderGeneral() {
  const p = activePass();
  if (p.type === 'sets') {
    $('custom-general').replaceChildren(
      numField('Vila mellan övningar (sek)', () => p.restBetween, (v) => { p.restBetween = v; }, { min: 0, max: LIMITS.rest }),
    );
  }
}

// Globala inställningar – gäller alla pass.
function renderGlobal() {
  $('goal-settings').replaceChildren(
    el('div', { class: 'field' },
      el('span', { text: 'Pass per vecka' }),
      segmented([1, 2, 3, 4, 5, 6, 7].map((n) => [n, String(n)]), () => config.weekGoal, (v) => { config.weekGoal = v; }),
    ),
    el('p', { class: 'muted small', text: 'Streaken räknar veckor (mån–sön) där du nått målet.' }),
  );
  $('general').replaceChildren(
    numField('Nedräkning före start / tidsövning (sek)', () => config.prep, (v) => { config.prep = v; }, { min: 0, max: LIMITS.prep }),
    el('div', { class: 'field' },
      el('span', { text: 'Pip' }),
      segmented([['on', 'På'], ['always', 'Även ljudlöst'], ['off', 'Av']], () => config.sound, (v) => { config.sound = v; }),
    ),
  );
}

// Set & reps: enkel lista över gjorda pass.
function renderSetsHistory(box, p) {
  const mine = passHistory(p).filter((h) => h.kind === 'sets').sort((x, y) => y.d.localeCompare(x.d));
  if (!mine.length) { box.replaceChildren(el('p', { class: 'empty', text: 'Inga pass än. Kör ett!' })); return; }
  const shown = showAllHistory ? mine : mine.slice(0, HISTORY_PAGE);
  box.replaceChildren(...[
    el('div', { class: 'hist-list' }, ...shown.map((h) => el('details', { class: 'hist-item' },
      el('summary', {},
        el('span', { class: 'hist-mark' }),
        el('span', { class: 'hist-date', text: fmtDate(h.d) }),
        el('span', { class: 'hist-score', text: joinDot(fmtTime(h.dur), `${h.sets} set`) }),
      ),
      el('div', { class: 'hist-body' },
        el('button', { type: 'button', class: 'link-btn danger', text: 'Radera det här passet', onclick: () => {
          if (!confirm('Radera det här passet ur historiken?')) return;
          history = history.filter((x) => x !== h);
          saveHistory();
          renderInsight();
        } }),
      ),
    ))),
    mine.length > HISTORY_PAGE
      ? el('button', { type: 'button', class: 'link-btn', text: showAllHistory ? 'Visa färre' : `Visa alla (${mine.length})`,
          onclick: () => { showAllHistory = !showAllHistory; renderInsight(); } })
      : null,
  ].filter(Boolean));
}

function renderSettings() {
  const p = activePass();
  $('settings-title').textContent = p.name;
  $('panel-amrap').hidden = p.type !== 'amrap';
  $('panel-custom').hidden = p.type !== 'sets';
  renderPassName();
  if (p.type === 'amrap') {
    renderAmrapSettings();
    renderAmrapList();
  } else {
    renderList('warmup');
    renderList('exercises');
  }
  renderGeneral();
}

/* ---------- Backup ---------- */

async function exportData() {
  const json = JSON.stringify({ app: 'traning', version: 3, config, history }, null, 2);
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
    if (!confirm(nextHistory ? 'Ersätta pass och resultat med filens innehåll?' : 'Ersätta passen med filens innehåll?')) return;
    renameToLibrary(next, nextHistory || history);
    config = next;
    saveConfig();
    if (nextHistory) { history = nextHistory; }
    saveHistory();
    if (activePass()) renderSettings();
    renderHome();
  } catch {
    alert('Kunde inte läsa filen.');
  }
}

/* ---------- Start ---------- */

// Engångsfix: äldre pass sparades utan övningslista. Fyll i nuvarande lista + reps
// för de pass som hade lika många övningar. Körs bara en gång per telefon.
// Egna namn som motsvarar en biblioteksövning (gemener → biblioteksnamn).
const LIBRARY_RENAMES = {
  'push ups (close grip på kb)': 'Close-grip push-up', 'curl': 'Kettlebell curl', 'kb swing': 'Kettlebell swing',
  'swing': 'Kettlebell swing', 'kettlebell swings': 'Kettlebell swing', 'thrusters': 'Thruster', 'goblet squats': 'Goblet squat',
  'hopprep': 'Jump rope', 'armhävningar': 'Push-up', 'armhävning': 'Push-up', 'push ups': 'Push-up', 'pushups': 'Push-up',
  'knäböj': 'Back squat', 'marklyft': 'Deadlift', 'bänkpress': 'Bench press', 'militärpress': 'Overhead press',
  'utfall': 'Lunge', 'utfallssteg': 'Lunge', 'planka': 'Plank', 'burpees': 'Burpee', 'pull ups': 'Pull-up',
  'pullups': 'Pull-up', 'situps': 'Sit-up', 'dips': 'Dip', 'mountain climbers': 'Mountain climber',
  'jumping jacks': 'Jumping jack', 'lådhopp': 'Box jump', 'löpning': 'Running', 'roddmaskin': 'Rowing machine',
};
const libraryName = (n) => LIBRARY_RENAMES[String(n).trim().toLowerCase()] || n;

// Byter egna namn mot bibliotekets – i passen OCH i historiken, så att rekorden
// fortsätter att jämföras som förut. Körs en gång per telefon och vid import.
function renameToLibrary(cfg, hist) {
  let changed = false;
  const fix = (n) => { const m = libraryName(n); if (m !== n) changed = true; return m; };
  for (const p of cfg.passes) {
    if (p.type === 'amrap') p.exercises = p.exercises.map(fix);
    else for (const it of [...p.warmup, ...p.exercises]) it.name = fix(it.name);
  }
  for (const h of hist) if (Array.isArray(h.ex)) h.ex = h.ex.map(fix);
  const own = cfg.ownExercises.map(fix);
  cfg.ownExercises = cleanOwnExercises(own, cfg.passes);
  return changed;
}

function migrateToLibrary() {
  try {
    if (localStorage.getItem(MIGRATED_LIB_KEY)) return;
    if (renameToLibrary(config, history)) { saveConfig(); saveHistory(); }
    localStorage.setItem(MIGRATED_LIB_KEY, '1');
  } catch { /* privat läge e.d. – försök igen nästa gång */ }
}

function migrateOldResults() {
  try {
    if (localStorage.getItem(MIGRATED_EX_KEY)) return;
    const p = config.passes.find((x) => x.id === LEGACY_AMRAP_ID);
    const names = p ? amrapNames(p) : [];
    let changed = false;
    for (const h of history) {
      if (p && h.pid === p.id && h.kind !== 'sets' && !h.ex && names.length && h.n === names.length) {
        h.ex = names.slice();
        if (h.reps == null) h.reps = p.reps;
        changed = true;
      }
    }
    if (changed) saveHistory();
    localStorage.setItem(MIGRATED_EX_KEY, '1');
  } catch { /* ignorera */ }
}

function init() {
  migrateOldResults();
  migrateToLibrary();
  $('app-version').textContent = `Version ${APP_VERSION}`;
  Figures.mount($('run-figure'));
  $('start').addEventListener('click', startWorkout);
  $('open-settings').addEventListener('click', () => { renderGlobal(); openModal('global', () => { saveConfig(); renderHome(); }); });
  $('open-stats').addEventListener('click', () => { closeInsight(false); openModal('stats', renderHome); });
  $('stats-back').addEventListener('click', () => closeInsight());
  $('close-stats').addEventListener('click', () => closeModal());
  const newPep = () => {
    const prev = pepText;
    for (let i = 0; i < 5 && pepText === prev; i++) pepText = pickPep();
    $('home-pep').textContent = pepText;
  };
  $('home-pep').addEventListener('click', newPep);
  $('home-pep').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); newPep(); } });
  $('close-global').addEventListener('click', () => closeModal());
  for (const el of document.querySelectorAll('.modal-view')) setupModalDrag(el);
  $('close-settings').addEventListener('click', () => { saveConfig(); renderHome(); show('home', 'pop'); });
  $('done-close').addEventListener('click', () => { pepText = null; renderHome(); show('home'); });
  $('done-save').addEventListener('click', () => {
    if (pendingResult) saveResult(pendingResult);
    pendingResult = null;
    pepText = null;
    renderHome();
    show('home');
  });
  $('done-skip').addEventListener('click', () => { pendingResult = null; renderHome(); show('home'); });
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

  for (const b of document.querySelectorAll('[data-add]')) b.addEventListener('click', () => addItem(b.dataset.add));
  $('picker-search').addEventListener('input', () => renderPicker());
  $('picker-search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = $('picker-search').value.trim();
    if (!q) return;
    const { own, lib } = Library.search(q, config.ownExercises);
    const hit = [...own, ...lib].find((it) => it.name.toLowerCase() === q.toLowerCase());
    if (hit) pickExercise(hit.name); else addOwnExercise(q);
  });
  $('picker-done').addEventListener('click', closeSheet);
  $('preview-close').addEventListener('click', closePreview);
  $('ex-preview').querySelector('.preview-backdrop').addEventListener('click', closePreview);
  $('preview-add').addEventListener('click', () => { const n = previewName; closePreview(); if (n) pickExercise(n); });
  $('picker-add').addEventListener('click', confirmPicker);
  $('amrap-add').addEventListener('click', addAmrap);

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
