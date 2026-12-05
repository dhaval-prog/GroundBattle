import * as THREE from 'three';

/**
 * Procedural auto-rig for the Meshy "twin" character.
 *
 * The source asset is a single static mesh (A-pose, facing +Z, character's left = +X,
 * roughly 1.89 units tall centred on the origin). Joint positions below were measured
 * from the mesh in its native coordinates. We build a skeleton, compute skin weights
 * with region rules + distance falloff, and tag skirt vertices with a "cloth" weight
 * that a vertex shader uses for flutter.
 */

// name, parent, head (pivot), tail (end of segment used for weighting)
const BONES = [
  ['hips', null, [0.005, -0.02, -0.03], [0.005, -0.22, -0.03]],
  ['spine', 'hips', [0.005, -0.02, -0.03], [0.005, 0.18, -0.03]],
  ['chest', 'spine', [0.005, 0.18, -0.04], [0.01, 0.56, -0.05]],
  ['neck', 'chest', [0.02, 0.56, -0.05], [0.02, 0.63, -0.05]],
  ['neckA', 'neck', [0.02, 0.62, -0.05], [-0.045, 0.72, -0.04]],
  ['headA', 'neckA', [-0.045, 0.72, -0.04], [-0.085, 0.95, -0.03]],
  ['neckB', 'neck', [0.02, 0.62, -0.05], [0.065, 0.72, -0.04]],
  ['headB', 'neckB', [0.065, 0.72, -0.04], [0.125, 0.95, -0.03]],
  // character's left (+X)
  ['clavL', 'chest', [0.05, 0.52, -0.05], [0.18, 0.49, -0.05]],
  ['upperArmL', 'clavL', [0.18, 0.49, -0.05], [0.305, 0.26, -0.05]],
  ['foreArmL', 'upperArmL', [0.305, 0.26, -0.05], [0.41, 0.1, 0.0]],
  ['handL', 'foreArmL', [0.41, 0.1, 0.0], [0.45, -0.12, 0.01]],
  ['thighL', 'hips', [0.115, -0.13, -0.03], [0.16, -0.49, -0.05]],
  ['shinL', 'thighL', [0.16, -0.49, -0.05], [0.205, -0.86, -0.07]],
  ['footL', 'shinL', [0.205, -0.86, -0.07], [0.22, -0.93, 0.13]],
  // character's right (-X)
  ['clavR', 'chest', [-0.04, 0.52, -0.05], [-0.18, 0.49, -0.05]],
  ['upperArmR', 'clavR', [-0.18, 0.49, -0.05], [-0.31, 0.26, -0.05]],
  ['foreArmR', 'upperArmR', [-0.31, 0.26, -0.05], [-0.41, 0.1, 0.0]],
  ['handR', 'foreArmR', [-0.41, 0.1, 0.0], [-0.45, -0.12, 0.01]],
  ['thighR', 'hips', [-0.115, -0.13, -0.03], [-0.19, -0.48, -0.05]],
  ['shinR', 'thighR', [-0.19, -0.48, -0.05], [-0.235, -0.86, -0.07]],
  ['footR', 'shinR', [-0.235, -0.86, -0.07], [-0.25, -0.93, 0.13]],
];

const IDX = Object.fromEntries(BONES.map((b, i) => [b[0], i]));
const ARM_L = ['clavL', 'upperArmL', 'foreArmL', 'handL'].map((n) => IDX[n]);
const ARM_R = ['clavR', 'upperArmR', 'foreArmR', 'handR'].map((n) => IDX[n]);
const LEG_L = ['thighL', 'shinL', 'footL'].map((n) => IDX[n]);
const LEG_R = ['thighR', 'shinR', 'footR'].map((n) => IDX[n]);
const TORSO = ['hips', 'spine', 'chest', 'neck'].map((n) => IDX[n]);
const HEAD_A = ['neckA', 'headA'].map((n) => IDX[n]);
const HEAD_B = ['neckB', 'headB'].map((n) => IDX[n]);
const ALL = BONES.map((_, i) => i);

// Half-width of the gap separating arms from torso, measured per height slice.
const ARM_GAP = [[-0.2, 0.34], [0.02, 0.305], [0.114, 0.27], [0.209, 0.22], [0.304, 0.195], [0.42, 0.165]];
function armGap(y) {
  if (y <= ARM_GAP[0][0]) return ARM_GAP[0][1];
  for (let i = 1; i < ARM_GAP.length; i++) {
    const [y1, x1] = ARM_GAP[i];
    const [y0, x0] = ARM_GAP[i - 1];
    if (y <= y1) return x0 + ((y - y0) / (y1 - y0)) * (x1 - x0);
  }
  return ARM_GAP[ARM_GAP.length - 1][1];
}

