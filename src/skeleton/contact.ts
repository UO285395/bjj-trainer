import { HEAD_R, MAT_Y, headCenter, lowestDrawn } from './avatar';
import { type Point, type Pose, currentBend, solve, solveTwoBone, translate } from './model';

// Contactos entre cuerpos y con el tatami. Con el avatar de cabeza grande y
// tronco ancho, dos cuerpos que en 3D están uno junto al otro se dibujan uno
// dentro del otro si sus esqueletos están demasiado cerca. Aquí cada figura se
// reduce a dos cápsulas (tronco y cabeza) y se separan las que se atraviesan,
// dejando solo el roce de un contacto real. Brazos y piernas sí pueden pasar
// por delante o por detrás del otro: es la profundidad del dibujo.

/** Línea del tatami (y) en el visor. */
export const GROUND_Y = MAT_Y;
/** Lo que se puede hundir en el tatami sin que se note (grosor de la línea). */
const GROUND_SINK = 1;

type Capsule = { a: Point; b: Point; r: number; kind: 'torso' | 'head' };

function capsules(pose: Pose): Capsule[] {
  const j = solve(pose);
  const ux = j.neck.x - j.pelvis.x;
  const uy = j.neck.y - j.pelvis.y;
  const l = Math.hypot(ux, uy) || 1;
  const up = { x: ux / l, y: uy / l };
  const head = headCenter(j);
  return [
    {
      a: { x: j.pelvis.x - up.x * 4, y: j.pelvis.y - up.y * 4 },
      b: { x: j.neck.x - up.x * 8, y: j.neck.y - up.y * 8 },
      r: 14,
      kind: 'torso',
    },
    { a: head, b: head, r: HEAD_R, kind: 'head' },
  ];
}

/** Lo que pueden pisarse dos piezas: el roce de un contacto, sin atravesarse. */
const ALLOWED: Record<string, number> = {
  'torso-torso': 2,
  // La cabeza se dibuja encima de los troncos: puede taparlos sin confundir,
  // solo se evita que quede metida de lleno en el otro cuerpo.
  'torso-head': 16,
  'head-torso': 16,
  'head-head': -14,
};

/** Puntos más cercanos entre dos segmentos. */
function closest(p1: Point, q1: Point, p2: Point, q2: Point): [Point, Point] {
  const d1 = { x: q1.x - p1.x, y: q1.y - p1.y };
  const d2 = { x: q2.x - p2.x, y: q2.y - p2.y };
  const r = { x: p1.x - p2.x, y: p1.y - p2.y };
  const a = d1.x * d1.x + d1.y * d1.y;
  const e = d2.x * d2.x + d2.y * d2.y;
  const f = d2.x * r.x + d2.y * r.y;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  let s: number;
  let t: number;
  if (a < 1e-6 && e < 1e-6) {
    s = 0;
    t = 0;
  } else if (a < 1e-6) {
    s = 0;
    t = clamp(f / e);
  } else {
    const c = d1.x * r.x + d1.y * r.y;
    if (e < 1e-6) {
      t = 0;
      s = clamp(-c / a);
    } else {
      const b = d1.x * d2.x + d1.y * d2.y;
      const den = a * e - b * b;
      s = den > 1e-6 ? clamp((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a);
      }
    }
  }
  return [
    { x: p1.x + d1.x * s, y: p1.y + d1.y * s },
    { x: p2.x + d2.x * t, y: p2.y + d2.y * t },
  ];
}

