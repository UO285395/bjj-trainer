// Esqueleto 2D de 15 articulaciones. Las poses se guardan como la posición de la
// pelvis más un ángulo absoluto (grados, 0 = derecha, sentido horario en
// pantalla) por hueso; la longitud de los huesos es fija.

export const JOINTS = [
  'pelvis',
  'neck',
  'head',
  'shoulderL',
  'shoulderR',
  'elbowL',
  'elbowR',
  'handL',
  'handR',
  'hipL',
  'hipR',
  'kneeL',
  'kneeR',
  'footL',
  'footR',
] as const;
export type Joint = (typeof JOINTS)[number];

export type Bone =
  | 'spine'
  | 'neck'
  | 'shoulderL'
  | 'shoulderR'
  | 'upperArmL'
  | 'upperArmR'
  | 'forearmL'
  | 'forearmR'
  | 'hipL'
  | 'hipR'
  | 'thighL'
  | 'thighR'
  | 'shinL'
  | 'shinR';

type BoneDef = { from: Joint; to: Joint; length: number };

// Orden topológico: cada hueso aparece después del que mueve su articulación de origen.
export const BONES: Record<Bone, BoneDef> = {
  spine: { from: 'pelvis', to: 'neck', length: 58 },
  neck: { from: 'neck', to: 'head', length: 17 },
  shoulderL: { from: 'neck', to: 'shoulderL', length: 9 },
  shoulderR: { from: 'neck', to: 'shoulderR', length: 9 },
  upperArmL: { from: 'shoulderL', to: 'elbowL', length: 31 },
  upperArmR: { from: 'shoulderR', to: 'elbowR', length: 31 },
  forearmL: { from: 'elbowL', to: 'handL', length: 29 },
  forearmR: { from: 'elbowR', to: 'handR', length: 29 },
  hipL: { from: 'pelvis', to: 'hipL', length: 7 },
  hipR: { from: 'pelvis', to: 'hipR', length: 7 },
  thighL: { from: 'hipL', to: 'kneeL', length: 41 },
  thighR: { from: 'hipR', to: 'kneeR', length: 41 },
  shinL: { from: 'kneeL', to: 'footL', length: 40 },
  shinR: { from: 'kneeR', to: 'footR', length: 40 },
};
export const BONE_ORDER = Object.keys(BONES) as Bone[];

/** Hueso que termina en cada articulación (la pelvis es la raíz). */
export const BONE_ENDING_AT: Partial<Record<Joint, Bone>> = Object.fromEntries(
  BONE_ORDER.map((b) => [BONES[b].to, b]),
);

export type Side = 'L' | 'R';

export type Pose = {
  x: number;
  y: number;
  angles: Record<Bone, number>;
  /** Lado que queda más lejos del espectador: se dibuja detrás y en un tono apagado. */
  far: Side;
  /** Ajustes de capa por extremidad (mayor = más delante). */
  layers?: Partial<Record<Limb, number>>;
};

export type Limb = 'armL' | 'armR' | 'legL' | 'legR' | 'torso';

export type Point = { x: number; y: number };
export type JointPositions = Record<Joint, Point>;

const rad = (deg: number) => (deg * Math.PI) / 180;

export function solve(pose: Pose): JointPositions {
  const out = { pelvis: { x: pose.x, y: pose.y } } as JointPositions;
  for (const b of BONE_ORDER) {
    const { from, to, length } = BONES[b];
    const a = rad(pose.angles[b]);
    out[to] = { x: out[from].x + Math.cos(a) * length, y: out[from].y + Math.sin(a) * length };
  }
  return out;
}

/** Huesos que cuelgan (directa o indirectamente) de un hueso, incluido él. */
export function descendants(bone: Bone): Bone[] {
  const result: Bone[] = [bone];
  for (const b of BONE_ORDER) {
    if (result.some((r) => BONES[r].to === BONES[b].from) && !result.includes(b)) result.push(b);
  }
  return result;
}

/** Rota un hueso y arrastra a sus descendientes (cinemática directa). */
export function rotateBone(pose: Pose, bone: Bone, delta: number): Pose {
  const angles = { ...pose.angles };
  for (const b of descendants(bone)) angles[b] = normalize(angles[b] + delta);
  return { ...pose, angles };
}

