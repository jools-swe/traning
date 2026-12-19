'use strict';

/* =========================================================
   Övningsbiblioteket.
   Namnen är det man säger på gymmet (mest engelska). Sökningen
   hittar även svenska namn och vanliga förkortningar via "aka".
   Utrustning: kb = kettlebell, bb = skivstång, db = hantlar,
               bw = kroppsvikt, cardio = kondition.
   Animation kopplas på namnet i figures.js (Figures.match).
   ========================================================= */

const Library = (() => {
  const GROUPS = [
    ['kb', 'Kettlebell'],
    ['bb', 'Skivstång'],
    ['db', 'Hantlar'],
    ['bw', 'Kroppsvikt'],
    ['cardio', 'Kondition'],
  ];

  // [namn, utrustning, svenska namn och andra sökord]
  const RAW = [
    // Kettlebell
    ['Kettlebell swing', 'kb', 'kb swing, svingar, sving, russian swing'],
    ['Goblet squat', 'kb', 'knäböj, gobletböj'],
    ['Thruster', 'kb', 'knäböj press'],
    ['Bent over row', 'kb', 'rodd, framåtböjd rodd, kb rodd'],
    ['Kettlebell curl', 'kb', 'curl, bicepscurl, kb curl'],
    ['Kettlebell clean', 'kb', 'frivändning, vändning, kb clean'],
    ['Kettlebell press', 'kb', 'press, axelpress, kb press'],
    ['Clean and press', 'kb', 'vändning och press'],
    ['Kettlebell snatch', 'kb', 'ryck, kb snatch'],
    ['Kettlebell deadlift', 'kb', 'marklyft, kb marklyft'],
    ['Single-arm row', 'kb', 'enarmsrodd, rodd'],
    ['Renegade row', 'kb', 'rodd, plankrodd'],
    ['Turkish get-up', 'kb', 'tgu, turkisk uppresning, get up'],
    ['Halo', 'kb', 'axlar'],
    ['Windmill', 'kb', 'väderkvarn'],
    ['High pull', 'kb', 'högdrag, upright'],
    ['Farmer\'s carry', 'kb', 'farmers walk, bära, farmers'],
    // Skivstång
    ['Back squat', 'bb', 'knäböj, böj, squat'],
    ['Front squat', 'bb', 'frontböj, knäböj'],
    ['Deadlift', 'bb', 'marklyft, mark'],
    ['Romanian deadlift', 'bb', 'rdl, rumänska marklyft, raka ben'],
    ['Bench press', 'bb', 'bänkpress, bänk'],
    ['Overhead press', 'bb', 'militärpress, axelpress, ohp, press'],
    ['Barbell row', 'bb', 'skivstångsrodd, rodd'],
    ['Power clean', 'bb', 'frivändning, vändning'],
    ['Hip thrust', 'bb', 'höftlyft, glute'],
    ['Barbell curl', 'bb', 'curl, bicepscurl, skivstångscurl'],
    // Hantlar
    ['Dumbbell press', 'db', 'hantelpress, axelpress'],
    ['Dumbbell bench press', 'db', 'hantelbänk, bänkpress'],
    ['Dumbbell row', 'db', 'hantelrodd, rodd'],
    ['Dumbbell curl', 'db', 'bicepscurl, hantelcurl, curl'],
    ['Hammer curl', 'db', 'hammarcurl, curl'],
    ['Lateral raise', 'db', 'sidolyft, axlar'],
    ['Bulgarian split squat', 'db', 'bulgarisk utfallsböj, bss, utfall'],
    ['Dumbbell lunge', 'db', 'utfall, utfallssteg'],
    ['Dumbbell snatch', 'db', 'ryck'],
    ['Triceps extension', 'db', 'triceps, franskpress'],
    // Kroppsvikt
    ['Push-up', 'bw', 'armhävning, armhävningar, pushups'],
    ['Close-grip push-up', 'bw', 'smal armhävning, diamond, triceps'],
    ['Pull-up', 'bw', 'pullups, räckhäv, chins'],
    ['Chin-up', 'bw', 'chins, räckhäv'],
    ['Dip', 'bw', 'dips'],
    ['Air squat', 'bw', 'knäböj, kroppsviktsböj'],
    ['Jump squat', 'bw', 'upphopp, hoppande knäböj'],
    ['Lunge', 'bw', 'utfall, utfallssteg'],
    ['Burpee', 'bw', 'burpees'],
    ['Navy Seal burpee', 'bw', 'navy seal, seal burpee, burpees'],
    ['Plank', 'bw', 'planka'],
    ['Sit-up', 'bw', 'situps, magövning'],
    ['Crunch', 'bw', 'crunches, magövning'],
    ['Leg raise', 'bw', 'benlyft, mage'],
    ['Russian twist', 'bw', 'rysk twist, mage'],
    ['Hollow hold', 'bw', 'mage'],
    ['Mountain climber', 'bw', 'bergsklättrare'],
    ['Glute bridge', 'bw', 'höftlyft, rumplyft'],
    ['Wall sit', 'bw', 'väggsittning, stolen'],
    ['Step-up', 'bw', 'uppsteg, steg'],
    ['Jumping jack', 'bw', 'hampelmann, sprattelgubbe'],
    // Kondition
    ['Jump rope', 'cardio', 'hopprep, hoppa rep'],
    ['Box jump', 'cardio', 'lådhopp, boxhopp'],
    ['Rowing machine', 'cardio', 'roddmaskin, rodd, concept2'],
    ['Air bike', 'cardio', 'assault bike, airbike, cykel'],
    ['Running', 'cardio', 'löpning, springa, jogg'],
  ];

  const ITEMS = RAW.map(([name, eq, aka]) => ({ name, eq, aka: aka.split(',').map((s) => s.trim()) }));

  // Gemener utan diakritiska tecken, så "knaboj" hittar "knäböj"
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const key = (s) => String(s || '').trim().toLowerCase();

  const byKey = new Map(ITEMS.map((it) => [key(it.name), it]));
  const find = (name) => byKey.get(key(name)) || null;

  // Träffar på namn eller sökord. Namn som börjar med sökningen först.
  function score(name, aka, q) {
    if (!q) return 1;
    const n = norm(name);
    if (n.startsWith(q)) return 3;
    if (n.includes(q)) return 2;
    return aka.some((a) => norm(a).includes(q)) ? 1 : 0;
  }

  function search(query, own = []) {
    const q = norm(query);
    const mine = own.map((name) => ({ name, eq: 'own', aka: [] }))
      .map((it) => ({ it, s: score(it.name, it.aka, q) })).filter((x) => x.s > 0);
    const lib = ITEMS.map((it) => ({ it, s: score(it.name, it.aka, q) })).filter((x) => x.s > 0);
    const sortFn = (a, b) => b.s - a.s || a.it.name.localeCompare(b.it.name, 'sv');
    return { own: mine.sort(sortFn).map((x) => x.it), lib: lib.sort(sortFn).map((x) => x.it) };
  }

  return { GROUPS, ITEMS, find, search, key };
})();