/** Empuje que necesita el luchador 0 para dejar de atravesar al 1 (0 si no se atraviesan). */
export function penetration(p0: Pose, p1: Pose): { x: number; y: number; depth: number } {
  const A = capsules(p0);
  const B = capsules(p1);
  let worst = { x: 0, y: 0, depth: 0 };
  for (const ca of A) {
    for (const cb of B) {
      const [pa, pb] = closest(ca.a, ca.b, cb.a, cb.b);
      let nx = pa.x - pb.x;
      let ny = pa.y - pb.y;
      const d = Math.hypot(nx, ny);
      const depth = ca.r + cb.r - ALLOWED[`${ca.kind}-${cb.kind}`]! - d;
      if (depth <= worst.depth) continue;
      if (d < 1e-3) {
        // Ejes cruzados: se separan por el centro de cada pieza.
        const ma = { x: (ca.a.x + ca.b.x) / 2, y: (ca.a.y + ca.b.y) / 2 };
        const mb = { x: (cb.a.x + cb.b.x) / 2, y: (cb.a.y + cb.b.y) / 2 };
        nx = ma.x - mb.x;
        ny = ma.y - mb.y || -1;
      }
      const n = Math.hypot(nx, ny) || 1;
      worst = { x: nx / n, y: ny / n, depth };
    }
  }
  return worst;
}

/**
 * Cuánto se meten una en otra dos figuras, con un criterio más estricto que el
 * de separar (cabeza contra tronco o muslos del otro): sirve para que una
 * figura no se incline hasta meter la cabeza en el cuerpo del otro al buscar
 * un agarre.
 */
export function overlapCost(p0: Pose, p1: Pose): number {
  const thighs = (p: Pose): Capsule[] => {
    const j = solve(p);
    return (['L', 'R'] as const).map((s) => ({ a: j[`hip${s}`], b: j[`knee${s}`], r: 9, kind: 'torso' as const }));
  };
  let total = 0;
  for (const [a, b] of [
    [p0, p1],
    [p1, p0],
  ] as const) {
    const head = capsules(a)[1]!;
    for (const c of [capsules(b)[0]!, ...thighs(b)]) {
      const [pa, pb] = closest(head.a, head.b, c.a, c.b);
      total += Math.max(0, head.r + c.r - 4 - Math.hypot(pa.x - pb.x, pa.y - pb.y));
    }
  }
  return total + penetration(p0, p1).depth;
}

/** Cuánto se hunde la figura en el tatami (0 si no se hunde). */
export function sink(pose: Pose): number {
  return Math.max(0, lowestDrawn(pose) - GROUND_Y - GROUND_SINK);
}

const LEGS = [
  ['thighL', 'shinL', 'footL'],
  ['thighR', 'shinR', 'footR'],
] as const;

const ARMS = [
  ['upperArmL', 'forearmL', 'handL'],
  ['upperArmR', 'forearmR', 'handR'],
] as const;

/**
 * Apoya la figura en el tatami: si algo se hunde, primero sube los pies
 * doblando las rodillas y, si no basta, sube la figura entera.
 */
export function grounded(pose: Pose): Pose {
  let out = pose;
  const excess = sink(out);
  if (excess <= 0) return out;
  const j = solve(out);
  for (const [upper, lower, end] of LEGS) {
    // Solo los pies que están abajo del todo (los que pisan).
    if (j[end].y < j.pelvis.y) continue;
    out = solveTwoBone(out, upper, lower, { x: j[end].x, y: j[end].y - excess }, currentBend(out, upper, lower));
  }
  // Manos apoyadas que atraviesan el tatami: se suben doblando el codo.
  for (const [upper, lower, end] of ARMS) {
    const h = solve(out)[end];
    const over = h.y + 11 - GROUND_Y - GROUND_SINK;
    if (over > 0) out = solveTwoBone(out, upper, lower, { x: h.x, y: h.y - over }, currentBend(out, upper, lower));
  }
  const left = sink(out);
  return left > 0 ? translate(out, 0, -left) : out;
}

/** Sube la figura entera lo que se hunda, sin doblar nada. */
function lift(pose: Pose): Pose {
  const excess = sink(pose);
  return excess > 0 ? translate(pose, 0, -excess) : pose;
}

/** Pies apoyados en el tatami: se mantienen en su sitio si el cuerpo se mueve. */
function center(p: Pose): Point {
  const j = solve(p);
  return { x: (j.pelvis.x + j.neck.x) / 2, y: (j.pelvis.y + j.neck.y) / 2 };
}

