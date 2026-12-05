import * as THREE from 'three';

/** Shared uniforms for the cloth flutter shader. */
export const clothUniforms = {
  uTime: { value: 0 },
  uMove: { value: 0 }, // 0 idle .. 1 full sprint
  uPhase: { value: 0 }, // walk cycle phase
};

/** Inject skirt flutter into a material (and its shadow depth material). */
export function patchCloth(material) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, clothUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aCloth;
        uniform float uTime; uniform float uMove; uniform float uPhase;`
      )
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
        {
          float c = aCloth;
          float m = uMove;
          vec3 p = position;
          float flap = sin(uTime * (3.0 + 7.0 * m) + p.y * 22.0 + p.x * 14.0 + p.z * 9.0);
          float flap2 = cos(uTime * (2.3 + 5.0 * m) + p.x * 25.0 - p.y * 11.0);
          // gentle breeze when idle, stronger flutter when moving
          transformed.x += c * (0.004 + 0.012 * m) * flap;
          transformed.z += c * (0.005 + 0.014 * m) * flap2;
          // drag: hem trails behind the direction of travel and swings with each step
          transformed.z -= c * 0.06 * m;
          transformed.y += c * 0.025 * m;
          transformed.z += c * 0.02 * m * sin(uPhase * 2.0 + p.x * 6.0);
        }`
      );
  };
  material.customProgramCacheKey = () => 'cloth';
}

const lerp = THREE.MathUtils.lerp;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

/**
 * Procedural locomotion: idle (breathing, sway, heads looking around),
 * walk and run cycles, head bobbing, airborne pose.
 */
export class CharacterAnimator {
  constructor(bones) {
    this.b = bones;
    this.phase = 0;
    this.time = 0;
    this.move = 0; // smoothed 0..1 (walk ~0.45, sprint 1)
    this.air = 0;
    this.legLen = 0.8;
  }

