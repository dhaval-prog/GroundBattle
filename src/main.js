import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

// ---------- Renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9b8a0);
scene.fog = new THREE.Fog(0xa9b8a0, 30, 140);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 500);

// ---------- Lighting ----------
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x4a3f2a, 1.1));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(20, 30, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -25; sc.right = 25; sc.top = 25; sc.bottom = -25; sc.near = 1; sc.far = 80;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// ---------- Battleground ----------
function makeGroundTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#5d6b3a';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 6000; i++) {
    const s = Math.random();
    g.fillStyle = s < 0.5 ? `rgba(70,85,40,${Math.random() * 0.5})` : s < 0.8 ? `rgba(110,98,62,${Math.random() * 0.5})` : `rgba(40,48,25,${Math.random() * 0.6})`;
    const r = Math.random() * 6 + 1;
    g.fillRect(Math.random() * 512, Math.random() * 512, r, r);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(40, 40);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

const ARENA = 80;
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(ARENA * 2, ARENA * 2),
  new THREE.MeshStandardMaterial({ map: makeGroundTexture(), roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Simple obstacles: crates, sandbag walls, rocks. Kept as colliders (circles).
const colliders = [];
const rand = mulberry32(1337);
const crateMat = new THREE.MeshStandardMaterial({ color: 0x8a6a3e, roughness: 0.85 });
const sandMat = new THREE.MeshStandardMaterial({ color: 0xb8a57a, roughness: 1 });
const rockMat = new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95, flatShading: true });

function addObstacle(mesh, x, z, radius) {
  mesh.position.x = x;
  mesh.position.z = z;
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  colliders.push({ x, z, r: radius });
}

for (let i = 0; i < 40; i++) {
  const x = (rand() - 0.5) * ARENA * 1.8;
  const z = (rand() - 0.5) * ARENA * 1.8;
  if (Math.hypot(x, z) < 8) continue; // keep spawn clear
  const kind = rand();
  if (kind < 0.4) {
    const s = 1 + rand() * 0.8;
    const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), crateMat);
    m.position.y = s / 2;
    m.rotation.y = rand() * Math.PI;
    addObstacle(m, x, z, s * 0.75);
  } else if (kind < 0.7) {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 3.2, 4, 8), sandMat);
    m.rotation.z = Math.PI / 2;
    m.rotation.y = rand() * Math.PI;
    m.position.y = 0.4;
    addObstacle(m, x, z, 1.6);
  } else {
    const s = 0.8 + rand() * 1.8;
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rockMat);
    m.position.y = s * 0.5;
    m.rotation.set(rand() * 3, rand() * 3, rand() * 3);
    addObstacle(m, x, z, s * 0.9);
  }
}

// Border walls
const wallMat = new THREE.MeshStandardMaterial({ color: 0x4b4a3c, roughness: 1 });
for (const [x, z, w, d] of [[0, ARENA, ARENA * 2, 1], [0, -ARENA, ARENA * 2, 1], [ARENA, 0, 1, ARENA * 2], [-ARENA, 0, 1, ARENA * 2]]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 3, d), wallMat);
  wall.position.set(x, 1.5, z);
  wall.receiveShadow = true;
  scene.add(wall);
}

// ---------- Character ----------
const player = new THREE.Group(); // root moved by controls
scene.add(player);
const bodyPivot = new THREE.Group(); // procedural bob/lean applied here
player.add(bodyPivot);

const CHARACTER_HEIGHT = 1.8;
const loaderEl = document.getElementById('loader');
const barFill = document.getElementById('bar-fill');
const loaderText = document.getElementById('loader-text');

const draco = new DRACOLoader().setDecoderPath('/draco/');
const gltfLoader = new GLTFLoader().setDRACOLoader(draco);
gltfLoader.load(
  '/models/character.glb',
  (gltf) => {
    const model = gltf.scene;
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    // Normalize: scale to target height, feet on ground, centered on X/Z.
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const scale = CHARACTER_HEIGHT / size.y;
    model.scale.setScalar(scale);
    box.setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -box.min.y, -center.z);
    bodyPivot.add(model);

    loaderEl.classList.add('done');
    document.getElementById('hud').classList.remove('hidden');
  },
  (e) => {
    if (e.total) {
      const p = Math.round((e.loaded / e.total) * 100);
      barFill.style.width = p + '%';
      loaderText.textContent = `Deploying soldier… ${p}%`;
    }
  },
  (err) => {
    console.error(err);
    loaderText.textContent = 'Failed to load character model.';
  }
);

