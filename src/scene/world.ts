import * as THREE from 'three';
import type { BiomeId, Chasm, GameState, Obstacle, ThreatKind } from '../types/game';

/* ========================================================================== */
/*  Alpine Gauntlet — procedural Three.js world                                */
/* ========================================================================== */

const CHUNK_LENGTH = 28;
const CHUNK_COUNT = 14;
const CHUNK_BEHIND = 2;
const ROAD_LENGTH = 420;
const ROAD_WIDTH = 13;
const ROAD_TILE_METERS = 10;
const TERRAIN_WIDTH = 164;
const POST_COUNT = 14;
const POST_SPACING = 14;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();
const tmpHip = new THREE.Vector3();
const tmpFoot = new THREE.Vector3();
const tmpKnee = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const dummyObject = new THREE.Object3D();

const UNIT_CYLINDER = new THREE.CylinderGeometry(1, 1, 1, 7, 1);
const SPHERE_GEO = new THREE.SphereGeometry(1, 10, 8);
const ICO_GEO = new THREE.IcosahedronGeometry(1, 1);
const BOX_GEO = new THREE.BoxGeometry(1, 1, 1);
const TRUNK_GEO = new THREE.CylinderGeometry(0.13, 0.22, 1.6, 5);
TRUNK_GEO.translate(0, 0.8, 0);
const CANOPY_GEO = new THREE.ConeGeometry(1.05, 2.7, 6);
CANOPY_GEO.translate(0, 1.35, 0);

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clampValue((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash2(x: number, y: number): number {
  return fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453123);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number): number {
  let value = 0;
  let amplitude = 0.55;
  let frequency = 1;
  for (let octave = 0; octave < 3; octave += 1) {
    value += amplitude * valueNoise(x * frequency, y * frequency);
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return value;
}

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* -------------------------------------------------------------------------- */
/*  Biome looks                                                               */
/* -------------------------------------------------------------------------- */

interface BiomeLook {
  skyTop: string;
  skyHorizon: string;
  glow: string;
  fog: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  terrainTint: string;
  foliageColor: string;
  snowOpacity: number;
  stars: number;
  exposure: number;
}

interface MutableLook {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  glow: THREE.Color;
  fog: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  terrainTint: THREE.Color;
  foliageColor: THREE.Color;
  snowOpacity: number;
  stars: number;
  exposure: number;
}

const BIOME_LOOKS: Record<BiomeId, BiomeLook> = {
  meadow: {
    skyTop: '#3f8fd8', skyHorizon: '#d7ecf6', glow: '#fff0c9', fog: '#cfe4ee',
    hemiSky: '#e8f6ff', hemiGround: '#5b7a52', hemiIntensity: 1.15,
    sunColor: '#fff2d6', sunIntensity: 2.6, terrainTint: '#e6f5d6',
    foliageColor: '#2b6b4c', snowOpacity: 0.22, stars: 0, exposure: 1.05,
  },
  forest: {
    skyTop: '#2f6fae', skyHorizon: '#b7d6df', glow: '#ffe5ba', fog: '#aac8d2',
    hemiSky: '#dcefff', hemiGround: '#3f5d48', hemiIntensity: 1.05,
    sunColor: '#ffe8c2', sunIntensity: 2.35, terrainTint: '#cfe7d2',
    foliageColor: '#1f5a42', snowOpacity: 0.12, stars: 0, exposure: 1.04,
  },
  alpine: {
    skyTop: '#2f6aa6', skyHorizon: '#cddde8', glow: '#ffe8c2', fog: '#b9cdda',
    hemiSky: '#d9edff', hemiGround: '#596270', hemiIntensity: 1.0,
    sunColor: '#fff0d2', sunIntensity: 2.3, terrainTint: '#c9d6df',
    foliageColor: '#285a4d', snowOpacity: 0.42, stars: 0.05, exposure: 1.03,
  },
  ridge: {
    skyTop: '#2b5c98', skyHorizon: '#efc7a4', glow: '#ffb56e', fog: '#d1bfb8',
    hemiSky: '#ffe3cf', hemiGround: '#665a5e', hemiIntensity: 0.92,
    sunColor: '#ffcf98', sunIntensity: 2.55, terrainTint: '#e0cabd',
    foliageColor: '#2a5a50', snowOpacity: 0.55, stars: 0.12, exposure: 1.03,
  },
  glacier: {
    skyTop: '#1f4e94', skyHorizon: '#b6dcf3', glow: '#d9f3ff', fog: '#b4d4e8',
    hemiSky: '#d4ecff', hemiGround: '#6b8198', hemiIntensity: 1.02,
    sunColor: '#eef7ff', sunIntensity: 2.35, terrainTint: '#c9e2f2',
    foliageColor: '#2c6058', snowOpacity: 0.8, stars: 0.2, exposure: 1.05,
  },
  summit: {
    skyTop: '#1a3370', skyHorizon: '#f3ad82', glow: '#ff8b56', fog: '#c6a5a3',
    hemiSky: '#ffd8c2', hemiGround: '#5d5e7d', hemiIntensity: 0.9,
    sunColor: '#ffb277', sunIntensity: 2.65, terrainTint: '#dccbe2',
    foliageColor: '#345a62', snowOpacity: 0.95, stars: 0.55, exposure: 1.02,
  },
};

function toMutableLook(def: BiomeLook): MutableLook {
  return {
    skyTop: new THREE.Color(def.skyTop),
    skyHorizon: new THREE.Color(def.skyHorizon),
    glow: new THREE.Color(def.glow),
    fog: new THREE.Color(def.fog),
    hemiSky: new THREE.Color(def.hemiSky),
    hemiGround: new THREE.Color(def.hemiGround),
    hemiIntensity: def.hemiIntensity,
    sunColor: new THREE.Color(def.sunColor),
    sunIntensity: def.sunIntensity,
    terrainTint: new THREE.Color(def.terrainTint),
    foliageColor: new THREE.Color(def.foliageColor),
    snowOpacity: def.snowOpacity,
    stars: def.stars,
    exposure: def.exposure,
  };
}

function lerpLook(current: MutableLook, target: BiomeLook, alpha: number): void {
  current.skyTop.lerp(tmpColorA.set(target.skyTop), alpha);
  current.skyHorizon.lerp(tmpColorA.set(target.skyHorizon), alpha);
  current.glow.lerp(tmpColorA.set(target.glow), alpha);
  current.fog.lerp(tmpColorA.set(target.fog), alpha);
  current.hemiSky.lerp(tmpColorA.set(target.hemiSky), alpha);
  current.hemiGround.lerp(tmpColorA.set(target.hemiGround), alpha);
  current.hemiIntensity += (target.hemiIntensity - current.hemiIntensity) * alpha;
  current.sunColor.lerp(tmpColorA.set(target.sunColor), alpha);
  current.sunIntensity += (target.sunIntensity - current.sunIntensity) * alpha;
  current.terrainTint.lerp(tmpColorA.set(target.terrainTint), alpha);
  current.foliageColor.lerp(tmpColorA.set(target.foliageColor), alpha);
  current.snowOpacity += (target.snowOpacity - current.snowOpacity) * alpha;
  current.stars += (target.stars - current.stars) * alpha;
  current.exposure += (target.exposure - current.exposure) * alpha;
}

const tmpColorA = new THREE.Color();

/* -------------------------------------------------------------------------- */
/*  Procedural textures                                                        */
/* -------------------------------------------------------------------------- */

function createRoadTexture(anisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable for the road texture.');

  // Gravel shoulders.
  ctx.fillStyle = '#4c4a43';
  ctx.fillRect(0, 0, 512, 512);

  // Asphalt with subtle lane sheen.
  const asphalt = ctx.createLinearGradient(0, 0, 512, 0);
  asphalt.addColorStop(0, '#2d323a');
  asphalt.addColorStop(0.35, '#383d46');
  asphalt.addColorStop(0.5, '#3d434d');
  asphalt.addColorStop(0.65, '#353a43');
  asphalt.addColorStop(1, '#2c3139');
  ctx.fillStyle = asphalt;
  ctx.fillRect(22, 0, 468, 512);

  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  ctx.fillRect(112, 0, 52, 512);
  ctx.fillRect(348, 0, 52, 512);

  const rnd = seededRng(0x51a7e11);
  for (let i = 0; i < 3400; i += 1) {
    const x = 22 + rnd() * 468;
    const y = rnd() * 512;
    const w = 1 + rnd() * 3.5;
    const h = 0.6 + rnd() * 1.8;
    ctx.fillStyle = rnd() > 0.5
      ? `rgba(225,231,238,${(0.025 + rnd() * 0.09).toFixed(3)})`
      : `rgba(6,9,13,${(0.05 + rnd() * 0.16).toFixed(3)})`;
    ctx.fillRect(x, y, w, h);
  }

  // Salt / snow dusting near the edges.
  for (let i = 0; i < 18; i += 1) {
    const edge = rnd() > 0.5 ? 26 + rnd() * 48 : 438 + rnd() * 48;
    const y = rnd() * 512;
    const rx = 12 + rnd() * 28;
    const ry = 8 + rnd() * 22;
    ctx.fillStyle = `rgba(228,238,244,${(0.035 + rnd() * 0.06).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(edge, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine cracks.
  ctx.strokeStyle = 'rgba(9,11,15,0.32)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 7; i += 1) {
    let cx = 55 + rnd() * 400;
    let cy = rnd() * 512;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let step = 0; step < 4; step += 1) {
      cx += (rnd() - 0.5) * 46;
      cy += 12 + rnd() * 34;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Worn edge lines.
  ctx.fillStyle = 'rgba(236,239,231,0.82)';
  ctx.fillRect(35, 0, 9, 512);
  ctx.fillRect(468, 0, 9, 512);
  ctx.fillStyle = '#353a43';
  for (let i = 0; i < 16; i += 1) {
    const y = rnd() * 512;
    ctx.fillRect(35, y, 9, 3 + rnd() * 11);
    ctx.fillRect(468, (y + 190) % 512, 9, 3 + rnd() * 11);
  }

  // Two centre-line dashes per 10 m tile.
  ctx.fillStyle = 'rgba(243,229,171,0.9)';
  ctx.fillRect(250, 44, 12, 144);
  ctx.fillRect(250, 300, 12, 144);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, ROAD_LENGTH / ROAD_TILE_METERS);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

function createBlobShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable for the shadow texture.');
  const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(0,0,0,0.72)');
  gradient.addColorStop(0.55, 'rgba(0,0,0,0.4)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

/* -------------------------------------------------------------------------- */
/*  Small mesh helpers                                                         */
/* -------------------------------------------------------------------------- */

function matte(color: THREE.ColorRepresentation, options: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.05, ...options });
}

function orientTube(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, radius: number): void {
  tmpDir.subVectors(b, a);
  const length = tmpDir.length();
  if (length < 1e-5) return;
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  tmpDir.divideScalar(length);
  mesh.quaternion.setFromUnitVectors(Y_AXIS, tmpDir);
  mesh.scale.set(radius, length, radius);
}

function addTube(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  material: THREE.Material,
  castShadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(UNIT_CYLINDER, material);
  orientTube(mesh, a, b, radius);
  mesh.castShadow = castShadow;
  parent.add(mesh);
  return mesh;
}

function addBlob(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.scale.set(scaleX, scaleY, scaleZ);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function v3(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z);
}

/* -------------------------------------------------------------------------- */
/*  Player bike + rider rig                                                    */
/* -------------------------------------------------------------------------- */

interface RiderRig {
  root: THREE.Group;
  lean: THREE.Group;
  wheelRear: THREE.Group;
  wheelFront: THREE.Group;
  thighL: THREE.Mesh;
  thighR: THREE.Mesh;
  shinL: THREE.Mesh;
  shinR: THREE.Mesh;
  shoeL: THREE.Mesh;
  shoeR: THREE.Mesh;
  crankArmL: THREE.Mesh;
  crankArmR: THREE.Mesh;
  pedalL: THREE.Mesh;
  pedalR: THREE.Mesh;
}

function buildWheel(tireMat: THREE.Material, rimMat: THREE.Material, darkMat: THREE.Material): THREE.Group {
  const wheel = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.05, 8, 28), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = true;
  wheel.add(tire);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.014, 6, 24), rimMat);
  rim.rotation.y = Math.PI / 2;
  wheel.add(rim);
  addTube(wheel, v3(0, -0.315, 0), v3(0, 0.315, 0), 0.009, rimMat, false);
  addTube(wheel, v3(0, 0, -0.315), v3(0, 0, 0.315), 0.009, rimMat, false);
  addTube(wheel, v3(0, -0.22, -0.22), v3(0, 0.22, 0.22), 0.007, rimMat, false);
  addTube(wheel, v3(0, -0.22, 0.22), v3(0, 0.22, -0.22), 0.007, rimMat, false);
  const hub = new THREE.Mesh(UNIT_CYLINDER, darkMat);
  hub.rotation.z = Math.PI / 2;
  hub.scale.set(0.045, 0.13, 0.045);
  hub.castShadow = true;
  wheel.add(hub);
  return wheel;
}

function buildRider(): RiderRig {
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);

  const frameMat = matte('#ffb703', { metalness: 0.5, roughness: 0.32 });
  const darkMat = matte('#1c212b', { metalness: 0.55, roughness: 0.5 });
  const tireMat = matte('#11141a', { roughness: 0.95 });
  const rimMat = matte('#cbd5e1', { metalness: 0.8, roughness: 0.25 });
  const jerseyMat = matte('#ff5a4f', { roughness: 0.86 });
  const stripeMat = matte('#f2f5fa', { roughness: 0.86 });
  const shortsMat = matte('#1a2334', { roughness: 0.9 });
  const skinMat = matte('#e2a57d', { roughness: 0.75 });
  const helmetMat = matte('#f5f7fb', { roughness: 0.38 });
  const shoeMat = matte('#f1f4f8', { roughness: 0.6 });

  // Wheels.
  const wheelRear = buildWheel(tireMat, rimMat, darkMat);
  wheelRear.position.set(0, 0.37, 0.58);
  lean.add(wheelRear);
  const wheelFront = buildWheel(tireMat, rimMat, darkMat);
  wheelFront.position.set(0, 0.37, -0.62);
  lean.add(wheelFront);

  // Frame triangles.
  const rearAxle = v3(0, 0.37, 0.58);
  const frontAxle = v3(0, 0.37, -0.62);
  const bb = v3(0, 0.42, 0.12);
  const seat = v3(0, 1.02, 0.4);
  const headTop = v3(0, 1.0, -0.43);
  const headBottom = v3(0, 0.78, -0.49);
  const stem = v3(0, 1.1, -0.5);
  addTube(lean, rearAxle, bb, 0.028, frameMat);
  addTube(lean, rearAxle, seat, 0.024, frameMat);
  addTube(lean, bb, seat, 0.036, frameMat);
  addTube(lean, seat, headTop, 0.036, frameMat);
  addTube(lean, bb, headBottom, 0.042, frameMat);
  addTube(lean, headBottom, headTop, 0.04, frameMat);
  addTube(lean, headBottom, frontAxle, 0.026, frameMat);
  addTube(lean, headTop, stem, 0.03, darkMat);
  // A second chain stay hints at the rear triangle.
  addTube(lean, v3(0.06, 0.37, 0.58), v3(0.06, 0.43, 0.14), 0.02, frameMat);
  addTube(lean, v3(-0.06, 0.37, 0.58), v3(-0.06, 0.43, 0.14), 0.02, frameMat);

  addBlob(lean, SPHERE_GEO, darkMat, 0.11, 0.055, 0.2, 0, 1.12, 0.42);
  addTube(lean, seat, v3(0, 1.1, 0.41), 0.02, darkMat);

  // Handlebar + grips.
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.66, 8), darkMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, 1.1, -0.5);
  bar.castShadow = true;
  lean.add(bar);
  for (const side of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.13, 7), frameMat);
    grip.rotation.z = Math.PI / 2;
    grip.position.set(side * 0.3, 1.1, -0.5);
    grip.castShadow = true;
    lean.add(grip);
  }

  // Rider torso.
  addBlob(lean, SPHERE_GEO, shortsMat, 0.2, 0.17, 0.23, 0, 1.11, 0.33);
  const torsoBottom = v3(0, 1.2, 0.24);
  const shoulder = v3(0, 1.58, -0.1);
  addTube(lean, torsoBottom, shoulder, 0.175, jerseyMat);
  addBlob(lean, SPHERE_GEO, jerseyMat, 0.24, 0.15, 0.17, 0, 1.57, -0.09);
  tmpA.lerpVectors(torsoBottom, shoulder, 0.5);
  tmpB.lerpVectors(torsoBottom, shoulder, 0.67);
  addTube(lean, tmpA.clone(), tmpB.clone(), 0.186, stripeMat);

  // Head, helmet, visor.
  addBlob(lean, SPHERE_GEO, skinMat, 0.125, 0.135, 0.125, 0, 1.76, -0.25);
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
    helmetMat,
  );
  helmet.scale.set(0.15, 0.145, 0.162);
  helmet.position.set(0, 1.785, -0.25);
  helmet.rotation.x = -0.12;
  helmet.castShadow = true;
  lean.add(helmet);
  const visor = addBlob(lean, BOX_GEO, darkMat, 0.21, 0.045, 0.05, 0, 1.765, -0.365);
  visor.rotation.x = -0.1;

  // Arms to the bars.
  for (const side of [-1, 1]) {
    const s = v3(side * 0.2, 1.53, -0.09);
    const e = v3(side * 0.26, 1.3, -0.28);
    const h = v3(side * 0.285, 1.09, -0.5);
    addTube(lean, s, e, 0.057, jerseyMat);
    addTube(lean, e, h, 0.046, skinMat);
    addBlob(lean, SPHERE_GEO, darkMat, 0.055, 0.05, 0.06, h.x, h.y, h.z);
  }

  // Articulated legs and pedals (posed every frame).
  const thighL = new THREE.Mesh(UNIT_CYLINDER, shortsMat);
  const thighR = new THREE.Mesh(UNIT_CYLINDER, shortsMat);
  const shinL = new THREE.Mesh(UNIT_CYLINDER, skinMat);
  const shinR = new THREE.Mesh(UNIT_CYLINDER, skinMat);
  const shoeL = new THREE.Mesh(BOX_GEO, shoeMat);
  const shoeR = new THREE.Mesh(BOX_GEO, shoeMat);
  const crankArmL = new THREE.Mesh(UNIT_CYLINDER, rimMat);
  const crankArmR = new THREE.Mesh(UNIT_CYLINDER, rimMat);
  const pedalL = new THREE.Mesh(BOX_GEO, darkMat);
  const pedalR = new THREE.Mesh(BOX_GEO, darkMat);

  for (const part of [thighL, thighR, shinL, shinR, shoeL, shoeR, crankArmL, crankArmR, pedalL, pedalR]) {
    part.castShadow = true;
    lean.add(part);
  }
  shoeL.scale.set(0.105, 0.075, 0.25);
  shoeR.scale.set(0.105, 0.075, 0.25);
  pedalL.scale.set(0.12, 0.026, 0.09);
  pedalR.scale.set(0.12, 0.026, 0.09);

  return {
    root, lean, wheelRear, wheelFront,
    thighL, thighR, shinL, shinR, shoeL, shoeR,
    crankArmL, crankArmR, pedalL, pedalR,
  };
}

function solveKnee(hip: THREE.Vector3, foot: THREE.Vector3, l1: number, l2: number, out: THREE.Vector3): void {
  const dy = foot.y - hip.y;
  const dz = foot.z - hip.z;
  const rawD = Math.max(0.001, Math.hypot(dy, dz));
  const d = Math.min(rawD, l1 + l2 - 0.01);
  const uy = dy / rawD;
  const uz = dz / rawD;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const ky1 = hip.y + uy * a - uz * h;
  const kz1 = hip.z + uz * a + uy * h;
  const ky2 = hip.y + uy * a + uz * h;
  const kz2 = hip.z + uz * a - uy * h;
  // Knees bend forward (toward -Z).
  if (kz1 <= kz2) out.set(hip.x, ky1, kz1);
  else out.set(hip.x, ky2, kz2);
}

function posePedalSide(
  rig: RiderRig,
  side: -1 | 1,
  crankAngle: number,
  thigh: THREE.Mesh,
  shin: THREE.Mesh,
  shoe: THREE.Mesh,
  crankArm: THREE.Mesh,
  pedal: THREE.Mesh,
): void {
  const bbY = 0.42;
  const bbZ = 0.12;
  const crankRadius = 0.17;
  const angle = crankAngle + (side === 1 ? 0 : Math.PI);
  const pedalX = side * 0.155;
  const pedalY = bbY + Math.cos(angle) * crankRadius;
  const pedalZ = bbZ + Math.sin(angle) * crankRadius;

  tmpHip.set(side * 0.105, 1.08, 0.34);
  tmpFoot.set(side * 0.118, pedalY + 0.085, pedalZ - 0.015);
  solveKnee(tmpHip, tmpFoot, 0.43, 0.43, tmpKnee);

  orientTube(thigh, tmpHip, tmpKnee, 0.074);
  orientTube(shin, tmpKnee, tmpFoot, 0.054);
  shoe.position.set(side * 0.15, pedalY + 0.06, pedalZ - 0.03);
  shoe.rotation.x = 0.1 * Math.sin(angle);
  tmpA.set(side * 0.095, bbY, bbZ);
  tmpB.set(side * 0.14, pedalY, pedalZ);
  orientTube(crankArm, tmpA, tmpB, 0.017);
  pedal.position.set(pedalX, pedalY, pedalZ);
  rig.lean.updateMatrixWorld(false);
}

function poseRider(rig: RiderRig, state: GameState): void {
  const crankAngle = -state.distance * 0.72;
  rig.root.position.set(state.lateralX, state.jumpHeight, 0);

  const airborne = state.airborne;
  rig.lean.rotation.z = -state.steer * (airborne ? 0.14 : 0.3);
  rig.lean.rotation.x = airborne
    ? clampValue(state.verticalSpeed * 0.028, -0.26, 0.32)
    : Math.sin(crankAngle * 2) * 0.005;
  rig.lean.position.y = airborne ? 0 : Math.abs(Math.sin(crankAngle)) * 0.012;

  const wheelAngle = -state.distance / 0.37;
  rig.wheelRear.rotation.x = wheelAngle;
  rig.wheelFront.rotation.x = wheelAngle;

  posePedalSide(rig, -1, crankAngle, rig.thighL, rig.shinL, rig.shoeL, rig.crankArmL, rig.pedalL);
  posePedalSide(rig, 1, crankAngle, rig.thighR, rig.shinR, rig.shoeR, rig.crankArmR, rig.pedalR);
}

/* -------------------------------------------------------------------------- */
/*  Pursuing animals (grizzly + sled dog)                                      */
/* -------------------------------------------------------------------------- */

interface BeastRig {
  group: THREE.Group;
  legs: THREE.Group[];
  head: THREE.Group;
  headBaseZ: number;
}

function buildBeastLeg(radius: number, length: number, fur: THREE.Material, paw: THREE.Material): THREE.Group {
  const leg = new THREE.Group();
  const upper = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.78, radius, length, 6), fur);
  upper.position.y = -length / 2;
  upper.castShadow = true;
  leg.add(upper);
  const foot = addBlob(leg, SPHERE_GEO, paw, radius * 1.35, radius * 0.7, radius * 1.7, 0, -length, -radius * 0.35);
  foot.castShadow = true;
  return leg;
}

function buildBear(): BeastRig {
  const group = new THREE.Group();
  const fur = matte('#6f4528', { roughness: 1, flatShading: true });
  const furDark = matte('#4a2c19', { roughness: 1, flatShading: true });
  const snoutMat = matte('#b88a62', { roughness: 0.95, flatShading: true });
  const darkMat = matte('#1b110b', { roughness: 0.55 });
  const toothMat = matte('#f4efe2', { roughness: 0.4 });

  addBlob(group, ICO_GEO, fur, 0.7, 0.56, 0.98, 0, 0.98, 0.22);
  addBlob(group, ICO_GEO, fur, 0.68, 0.56, 0.64, 0, 1.18, -0.24);
  addBlob(group, ICO_GEO, furDark, 0.52, 0.44, 0.48, 0, 1.04, 0.86);
  addBlob(group, SPHERE_GEO, furDark, 0.15, 0.15, 0.15, 0, 1.2, 1.12);
  // Pale chest ruff peeks out between the shoulders from behind.
  addBlob(group, ICO_GEO, snoutMat, 0.24, 0.2, 0.3, 0, 0.72, -0.58).castShadow = false;

  // Head carried high above the shoulder hump so ears + muzzle read from behind.
  const head = new THREE.Group();
  head.position.set(0, 1.86, -0.76);
  group.add(head);
  addBlob(head, ICO_GEO, fur, 0.45, 0.38, 0.43, 0, 0, 0);
  addBlob(head, SPHERE_GEO, fur, 0.27, 0.13, 0.17, 0, 0.31, 0.03);
  addBlob(head, ICO_GEO, snoutMat, 0.245, 0.19, 0.32, 0, -0.09, -0.37);
  addBlob(head, SPHERE_GEO, darkMat, 0.09, 0.075, 0.075, 0, -0.05, -0.67);
  for (const side of [-1, 1]) {
    const ear = addBlob(head, ICO_GEO, furDark, 0.125, 0.14, 0.085, side * 0.31, 0.37, 0.08);
    ear.rotation.z = side * 0.18;
    addBlob(head, ICO_GEO, snoutMat, 0.07, 0.08, 0.045, side * 0.315, 0.36, 0.02).castShadow = false;
    addBlob(head, SPHERE_GEO, darkMat, 0.046, 0.046, 0.04, side * 0.19, 0.08, -0.38);
    const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.11, 5), toothMat);
    tooth.position.set(side * 0.085, -0.18, -0.62);
    tooth.rotation.x = Math.PI;
    head.add(tooth);
  }
  const nose = addBlob(head, SPHERE_GEO, furDark, 0.165, 0.115, 0.13, 0, -0.045, -0.67);
  nose.castShadow = false;

  const legs: THREE.Group[] = [];
  const legSpecs: Array<[number, number, number]> = [
    [-0.33, 0.94, -0.28],
    [0.33, 0.94, -0.28],
    [-0.34, 0.9, 0.58],
    [0.34, 0.9, 0.58],
  ];
  for (const [x, y, z] of legSpecs) {
    const leg = buildBeastLeg(0.15, 0.84, fur, furDark);
    leg.position.set(x, y, z);
    group.add(leg);
    legs.push(leg);
  }

  group.scale.setScalar(0.84);
  group.visible = false;
  return { group, legs, head, headBaseZ: head.position.z };
}

function buildDog(): BeastRig {
  const group = new THREE.Group();
  const grey = matte('#6d7888', { roughness: 0.95, flatShading: true });
  const white = matte('#eef2f6', { roughness: 0.95, flatShading: true });
  const dark = matte('#252b35', { roughness: 0.85 });
  const eyeMat = matte('#8fe8ff', { roughness: 0.2, emissive: '#2f9cc7', emissiveIntensity: 0.6 });
  const collarMat = matte('#e5484d', { roughness: 0.6 });

  addBlob(group, ICO_GEO, grey, 0.34, 0.36, 0.7, 0, 0.68, 0.18);
  addBlob(group, ICO_GEO, white, 0.315, 0.34, 0.36, 0, 0.67, -0.22);
  addBlob(group, ICO_GEO, grey, 0.26, 0.27, 0.32, 0, 0.74, 0.64);
  const tail = addBlob(group, ICO_GEO, white, 0.1, 0.14, 0.42, 0, 1.0, 0.92);
  tail.rotation.x = -0.65;

  const head = new THREE.Group();
  head.position.set(0, 0.95, -0.52);
  group.add(head);
  addBlob(head, ICO_GEO, white, 0.28, 0.26, 0.28, 0, 0, 0);
  addBlob(head, ICO_GEO, grey, 0.29, 0.19, 0.22, 0, 0.1, 0.04);
  addBlob(head, ICO_GEO, white, 0.165, 0.14, 0.25, 0, -0.065, -0.26);
  addBlob(head, SPHERE_GEO, dark, 0.062, 0.052, 0.05, 0, -0.035, -0.46);
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.25, 4), dark);
    ear.position.set(side * 0.16, 0.27, 0.06);
    ear.rotation.z = -side * 0.16;
    ear.castShadow = true;
    head.add(ear);
    addBlob(head, SPHERE_GEO, eyeMat, 0.036, 0.036, 0.03, side * 0.12, 0.055, -0.235).castShadow = false;
  }
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.042, 6, 14), collarMat);
  collar.position.set(0, -0.12, 0.19);
  collar.castShadow = true;
  head.add(collar);

  const legs: THREE.Group[] = [];
  const legSpecs: Array<[number, number, number]> = [
    [-0.18, 0.56, -0.24],
    [0.18, 0.56, -0.24],
    [-0.18, 0.54, 0.46],
    [0.18, 0.54, 0.46],
  ];
  for (const [x, y, z] of legSpecs) {
    const leg = buildBeastLeg(0.088, 0.56, grey, white);
    leg.position.set(x, y, z);
    group.add(leg);
    legs.push(leg);
  }

  group.scale.setScalar(1.0);
  group.visible = false;
  return { group, legs, head, headBaseZ: head.position.z };
}

/* -------------------------------------------------------------------------- */
/*  World class                                                                */
/* -------------------------------------------------------------------------- */

interface TerrainChunk {
  group: THREE.Group;
  terrain: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  trunks: THREE.InstancedMesh;
  canopies: THREE.InstancedMesh;
  index: number;
}

interface ObstacleVisual {
  group: THREE.Group;
  spinner: THREE.Object3D;
}

interface ChasmVisual {
  dispose(): void;
  group: THREE.Group;
}

interface BurstParticle {
  life: number;
  maxLife: number;
  velocity: THREE.Vector3;
  color: THREE.Color;
}

const BURST_COUNT = 56;
const SNOW_COUNT = 520;

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    float t = smoothstep(-0.03, 0.68, dir.y);
    vec3 col = mix(uHorizon, uTop, pow(t, 0.85));
    float sun = max(dot(dir, normalize(uSunDir)), 0.0);
    col += uGlow * (pow(sun, 22.0) * 0.35 + pow(sun, 6.0) * 0.12);
    float below = smoothstep(0.0, -0.3, dir.y);
    col = mix(col, uHorizon * 0.6, below * 0.55);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class AlpineWorld {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly fog: THREE.Fog;

  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly sunTarget = new THREE.Vector3();

  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly canopyMaterial: THREE.MeshStandardMaterial;
  private readonly trunkMaterial: THREE.MeshStandardMaterial;
  private readonly boulderMat: THREE.MeshStandardMaterial;
  private readonly iceMat: THREE.MeshStandardMaterial;
  private readonly iceShardMat: THREE.MeshStandardMaterial;

  private skyRig!: THREE.Group;
  private skyMat!: THREE.ShaderMaterial;
  private starsMat!: THREE.PointsMaterial;
  private sunDiscMat!: THREE.MeshBasicMaterial;

  private roadTexture!: THREE.CanvasTexture;
  private roadMesh!: THREE.Mesh;
  private readonly chunks: TerrainChunk[] = [];
  private postMesh!: THREE.InstancedMesh;
  private postCapMesh!: THREE.InstancedMesh;

  private rider!: RiderRig;
  private riderShadow!: THREE.Mesh;
  private riderShadowMat!: THREE.MeshBasicMaterial;
  private bear!: BeastRig;
  private dog!: BeastRig;
  private dogB!: BeastRig;
  private dogC!: BeastRig;

  private readonly obstacleVisuals = new Map<number, ObstacleVisual>();
  private readonly chasmVisuals = new Map<number, ChasmVisual>();
  private chasmRockGeo!: THREE.DodecahedronGeometry;
  private chasmRiverMat!: THREE.MeshBasicMaterial;
  private chasmCoreMat!: THREE.MeshBasicMaterial;

  private snowMat!: THREE.PointsMaterial;
  private snowPoints!: THREE.Points;
  private snowPositions!: Float32Array;
  private snowFall!: Float32Array;
  private snowDrift!: Float32Array;

  private fxPoints!: THREE.Points;
  private fxPositions!: Float32Array;
  private fxColors!: Float32Array;
  private readonly fxParticles: BurstParticle[] = [];
  private fxCursor = 0;

  private readonly currentLook: MutableLook;
  private cameraShake = 0;
  private chaseBlend = 0;
  private threatPhase = 0;
  private beastSide = 1;
  private beastZ = 2.2;
  private elapsed = 0;
  private lastState: GameState | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog(BIOME_LOOKS.meadow.fog, 45, 520);
    this.scene.fog = this.fog;
    this.camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 780);
    this.camera.position.set(0, 4.45, 8.9);

    this.hemi = new THREE.HemisphereLight(0xe8f6ff, 0x5b7a52, 1.15);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff2d6, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -28;
    this.sun.shadow.camera.right = 28;
    this.sun.shadow.camera.top = 30;
    this.sun.shadow.camera.bottom = -20;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 150;
    this.sun.shadow.bias = -0.0007;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.terrainMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 1, metalness: 0, flatShading: true,
    });
    this.canopyMaterial = matte(BIOME_LOOKS.meadow.foliageColor, { roughness: 1, flatShading: true });
    this.trunkMaterial = matte('#5a3c28', { roughness: 1, flatShading: true });
    this.boulderMat = matte('#7a6a5d', { roughness: 0.95, flatShading: true });
    this.iceMat = matte('#8fdcf5', {
      roughness: 0.16, metalness: 0.08, transparent: true, opacity: 0.8,
      emissive: '#1c769d', emissiveIntensity: 0.4, flatShading: true,
    });
    this.iceShardMat = matte('#d4f4ff', {
      roughness: 0.12, transparent: true, opacity: 0.86,
      emissive: '#2a8db5', emissiveIntensity: 0.35, flatShading: true,
    });

    this.currentLook = toMutableLook(BIOME_LOOKS.meadow);

    this.setupSky();
    this.setupRoad();
    this.setupTerrain();
    this.setupMountains();
    this.setupPosts();
    this.setupRider();
    this.setupBeasts();
    this.setupWeather();
    this.setupFx();
    this.chasmRockGeo = new THREE.DodecahedronGeometry(1, 0);
    this.chasmRiverMat = new THREE.MeshBasicMaterial({
      color: '#39d7ff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false, fog: true,
    });
    this.chasmCoreMat = new THREE.MeshBasicMaterial({
      color: '#c8fbff', transparent: true, opacity: 0.17, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false, fog: true,
    });

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    this.applyLook();
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.reset();
    const geometries = new Set<THREE.BufferGeometry>([this.chasmRockGeo]);
    const materials = new Set<THREE.Material>([
      this.chasmRiverMat, this.chasmCoreMat, this.boulderMat, this.iceMat, this.iceShardMat,
    ]);
    this.scene.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      if (object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line) {
        geometries.add(object.geometry);
        const material = object.material;
        for (const item of Array.isArray(material) ? material : [material]) materials.add(item);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    this.roadTexture.dispose();
    this.riderShadowMat.map?.dispose();
    this.sun.shadow.dispose();
    this.renderer.dispose();
  }

  private readonly handleResize = (): void => {
    const width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  private setupSky(): void {
    const uniforms = {
      uTop: { value: new THREE.Color('#3f8fd8') },
      uHorizon: { value: new THREE.Color('#d7ecf6') },
      uGlow: { value: new THREE.Color('#fff0c9') },
      uSunDir: { value: v3(-0.36, 0.27, -0.89).normalize() },
    };
    this.skyMat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.skyRig = new THREE.Group();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(600, 24, 14), this.skyMat);
    dome.renderOrder = -100;
    dome.frustumCulled = false;
    this.skyRig.add(dome);

    const starGeo = new THREE.BufferGeometry();
    const starPositions = new Float32Array(260 * 3);
    const rng = seededRng(0x51a7201);
    for (let i = 0; i < 260; i += 1) {
      const azimuth = rng() * Math.PI * 2;
      const elevation = 0.08 + rng() * 1.15;
      const radius = 575;
      starPositions[i * 3] = Math.cos(azimuth) * Math.cos(elevation) * radius;
      starPositions[i * 3 + 1] = Math.sin(elevation) * radius;
      starPositions[i * 3 + 2] = Math.sin(azimuth) * Math.cos(elevation) * radius;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starsMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 1.9, sizeAttenuation: false, transparent: true,
      opacity: 0, depthWrite: false, depthTest: false, fog: false,
    });
    const stars = new THREE.Points(starGeo, this.starsMat);
    stars.renderOrder = -99;
    stars.frustumCulled = false;
    this.skyRig.add(stars);

    this.sunDiscMat = new THREE.MeshBasicMaterial({
      color: 0xffe9bb, transparent: true, opacity: 0.94, fog: false, depthWrite: false, depthTest: false,
    });
    const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(20, 32), this.sunDiscMat);
    sunDisc.position.set(-190, 140, -470);
    sunDisc.lookAt(0, 20, 0);
    sunDisc.renderOrder = -98;
    this.skyRig.add(sunDisc);
    this.scene.add(this.skyRig);
  }

  private setupRoad(): void {
    this.roadTexture = createRoadTexture(this.renderer.capabilities.getMaxAnisotropy());
    const roadGeometry = new THREE.PlaneGeometry(ROAD_WIDTH, ROAD_LENGTH, 1, 1);
    roadGeometry.rotateX(-Math.PI / 2);
    const roadMaterial = new THREE.MeshStandardMaterial({
      map: this.roadTexture, roughness: 0.86, metalness: 0.06,
    });
    this.roadMesh = new THREE.Mesh(roadGeometry, roadMaterial);
    this.roadMesh.position.set(0, 0, 14 - ROAD_LENGTH / 2);
    this.roadMesh.receiveShadow = true;
    this.scene.add(this.roadMesh);
  }

  private terrainHeight(x: number, worldS: number): number {
    const ax = Math.abs(x);
    const flat = smoothstep(6.4, 11.5, ax);
    const wall = smoothstep(24, 84, ax);
    const broad = fbm(x * 0.055 + 11.3, worldS * 0.045 + 7.1);
    const detail = fbm(x * 0.13 + 3.7, worldS * 0.12 + 1.9);
    let h = -0.32;
    h += flat * (0.45 + 1.15 * broad + 0.45 * detail);
    h += flat * Math.max(0, ax - 6.5) * 0.075;
    h += wall * wall * (30 + 8 * broad);
    return h;
  }

  private setupTerrain(): void {
    for (let i = 0; i < CHUNK_COUNT; i += 1) {
      const geometry = new THREE.PlaneGeometry(TERRAIN_WIDTH, CHUNK_LENGTH + 0.7, 32, 6);
      geometry.rotateX(-Math.PI / 2);
      const colors = new Float32Array(geometry.attributes.position.count * 3);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

      const terrain = new THREE.Mesh(geometry, this.terrainMaterial);
      terrain.receiveShadow = true;
      terrain.frustumCulled = false;

      const group = new THREE.Group();
      group.add(terrain);

      const trunks = new THREE.InstancedMesh(TRUNK_GEO, this.trunkMaterial, 12);
      trunks.castShadow = true;
      trunks.frustumCulled = false;
      trunks.count = 0;
      group.add(trunks);

      const canopies = new THREE.InstancedMesh(CANOPY_GEO, this.canopyMaterial, 24);
      canopies.castShadow = true;
      canopies.frustumCulled = false;
      canopies.count = 0;
      group.add(canopies);

      this.scene.add(group);
      this.chunks.push({ group, terrain, trunks, canopies, index: Number.MIN_SAFE_INTEGER });
    }
  }

  private rebuildChunk(chunk: TerrainChunk, index: number): void {
    chunk.index = index;
    const centerS = (index + 0.5) * CHUNK_LENGTH;
    const startS = index * CHUNK_LENGTH;
    const geometry = chunk.terrain.geometry;
    const positions = geometry.attributes.position as THREE.BufferAttribute;
    const colors = geometry.attributes.color as THREE.BufferAttribute;

    const grassA = new THREE.Color('#567f4d');
    const grassB = new THREE.Color('#7f9f61');
    const rock = new THREE.Color('#8a837c');
    const snow = new THREE.Color('#eff5fb');

    for (let i = 0; i < positions.count; i += 1) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      const worldS = centerS - z;
      const h = this.terrainHeight(x, worldS);
      positions.setY(i, h);

      const ax = Math.abs(x);
      const n = fbm(x * 0.07 + 5.1, worldS * 0.06 + 2.3);
      const snowLine = 10.5 + (n - 0.5) * 5.5;
      const rockLine = 2.4 + n * 2.2;
      if (h > snowLine) {
        tmpColorA.copy(rock).lerp(snow, smoothstep(snowLine, snowLine + 3.5, h));
      } else if (h > rockLine || ax < 8.4) {
        tmpColorA.copy(rock).multiplyScalar(0.86 + 0.24 * n);
      } else {
        tmpColorA.copy(grassA).lerp(grassB, clampValue((n - 0.22) * 1.6, 0, 1));
      }
      colors.setXYZ(i, tmpColorA.r, tmpColorA.g, tmpColorA.b);
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    const rng = seededRng((Math.imul(index + 7919, 2654435761) ^ 0x9e3779b9) >>> 0);
    let treeCount = 0;
    let canopyCount = 0;
    for (let t = 0; t < 10; t += 1) {
      const side = rng() < 0.5 ? -1 : 1;
      const x = side * (10.5 + rng() * 36);
      const worldS = startS + rng() * CHUNK_LENGTH;
      const y = this.terrainHeight(x, worldS);
      if (y > 8.4) continue;
      const scale = 0.78 + rng() * 0.75;
      const zLocal = centerS - worldS;
      const rot = rng() * Math.PI * 2;

      dummyObject.position.set(x, y - 0.12, zLocal);
      dummyObject.rotation.set(0, rot, 0);
      dummyObject.scale.set(scale, scale, scale);
      dummyObject.updateMatrix();
      chunk.trunks.setMatrixAt(treeCount, dummyObject.matrix);

      dummyObject.position.set(x, y + 0.62 * scale, zLocal);
      dummyObject.rotation.set(0, rot + 0.4, 0);
      dummyObject.scale.set(scale, scale, scale);
      dummyObject.updateMatrix();
      chunk.canopies.setMatrixAt(canopyCount, dummyObject.matrix);
      canopyCount += 1;

      const upper = scale * 0.64;
      dummyObject.position.set(x, y + 2.35 * scale, zLocal);
      dummyObject.rotation.set(0, rot + 0.9, 0);
      dummyObject.scale.set(upper, upper * 1.12, upper);
      dummyObject.updateMatrix();
      chunk.canopies.setMatrixAt(canopyCount, dummyObject.matrix);
      canopyCount += 1;
      treeCount += 1;
    }
    chunk.trunks.count = treeCount;
    chunk.canopies.count = canopyCount;
    chunk.trunks.instanceMatrix.needsUpdate = true;
    chunk.canopies.instanceMatrix.needsUpdate = true;
  }

  private setupMountains(): void {
    const peaks: Array<[number, number, number, number]> = [
      [-205, -380, 95, 155],
      [-125, -360, 82, 130],
      [-62, -340, 54, 98],
      [68, -342, 55, 102],
      [132, -370, 86, 140],
      [205, -360, 92, 150],
      [-18, -520, 125, 215],
      [35, -505, 100, 180],
      [-88, -275, 34, 46],
      [92, -280, 36, 50],
    ];
    const rockMat = matte('#5e6e8b', { roughness: 1, flatShading: true });
    const snowMat = matte('#f3f7ff', { roughness: 0.92, flatShading: true });

    peaks.forEach(([x, z, radius, height], i) => {
      const group = new THREE.Group();
      const rock = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 6, 2), rockMat);
      rock.position.y = height / 2 - 8;
      rock.rotation.y = i * 0.73;
      group.add(rock);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.43, height * 0.41, 6, 1), snowMat);
      cap.position.y = -8 + height * 0.6 + height * 0.205;
      cap.rotation.y = i * 0.73 + 0.15;
      group.add(cap);

      group.position.set(x, 0, z);
      this.scene.add(group);
    });
  }

  private setupPosts(): void {
    const count = POST_COUNT * 2;
    const postGeo = new THREE.BoxGeometry(0.12, 1.1, 0.12);
    postGeo.translate(0, 0.55, 0);
    const capGeo = new THREE.BoxGeometry(0.17, 0.14, 0.17);
    capGeo.translate(0, 1.09, 0);

    const postMat = matte('#f1ecdf', { roughness: 0.85 });
    const capMat = matte('#ff8a3d', { roughness: 0.5, emissive: '#ff6a1a', emissiveIntensity: 0.65 });
    this.postMesh = new THREE.InstancedMesh(postGeo, postMat, count);
    this.postCapMesh = new THREE.InstancedMesh(capGeo, capMat, count);
    this.postMesh.frustumCulled = false;
    this.postCapMesh.frustumCulled = false;
    this.scene.add(this.postMesh, this.postCapMesh);
    this.updatePosts(0);
  }

  private updatePosts(distance: number): void {
    const firstIndex = Math.floor(distance / POST_SPACING);
    const baseS = firstIndex * POST_SPACING;
    for (let i = 0; i < POST_COUNT; i += 1) {
      const s = baseS + i * POST_SPACING;
      const z = -(s - distance);
      for (let sideIndex = 0; sideIndex < 2; sideIndex += 1) {
        const side = sideIndex === 0 ? -1 : 1;
        const index = i * 2 + sideIndex;
        dummyObject.position.set(side * 5.62, 0, z + (sideIndex === 0 ? 0 : 1.4));
        dummyObject.rotation.set(0, 0, 0);
        dummyObject.scale.set(1, 1, 1);
        dummyObject.updateMatrix();
        this.postMesh.setMatrixAt(index, dummyObject.matrix);
        this.postCapMesh.setMatrixAt(index, dummyObject.matrix);
      }
    }
    this.postMesh.instanceMatrix.needsUpdate = true;
    this.postCapMesh.instanceMatrix.needsUpdate = true;
  }

  private setupRider(): void {
    this.rider = buildRider();
    this.scene.add(this.rider.root);

    this.riderShadowMat = new THREE.MeshBasicMaterial({
      map: createBlobShadowTexture(), transparent: true, opacity: 0.55, depthWrite: false, color: 0x000000,
    });
    const shadowGeometry = new THREE.PlaneGeometry(1.4, 2.5);
    shadowGeometry.rotateX(-Math.PI / 2);
    this.riderShadow = new THREE.Mesh(shadowGeometry, this.riderShadowMat);
    this.riderShadow.position.set(0, 0.022, 0.04);
    this.riderShadow.renderOrder = 1;
    this.scene.add(this.riderShadow);
  }

  private setupBeasts(): void {
    this.bear = buildBear();
    this.dog = buildDog();
    this.dogB = buildDog();
    this.dogC = buildDog();
    this.dog.group.scale.setScalar(1.04);
    this.dogB.group.scale.setScalar(0.9);
    this.dogC.group.scale.setScalar(0.78);
    this.scene.add(this.bear.group, this.dog.group, this.dogB.group, this.dogC.group);
  }

  private setupWeather(): void {
    this.snowPositions = new Float32Array(SNOW_COUNT * 3);
    this.snowFall = new Float32Array(SNOW_COUNT);
    this.snowDrift = new Float32Array(SNOW_COUNT);
    const rng = seededRng(0x5e0f1a);
    for (let i = 0; i < SNOW_COUNT; i += 1) {
      this.snowPositions[i * 3] = (rng() * 2 - 1) * 38;
      this.snowPositions[i * 3 + 1] = rng() * 28;
      this.snowPositions[i * 3 + 2] = 12 - rng() * 70;
      this.snowFall[i] = 1.5 + rng() * 2.6;
      this.snowDrift[i] = rng() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    this.snowMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 0.19, transparent: true, opacity: 0.3,
      depthWrite: false, sizeAttenuation: true, fog: true,
    });
    this.snowPoints = new THREE.Points(geometry, this.snowMat);
    this.snowPoints.frustumCulled = false;
    this.scene.add(this.snowPoints);
  }

  private setupFx(): void {
    this.fxPositions = new Float32Array(BURST_COUNT * 3);
    this.fxColors = new Float32Array(BURST_COUNT * 3);
    for (let i = 0; i < BURST_COUNT; i += 1) {
      this.fxPositions[i * 3 + 1] = -999;
      this.fxParticles.push({ life: 0, maxLife: 1, velocity: new THREE.Vector3(), color: new THREE.Color() });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.fxPositions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.fxColors, 3));
    const material = new THREE.PointsMaterial({
      size: 0.22, vertexColors: true, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    this.fxPoints = new THREE.Points(geometry, material);
    this.fxPoints.frustumCulled = false;
    this.fxPoints.renderOrder = 3;
    this.scene.add(this.fxPoints);
  }

  private applyLook(): void {
    const look = this.currentLook;
    const uniforms = this.skyMat.uniforms;
    (uniforms.uTop.value as THREE.Color).copy(look.skyTop);
    (uniforms.uHorizon.value as THREE.Color).copy(look.skyHorizon);
    (uniforms.uGlow.value as THREE.Color).copy(look.glow);

    this.fog.color.copy(look.fog);
    this.hemi.color.copy(look.hemiSky);
    this.hemi.groundColor.copy(look.hemiGround);
    this.hemi.intensity = look.hemiIntensity;
    this.sun.color.copy(look.sunColor);
    this.sun.intensity = look.sunIntensity;
    this.terrainMaterial.color.copy(look.terrainTint);
    this.canopyMaterial.color.copy(look.foliageColor);
    this.snowMat.opacity = look.snowOpacity;
    this.snowPoints.visible = look.snowOpacity > 0.02;
    this.starsMat.opacity = look.stars;
    this.sunDiscMat.color.copy(look.glow);
    this.renderer.toneMappingExposure = look.exposure;
  }

  /* ---------------------------------------------------------------------- */
  /*  Restart + per-frame update                                             */
  /* ---------------------------------------------------------------------- */

  /** Clear transient entities and feedback so a fresh run starts visually clean. */
  reset(): void {
    for (const [, visual] of this.obstacleVisuals) this.scene.remove(visual.group);
    this.obstacleVisuals.clear();
    for (const visual of this.chasmVisuals.values()) visual.dispose();
    this.chasmVisuals.clear();
    for (let i = 0; i < BURST_COUNT; i += 1) {
      const particle = this.fxParticles[i];
      particle.life = 0;
      this.fxPositions[i * 3 + 1] = -999;
      this.fxColors[i * 3] = 0;
      this.fxColors[i * 3 + 1] = 0;
      this.fxColors[i * 3 + 2] = 0;
    }
    const geometry = this.fxPoints.geometry;
    (geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    this.fxCursor = 0;
    this.cameraShake = 0;
    this.chaseBlend = 0;
    this.threatPhase = 0;
    this.beastSide = 1;
    this.beastZ = 2.2;
    this.lastState = null;
    this.bear.group.visible = false;
    this.dog.group.visible = false;
    this.dogB.group.visible = false;
    this.dogC.group.visible = false;
  }

  update(state: GameState, dtReal: number, elapsed: number): void {
    const dt = clampValue(dtReal, 0, 0.1);
    this.lastState = state;
    this.elapsed = elapsed;

    // Smooth biome transition.
    lerpLook(this.currentLook, BIOME_LOOKS[state.segmentBiome], 1 - Math.exp(-dt * 1.15));
    this.applyLook();

    // Scrolling surfaces.
    this.roadTexture.offset.y = -((state.distance / ROAD_TILE_METERS) % 1);
    this.updateChunks(state.distance);
    this.updatePosts(state.distance);

    // Rider and blob shadow.
    poseRider(this.rider, state);
    const shrink = clampValue(1 - state.jumpHeight * 0.15, 0.38, 1);
    this.riderShadow.position.set(state.lateralX, 0.022, 0.04);
    this.riderShadow.scale.set(shrink, shrink, 1);
    this.riderShadowMat.opacity = 0.55 * clampValue(1 - state.jumpHeight * 0.2, 0.22, 1);

    // Dynamic entities.
    this.updateObstacles(state, elapsed);
    this.updateChasms(state, elapsed);
    this.updateBeast(state, dt);
    this.updateSnow(state, dt);
    this.updateBursts(dt);

    // Sun and sky follow the action.
    const target = this.sunTarget.set(state.lateralX * 0.15, 0, -8);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).add(tmpA.set(-34, 58, -18));
    this.skyRig.position.set(this.camera.position.x, 0, this.camera.position.z);

    // Camera: chase framing, speed FOV and impact shake.
    const chaseTarget = state.threat.active ? 1 : 0;
    this.chaseBlend += (chaseTarget - this.chaseBlend) * (1 - Math.exp(-dt * 3.2));
    const desiredX = state.lateralX * 0.32 + state.steer * 0.34;
    const desiredY = 4.45 - 0.28 * this.chaseBlend + state.jumpHeight * 0.1;
    const desiredZ = 8.9 + 1.45 * this.chaseBlend;
    const posBlend = 1 - Math.exp(-dt * 5.5);
    this.camera.position.x += (desiredX - this.camera.position.x) * posBlend;
    this.camera.position.y += (desiredY - this.camera.position.y) * (1 - Math.exp(-dt * 4));
    this.camera.position.z += (desiredZ - this.camera.position.z) * posBlend;

    const shake = this.cameraShake;
    if (shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * shake * 0.55;
      this.camera.position.y += (Math.random() - 0.5) * shake * 0.4;
      this.camera.position.z += (Math.random() - 0.5) * shake * 0.25;
    }
    this.cameraShake = Math.max(0, shake - dt * 3.4 - shake * dt * 3.5);
    this.camera.lookAt(state.lateralX * 0.42, 1.55 + state.jumpHeight * 0.22 - 0.12 * this.chaseBlend, -13);

    const targetFov = 58 + (state.sprinting ? 4.5 : 0) + this.chaseBlend * 2 + (state.airborne ? 2 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-dt * 5));
      this.camera.updateProjectionMatrix();
    }

    this.renderer.render(this.scene, this.camera);
  }

  private updateChunks(distance: number): void {
    const baseIndex = Math.floor(distance / CHUNK_LENGTH);
    for (let i = 0; i < this.chunks.length; i += 1) {
      const wanted = baseIndex - CHUNK_BEHIND + i;
      const slot = ((wanted % this.chunks.length) + this.chunks.length) % this.chunks.length;
      const chunk = this.chunks[slot];
      if (chunk.index !== wanted) this.rebuildChunk(chunk, wanted);
      const centerS = (chunk.index + 0.5) * CHUNK_LENGTH;
      chunk.group.position.z = -(centerS - distance);
    }
  }

  private updateSnow(state: GameState, dt: number): void {
    if (!this.snowPoints.visible) return;
    const positions = this.snowPositions;
    const cameraPush = state.phase === 'riding' ? state.speed * 0.62 : 2.2;
    for (let i = 0; i < SNOW_COUNT; i += 1) {
      const idx = i * 3;
      positions[idx] += (Math.sin(this.elapsed * 0.7 + this.snowDrift[i]) * 0.45 + 0.4) * dt;
      positions[idx + 1] -= this.snowFall[i] * dt;
      positions[idx + 2] += (cameraPush + 1.8) * dt;
      if (positions[idx + 1] < -0.2 || positions[idx + 2] > 15 || Math.abs(positions[idx]) > 42) {
        positions[idx] = (Math.random() * 2 - 1) * 38;
        positions[idx + 1] = 15 + Math.random() * 14;
        positions[idx + 2] = -14 - Math.random() * 62;
      }
    }
    (this.snowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  /* ---------------------------------------------------------------------- */
  /*  Burst particles + public feedback hooks                                */
  /* ---------------------------------------------------------------------- */

  pulse(kind: 'hit' | 'catch' | 'jump' | 'clear'): void {
    const state = this.lastState;
    const x = state?.lateralX ?? 0;
    const jy = state?.jumpHeight ?? 0;

    if (kind === 'hit' || kind === 'catch') {
      this.cameraShake = Math.max(this.cameraShake, kind === 'catch' ? 1.15 : 0.82);
      this.spawnBurst(
        tmpA.set(x, 1.05 + jy, -0.1),
        kind === 'catch' ? 28 : 20,
        ['#ffd27a', '#ff9a4d', '#ffe8b0', '#c9d6e6'],
        2.1, 6.2, 0.32, 0.72, 1.9,
      );
    } else if (kind === 'jump') {
      this.spawnBurst(
        tmpA.set(x, 0.12, 0.28),
        12,
        ['#eef6ff', '#c9dced', '#b7c7d9', '#ffffff'],
        0.8, 2.3, 0.28, 0.58, 1.1,
      );
    } else {
      this.spawnBurst(
        tmpA.set(x, 1.35 + jy, -0.7),
        18,
        ['#7df2ff', '#c8fbff', '#ffffff', '#68d8ff'],
        1.4, 4.4, 0.34, 0.72, 1.8,
      );
    }
  }

  private spawnBurst(
    origin: THREE.Vector3,
    count: number,
    palette: string[],
    speedMin: number,
    speedMax: number,
    lifeMin: number,
    lifeMax: number,
    upward: number,
  ): void {
    for (let n = 0; n < count; n += 1) {
      const index = this.fxCursor;
      this.fxCursor = (this.fxCursor + 1) % BURST_COUNT;
      const particle = this.fxParticles[index];
      particle.maxLife = lifeMin + Math.random() * (lifeMax - lifeMin);
      particle.life = particle.maxLife;
      particle.color.set(palette[Math.floor(Math.random() * palette.length)]);
      const speed = speedMin + Math.random() * (speedMax - speedMin);
      tmpB.set(Math.random() * 2 - 1, Math.random() * 1.4 - 0.4, Math.random() * 2 - 1).normalize();
      particle.velocity.copy(tmpB).multiplyScalar(speed);
      particle.velocity.y += upward;
      this.fxPositions[index * 3] = origin.x + (Math.random() - 0.5) * 0.5;
      this.fxPositions[index * 3 + 1] = origin.y + (Math.random() - 0.5) * 0.3;
      this.fxPositions[index * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.5;
    }
  }

  private updateBursts(dt: number): void {
    let changed = false;
    for (let i = 0; i < BURST_COUNT; i += 1) {
      const p = this.fxParticles[i];
      if (p.life <= 0) continue;
      changed = true;
      p.life -= dt;
      const idx = i * 3;
      if (p.life <= 0) {
        this.fxPositions[idx + 1] = -999;
        this.fxColors[idx] = 0;
        this.fxColors[idx + 1] = 0;
        this.fxColors[idx + 2] = 0;
        continue;
      }
      p.velocity.y -= 9.5 * dt;
      p.velocity.multiplyScalar(1 - Math.min(0.5, dt * 1.3));
      this.fxPositions[idx] += p.velocity.x * dt;
      this.fxPositions[idx + 1] += p.velocity.y * dt;
      this.fxPositions[idx + 2] += p.velocity.z * dt;
      const fade = clampValue(p.life / p.maxLife, 0, 1);
      const shine = fade * fade * 1.6;
      this.fxColors[idx] = p.color.r * shine;
      this.fxColors[idx + 1] = p.color.g * shine;
      this.fxColors[idx + 2] = p.color.b * shine;
    }
    if (changed) {
      const geometry = this.fxPoints.geometry;
      (geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Obstacles                                                              */
  /* ---------------------------------------------------------------------- */

  private createObstacleVisual(obstacle: Obstacle): ObstacleVisual {
    const group = new THREE.Group();

    if (obstacle.kind === 'boulder') {
      const rock = new THREE.Mesh(this.chasmRockGeo, this.boulderMat);
      rock.scale.set(obstacle.radius * 1.08, obstacle.radius * 0.9, obstacle.radius * 1.02);
      rock.position.y = obstacle.radius * 0.82;
      rock.castShadow = true;
      rock.receiveShadow = true;
      group.add(rock);
      return { group, spinner: rock };
    }

    const spinner = new THREE.Group();
    spinner.rotation.y = Math.sin(obstacle.phase) * 0.3;
    const slab = new THREE.Mesh(BOX_GEO, this.iceMat);
    slab.scale.set(obstacle.radius * 2.08, 0.68, 0.95);
    slab.position.y = 0.34;
    slab.castShadow = true;
    slab.receiveShadow = true;
    spinner.add(slab);

    const chunkLeft = new THREE.Mesh(this.chasmRockGeo, this.iceShardMat);
    chunkLeft.scale.set(obstacle.radius * 0.42, 0.34, 0.36);
    chunkLeft.position.set(-obstacle.radius * 0.82, 0.27, 0.34);
    chunkLeft.rotation.set(0.3, 0.5, 0.2);
    chunkLeft.castShadow = true;
    spinner.add(chunkLeft);

    const chunkRight = new THREE.Mesh(this.chasmRockGeo, this.iceShardMat);
    chunkRight.scale.set(obstacle.radius * 0.36, 0.3, 0.32);
    chunkRight.position.set(obstacle.radius * 0.86, 0.24, -0.28);
    chunkRight.rotation.set(0.1, 1.1, 0.35);
    chunkRight.castShadow = true;
    spinner.add(chunkRight);

    group.add(spinner);
    return { group, spinner };
  }

  private updateObstacles(state: GameState, elapsed: number): void {
    const seen = new Set<number>();
    for (const obstacle of state.obstacles) {
      let visual = this.obstacleVisuals.get(obstacle.id);
      if (!visual) {
        visual = this.createObstacleVisual(obstacle);
        this.obstacleVisuals.set(obstacle.id, visual);
        this.scene.add(visual.group);
      }
      visual.group.position.set(obstacle.x, 0, -(obstacle.s - state.distance));
      if (obstacle.kind === 'boulder') {
        visual.spinner.rotation.set(obstacle.rotation * 0.85, obstacle.phase, obstacle.rotation);
      } else {
        visual.spinner.rotation.y =
          Math.sin(obstacle.phase) * 0.3 + Math.sin(elapsed * 1.7 + obstacle.phase) * 0.035;
      }
      seen.add(obstacle.id);
    }

    for (const [id, visual] of this.obstacleVisuals) {
      if (!seen.has(id)) {
        this.scene.remove(visual.group);
        this.obstacleVisuals.delete(id);
      }
    }
    this.iceMat.emissiveIntensity = 0.4 + Math.sin(elapsed * 3.1) * 0.1;
  }

  /* ---------------------------------------------------------------------- */
  /*  Chasms                                                                 */
  /* ---------------------------------------------------------------------- */

  private createChasmVisual(chasm: Chasm): ChasmVisual {
    const gap = Math.max(1, chasm.endS - chasm.startS);
    const half = gap / 2;
    const group = new THREE.Group();
    const rng = seededRng(Math.max(1, Math.floor(chasm.seed * 0xffffffff)));

    const cols = 18;
    const rows = 4;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const edge = [0.016, 0.04, 0.065];
    const deep = [0.0025, 0.005, 0.013];

    for (let c = 0; c <= cols; c += 1) {
      const x = -6.55 + (13.1 * c) / cols;
      const nearZ = half + (rng() - 0.5) * 1.0;
      const farZ = -half + (rng() - 0.5) * 1.0;
      const zs = [nearZ, half * 0.3 + (rng() - 0.5) * 0.2, -half * 0.3 + (rng() - 0.5) * 0.2, farZ];
      for (let r = 0; r < rows; r += 1) {
        positions.push(x, 0.04, zs[r]);
        const col = r === 0 || r === rows - 1 ? edge : deep;
        colors.push(col[0], col[1], col[2]);
      }
    }
    for (let c = 0; c < cols; c += 1) {
      for (let r = 0; r < rows - 1; r += 1) {
        const a = c * rows + r;
        const b = (c + 1) * rows + r;
        indices.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const hole = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide, toneMapped: false, fog: true,
      }),
    );
    group.add(hole);

    const river = new THREE.Mesh(new THREE.PlaneGeometry(12.8, gap * 0.22), this.chasmRiverMat);
    river.rotation.x = -Math.PI / 2;
    river.position.y = 0.052;
    group.add(river);
    const core = new THREE.Mesh(new THREE.PlaneGeometry(6.4, gap * 0.09), this.chasmCoreMat);
    core.rotation.x = -Math.PI / 2;
    core.position.y = 0.058;
    group.add(core);

    for (let i = 0; i < 7; i += 1) {
      const x = clampValue(-5.8 + i * 1.93 + (rng() - 0.5) * 0.8, -6.1, 6.1);
      for (const edgeSign of [1, -1]) {
        const tooth = new THREE.Mesh(this.chasmRockGeo, this.boulderMat);
        const size = 0.3 + rng() * 0.36;
        tooth.scale.set(size * 1.25, size * 0.62, size * 0.82);
        tooth.position.set(x, 0.1, edgeSign * (half + 0.16 + rng() * 0.28));
        tooth.rotation.set(rng() * 0.7, rng() * 3, rng() * 0.5);
        tooth.castShadow = true;
        group.add(tooth);
      }
    }

    return {
      group,
      dispose() {
        group.removeFromParent();
        hole.geometry.dispose();
        hole.material.dispose();
        river.geometry.dispose();
        core.geometry.dispose();
      },
    };
  }

  private updateChasms(state: GameState, elapsed: number): void {
    const seen = new Set<number>();
    for (const chasm of state.chasms) {
      let visual = this.chasmVisuals.get(chasm.id);
      if (!visual) {
        visual = this.createChasmVisual(chasm);
        this.chasmVisuals.set(chasm.id, visual);
        this.scene.add(visual.group);
      }
      const centerS = (chasm.startS + chasm.endS) * 0.5;
      visual.group.position.z = -(centerS - state.distance);
      seen.add(chasm.id);
    }
    for (const [id, visual] of this.chasmVisuals) {
      if (!seen.has(id)) {
        visual.dispose();
        this.chasmVisuals.delete(id);
      }
    }
    this.chasmRiverMat.opacity = 0.22 + Math.sin(elapsed * 3.2) * 0.07;
    this.chasmCoreMat.opacity = 0.17 + Math.sin(elapsed * 4.4 + 1) * 0.06;
  }

  /* ---------------------------------------------------------------------- */
  /*  Pursuing beast                                                         */
  /* ---------------------------------------------------------------------- */

  private poseBeast(
    rig: BeastRig,
    x: number,
    z: number,
    phase: number,
    facing: number,
    bounce: number,
    lungeAmount: number,
  ): void {
    rig.group.position.set(x, 0, z);
    rig.group.position.y = Math.abs(Math.sin(phase * 0.5)) * bounce + Math.sin(phase * 1.1) * 0.015;
    rig.group.rotation.y = facing;
    rig.group.rotation.x = Math.sin(phase * 2) * 0.025;

    rig.legs[0].rotation.x = Math.sin(phase) * 0.72;
    rig.legs[1].rotation.x = Math.sin(phase + Math.PI) * 0.72;
    rig.legs[2].rotation.x = Math.sin(phase + Math.PI) * 0.72;
    rig.legs[3].rotation.x = Math.sin(phase) * 0.72;

    const lunge = Math.pow(Math.max(0, Math.sin(phase * 0.8)), 6) * lungeAmount;
    rig.head.position.z = rig.headBaseZ - lunge;
    rig.head.rotation.x = -lunge * 0.8;
  }

  private updateBeast(state: GameState, dt: number): void {
    const threat = state.threat;
    const kind: ThreatKind | null = threat.active ? threat.kind : null;
    const bearVisible = kind === 'bear';
    const dogVisible = kind === 'dog';
    this.bear.group.visible = bearVisible;
    this.dog.group.visible = dogVisible;
    this.dogB.group.visible = dogVisible;
    this.dogC.group.visible = dogVisible;
    if (kind === null) {
      this.threatPhase = 0;
      this.beastSide = 1;
      this.beastZ = 2.2;
      return;
    }

    const isDog = kind === 'dog';
    this.threatPhase += dt * (6.5 + state.speed * 0.42 + Math.max(0, threat.closingRate) * 1.5);
    const phase = this.threatPhase;

    // The camera trails the rider, so the literal route gap (0.7-7.2 m behind the
    // rear wheel) would sit behind the lens. Compress the gap into a visible band
    // just behind and beside the rider so the pursuer reads clearly on screen.
    const span = Math.max(0.5, threat.maxDistance - threat.catchThreshold);
    const danger = clampValue((threat.distance - threat.catchThreshold) / span, 0, 1);
    // Hysteresis + smoothing: the beast swings around behind the rider instead of popping sides.
    const targetSide =
      this.beastSide < 0
        ? state.lateralX > 0.55
          ? -1
          : 1
        : state.lateralX > 1.25
          ? -1
          : 1;
    this.beastSide += (targetSide - this.beastSide) * (1 - Math.exp(-dt * 4.5));
    const side = this.beastSide;
    const closeness = 1 - danger; // 1 = about to catch, 0 = comfortably ahead
    this.beastZ += (0.95 + danger * 1.95 - this.beastZ) * (1 - Math.exp(-dt * 6));
    const zBase = this.beastZ;
    const lungeSpeed = 1 + closeness * 0.9 + Math.max(0, threat.closingRate) * 0.25;

    if (isDog) {
      // Lead dog plus two pack mates loping in a loose wedge.
      const pack: Array<{ rig: BeastRig; lateral: number; zOffset: number; phaseShift: number }> = [
        { rig: this.dog, lateral: 1.55, zOffset: 0, phaseShift: 0 },
        { rig: this.dogB, lateral: 0.45, zOffset: -0.35, phaseShift: 2.1 },
        { rig: this.dogC, lateral: 2.6, zOffset: 0.28, phaseShift: 4.2 },
      ];
      for (const member of pack) {
        const memberPhase = phase * lungeSpeed + member.phaseShift;
        const x = clampValue(state.lateralX + side * member.lateral, -4.9, 4.9);
        const z = zBase + member.zOffset + Math.abs(Math.sin(memberPhase * 0.5)) * 0.22;
        const facing = clampValue((state.lateralX - x) * 0.12 + Math.sin(memberPhase * 0.37) * 0.06, -0.3, 0.3);
        this.poseBeast(member.rig, x, z, memberPhase, facing, 0.06 + closeness * 0.035, 0.16 + closeness * 0.14);
      }
      return;
    }

    // Grizzly: bigger, slower cadence, heavy lunge when the gap closes.
    const bearPhase = phase * (0.82 + closeness * 0.22);
    const x = clampValue(state.lateralX + side * 1.8, -4.8, 4.8);
    const z = zBase + Math.abs(Math.sin(bearPhase * 0.5)) * 0.2;
    // Yaw the grizzly in toward the rider so its raised head and shoulders read in three-quarter view.
    const facing = clampValue((x - state.lateralX) * 0.26, -0.44, 0.44);
    this.poseBeast(this.bear, x, z, bearPhase, facing, 0.095 + closeness * 0.045, 0.18 + closeness * 0.18);
  }
}




