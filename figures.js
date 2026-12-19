'use strict';

/* =========================================================
   Streckgubbar i SVG – sidovy, ansiktet åt höger.
   Varje rörelse = två ställningar (A och B). Figuren glider A → B → A.
   En ställning beskrivs av:
     P   = höft [x, y]          F  = fot [x, y]
     t   = bålens vinkel från lodrätt i grader (+ = lutar framåt, ±90 = liggande)
     arm = [överarm, underarm] i grader (0 = rakt ned, 90 = framåt, 180 = upp, -90 = bakåt)
     wr  = alternativt: handens position relativt axeln [dx, dy] (låsta händer)
     F2 / arm2 = valfritt andra ben/arm, ritas bakom och lite svagare
   Rörelsen kan också ha:
     gear  = 'kb' | 'bar' (skivstång sedd från änden) | 'db' (hantel) | 'none'
     kb    = 'arm' (vikten i underarmens riktning) | 'down' (hänger rakt ned)
     kd/kd2 = knäets böjriktning (-1 eller 1), ad = armbågens (för wr)
     props = fasta linjer [x1, y1, x2, y2] (räcke, bänk, låda …)
   Knän och armbågar räknas ut automatiskt (två-leds-IK).
   Redskapet väljs efter övningens namn (kettlebell, skivstång, hantel, kroppsvikt).
   ========================================================= */