const MID_X = -0.01; // gap between the legs
const NECK_SPLIT_X = 0.01; // gap between the two heads

function segDist(px, py, pz, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  let t = (apx * abx + apy * aby + apz * abz) / (abx * abx + aby * aby + abz * abz);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function candidateBones(x, y) {
  if (y > 0.66) return x < NECK_SPLIT_X ? [IDX.neck, ...HEAD_A] : [IDX.neck, ...HEAD_B];
  if (y < 0.42 && y > -0.25) {
    const g = armGap(y);
    if (x > g) return ARM_L;
    if (x < -g) return ARM_R;
  }
  if (y < -0.32) return x > MID_X ? LEG_L : LEG_R;
  if (y < -0.12) return x > MID_X ? [...TORSO, ...LEG_L] : [...TORSO, ...LEG_R];
  if (y < 0.42) return [...TORSO, ...LEG_L, ...LEG_R];
  // shoulders / upper chest: torso + upper arms, no hands
  return [...TORSO, IDX.neckA, IDX.neckB, IDX.clavL, IDX.upperArmL, IDX.clavR, IDX.upperArmR];
}

/** Turn a static mesh into a SkinnedMesh with the bones above. Returns { mesh, bones }. */
export function rigCharacter(srcMesh) {
  const geo = srcMesh.geometry.clone();
  geo.applyMatrix4(srcMesh.matrixWorld); // bake any node transform into native coords
  const pos = geo.attributes.position;
  const n = pos.count;
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  const cloth = new Float32Array(n);
  const d = new Float32Array(ALL.length);

  const thighL = BONES[IDX.thighL], thighR = BONES[IDX.thighR];

  for (let v = 0; v < n; v++) {
    const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);

    // --- Skirt / cloth region ------------------------------------------------
    if (y < -0.05 && y > -0.46 && Math.abs(x) < armGap(y)) {
      const left = x > MID_X;
      const th = left ? thighL : thighR;
      const dLeg = segDist(x, y, z, th[2], th[3]);
      const between = Math.abs(x - MID_X) < 0.04;
      if (dLeg > 0.085 || (between && y > -0.42)) {
        const hem = THREE.MathUtils.clamp((-0.05 - y) / 0.38, 0, 1);
        const a = 0.15 + 0.5 * hem; // how much the hem follows the thigh
        skinIndex.set([IDX.hips, left ? IDX.thighL : IDX.thighR, 0, 0], v * 4);
        skinWeight.set([1 - a, a, 0, 0], v * 4);
        cloth[v] = Math.pow(hem, 1.2) * (between ? 1 : THREE.MathUtils.smoothstep(dLeg, 0.07, 0.12));
        continue;
      }
    }

    // --- Distance based weights within the allowed bone set -------------------
    const cand = candidateBones(x, y);
    let dmin = Infinity;
    for (const b of cand) {
      d[b] = segDist(x, y, z, BONES[b][2], BONES[b][3]);
      if (d[b] < dmin) dmin = d[b];
    }
    dmin = Math.max(dmin, 0.005);
    const top = [];
    for (const b of cand) {
      const w = Math.pow(dmin / Math.max(d[b], 0.005), 8);
      if (w > 0.01) top.push([b, w]);
    }
    top.sort((p, q) => q[1] - p[1]);
    top.length = Math.min(top.length, 4);
    const sum = top.reduce((s, t) => s + t[1], 0);
    for (let k = 0; k < top.length; k++) {
      skinIndex[v * 4 + k] = top[k][0];
      skinWeight[v * 4 + k] = top[k][1] / sum;
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  geo.setAttribute('aCloth', new THREE.Float32BufferAttribute(cloth, 1));

  // Bones: rest rotation identity, local position = head - parent head
  const bones = {};
  const list = BONES.map(([name, parent, head]) => {
    const bone = new THREE.Bone();
    bone.name = name;
    const p = parent ? BONES[IDX[parent]][2] : [0, 0, 0];
    bone.position.set(head[0] - p[0], head[1] - p[1], head[2] - p[2]);
    bones[name] = bone;
    if (parent) bones[parent].add(bone);
    return bone;
  });
  for (const bone of list) bone.userData.rest = bone.position.clone();

  const mesh = new THREE.SkinnedMesh(geo, srcMesh.material);
  mesh.add(bones.hips);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(list));
  mesh.frustumCulled = false;
  return { mesh, bones };
}