  /**
   * @param dt seconds
   * @param speed horizontal speed in world units/s
   * @param maxSpeed sprint speed
   * @param grounded is the character on the ground
   * @param worldScale model units -> world units
   */
  update(dt, speed, maxSpeed, grounded, worldScale) {
    const b = this.b;
    this.time += dt;
    const t = this.time;
    this.move = damp(this.move, Math.min(speed / maxSpeed, 1), 8, dt);
    this.air = damp(this.air, grounded ? 0 : 1, 12, dt);
    const m = this.move;
    const walkW = THREE.MathUtils.smoothstep(m, 0.02, 0.25); // how much of the gait is active
    const run = THREE.MathUtils.smoothstep(m, 0.5, 0.95); // walk -> run blend

    // Advance the cycle by distance travelled (keeps feet from sliding).
    const strideLen = lerp(1.25, 2.4, run) * worldScale * 1.0; // world units per full cycle
    this.phase += ((speed * dt) / strideLen) * Math.PI * 2;
    const ph = this.phase;
    const s = Math.sin(ph), c = Math.cos(ph);

    // --- Breathing -----------------------------------------------------------
    const breathRate = lerp(0.3, 0.75, m); // breaths / s
    const br = Math.sin(t * Math.PI * 2 * breathRate);
    const breathAmp = lerp(1, 1.6, m);
    const chestS = 1 + 0.018 * br * breathAmp;
    b.chest.scale.set(1 + 0.008 * br * breathAmp, 1 + 0.006 * br * breathAmp, chestS);
    for (const k of ['neck', 'clavL', 'clavR']) {
      b[k].scale.set(1 / b.chest.scale.x, 1 / b.chest.scale.y, 1 / b.chest.scale.z);
    }

    // --- Legs ----------------------------------------------------------------
    const swing = lerp(0.42, 0.75, run) * walkW;
    const kneeAmp = lerp(0.75, 1.45, run) * walkW;
    const legL = -swing * s; // negative = forward
    const legR = swing * s;
    const kneeL = 0.08 * walkW + kneeAmp * Math.pow(Math.max(0, c), 1.5);
    const kneeR = 0.08 * walkW + kneeAmp * Math.pow(Math.max(0, -c), 1.5);

    // airborne tuck
    const tuck = this.air;
    b.thighL.rotation.x = lerp(legL, -0.55, tuck);
    b.thighR.rotation.x = lerp(legR, -0.25, tuck);
    b.shinL.rotation.x = lerp(kneeL, 1.0, tuck);
    b.shinR.rotation.x = lerp(kneeR, 0.6, tuck);
    b.footL.rotation.x = lerp(-(legL + kneeL) * 0.6 + 0.25 * walkW * Math.max(0, s), 0.2, tuck);
    b.footR.rotation.x = lerp(-(legR + kneeR) * 0.6 + 0.25 * walkW * Math.max(0, -s), 0.2, tuck);

    // Idle weight shift, stepping sway
    const idle = 1 - walkW;
    const sway = Math.sin(t * 0.8);
    b.thighL.rotation.z = 0.02 * idle * sway;
    b.thighR.rotation.z = 0.02 * idle * sway;

    // --- Hips / spine ----------------------------------------------------------
    const drop = -(1 - Math.cos(swing * s)) * this.legLen * 0.95; // keep stance foot planted
    const bounce = lerp(0.012, 0.03, run) * walkW * Math.abs(Math.cos(ph)); // push-off lift
    const hipsRest = b.hips.userData.rest;
    b.hips.position.set(
      hipsRest.x + 0.012 * idle * sway + 0.015 * walkW * Math.sin(ph),
      hipsRest.y + drop + bounce - 0.004 * br * idle,
      hipsRest.z
    );
    b.hips.rotation.y = 0.14 * s * walkW;
    b.hips.rotation.z = -0.05 * Math.cos(ph) * walkW * 0 + 0.015 * idle * sway;

    const lean = lerp(0.05, 0.22, run) * walkW;
    b.spine.rotation.x = lean + 0.012 * br;
    b.spine.rotation.y = -0.1 * s * walkW;
    b.spine.rotation.z = 0.03 * Math.cos(ph) * walkW - 0.012 * idle * sway;
    b.chest.rotation.y = -0.1 * s * walkW;
    b.chest.rotation.x = -0.015 * br;

    // --- Arms ------------------------------------------------------------------
    const armSwing = lerp(0.35, 0.85, run) * walkW;
    const tuckIn = 0.12 + 0.1 * run;
    b.clavL.rotation.z = 0.025 * br + 0.03 * run;
    b.clavR.rotation.z = -0.025 * br - 0.03 * run;
    b.upperArmL.rotation.set(armSwing * s + 0.03 * idle * Math.sin(t * 0.9), 0, -tuckIn + 0.015 * br);
    b.upperArmR.rotation.set(-armSwing * s + 0.03 * idle * Math.sin(t * 0.9 + 1), 0, tuckIn - 0.015 * br);
    const elbow = lerp(0.2, 1.2, run) * walkW + 0.12 * idle;
    b.foreArmL.rotation.x = -(elbow + 0.25 * walkW * Math.max(0, -s));
    b.foreArmR.rotation.x = -(elbow + 0.25 * walkW * Math.max(0, s));
    b.handL.rotation.x = -0.1 * walkW;
    b.handR.rotation.x = -0.1 * walkW;

    // In the air arms lift out for balance
    b.upperArmL.rotation.z = lerp(b.upperArmL.rotation.z, 0.35, tuck);
    b.upperArmR.rotation.z = lerp(b.upperArmR.rotation.z, -0.35, tuck);

    // --- Necks and heads ---------------------------------------------------------
    // Side-to-side head bounce with each step; nods on each foot strike.
    const stepBob = Math.sin(ph);
    const nod = Math.cos(ph * 2);
    const look = Math.sin(t * 0.37) * 0.35 + Math.sin(t * 0.13) * 0.2; // idle glancing
    const lookB = Math.sin(t * 0.31 + 2.0) * 0.35 + Math.sin(t * 0.17 + 1) * 0.2;

    b.neck.rotation.x = -lean * 0.6 + 0.02 * nod * walkW;
    b.neckA.rotation.z = 0.06 * stepBob * walkW + 0.02 * idle * Math.sin(t * 0.5);
    b.neckB.rotation.z = 0.06 * Math.sin(ph + 0.5) * walkW + 0.02 * idle * Math.sin(t * 0.5 + 1);

    b.headA.rotation.set(
      0.06 * nod * walkW - 0.02 * br - lean * 0.4,
      look * idle + 0.08 * Math.sin(ph) * walkW,
      0.16 * stepBob * walkW + 0.04 * idle * Math.sin(t * 0.7)
    );
    b.headB.rotation.set(
      0.06 * Math.cos(ph * 2 + 0.6) * walkW - 0.02 * br - lean * 0.4,
      lookB * idle - 0.08 * Math.sin(ph) * walkW,
      0.16 * Math.sin(ph + 0.5) * walkW + 0.04 * idle * Math.sin(t * 0.6 + 2)
    );

    clothUniforms.uTime.value = t;
    clothUniforms.uMove.value = Math.max(m, this.air * 0.8);
    clothUniforms.uPhase.value = ph;
  }
}