export function translate(pose: Pose, dx: number, dy: number): Pose {
  return { ...pose, x: pose.x + dx, y: pose.y + dy };
}

/** Rota la figura entera alrededor de la pelvis. */
export function rotatePose(pose: Pose, delta: number): Pose {
  const angles = { ...pose.angles };
  for (const b of BONE_ORDER) angles[b] = normalize(angles[b] + delta);
  return { ...pose, angles };
}

/** Espejo horizontal respecto a la línea vertical x = axis. */
export function mirrorPose(pose: Pose, axis: number): Pose {
  // Además de reflejar, se intercambian los lados: así la figura queda girada
  // (mira al otro lado) y el lado lejano sigue siendo el que se dibuja detrás.
  const swap = <T extends string>(k: T) => k.replace(/L$/, '#').replace(/R$/, 'L').replace(/#$/, 'R') as T;
  const angles = { ...pose.angles };
  for (const b of BONE_ORDER) angles[swap(b)] = normalize(180 - pose.angles[b]);
  const layers = pose.layers
    ? (Object.fromEntries(Object.entries(pose.layers).map(([k, v]) => [swap(k), v])) as Pose['layers'])
    : undefined;
  return { ...pose, x: 2 * axis - pose.x, angles, far: pose.far === 'L' ? 'R' : 'L', layers };
}

export function normalize(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}

export const angleBetween = (a: Point, b: Point) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

/**
 * Coloca la punta de una cadena de dos huesos en `target` (IK analítica).
 * `bend` elige hacia qué lado se dobla la articulación intermedia.
 */
export function solveTwoBone(pose: Pose, upper: Bone, lower: Bone, target: Point, bend: 1 | -1): Pose {
  const joints = solve(pose);
  const root = joints[BONES[upper].from];
  const l1 = BONES[upper].length;
  const l2 = BONES[lower].length;
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const d = Math.min(Math.max(Math.hypot(dx, dy), Math.abs(l1 - l2) + 0.01), l1 + l2 - 0.01);
  const base = Math.atan2(dy, dx);
  const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const a1 = base - bend * Math.acos(Math.min(1, Math.max(-1, cosA)));
  const mid = { x: root.x + Math.cos(a1) * l1, y: root.y + Math.sin(a1) * l1 };
  const a2 = Math.atan2(target.y - mid.y, target.x - mid.x);
  const angles = { ...pose.angles };
  angles[upper] = normalize((a1 * 180) / Math.PI);
  angles[lower] = normalize((a2 * 180) / Math.PI);
  return { ...pose, angles };
}

/** Sentido actual de flexión de una cadena (para conservarlo al arrastrar). */
export function currentBend(pose: Pose, upper: Bone, lower: Bone): 1 | -1 {
  const diff = normalize(pose.angles[lower] - pose.angles[upper]);
  return diff >= 0 ? 1 : -1;
}

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const angles = { ...a.angles };
  for (const bone of BONE_ORDER) {
    angles[bone] = normalize(a.angles[bone] + normalize(b.angles[bone] - a.angles[bone]) * t);
  }
  return { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angles };
}

/** Límites articulares (grados). Cadera: + flexión (muslo hacia el pecho), − extensión. */
export const JOINT_LIMITS = {
  hip: [-40, 140] as const,
  /** Rodilla: + flexión hacia atrás; un poco negativo es la pierna casi recta. */
  knee: [-6, 160] as const,
  /** Cuello respecto a la columna: + hacia el pecho. */
  neck: [-45, 60] as const,
};

const deg = (r: number) => (r * 180) / Math.PI;