function plantedFeet(pose: Pose) {
  const j = solve(pose);
  return LEGS.filter(([, , end]) => j[end].y > GROUND_Y - 14 && j[end].y > j.pelvis.y).map(
    ([upper, lower, end]) => ({ upper, lower, at: j[end] }),
  );
}

/**
 * Separa dos figuras que se atraviesan y las apoya en el tatami. Cada una se
 * mueve la mitad del empuje; la que está en el suelo no puede bajar, así que la
 * de arriba sube. Los pies que pisaban el tatami se quedan donde estaban
 * (doblando la rodilla) si llegan. Devuelve si ha cambiado algo.
 */
export function separateBodies(poses: Pose[], keepFeet = true): boolean {
  if (poses.length < 2) {
    if (poses[0]) {
      const g = grounded(poses[0]);
      const changed = g !== poses[0];
      poses[0] = g;
      return changed;
    }
    return false;
  }
  const feet = poses.map(plantedFeet);
  const before = poses.map((p) => ({ x: p.x, y: p.y }));
  let changed = false;
  for (let k = 0; k < 4; k++) {
    for (const i of [0, 1]) {
      const g = grounded(poses[i]!);
      if (g !== poses[i]) changed = true;
      poses[i] = g;
    }
    if (penetration(poses[0]!, poses[1]!).depth < 0.5) break;
    changed = true;
    // Se prueba a separarlos en varias direcciones fijas (la línea que une los
    // troncos, en horizontal y en ángulos intermedios) y se queda la que menos
    // los mueve, sin levantar del suelo a quien estaba apoyado ni sacar a nadie
    // del encuadre. Una dirección fija evita que oscilen si los troncos se cruzan.
    const [a, b] = poses.map(center) as [Point, Point];
    const base = Math.atan2(a.y - b.y, a.x - b.x);
    const side = a.x <= b.x ? Math.PI : 0;
    const dirs = [base, base - 0.5, base + 0.5, side, side + (side ? 0.5 : -0.5)];
    const [p0, p1] = [poses[0]!, poses[1]!];
    const low = [p0, p1].map(lowestDrawn);
    let best: { cost: number; pair: [Pose, Pose] } | null = null;
    for (const ang of dirs) {
      const nx = Math.cos(ang);
      const ny = Math.sin(ang);
      const apart = (d: number): [Pose, Pose] => [
        lift(translate(p0, (nx * d) / 2, (ny * d) / 2)),
        lift(translate(p1, (-nx * d) / 2, (-ny * d) / 2)),
      ];
      let lo = 0;
      let hi = 8;
      while (hi < 160 && penetration(...apart(hi)).depth >= 0.5) hi *= 2;
      if (penetration(...apart(hi)).depth >= 0.5) continue;
      for (let it = 0; it < 12; it++) {
        const mid = (lo + hi) / 2;
        if (penetration(...apart(mid)).depth >= 0.5) lo = mid;
        else hi = mid;
      }
      const pair = apart(hi);
      let cost = 0;
      pair.forEach((p, i) => {
        const o = [p0, p1][i]!;
        cost += Math.hypot(p.x - o.x, p.y - o.y);
        // Quien tocaba el suelo y queda en el aire: muy caro.
        const lift = low[i]! - lowestDrawn(p);
        if (low[i]! > GROUND_Y - 4 && lift > 2) cost += lift * 3;
        const top = Math.min(...Object.values(solve(p)).map((q) => q.y)) - HEAD_R * 1.3;
        if (top < 2) cost += (2 - top) * 4;
      });
      if (!best || cost < best.cost) best = { cost, pair };
    }
    if (!best) break;
    [poses[0], poses[1]] = best.pair;
  }
  if (!changed) return false;
  if (keepFeet) {
    poses.forEach((p, i) => {
      const moved = Math.hypot(p.x - before[i]!.x, p.y - before[i]!.y);
      if (moved < 0.5) return;
      let out = p;
      for (const f of feet[i]!) out = solveTwoBone(out, f.upper, f.lower, f.at, currentBend(out, f.upper, f.lower));
      poses[i] = grounded(out);
    });
  }
  return true;
}