// Blob shadow helper so the player reads well even at distance
const blob = new THREE.Mesh(
  new THREE.CircleGeometry(0.45, 24),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false })
);
blob.rotation.x = -Math.PI / 2;
blob.position.y = 0.01;
player.add(blob);

// ---------- Input ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

let camYaw = Math.PI; // camera behind the character (character faces +Z)
let camPitch = 0.35;
let camDist = 5.5;
let dragging = false;
let lastX = 0, lastY = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = true; lastX = e.clientX; lastY = e.clientY;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointerup', () => (dragging = false));
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  camYaw -= (e.clientX - lastX) * 0.005;
  camPitch = THREE.MathUtils.clamp(camPitch + (e.clientY - lastY) * 0.004, -0.1, 1.2);
  lastX = e.clientX; lastY = e.clientY;
});
renderer.domElement.addEventListener('wheel', (e) => {
  camDist = THREE.MathUtils.clamp(camDist + e.deltaY * 0.005, 2.5, 14);
}, { passive: true });

// ---------- Movement ----------
const WALK = 3.2, SPRINT = 6.5, GRAVITY = 22, JUMP = 7.5, PLAYER_R = 0.4;
const velocity = new THREE.Vector3();
let vy = 0, grounded = true, stride = 0;
const tmp = new THREE.Vector3();

function update(dt) {
  const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const side = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');

  // Camera-relative direction. Camera looks along -(sin yaw, cos yaw) from behind.
  const forward = tmp.set(-Math.sin(camYaw), 0, -Math.cos(camYaw));
  const right = new THREE.Vector3(-forward.z, 0, forward.x);
  const wish = new THREE.Vector3().addScaledVector(forward, fwd).addScaledVector(right, side);
  const moving = wish.lengthSq() > 0;
  if (moving) wish.normalize().multiplyScalar(sprint ? SPRINT : WALK);

  velocity.lerp(wish, 1 - Math.exp(-12 * dt));
  player.position.addScaledVector(velocity, dt);

  // Face movement direction
  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed > 0.2) {
    const target = Math.atan2(velocity.x, velocity.z);
    let d = target - player.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    player.rotation.y += d * (1 - Math.exp(-12 * dt));
  }

  // Jump / gravity
  if (keys.has('Space') && grounded) { vy = JUMP; grounded = false; }
  vy -= GRAVITY * dt;
  player.position.y += vy * dt;
  if (player.position.y <= 0) { player.position.y = 0; vy = 0; grounded = true; }

  // Collisions
  for (const c of colliders) {
    const dx = player.position.x - c.x, dz = player.position.z - c.z;
    const dist = Math.hypot(dx, dz), min = c.r + PLAYER_R;
    if (dist < min && dist > 1e-4) {
      player.position.x = c.x + (dx / dist) * min;
      player.position.z = c.z + (dz / dist) * min;
    }
  }
  const lim = ARENA - 1;
  player.position.x = THREE.MathUtils.clamp(player.position.x, -lim, lim);
  player.position.z = THREE.MathUtils.clamp(player.position.z, -lim, lim);

  // Procedural gait (model is a static mesh with no skeleton)
  stride += dt * speed * 2.6;
  const amt = Math.min(speed / SPRINT, 1);
  bodyPivot.position.y = grounded ? Math.abs(Math.sin(stride)) * 0.08 * amt : 0;
  bodyPivot.rotation.z = Math.sin(stride) * 0.05 * amt;
  bodyPivot.rotation.x = THREE.MathUtils.lerp(bodyPivot.rotation.x, amt * 0.12, 1 - Math.exp(-8 * dt));
  blob.scale.setScalar(1 - Math.min(player.position.y, 2) * 0.25);
  blob.position.y = 0.01 - player.position.y;

  // Camera follow
  const target = new THREE.Vector3(player.position.x, player.position.y + 1.4, player.position.z);
  const cp = Math.cos(camPitch);
  const desired = new THREE.Vector3(
    target.x + Math.sin(camYaw) * cp * camDist,
    target.y + Math.sin(camPitch) * camDist,
    target.z + Math.cos(camYaw) * cp * camDist
  );
  camera.position.lerp(desired, 1 - Math.exp(-10 * dt));
  camera.lookAt(target);

  // Keep the shadow frustum around the player
  sun.position.set(player.position.x + 20, 30, player.position.z + 12);
  sun.target.position.copy(player.position);
}

// ---------- Loop ----------
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  update(dt);
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