/** Ángulos anatómicos de cadera y rodilla de una pierna, y del cuello. */
export function jointAngles(pose: Pose): { hipL: number; hipR: number; kneeL: number; kneeR: number; neck: number } {
  const j = solve(pose);
  const s = pose.far === 'L' ? 1 : -1;
  const ul = Math.hypot(j.neck.x - j.pelvis.x, j.neck.y - j.pelvis.y) || 1;
  const up = { x: (j.neck.x - j.pelvis.x) / ul, y: (j.neck.y - j.pelvis.y) / ul };
  const front = { x: -up.y * s, y: up.x * s };
  const signed = (v: Point, base: Point, toward: Point) =>
    deg(Math.atan2(v.x * toward.x + v.y * toward.y, v.x * base.x + v.y * base.y));
  const down = { x: -up.x, y: -up.y };
  const leg = (side: Side) => {
    const hip = j[`hip${side}`];
    const knee = j[`knee${side}`];
    const foot = j[`foot${side}`];
    const t = { x: knee.x - hip.x, y: knee.y - hip.y };
    const tl = Math.hypot(t.x, t.y) || 1;
    const td = { x: t.x / tl, y: t.y / tl };
    const back = { x: -td.y * s, y: td.x * s };
    return {
      hip: signed(t, down, front),
      knee: signed({ x: foot.x - knee.x, y: foot.y - knee.y }, td, back),
    };
  };
  const L = leg('L');
  const R = leg('R');
  return {
    hipL: L.hip,
    hipR: R.hip,
    kneeL: L.knee,
    kneeR: R.knee,
    neck: signed({ x: j.head.x - j.neck.x, y: j.head.y - j.neck.y }, up, front),
  };
}

const excess = (v: number, [lo, hi]: readonly [number, number]) => (v < lo ? lo - v : v > hi ? v - hi : 0);

/**
 * Piernas y cuello dentro de lo que permite el cuerpo. Para cada pierna se
 * prueban las dos formas de doblar la rodilla con el pie en el mismo sitio y se
 * queda la que respeta mejor cadera y rodilla. Si ninguna vale y el pie no está
 * sujeto a un agarre (`locked`), el muslo se gira hasta el límite de la cadera y
 * la rodilla hasta el suyo (el pie se mueve). El cuello se limita a su rango.
 */
export function naturalKnees(pose: Pose, locked: readonly ('footL' | 'footR')[] = []): Pose {
  let out = pose;
  for (const side of ['L', 'R'] as const) {
    const upper: Bone = `thigh${side}`;
    const lower: Bone = `shin${side}`;
    const cost = (p: Pose) => {
      const a = jointAngles(p);
      return excess(a[`hip${side}`], JOINT_LIMITS.hip) * 2 + excess(a[`knee${side}`], JOINT_LIMITS.knee);
    };
    const end = solve(out)[`foot${side}`];
    const footMove = (p: Pose) => {
      const f = solve(p)[`foot${side}`];
      return Math.hypot(f.x - end.x, f.y - end.y);
    };
    const withAngles = (thigh: number, shin: number): Pose => ({
      ...out,
      angles: { ...out.angles, [upper]: normalize(thigh), [lower]: normalize(shin) },
    });
    const th = out.angles[upper];
    const knee = normalize(out.angles[lower] - th);
    const cands: Pose[] = [out, solveTwoBone(out, upper, lower, end, currentBend(out, upper, lower) === 1 ? -1 : 1)];
    if (!locked.includes(`foot${side}`)) {
      // Rodilla doblada hacia el otro lado con el muslo donde está (el pie se mueve).
      cands.push(withAngles(th, th - knee));
      // Muslo llevado al límite de la cadera más cercano, con cualquiera de las dos rodillas.
      const h = jointAngles(out)[`hip${side}`];
      for (const lim of JOINT_LIMITS.hip) {
        for (const d of [lim - h, h - lim]) {
          for (const k of [knee, -knee]) {
            const q = withAngles(th + d, th + d + k);
            if (Math.abs(jointAngles(q)[`hip${side}`] - lim) < 1) cands.push(q);
          }
        }
      }
    }
    // Lo que más pesa es respetar las articulaciones; después, mover poco el pie.
    const score = (p: Pose) => cost(p) * 4 + footMove(p) * 0.1;
    out = cands.reduce((best, c) => (score(c) < score(best) ? c : best));
  }
  const n = jointAngles(out).neck;
  const nt = Math.min(JOINT_LIMITS.neck[1], Math.max(JOINT_LIMITS.neck[0], n));
  if (nt !== n) {
    for (const d of [nt - n, n - nt]) {
      const q = { ...out, angles: { ...out.angles, neck: normalize(out.angles.neck + d) } };
      if (Math.abs(jointAngles(q).neck - nt) < 1) {
        out = q;
        break;
      }
    }
  }
  return out;
}