/**
 * Sombra de la figura en el tatami: bajo las partes que están cerca del suelo,
 * más ancha cuanto más ocupan y más tenue cuanto más alto está el cuerpo.
 */
export function groundShadow(pose: Pose): { cx: number; rx: number; opacity: number } {
  const pts = Object.values(solve(pose));
  const low = lowestDrawn(pose);
  const near = pts.filter((p) => p.y > low - 40);
  const xs = (near.length ? near : pts).map((p) => p.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const height = Math.max(0, GROUND_Y - low);
  return {
    cx: (minX + maxX) / 2,
    rx: Math.max(22, (maxX - minX) / 2 + 12),
    opacity: 0.4 * Math.max(0.15, 1 - height / 70),
  };
}

/** Ancho del visor. */
const VIEW_W = 320;
const MARGIN = 4;

/** Extremos horizontales de la figura tal como se dibuja (aprox.: piezas alrededor de las articulaciones). */
function spanX(pose: Pose): [number, number] {
  const j = solve(pose);
  const c = headCenter(j);
  let min = c.x - HEAD_R * 1.22;
  let max = c.x + HEAD_R * 1.22;
  for (const p of Object.values(j)) {
    min = Math.min(min, p.x - 15);
    max = Math.max(max, p.x + 15);
  }
  return [min, max];
}

/**
 * Si el dibujo se sale del visor por un lado, mueve a los dos luchadores a la
 * vez (sin cambiar cómo se tocan) hasta que quepa.
 */
export function fitView(poses: Pose[]): Pose[] {
  const spans = poses.map(spanX);
  const min = Math.min(...spans.map((s) => s[0]));
  const max = Math.max(...spans.map((s) => s[1]));
  let dx = 0;
  if (min < MARGIN) dx = MARGIN - min;
  else if (max > VIEW_W - MARGIN) dx = VIEW_W - MARGIN - max;
  if (max - min > VIEW_W - 2 * MARGIN) dx = (VIEW_W - (min + max)) / 2;
  return dx ? poses.map((p) => translate(p, dx, 0)) : poses;
}

/**
 * Para la animación: cuánto hay que apartar a cada luchador (a lo largo de la
 * línea que une los troncos) para que no se atraviesen. Solo sube a quien se
 * hunde, sin doblar rodillas. Devuelve el desplazamiento de cada uno.
 */
export function separationOffsets(poses: Pose[]): Point[] {
  const out = poses.map(() => ({ x: 0, y: 0 }));
  if (poses.length < 2) return out;
  let [p0, p1] = [lift(poses[0]!), lift(poses[1]!)];
  for (let k = 0; k < 3; k++) {
    if (penetration(p0, p1).depth < 0.5) break;
    const [a, b] = [center(p0), center(p1)];
    const n = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const nx = (a.x - b.x) / n;
    const ny = (a.y - b.y) / n;
    const [q0, q1] = [p0, p1];
    const apart = (d: number): [Pose, Pose] => [
      lift(translate(q0, (nx * d) / 2, (ny * d) / 2)),
      lift(translate(q1, (-nx * d) / 2, (-ny * d) / 2)),
    ];
    let lo = 0;
    let hi = 8;
    while (hi < 160 && penetration(...apart(hi)).depth >= 0.5) hi *= 2;
    for (let it = 0; it < 10; it++) {
      const mid = (lo + hi) / 2;
      if (penetration(...apart(mid)).depth >= 0.5) lo = mid;
      else hi = mid;
    }
    [p0, p1] = apart(hi);
  }
  return [
    { x: p0.x - poses[0]!.x, y: p0.y - poses[0]!.y },
    { x: p1.x - poses[1]!.x, y: p1.y - poses[1]!.y },
  ];
}

export { lift as liftToGround };