const Figures = (() => {
  const L = { torso: 55, neck: 15, head: 9, thigh: 42, shin: 42, upper: 30, fore: 28, bell: 9, plate: 15, db: 7 };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Återkommande ställningar
  const STAND = { P: [98, 96], F: [100, 180], t: 0, arm: [0, 0] };
  const HINGE = { P: [76, 114], F: [108, 180], t: 62, arm: [0, 0] };
  const RACK = { P: [98, 96], F: [100, 180], t: 0, arm: [22, 160] };
  const OVERHEAD = { P: [98, 96], F: [100, 180], t: 0, arm: [176, 178] };
  const PLANK = { P: [116, 145], F: [40, 180], t: 65, wr: [0, 58] };      // händer i golvet
  const BENCH = [[44, 146, 150, 146], [56, 146, 56, 186], [138, 146, 138, 186]];
  const BOX = [[118, 140, 178, 140], [118, 140, 118, 186], [178, 140, 178, 186]];
  const with_ = (base, extra) => ({ ...base, ...extra });
  // Framifrån: båda armar och ben lika tydliga, knäna böjs utåt, inga tår
  const FRONT = { front: true, toe: false, kd: -1, kd2: 1 };
  const STANCE = { P: [105, 97], F: [114, 180], F2: [96, 180], t: 0 };

  const DEFS = {
    // --- Kettlebell och stående ---
    row: { period: 2400, kb: 'arm',
      A: { P: [78, 112], F: [112, 180], t: 72, arm: [2, 0] },
      B: { P: [78, 112], F: [112, 180], t: 72, arm: [-125, -5] } },
    squat: { period: 2800, kb: 'down',
      A: { P: [98, 98], F: [106, 180], t: 4, arm: [25, 160] },
      B: { P: [72, 146], F: [106, 180], t: 30, arm: [45, 175] } },
    backsquat: { period: 3000, gear: 'bar', offPlane: true,
      A: { P: [98, 97], F: [106, 180], t: 6, arm: [-35, 160] },
      B: { P: [70, 146], F: [106, 180], t: 38, arm: [-10, 185] } },
    airsquat: { period: 2600, gear: 'none',
      A: { P: [98, 98], F: [106, 180], t: 4, arm: [10, 10] },
      B: { P: [72, 146], F: [106, 180], t: 30, arm: [92, 92] } },
    jumpsquat: { period: 1500, gear: 'none',
      A: { P: [74, 144], F: [106, 180], t: 30, arm: [-40, -30] },
      B: { P: [100, 80], F: [104, 166], t: 0, arm: [170, 172] } },
    wallsit: { period: 3200, gear: 'none', props: [[66, 20, 66, 186]],
      A: { P: [82, 138], F: [124, 180], t: -10, arm: [90, 90] },
      B: { P: [82, 140], F: [124, 180], t: -8, arm: [92, 92] } },
    pushup: { period: 2400, kb: 'down', toe: false,
      A: { P: [110.4, 134.3], F: [40, 180], t: 57, wr: [-4.6, 55.7] },
      B: { P: [120.4, 155.8], F: [40, 180], t: 73, wr: [-21, 20] } },
    floorpush: { period: 2400, gear: 'none', toe: false,
      A: PLANK,
      B: { P: [122, 162], F: [40, 180], t: 77, wr: [-10, 30] } },
    renegade: { period: 2400, kb: 'down', toe: false,
      A: { P: [110.4, 134.3], F: [40, 180], t: 57, wr: [-4.6, 55.7] },
      B: { P: [110.4, 134.3], F: [40, 180], t: 57, wr: [-28, 26] } },
    curl: { period: 2400, kb: 'arm',
      A: { P: [98, 96], F: [100, 180], t: 0, arm: [8, 10] },
      B: { P: [98, 96], F: [100, 180], t: 0, arm: [8, 150] } },
    swing: { period: 1700, kb: 'arm',
      A: { P: [76, 108], F: [108, 180], t: 62, arm: [-18, -22] },
      B: { P: [96, 98], F: [108, 180], t: -4, arm: [88, 90] } },
    thruster: { period: 2600, kb: 'arm',
      A: { P: [72, 146], F: [106, 180], t: 28, arm: [55, 165] },
      B: { P: [98, 98], F: [106, 180], t: 2, arm: [176, 178] } },
    deadlift: { period: 2800, kb: 'down',
      A: { P: [80, 128], F: [106, 180], t: 50, arm: [0, 0] },
      B: STAND },
    clean: { period: 2000, kb: 'down',
      A: HINGE,
      B: RACK },
    press: { period: 2600, kb: 'arm',
      A: RACK,
      B: OVERHEAD },
    snatch: { period: 2000, kb: 'arm',
      A: with_(HINGE, { arm: [-10, -10] }),
      B: OVERHEAD },
    highpull: { period: 2000, kb: 'down',
      A: HINGE,
      B: { P: [98, 96], F: [100, 180], t: 0, arm: [-95, 80] } },
    lateral: { period: 2400, kb: 'down', ...FRONT, both: true,
      A: { ...STANCE, arm: [12, 10], arm2: [-12, -10] },
      B: { ...STANCE, arm: [86, 88], arm2: [-86, -88] } },
    triceps: { period: 2400, kb: 'arm',
      A: { P: [98, 96], F: [100, 180], t: 0, arm: [168, 176] },
      B: { P: [98, 96], F: [100, 180], t: 0, arm: [160, 330] } },
    halo: { period: 2800, kb: 'down', ...FRONT,
      A: { ...STANCE, wr: [24, -24], wr2: [24, -24] },
      B: { ...STANCE, wr: [-24, -24], wr2: [-24, -24] } },
    windmill: { period: 3400, kb: 'arm', ...FRONT,
      A: { P: [105, 98], F: [134, 180], F2: [76, 180], t: 0, arm: [178, 180], arm2: [-14, -10] },
      B: { P: [116, 104], F: [134, 180], F2: [76, 180], t: -46, arm: [178, 180], arm2: [-40, -40] } },
    getup: { period: 3600, kb: 'arm', toe: false,
      A: { P: [104, 172], F: [176, 176], t: -86, arm: [180, 180] },
      B: { P: [104, 172], F: [176, 176], t: -22, arm: [180, 180] } },
    carry: { period: 1100, kb: 'down',
      A: { P: [98, 98], F: [116, 180], t: 0, arm: [2, 2], F2: [80, 180], arm2: [-2, -2] },
      B: { P: [98, 98], F: [80, 180], t: 0, arm: [-2, -2], F2: [116, 180], arm2: [2, 2] } },

    // --- Skivstång liggande ---
    bench: { period: 2600, gear: 'bar', toe: false, offPlane: true, ad: 1, props: [[34, 146, 142, 146], [44, 146, 44, 186], [132, 146, 132, 186]],
      A: { P: [116, 139], F: [168, 180], t: -90, wr: [6, -57] },
      B: { P: [116, 139], F: [168, 180], t: -90, wr: [18, -9] } },
    hipthrust: { period: 2400, gear: 'none', toe: false, ad: -1, props: [[6, 150, 50, 150], [26, 150, 26, 186]],
      A: { P: [95, 172], F: [146, 180], t: -60, wr: [47, 24] },
      B: { P: [103, 146], F: [146, 180], t: -90, wr: [54, -2] } },

    // --- Ben ---
    lunge: { period: 2600, kb: 'down', gear: 'none',
      A: { P: [96, 98], F: [136, 180], t: 2, arm: [2, 2], F2: [56, 180] },
      B: { P: [96, 134], F: [136, 180], t: 4, arm: [2, 2], F2: [56, 180] } },
    bulgarian: { period: 2600, kb: 'down', props: [[6, 152, 50, 152], [14, 152, 14, 186], [42, 152, 42, 186]],
      A: { P: [104, 100], F: [140, 180], t: 6, arm: [2, 2], F2: [36, 150] },
      B: { P: [98, 134], F: [140, 180], t: 10, arm: [2, 2], F2: [36, 150] } },
    stepup: { period: 2600, gear: 'none', props: BOX,
      A: { P: [100, 106], F: [132, 140], t: 8, arm: [30, 40], F2: [78, 180], arm2: [-30, -20] },
      B: { P: [140, 60], F: [140, 140], t: 2, arm: [-10, 0], F2: [130, 116], arm2: [10, 10] } },
    boxjump: { period: 1800, gear: 'none', props: BOX,
      A: { P: [62, 142], F: [82, 180], t: 34, arm: [-50, -40] },
      B: { P: [146, 92], F: [150, 140], t: 0, arm: [70, 80] } },

    // --- Kroppsvikt på golvet ---
    plank: { period: 3000, gear: 'none', toe: false,
      A: { P: [112, 162], F: [30, 180], t: 77.4, arm: [0, 90] },
      B: { P: [112, 159], F: [30, 180], t: 76, arm: [0, 90] } },
    burpee: { period: 2000, gear: 'none',
      A: { P: [98, 94], F: [100, 176], t: 0, wr: [-2, -58] },
      B: PLANK },
    // Navy Seal: burpee ner → 3 mountain climbers per ben → 3 armhävningar → upp i hopp.
    // seq = lägen i ordning, d = millisekunder till nästa läge.
    sealburpee: { gear: 'none', seq: (() => {
      const pl = (d) => ({ ...PLANK, F2: [40, 180], d });
      const k1 = { ...PLANK, F: [118, 172], F2: [40, 180], d: 300 };
      const k2 = { ...PLANK, F: [40, 180], F2: [118, 172], d: 300 };
      const down = { P: [122, 162], F: [40, 180], F2: [40, 180], t: 77, wr: [-10, 30], d: 380 };
      const jump = { P: [98, 94], F: [100, 176], F2: [96, 176], t: 0, wr: [-2, -58], d: 420 };
      const crouch = (d) => ({ P: [94, 148], F: [110, 180], F2: [104, 180], t: 55, wr: [0, 58], d });
      return [jump, crouch(320), pl(260), k1, k2, k1, k2, k1, { ...k2, d: 260 }, pl(380), down, pl(380), down, pl(380), down, pl(360), crouch(440)];
    })() },
    mountain: { period: 900, gear: 'none', toe: false,
      A: with_(PLANK, { F: [40, 180], F2: [118, 172] }),
      B: with_(PLANK, { F: [118, 172], F2: [40, 180] }) },
    situp: { period: 2600, gear: 'none', toe: false,
      A: { P: [112, 174], F: [168, 178], t: -86, wr: [-14, 4] },
      B: { P: [112, 174], F: [168, 178], t: -18, wr: [-9, -12] } },
    crunch: { period: 2000, gear: 'none', toe: false,
      A: { P: [112, 174], F: [168, 178], t: -88, wr: [-14, 4] },
      B: { P: [112, 174], F: [168, 178], t: -58, wr: [-13, -6] } },
    legraise: { period: 2800, gear: 'none', toe: false,
      A: { P: [100, 176], F: [186, 176], t: -90, arm: [100, 100] },
      B: { P: [100, 176], F: [118, 94], t: -90, arm: [100, 100] } },
    twist: { period: 1600, kb: 'arm', toe: false,
      A: { P: [96, 174], F: [158, 146], t: -32, wr: [30, 38] },
      B: { P: [96, 174], F: [158, 146], t: -32, wr: [36, 6] } },
    hollow: { period: 2800, gear: 'none', toe: false,
      A: { P: [100, 172], F: [182, 148], t: -74, arm: [-58, -58] },
      B: { P: [100, 174], F: [182, 156], t: -80, arm: [-68, -68] } },

    // --- Hängande och stöd ---
    pullup: { period: 2600, gear: 'none', ...FRONT, kd: 0, kd2: 0, ad: 1, ad2: -1, props: [[50, -36, 160, -36]],
      A: { P: [105, 69], F: [109, 146], F2: [101, 146], t: 0, wr: [32, -48], wr2: [-32, -48] },
      B: { P: [105, 33], F: [109, 110], F2: [101, 110], t: 0, wr: [32, -12], wr2: [-32, -12] } },
    dip: { period: 2400, gear: 'none', ...FRONT, kd: 0, kd2: 0, ad: -1, ad2: 1, props: [[62, 86, 92, 86], [118, 86, 148, 86], [77, 86, 77, 186], [133, 86, 133, 186]],
      A: { P: [105, 87], F: [109, 150], F2: [101, 150], t: 0, wr: [28, 54], wr2: [-28, 54] },
      B: { P: [105, 113], F: [109, 176], F2: [101, 176], t: 0, wr: [28, 28], wr2: [-28, 28] } },

    // --- Kondition ---
    rope: { period: 600, gear: 'none', ...FRONT, rope: true,
      A: { P: [105, 98], F: [111, 180], F2: [99, 180], t: 0, arm: [24, 40], arm2: [-24, -40] },
      B: { P: [105, 88], F: [111, 170], F2: [99, 170], t: 0, arm: [28, 48], arm2: [-28, -48] } },
    jack: { period: 900, gear: 'none', ...FRONT,
      A: { P: [105, 98], F: [112, 180], F2: [98, 180], t: 0, arm: [10, 8], arm2: [-10, -8] },
      B: { P: [105, 92], F: [142, 174], F2: [68, 174], t: 0, arm: [160, 170], arm2: [-160, -170] } },
    run: { period: 700, gear: 'none',
      A: { P: [98, 96], F: [130, 166], t: 10, arm: [-40, 40], F2: [66, 172], arm2: [50, 130] },
      B: { P: [98, 92], F: [66, 172], t: 10, arm: [50, 130], F2: [130, 166], arm2: [-40, 40] } },
    rowerg: { period: 2200, gear: 'none', props: [[20, 178, 196, 178]],
      A: { P: [96, 168], F: [150, 160], t: 22, arm: [88, 88] },
      B: { P: [62, 168], F: [150, 160], t: -28, arm: [-20, 120] } },
    bike: { period: 900, gear: 'none', props: [[86, 116, 104, 116], [95, 116, 95, 186]],
      A: { P: [95, 112], F: [132, 172], t: 18, arm: [80, 100], F2: [118, 140], arm2: [50, 70] },
      B: { P: [95, 112], F: [118, 140], t: 18, arm: [50, 70], F2: [132, 172], arm2: [80, 100] } },
  };

  // Sekvenser: förbered delsteg (A→B) en gång, så att ritningen bara slår upp dem.
  for (const def of Object.values(DEFS)) {
    if (!def.seq) continue;
    const q = def.seq;
    def.A = q[0]; def.B = q[1];
    def.segs = q.map((A, i) => ({ ...def, A, B: q[(i + 1) % q.length], dur: A.d }));
    def.period = def.segs.reduce((sum, x) => sum + x.dur, 0);
  }

  // Ordningen spelar roll: specifika namn först, breda sist.
  const MATCHERS = [
    ['thruster', /thruster/],
    ['swing', /swing|sving/],
    ['getup', /get-?up|uppresning/],
    ['renegade', /renegade/],
    ['rowerg', /rowing|roddmaskin|concept/],
    ['row', /\brow\b|rodd/],
    ['curl', /curl/],
    ['bench', /bench|bänk/],
    ['pushup', /close-?grip push|push ?ups \(close/],
    ['floorpush', /push|armhävning/],
    ['snatch', /snatch|ryck/],
    ['clean', /\bclean\b(?! and)|frivändning/],
    ['press', /press|militär/],
    ['highpull', /high pull|högdrag/],
    ['lateral', /lateral|sidolyft/],
    ['triceps', /triceps|fransk/],
    ['halo', /\bhalo\b/],
    ['windmill', /windmill|väderkvarn/],
    ['carry', /carry|farmer/],
    ['deadlift', /deadlift|marklyft/],
    ['hipthrust', /hip thrust|glute bridge|höftlyft/],
    ['bulgarian', /bulgarian|split squat|utfallsböj/],
    ['lunge', /lunge|utfall/],
    ['stepup', /step-?up|uppsteg/],
    ['boxjump', /box jump|lådhopp/],
    ['jumpsquat', /jump squat|upphopp/],
    ['wallsit', /wall sit|väggsitt/],
    ['backsquat', /back squat/],
    ['airsquat', /air squat/],
    ['squat', /squat|knäböj|goblet/],
    ['sealburpee', /navy seal|seal burpee/],
    ['burpee', /burpee/],
    ['mountain', /mountain|bergsklätt/],
    ['plank', /plank|planka/],
    ['hollow', /hollow/],
    ['situp', /sit-?up/],
    ['crunch', /crunch/],
    ['legraise', /leg raise|benlyft/],
    ['twist', /twist/],
    ['pullup', /pull-?up|chin-?up|chins|räckhäv/],
    ['dip', /\bdips?\b/],
    ['rope', /rope|hopprep/],
    ['jack', /jumping jack|hampelmann|sprattel/],
    ['run', /running|löpning|jogg|\brun\b/],
    ['bike', /bike|cykel/],
  ];

  // Redskap efter namnet. Annars rörelsens standard (kettlebell om inget annat sagts).
  function gearFor(name, key) {
    if (/kettlebell|\bkb\b|goblet|swing|turkish|halo|windmill|renegade|thruster|bent over|single-arm|clean and press|high pull|farmer/.test(name)) return 'kb';
    if (/dumbbell|hantel|hammer|lateral|triceps|bulgarian/.test(name)) return 'db';
    if (/barbell|skivstång|bench|deadlift|romanian|back squat|front squat|overhead press|power clean|militär|hip thrust/.test(name)) return 'bar';
    return DEFS[key].gear || 'kb';
  }

  function match(name) {
    const n = String(name || '').toLowerCase();
    const hit = MATCHERS.find(([, re]) => re.test(n));
    return hit ? `${hit[0]}:${gearFor(n, hit[0])}` : null;
  }

  /* ---------- Geometri ---------- */

  const lerp = (a, b, k) => a + (b - a) * k;
  const lerp2 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
  const rad = (d) => (d * Math.PI) / 180;

  // Två-leds-IK: rot A, mål C, längder l1/l2, s = böjriktning. Ger mellanled och ändpunkt.
  // Anatomi (sidovy, figuren tittar åt höger i sin egen ram):
  //  knä:      underbenet vrids mot lårets baksida      → kryss(lår, underben) > 0
  //  armbåge:  underarmen vrids mot armens framsida     → kryss(överarm, underarm) < 0
  // 'leg' / 'arm' väljer böjriktning efter det, ett tal tvingar en riktning (framifrån).
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  function ikAnat(A, C, l1, l2, joint) {
    if (typeof joint === 'number') return ik(A, C, l1, l2, joint);
    const want = joint === 'leg' ? 1 : -1;
    for (const s of [1, -1]) {
      const r = ik(A, C, l1, l2, s);
      const c = cross([r.mid[0] - A[0], r.mid[1] - A[1]], [r.end[0] - r.mid[0], r.end[1] - r.mid[1]]);
      if (Math.sign(c) === want || Math.abs(c) < 1e-6) return r;
    }
    return ik(A, C, l1, l2, 1);
  }

  function ik(A, C, l1, l2, s) {
    // s = 0: framifrån med knät mot betraktaren – rak, förkortad linje
    if (s === 0) return { mid: [(A[0] + C[0]) / 2, (A[1] + C[1]) / 2], end: C };
    const dx = C[0] - A[0];
    const dy = C[1] - A[1];
    const base = Math.atan2(dy, dx);
    let d = Math.hypot(dx, dy);
    if (d >= l1 + l2 - 0.01) {
      const ux = Math.cos(base), uy = Math.sin(base);
      return { mid: [A[0] + ux * l1, A[1] + uy * l1], end: [A[0] + ux * (l1 + l2), A[1] + uy * (l1 + l2)] };
    }
    d = Math.max(d, Math.abs(l1 - l2) + 0.01);
    const a = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
    return { mid: [A[0] + l1 * Math.cos(base + s * a), A[1] + l1 * Math.sin(base + s * a)], end: C };
  }

  function armAt(N, A, B, k, key, ad) {
    if (A[key]) {
      const ua = rad(lerp(A[key][0], B[key][0], k));
      const fa = rad(lerp(A[key][1], B[key][1], k));
      const E = [N[0] + Math.sin(ua) * L.upper, N[1] + Math.cos(ua) * L.upper];
      return { mid: E, end: [E[0] + Math.sin(fa) * L.fore, E[1] + Math.cos(fa) * L.fore] };
    }
    const wkey = key === 'arm' ? 'wr' : 'wr2';
    if (!A[wkey]) return null;
    const wr = lerp2(A[wkey], B[wkey], k);
    return ikAnat(N, [N[0] + wr[0], N[1] + wr[1]], L.upper, L.fore, ad);
  }

  function solve(def, k) {
    const { A, B } = def;
    const P = lerp2(A.P, B.P, k);
    const t = rad(lerp(A.t, B.t, k));
    const dir = [Math.sin(t), -Math.cos(t)];
    const N = [P[0] + dir[0] * L.torso, P[1] + dir[1] * L.torso];
    const H = [N[0] + dir[0] * L.neck, N[1] + dir[1] * L.neck];
    const side = !def.front; // sidovy: anatomiska regler, framifrån: angivna riktningar
    const leg = ikAnat(P, lerp2(A.F, B.F, k), L.thigh, L.shin, side ? 'leg' : def.kd);
    const leg2 = A.F2 ? ikAnat(P, lerp2(A.F2, B.F2, k), L.thigh, L.shin, side ? 'leg' : (def.kd2 ?? def.kd)) : null;
    const arm = armAt(N, A, B, k, 'arm', side && !def.offPlane ? 'arm' : (def.ad ?? 1));
    const arm2 = armAt(N, A, B, k, 'arm2', side ? 'arm' : (def.ad2 ?? def.ad ?? 1));
    const W = arm.end;
    const bellAt = (a) => {
      if (def.kb === 'down') return [a.end[0], a.end[1] + L.bell + 3];
      const ex = a.end[0] - a.mid[0], ey = a.end[1] - a.mid[1];
      const len = Math.hypot(ex, ey) || 1;
      return [a.end[0] + (ex / len) * (L.bell + 3), a.end[1] + (ey / len) * (L.bell + 3)];
    };
    const C = bellAt(arm);
    const C2 = arm2 ? bellAt(arm2) : null;
    return { P, F: leg.end, K: leg.mid, N, H, E: arm.mid, W, C, leg2, arm2, C2, k };
  }

  /* ---------- Rendering ---------- */

  let svg = null;
  let parts = null;
  let current = null;
  let raf = 0;
  let t0 = 0;

  const mk = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };

  // Samma motor ritar i passvyn och i förhandsvisningen – byter bara mål-SVG.
  // Ritas med ett fåtal banor i stället för ~20 separata linjer: varje bildruta
  // skriver då bara om en handfull attribut (billigt på telefonen).
  const f1 = (v) => v.toFixed(1);
  const seg = (a, b) => `M${f1(a[0])},${f1(a[1])}L${f1(b[0])},${f1(b[1])}`;
  const seg3 = (a, b, c) => `M${f1(a[0])},${f1(a[1])}L${f1(b[0])},${f1(b[1])}L${f1(c[0])},${f1(c[1])}`;
  const dot = (c, r) => `M${f1(c[0] - r)},${f1(c[1])}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  const setD = (n, d) => { if (n._d !== d) { n._d = d; n.setAttribute('d', d); } };

  function mount(svgEl) {
    if (svg === svgEl && parts) return;
    stop();
    svg = svgEl;
    svg.setAttribute('viewBox', '0 -45 210 235');
    svg.replaceChildren();
    parts = {
      ground: mk('line', { x1: 10, y1: 186, x2: 200, y2: 186, class: 'fig-ground' }),
      props: mk('g', { class: 'fig-props' }),
      rope: mk('path', { class: 'fig-rope' }),
      back: mk('path', { class: 'fig-limb back' }),   // andra benet/armen
      body: mk('path', { class: 'fig-limb' }),        // ben, tå och bål
      head: mk('circle', { r: L.head, class: 'fig-head' }),
      handle: mk('path', { class: 'fig-kb-handle' }), // kettlebellhandtag
      plate: mk('path', { class: 'fig-plate' }),      // skivstång från änden
      fill: mk('path', { class: 'fig-kb' }),          // klot, hantlar, nav
      arm: mk('path', { class: 'fig-limb' }),         // armen sist: handen håller redskapet
    };
    svg.append(parts.ground, parts.props, parts.rope, parts.back, parts.body, parts.head,
      parts.handle, parts.plate, parts.fill, parts.arm);
  }

  // Framifrån är andra armen/benet lika tydliga som de första
  function setDepth(def) {
    parts.back.setAttribute('class', def.front ? 'fig-limb' : 'fig-limb back');
  }

  function setProps(def) {
    parts.props.replaceChildren(...(def.props || []).map(([x1, y1, x2, y2]) => mk('line', { x1, y1, x2, y2, class: 'fig-prop' })));
  }

  function draw(def, gear, k) {
    const j = solve(def, k);
    const toe = def.toe !== false ? seg(j.F, [j.F[0] + 10, j.F[1] + 1]) : '';
    setD(parts.body, seg3(j.P, j.K, j.F) + toe + seg(j.P, j.N));
    setD(parts.arm, seg3(j.N, j.E, j.W));
    setD(parts.back, (j.leg2 ? seg3(j.P, j.leg2.mid, j.leg2.end) : '') + (j.arm2 ? seg3(j.N, j.arm2.mid, j.arm2.end) : ''));
    const hx = f1(j.H[0]), hy = f1(j.H[1]);
    if (parts.head._x !== hx) { parts.head._x = hx; parts.head.setAttribute('cx', hx); }
    if (parts.head._y !== hy) { parts.head._y = hy; parts.head.setAttribute('cy', hy); }
    // redskap – även i andra handen när rörelsen har två (t.ex. hantlar framifrån)
    const two = def.both && j.arm2;
    let handle = '', fill = '', plate = '';
    if (gear === 'kb') {
      handle = seg(j.W, j.C) + (two ? seg(j.arm2.end, j.C2) : '');
      fill = dot(j.C, L.bell) + (two ? dot(j.C2, L.bell) : '');
    } else if (gear === 'db') {
      fill = dot(j.W, L.db) + (two ? dot(j.arm2.end, L.db) : '');
    } else if (gear === 'bar') {
      plate = dot(j.W, L.plate);
      fill = dot(j.W, 3);
    }
    setD(parts.handle, handle);
    setD(parts.fill, fill);
    setD(parts.plate, plate);
    // hopprepet: från hand till hand, under fötterna när figuren är i luften
    if (def.rope && j.arm2) {
      const cy = lerp(-80, 206, j.k), a = j.W, b = j.arm2.end;
      setD(parts.rope, `M${f1(a[0])},${f1(a[1])}Q${f1((a[0] + b[0]) / 2)},${f1(cy)} ${f1(b[0])},${f1(b[1])}`);
    } else setD(parts.rope, '');
  }

  let currentDef = null;
  let currentGear = 'kb';

  // Figuren ritas högst 30 gånger per sekund. Rörelserna är långsamma (1–4 s per rep),
  // så det ser lika mjukt ut – men halverar jobbet (en fjärdedel på 120 Hz-skärmar).
  const FRAME_MS = 1000 / 30 - 2;
  let lastDraw = 0;

  // Sekvens: hitta aktuellt delsteg och glid mjukt mellan dess två lägen.
  function drawSeq(def, gear, t) {
    let i = 0;
    while (i < def.segs.length - 1 && t >= def.segs[i].dur) { t -= def.segs[i].dur; i++; }
    const seg = def.segs[i];
    draw(seg, gear, (1 - Math.cos(Math.min(1, t / seg.dur) * Math.PI)) / 2);
  }

  function frame(ts) {
    if (!currentDef) return;
    raf = requestAnimationFrame(frame);
    if (ts - lastDraw < FRAME_MS) return;
    lastDraw = ts;
    if (currentDef.segs) { drawSeq(currentDef, currentGear, (ts - t0) % currentDef.period); return; }
    const phase = ((ts - t0) % currentDef.period) / currentDef.period;
    const k = (1 - Math.cos(phase * 2 * Math.PI)) / 2; // mjuk in/ut, A→B→A
    draw(currentDef, currentGear, k);
  }

  // id = "rörelse:redskap" från match()
  function play(id) {
    if (!svg) return false;
    const [key, gear] = String(id || '').split(':');
    if (!key || !DEFS[key]) { stop(); svg.setAttribute('hidden', ''); return false; }
    svg.removeAttribute('hidden');
    if (id === current) return true;
    cancelAnimationFrame(raf);
    current = id;
    currentDef = DEFS[key];
    currentGear = gear || currentDef.gear || 'kb';
    setProps(currentDef);
    setDepth(currentDef);
    t0 = performance.now();
    draw(currentDef, currentGear, 0);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) raf = requestAnimationFrame(frame);
    return true;
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    current = null;
    currentDef = null;
  }

  // För förhandsvisning/test: rita en viss fas utan animation
  function pose(id, k) {
    const [key, gear] = String(id || '').split(':');
    if (!svg || !DEFS[key]) return false;
    stop();
    svg.removeAttribute('hidden');
    currentDef = DEFS[key];
    setProps(currentDef);
    setDepth(currentDef);
    const g = gear || currentDef.gear || 'kb';
    if (currentDef.segs) drawSeq(currentDef, g, k * currentDef.period * 0.999);
    else draw(currentDef, g, k);
    currentDef = null;
    return true;
  }

  // Kontroll: armbågar angivna med vinklar som böjs åt fel håll (för test)
  function audit() {
    const bad = [];
    for (const [key, def] of Object.entries(DEFS)) {
      if (def.front || def.offPlane) continue;
      for (const k of [0, 0.25, 0.5, 0.75, 1]) {
        const j = solve(def, k);
        for (const [nm, a] of [['arm', { mid: j.E, end: j.W }], ['arm2', j.arm2]]) {
          if (!a || (!def.A[nm] && nm === 'arm2')) continue;
          if (!def.A[nm]) continue; // wr-armar styrs av ikAnat
          const u = [a.mid[0] - j.N[0], a.mid[1] - j.N[1]], f = [a.end[0] - a.mid[0], a.end[1] - a.mid[1]];
          const ang = Math.atan2(cross(u, f), u[0] * f[0] + u[1] * f[1]) * 180 / Math.PI;
          if (ang > 8) bad.push(`${key} ${nm} k=${k}: armbåge översträckt ${ang.toFixed(0)}°`);
        }
      }
    }
    return bad;
  }

  return { match, mount, play, stop, pose, audit, keys: () => Object.keys(DEFS) };
})();
