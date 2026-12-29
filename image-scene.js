import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

/**
 * «إلى المجهول» — the story told with the original images in pics/.
 *
 * Each image is shown exactly as it is (no filter, no re-encoding), but it is
 * mapped onto a simple depth model of the place it shows: a box room for the two
 * interiors, a ground plane for the open landscapes. Seen from the camera's rest
 * position the image is unchanged; when the camera moves, near and far parts
 * shift against each other, so the picture reads as a space.
 *
 * Effects are real 3D objects placed in the same space: dust, the aircraft
 * crossing the window, missile trails, the strike on the house (flash, tremor,
 * the room becoming the damaged-home image, flying debris, dust), flames, smoke,
 * embers, the lights going out, marks of blood on the floor and walls, water
 * trucks arriving among the tents and the lantern of the last tent.
 *
 * Story progress is a beat from 0 to 10, one per chapter, driven by scroll.
 */

const LAST_BEAT = 10;
const IMG_ASPECT = 2816 / 1584;
const BASE_FOV = 47;
const TAN_V = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2));
const TAN_H = TAN_V * IMG_ASPECT;
// Slightly tighter than the image, so camera moves never reach its edges.
const OVERSCAN = 1.1;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rest-camera space point for image fractions (u right, v down) at distance d. */
function imagePoint(u, v, d, target = new THREE.Vector3()) {
  return target.set((2 * u - 1) * TAN_H * d, (1 - 2 * v) * TAN_V * d, -d);
}

/** Depth of a box room: back wall rectangle (u0…u1, v0…v1) at distance D. */
function roomDepth(u, v, room) {
  const { u0, u1, v0, v1, D } = room;
  const a = (2 * u - 1) * TAN_H;
  const b = (1 - 2 * v) * TAN_V;
  const xl = (2 * u0 - 1) * TAN_H * D;
  const xr = (2 * u1 - 1) * TAN_H * D;
  const yc = (1 - 2 * v0) * TAN_V * D;
  const yf = (1 - 2 * v1) * TAN_V * D;
  let d = D;
  if (a < 0 && xl < 0) d = Math.min(d, xl / a);
  if (a > 0 && xr > 0) d = Math.min(d, xr / a);
  if (b > 0 && yc > 0) d = Math.min(d, yc / b);
  if (b < 0 && yf < 0) d = Math.min(d, yf / b);
  return Math.max(0.9, d);
}

/** Depth of open ground with the horizon at vh; the sky sits far behind. */
function groundDepth(u, v, ground) {
  const { vh, near = 2.4, far = 70 } = ground;
  if (v <= vh + 0.002) return far;
  return clamp((near * (1 - vh)) / (v - vh), near, far);
}

function canvasTexture(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Depth models for each image, from where its walls, floor and horizon sit.
const DEPTH_MODELS = {
  '01-home': { kind: 'room', u0: 0.405, u1: 0.855, v0: 0.15, v1: 0.74, D: 6 },
  '02-damaged-home': { kind: 'room', u0: 0.29, u1: 0.725, v0: 0.14, v1: 0.65, D: 6 },
  '03-open-sand': { kind: 'ground', vh: 0.305, near: 2.2 },
  '04-tent-settlement': { kind: 'ground', vh: 0.39, near: 2.4 },
  '05-closing-scene': { kind: 'ground', vh: 0.69, near: 2.6 },
  // Illustrations with people: ground to a horizon, side walls converging on a
  // vanishing point, and each figure a soft cut-out at its own depth (back to front).
  school: { kind: 'street', vpu: 0.6, vh: 0.42, near: 2.6, kL: 1.8, kR: 1.4, far: 40, figures: [
    { u: 0.86, v: 0.25, ru: 0.14, rv: 0.3, d: 5 },
    { u: 0.07, v: 0.45, ru: 0.1, rv: 0.4, d: 3.6 },
    { u: 0.27, v: 0.56, ru: 0.13, rv: 0.46, d: 3.1 },
    { u: 0.45, v: 0.62, ru: 0.09, rv: 0.4, d: 3.3 },
  ] },
  road: { kind: 'street', vpu: 0.6, vh: 0.38, near: 2.6, kL: 1.6, kR: 1.0, far: 40, figures: [
    { u: 0.53, v: 0.42, ru: 0.07, rv: 0.13, d: 11 },
    { u: 0.22, v: 0.52, ru: 0.14, rv: 0.46, d: 3.0 },
    { u: 0.39, v: 0.6, ru: 0.08, rv: 0.34, d: 3.3 },
  ] },
  water: { kind: 'street', vpu: 0.5, vh: 0.28, near: 2.4, kL: 0, kR: 0, far: 30, figures: [
    { u: 0.87, v: 0.36, ru: 0.07, rv: 0.34, d: 5.1 },
    { u: 0.8, v: 0.4, ru: 0.06, rv: 0.34, d: 4.7 },
    { u: 0.72, v: 0.4, ru: 0.08, rv: 0.4, d: 4.2 },
    { u: 0.6, v: 0.45, ru: 0.08, rv: 0.42, d: 3.7 },
    { u: 0.47, v: 0.46, ru: 0.09, rv: 0.46, d: 3.2 },
    { u: 0.3, v: 0.62, ru: 0.17, rv: 0.36, d: 2.8 },
    { u: 0.06, v: 0.5, ru: 0.1, rv: 0.6, d: 2.2 },
  ] },
  study: { kind: 'interior', base: 4, figures: [
    { u: 0.47, v: 0.2, ru: 0.12, rv: 0.18, d: 25 },
    { u: 0.26, v: 0.4, ru: 0.18, rv: 0.5, d: 2.6 },
    { u: 0.44, v: 0.48, ru: 0.15, rv: 0.4, d: 2.4 },
    { u: 0.61, v: 0.6, ru: 0.05, rv: 0.18, d: 2.3 },
    { u: 0.5, v: 0.84, ru: 0.18, rv: 0.18, d: 2.2 },
    { u: 0.08, v: 0.8, ru: 0.1, rv: 0.2, d: 2.0 },
  ] },
};

function modelFor(name, index) {
  // Standalone builds embed images as data URLs, so filenames are unavailable.
  const key = name === 'home' ? (index ? '02-damaged-home' : '01-home')
    : { sand: '03-open-sand', tents: '04-tent-settlement', end: '05-closing-scene', school: 'school', road: 'road', water: 'water', study: 'study' }[name];
  return key ? DEPTH_MODELS[key] : { kind: 'room', u0: 0.3, u1: 0.7, v0: 0.2, v1: 0.8, D: 6 };
}

function streetDepth(u, v, m) {
  let d = v > m.vh + 0.002 ? clamp((m.near * (1 - m.vh)) / (v - m.vh), m.near, m.far) : m.far;
  const du = u - m.vpu;
  if (du < -0.02 && m.kL) d = Math.min(d, m.kL / -du);
  if (du > 0.02 && m.kR) d = Math.min(d, m.kR / du);
  return d;
}

function depthAt(model, u, v) {
  let d = model.kind === 'room' ? roomDepth(u, v, model)
    : model.kind === 'street' ? streetDepth(u, v, model)
      : model.kind === 'interior' ? model.base
        : groundDepth(u, v, model);
  for (const f of model.figures || []) {
    const q = ((u - f.u) / f.ru) ** 2 + ((v - f.v) / f.rv) ** 2;
    if (q < 1) d = lerp(d, f.d, 1 - smoothstep(0.55, 1, q));
  }
  return d;
}

/** Grid that carries the image over its depth model (identical to the image from the rest camera). */
function imageGeometry(model, u0 = 0, u1 = 1, v0 = 0, v1 = 1, cols = 112, rows = 64, inset = 1) {
  const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
  const uv = new Float32Array((cols + 1) * (rows + 1) * 2);
  const p = new THREE.Vector3();
  let i = 0;
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c <= cols; c += 1) {
      const u = lerp(u0, u1, c / cols);
      const v = lerp(v0, v1, r / rows);
      imagePoint(u, v, depthAt(model, u, v) * inset, p);
      pos.set([p.x, p.y, p.z], i * 3);
      uv.set([c / cols, 1 - r / rows], i * 2);
      i += 1;
    }
  }
  const index = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * (cols + 1) + c;
      const b = a + cols + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

const CHAPTER_POSES = {
  // [beat, position, look]. Illustrations use chapter beats; the others the 0–6 timeline.
  // The camera starts at the picture's own viewpoint and travels deep into it, so near
  // figures grow and slide against the far background.
  school: [
    [-0.2, [0.06, 0.03, 0.05], [0.02, -0.04, -10]],
    [0.45, [-0.12, 0.0, -0.55], [-0.06, -0.04, -10]],
    [0.95, [-0.3, -0.03, -1.15], [-0.12, -0.03, -10]],
  ],
  road: [
    [4.2, [0.08, 0.04, 0.05], [0.04, -0.05, -10]],
    [5.0, [-0.12, 0.01, -0.6], [-0.06, -0.05, -10]],
    [5.95, [-0.34, -0.02, -1.25], [-0.14, -0.05, -10]],
  ],
  water: [
    [7.2, [-0.08, 0.03, 0.05], [-0.05, -0.05, -8]],
    [8.0, [0.12, 0.01, -0.45], [0.05, -0.06, -8]],
    [8.95, [0.36, -0.01, -0.95], [0.16, -0.06, -8]],
  ],
  study: [
    [8.2, [0.07, 0.05, 0.05], [0.03, -0.05, -6]],
    [9.0, [-0.05, 0.01, -0.45], [-0.02, -0.05, -6]],
    [9.95, [-0.18, -0.02, -0.9], [-0.06, -0.06, -6]],
  ],
  home: [
    [0, [0.1, 0.06, 0.05], [0.08, -0.12, -6]],
    [1, [-0.1, 0.0, -0.55], [-0.25, -0.1, -6]],
    [1.65, 'attack', 'window'],
    [2.28, 'attack', 'window'],
    [2.42, [0.0, 0.02, -0.1], [0.0, -0.08, -6]],
    [3.0, [-0.16, 0.0, -0.5], [-0.08, -0.1, -6]],
    [3.5, [0.08, 0.0, -1.1], [0.04, -0.1, -6]],
  ],
  sand: [
    [3.5, [0.08, 0.05, 0.05], [0.04, -0.05, -40]],
    [4.5, [-0.25, -0.02, -1.5], [-0.12, -0.08, -40]],
  ],
  tents: [
    [4.5, [0.1, 0.05, 0.05], [0.08, -0.3, -30]],
    [5.5, [-0.3, -0.02, -1.4], [-0.12, -0.35, -30]],
  ],
  end: [
    [5.5, [-0.08, 0.06, 0.05], [-0.04, -0.2, -30]],
    [6, [0.05, 0.0, -1.3], [0.0, -0.25, -30]],
  ],
};

export class ImageStoryScene {
  constructor(canvas, { images = [], sceneTimes, reducedMotion = false, onFatalError = () => {} } = {}) {
    this.canvas = canvas;
    this.images = images;
    this.sceneTimes = sceneTimes;
    this.reducedMotion = reducedMotion;
    this.onFatalError = onFatalError;
    this.failed = false;
    this.disposed = false;
    this.targetProgress = 0;
    this.currentProgress = 0;
    this.appliedProgress = -1;
    this.externalSmoothing = false;
    this.frameId = 0;
    this.lastFrameTime = 0;
    this.speedFx = 0;
    this.roll = 0;
    this.velocity = 0;
    this.time = 0;
    this.mobile = Math.min(window.innerWidth, window.innerHeight) < 600 || window.innerWidth < 760;
    this.pointer = { x: 0, y: 0, sx: 0, sy: 0, inside: false, enabled: false };
    this.disposables = new Set();
    this.textureCache = new Map();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // images are shown with their own colours
    this.renderer.setClearColor(0x05080c, 1);
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.buildSharedTextures();
    this.slides = [
      this.buildPortrait('school', 0, 0.37),
      this.buildHome(),
      this.buildPortrait('road', 5, 0.3),
      this.buildSand(),
      this.buildTents(),
      this.buildPortrait('water', 8, 0.5),
      this.buildPortrait('study', 9, 0.36),
      this.buildEnd(),
    ];
    this.buildComposite();
    this.buildMorph();

    this.tmpV = new THREE.Vector3();
    this.tmpV2 = new THREE.Vector3();
    this.resize = this.resize.bind(this);
    this.onFrame = this.onFrame.bind(this);
    this.onVisibilityChange = this.onVisibilityChange.bind(this);
    window.addEventListener('resize', this.resize, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.fail(new Error('WebGL context lost')); });
    this.resize();
  }

  track(resource) {
    this.disposables.add(resource);
    return resource;
  }

  // -------------------------------------------------------------------------
  // Textures
  // -------------------------------------------------------------------------

  loadImage(src) {
    if (!this.textureCache.has(src)) {
      const promise = new THREE.TextureLoader().loadAsync(src).then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = Math.min(8, this.maxAniso);
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.generateMipmaps = true;
        this.track(t);
        return t;
      });
      this.textureCache.set(src, promise);
    }
    return this.textureCache.get(src);
  }

  buildSharedTextures() {
    const rand = seededRandom(313);
    this.tex = {};
    this.tex.soft = this.track(canvasTexture(64, 64, (g, w) => {
      const grd = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.4, 'rgba(255,255,255,.5)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, w);
    }));
    this.tex.fire = this.track(canvasTexture(128, 128, (g, s) => {
      const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grd.addColorStop(0, 'rgba(255,250,225,1)');
      grd.addColorStop(0.25, 'rgba(255,205,110,.95)');
      grd.addColorStop(0.55, 'rgba(240,110,35,.6)');
      grd.addColorStop(1, 'rgba(120,30,5,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, s, s);
    }));
    this.tex.flame = this.track(canvasTexture(64, 128, (g, w, h) => {
      const grd = g.createRadialGradient(w / 2, h * 0.72, 1, w / 2, h * 0.62, h * 0.5);
      grd.addColorStop(0, 'rgba(255,245,200,1)');
      grd.addColorStop(0.3, 'rgba(255,170,60,.95)');
      grd.addColorStop(0.7, 'rgba(220,70,20,.45)');
      grd.addColorStop(1, 'rgba(160,40,10,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(w / 2, 2);
      g.bezierCurveTo(w * 0.9, h * 0.45, w * 0.95, h * 0.8, w / 2, h - 2);
      g.bezierCurveTo(w * 0.05, h * 0.8, w * 0.1, h * 0.45, w / 2, 2);
      g.fill();
    }));
    this.tex.smoke = this.track(canvasTexture(128, 128, (g, s) => {
      for (let i = 0; i < 9; i += 1) {
        const x = s * (0.3 + rand() * 0.4);
        const y = s * (0.3 + rand() * 0.4);
        const r = s * (0.18 + rand() * 0.18);
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, 'rgba(255,255,255,.55)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(0, 0, s, s);
      }
    }));
    this.tex.dark = this.track(canvasTexture(64, 64, (g, w) => {
      const grd = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      grd.addColorStop(0, 'rgba(0,0,0,1)');
      grd.addColorStop(0.55, 'rgba(0,0,0,.75)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, w);
    }));
  }

  /** Dark-red marks: wall runs (vertical) or floor smears. */
  bloodTexture(kind, seed) {
    const rand = seededRandom(seed);
    const w = 256;
    const h = kind === 'wall' ? 512 : 256;
    return this.track(canvasTexture(w, h, (g) => {
      g.clearRect(0, 0, w, h);
      const tone = () => `rgba(${62 + rand() * 22 | 0},${6 + rand() * 6 | 0},${8 + rand() * 6 | 0},${0.55 + rand() * 0.35})`;
      if (kind === 'wall') {
        // A smeared hand-width mark near the top, thinning into a few runs.
        for (let i = 0; i < 26; i += 1) {
          g.fillStyle = tone();
          g.beginPath();
          g.ellipse(w * (0.35 + rand() * 0.3), h * (0.06 + rand() * 0.14), 10 + rand() * 26, 6 + rand() * 16, rand() * 3, 0, Math.PI * 2);
          g.fill();
        }
        for (let k = 0; k < 4; k += 1) {
          let x = w * (0.38 + rand() * 0.24);
          const len = h * (0.35 + rand() * 0.5);
          let width = 5 + rand() * 6;
          g.fillStyle = tone();
          for (let y = h * 0.14; y < len; y += 3) {
            x += (rand() - 0.5) * 1.2;
            width = Math.max(1.6, width - 0.03);
            g.fillRect(x - width / 2, y, width, 4);
          }
          g.beginPath();
          g.ellipse(x, len, width * 0.7, width, 0, 0, Math.PI * 2);
          g.fill();
        }
      } else {
        // Floor: a dragged smear and scattered drops — no pool.
        g.translate(w / 2, h / 2);
        g.rotate((rand() - 0.5) * 0.8);
        for (let i = 0; i < 40; i += 1) {
          const t = i / 40;
          g.fillStyle = tone();
          g.beginPath();
          g.ellipse(lerp(-w * 0.32, w * 0.3, t) + (rand() - 0.5) * 8, (rand() - 0.5) * 14 * (1 - t * 0.6), 14 * (1 - t * 0.7) + rand() * 6, 6 + rand() * 6, 0, 0, Math.PI * 2);
          g.fill();
        }
        for (let i = 0; i < 22; i += 1) {
          g.fillStyle = tone();
          g.beginPath();
          g.arc((rand() - 0.5) * w * 0.8, (rand() - 0.5) * h * 0.6, 1.5 + rand() * 4.5, 0, Math.PI * 2);
          g.fill();
        }
      }
    }));
  }

  // -------------------------------------------------------------------------
  // Slide helpers
  // -------------------------------------------------------------------------

  /** An illustration with figures: depth model and a slow dolly in chapter beats. */
  buildPortrait(name, index, focus) {
    const slide = this.makeSlide(name, [Math.max(0, index - 0.5), index + 0.5], [this.images[index]]);
    slide.portrait = { index };
    slide.focus = focus;
    slide.update = () => this.updateDust(slide, name === 'road' ? 0.85 : 0.26);
    return slide;
  }

  makeSlide(name, range, sources) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(BASE_FOV, IMG_ASPECT, 0.05, 400);
    scene.add(camera);
    const slide = { name, range, scene, camera, layers: [], poses: CHAPTER_POSES[name], dust: null, update: () => {} };
    for (const src of sources) {
      const model = modelFor(name, slide.layers.length);
      const material = this.track(new THREE.MeshBasicMaterial({ color: 0x0a0d12, transparent: true, depthWrite: false, depthTest: false }));
      const mesh = new THREE.Mesh(this.track(slide.poses ? imageGeometry(model) : new THREE.PlaneGeometry(1, 1)), material);
      mesh.renderOrder = -10 + slide.layers.length;
      mesh.frustumCulled = false;
      scene.add(mesh);
      slide.layers.push({ src, model, mesh, material, requested: false });
    }
    this.addDust(slide, name === 'road' || name === 'sand' || name === 'tents' ? 'wind' : 'room');
    return slide;
  }

  requestTextures(slide) {
    for (const layer of slide.layers) {
      if (layer.requested) continue;
      layer.requested = true;
      this.loadImage(layer.src).then((t) => {
        if (this.disposed) return;
        layer.material.map = t;
        layer.material.color.set(0xffffff);
        layer.material.needsUpdate = true;
        this.appliedProgress = -1;
        this.scheduleFrame();
      }).catch((error) => console.warn('Image failed to load', layer.src, error));
    }
  }

  /** Floating motes (room) or blowing sand (wind) in front of the camera. */
  addDust(slide, mode) {
    const rand = seededRandom(slide.name.length * 97 + 11);
    const count = this.mobile ? 160 : 300;
    const base = new Float32Array(count * 4);
    for (let i = 0; i < count; i += 1) {
      base[i * 4] = rand();
      base[i * 4 + 1] = rand();
      base[i * 4 + 2] = 1.2 + rand() * (mode === 'wind' ? 9 : 4.5);
      base[i * 4 + 3] = rand();
    }
    const g = this.track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const m = this.track(new THREE.PointsMaterial({
      color: mode === 'wind' ? 0xd9b98c : 0xf3e2c4, size: mode === 'wind' ? 0.03 : 0.018, map: this.tex.soft,
      transparent: true, opacity: mode === 'wind' ? 0.55 : 0.4, depthWrite: false, depthTest: false, sizeAttenuation: true,
    }));
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    points.renderOrder = 20;
    slide.scene.add(points);
    slide.dust = { points, base, count, mode, opacity: m.opacity };
  }

  updateDust(slide, amount = 1) {
    const d = slide.dust;
    if (!d) return;
    const arr = d.points.geometry.attributes.position.array;
    const t = this.reducedMotion ? 0 : this.time;
    const p = this.tmpV;
    for (let i = 0; i < d.count; i += 1) {
      const sp = d.base[i * 4 + 3];
      let u;
      let v;
      if (d.mode === 'wind') {
        u = (d.base[i * 4] + t * (0.035 + sp * 0.05)) % 1;
        v = (d.base[i * 4 + 1] * 0.7 + 0.3 + Math.sin(t * 0.7 + sp * 9) * 0.01) % 1;
      } else {
        u = (d.base[i * 4] + Math.sin(t * 0.13 + sp * 7) * 0.02 + t * 0.004 * sp) % 1;
        v = (d.base[i * 4 + 1] + t * 0.006 * (0.5 + sp)) % 1;
      }
      imagePoint(u * 1.2 - 0.1, v * 1.2 - 0.1, d.base[i * 4 + 2], p);
      arr[i * 3] = p.x;
      arr[i * 3 + 1] = p.y;
      arr[i * 3 + 2] = p.z;
    }
    d.points.geometry.attributes.position.needsUpdate = true;
    d.points.material.opacity = d.opacity * amount;
  }

  // -------------------------------------------------------------------------
  // Slide 1 — home, the strike, the damaged home (beats 0 → 3.5)
  // -------------------------------------------------------------------------

  buildHome() {
    const s = this.makeSlide('home', [0.5, 4.5], [this.images[1], this.images[3]]);
    const [intact, damaged] = s.layers;
    const homeModel = intact.model;
    const dmgModel = damaged.model;
    const rand = seededRandom(97);
    const additive = (map, color) => this.track(new THREE.SpriteMaterial({
      map, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0,
    }));

    // Window of 01-home (u .265 – .33, v .2 – .5): the sky is seen through it.
    const win = { u0: 0.265, u1: 0.332, v0: 0.2, v1: 0.5 };
    const at = (m, u, v, k = 1) => imagePoint(u, v, depthAt(m, u, v) * k);
    s.windowCorners = [at(homeModel, win.u0, win.v0), at(homeModel, win.u1, win.v0), at(homeModel, win.u0, win.v1), at(homeModel, win.u1, win.v1)];
    const winCentre = at(homeModel, (win.u0 + win.u1) / 2, 0.33);
    // Attack viewpoint: step toward the window and look out through it.
    s.attackPos = new THREE.Vector3(-0.5, 0.1, -1.05);
    s.attackLook = winCentre.clone();
    const outDir = winCentre.clone().sub(s.attackPos).normalize();
    const right = new THREE.Vector3().crossVectors(outDir, new THREE.Vector3(0, 1, 0)).normalize();
    // On wide screens the text column is on the right: keep the window left of centre.
    s.attackLookWide = winCentre.clone().addScaledVector(right, 0.62);
    const far = (dist, side, up) => s.attackPos.clone().addScaledVector(outDir, dist).addScaledVector(right, side).add(new THREE.Vector3(0, up, 0));

    // Lamps: 01-home lamp (u .81, v .54) and 02-damaged-home lamp (u .305, v .53).
    const lampOff = (m, u, v, size) => {
      const sp = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: this.tex.dark, transparent: true, depthWrite: false, depthTest: false, opacity: 0 })));
      sp.position.copy(at(m, u, v, 0.97));
      sp.scale.setScalar(size);
      sp.renderOrder = 2;
      s.scene.add(sp);
      return sp;
    };
    s.lampHome = lampOff(homeModel, 0.81, 0.53, 1.6);
    s.lampDamaged = lampOff(dmgModel, 0.305, 0.53, 0.75);

    // --- Aircraft: generic dark silhouette (no markings, not a real type).
    const dark = this.track(new THREE.MeshBasicMaterial({ color: 0x101216, side: THREE.DoubleSide, depthTest: false }));
    const plane = new THREE.Group();
    plane.add(new THREE.Mesh(this.track(new THREE.CapsuleGeometry(0.42, 6, 4, 10).rotateZ(Math.PI / 2)), dark));
    const shape = (pts) => {
      const sh = new THREE.Shape();
      sh.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) sh.lineTo(p[0], p[1]);
      sh.closePath();
      return sh;
    };
    plane.add(new THREE.Mesh(this.track(new THREE.ShapeGeometry(shape([[1.2, 0.4], [-1.6, 5.2], [-2.6, 5.2], [-1.4, 0], [-2.6, -5.2], [-1.6, -5.2], [1.2, -0.4]])).rotateX(Math.PI / 2)), dark));
    plane.add(new THREE.Mesh(this.track(new THREE.ShapeGeometry(shape([[-2.6, 0.2], [-3.6, 2], [-4.1, 2], [-3.7, 0], [-4.1, -2], [-3.6, -2], [-2.6, -0.2]])).rotateX(Math.PI / 2)), dark));
    plane.add(new THREE.Mesh(this.track(new THREE.ShapeGeometry(shape([[-2.4, 0], [-3.5, 1.9], [-4, 1.9], [-3.8, 0]]))), dark));
    plane.traverse((o) => { o.renderOrder = 6; o.layers.set(2); });
    plane.visible = false;
    plane.scale.setScalar(0.55);
    s.scene.add(plane);
    s.aircraft = plane;
    s.airFrom = far(70, -9, 4);
    s.airTo = far(70, 9, 5.5);
    // Nose along the flight path, banked so the swept wings read from below.
    const dir = s.airTo.clone().sub(s.airFrom).normalize();
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(side, dir).normalize();
    plane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dir, up, side));
    plane.rotateX(-0.55);
    s.airAt = (t, target) => target.lerpVectors(s.airFrom, s.airTo, clamp(t / 0.8, 0, 1));

    // --- Missile trails, seen through the window; the last one comes down on the house.
    const trailMat = this.track(new THREE.MeshBasicMaterial({ color: 0xeeebe4, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false }));
    const headMat = this.track(new THREE.MeshBasicMaterial({ color: 0xffd29a, depthTest: false }));
    const missiles = [
      { release: 0.2, hit: 0.34, end: far(34, -2.2, -3.6) },
      { release: 0.27, hit: 0.43, end: far(22, 1.2, -2.6) },
      { release: 0.34, hit: 0.52, end: far(3.2, 0.1, -0.42), main: true },
    ];
    const tmp = new THREE.Vector3();
    s.trails = missiles.map((m, i) => {
      const start = s.airAt(m.release, tmp).clone().add(new THREE.Vector3(0.5, -1.2, 0));
      const mid = start.clone().lerp(m.end, 0.45).add(new THREE.Vector3(-2 + i, 3, 0));
      const curve = new THREE.CatmullRomCurve3([start, mid, m.end]);
      const segs = 80;
      const radial = 6;
      const geo = this.track(new THREE.TubeGeometry(curve, segs, 1, radial, false));
      const pos = geo.attributes.position;
      const c = new THREE.Vector3();
      const v = new THREE.Vector3();
      for (let j = 0; j <= segs; j += 1) {
        curve.getPointAt(j / segs, c);
        const r = lerp(0.5, m.main ? 0.03 : 0.06, j / segs);
        for (let k = 0; k <= radial; k += 1) {
          const idx = j * (radial + 1) + k;
          v.fromBufferAttribute(pos, idx).sub(c).multiplyScalar(r).add(c);
          pos.setXYZ(idx, v.x, v.y, v.z);
        }
      }
      const mesh = new THREE.Mesh(geo, i ? this.track(trailMat.clone()) : trailMat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 5;
      mesh.layers.set(2);
      const head = new THREE.Mesh(this.track(new THREE.SphereGeometry(m.main ? 0.05 : 0.25, 8, 6)), headMat);
      head.visible = false;
      head.renderOrder = 6;
      head.layers.set(2);
      s.scene.add(mesh, head);
      // Ground strikes beyond the window: a burst of light where each lands.
      const burst = [];
      if (!m.main) {
        for (let k = 0; k < 3; k += 1) {
          const sp = new THREE.Sprite(additive(this.tex.fire, 0xffffff));
          sp.userData.offset = new THREE.Vector3((rand() - 0.5) * 2, rand() * 1.6, 0);
          sp.userData.size = (4 + rand() * 3) * (i === 0 ? 1.3 : 1);
          sp.layers.set(2);
          sp.renderOrder = 7;
          s.scene.add(sp);
          burst.push(sp);
        }
      }
      return { ...m, curve, mesh, head, burst, perSeg: radial * 6, segs };
    });

    // --- Strike on the house: full-frame flash attached to the camera.
    s.flash = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1, 1)), this.track(new THREE.MeshBasicMaterial({
      color: 0xffe2b8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
    })));
    s.flash.position.z = -0.3;
    s.flash.renderOrder = 50;
    s.camera.add(s.flash);

    // Breach in 02-damaged-home: opening u .36 – .7, v .14 – .6; rubble at its foot.
    const breach = at(dmgModel, 0.52, 0.42);
    s.breach = breach;
    const blast = [];
    for (let k = 0; k < 7; k += 1) {
      const sp = new THREE.Sprite(additive(this.tex.fire, 0xffffff));
      sp.userData.offset = new THREE.Vector3((rand() - 0.5) * 3, (rand() - 0.3) * 2, (rand() - 0.2) * 2);
      sp.userData.size = 3 + rand() * 3;
      sp.renderOrder = 8;
      s.scene.add(sp);
      blast.push(sp);
    }
    s.blast = blast;

    // Debris thrown into the room, then lying on the floor.
    const debrisMat = this.track(new THREE.MeshLambertMaterial({ color: 0x9c9183, transparent: true }));
    const debrisDark = this.track(new THREE.MeshLambertMaterial({ color: 0x655c52, transparent: true }));
    s.debris = [];
    const floorY = (1 - 2 * dmgModel.v1) * TAN_V * dmgModel.D; // floor height in camera space
    s.floorY = floorY;
    for (let i = 0; i < (this.mobile ? 34 : 56); i += 1) {
      const size = 0.03 + rand() ** 2 * 0.17;
      const mesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(size * (0.7 + rand()), size * (0.5 + rand() * 0.6), size * (0.7 + rand()))), rand() < 0.6 ? debrisMat : debrisDark);
      const p0 = at(dmgModel, 0.4 + rand() * 0.26, 0.2 + rand() * 0.36, 0.98);
      const vel = new THREE.Vector3((rand() - 0.5) * 2.6, 0.8 + rand() * 2.2, 0.8 + rand() * 2.4);
      mesh.renderOrder = 9;
      mesh.visible = false;
      s.scene.add(mesh);
      s.debris.push({ mesh, p0, vel, spin: new THREE.Vector3(rand() * 9, rand() * 9, rand() * 9), size });
    }
    s.hemi = new THREE.HemisphereLight(0x8a96ad, 0x3a3028, 1.6);
    s.fireLight = new THREE.PointLight(0xff8a3c, 0, 0, 1.6);
    s.fireLight.position.copy(breach).add(new THREE.Vector3(0, -0.6, 1));
    s.scene.add(s.hemi, s.fireLight);

    // Dust and smoke from the strike.
    s.cloud = [];
    for (let i = 0; i < (this.mobile ? 16 : 26); i += 1) {
      const sp = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: this.tex.smoke, color: 0x8a7e70, transparent: true, depthWrite: false, depthTest: false, opacity: 0 })));
      sp.userData.dir = new THREE.Vector3((rand() - 0.5) * 3, (rand() - 0.3) * 1.2, rand() * 0.8);
      sp.userData.size = 1.2 + rand() * 1.8;
      sp.renderOrder = 10;
      s.scene.add(sp);
      s.cloud.push(sp);
    }
    s.smoke = [];
    for (let i = 0; i < (this.mobile ? 18 : 28); i += 1) {
      const sp = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: this.tex.smoke, color: 0x2e2b2a, transparent: true, depthWrite: false, depthTest: false, opacity: 0 })));
      sp.userData.base = at(dmgModel, 0.4 + rand() * 0.26, 0.5 + rand() * 0.1, 0.97);
      sp.userData.phase = rand();
      sp.userData.drift = (rand() - 0.4) * 1.4;
      sp.userData.size = 1.2 + rand() * 1.8;
      sp.renderOrder = 4;
      s.scene.add(sp);
      s.smoke.push(sp);
    }
    // Flames on the rubble at the foot of the breach.
    s.flames = [];
    for (let i = 0; i < 14; i += 1) {
      const u = 0.38 + rand() * 0.3;
      const v = 0.6 + rand() * 0.07;
      const base = at(dmgModel, u, v, 0.97);
      for (let k = 0; k < 2; k += 1) {
        const sp = new THREE.Sprite(additive(this.tex.flame, k ? 0xffd080 : 0xff8a40));
        sp.userData.base = base.clone().add(new THREE.Vector3((rand() - 0.5) * 0.2, 0, 0));
        sp.userData.h = (k ? 0.32 : 0.6) * (0.7 + rand() * 0.6);
        sp.userData.phase = rand() * 10;
        sp.center.set(0.5, 0.05);
        sp.renderOrder = 7;
        s.scene.add(sp);
        s.flames.push(sp);
      }
    }
    s.glow = new THREE.Sprite(additive(this.tex.fire, 0xff9a50));
    s.glow.position.copy(at(dmgModel, 0.52, 0.56, 0.95));
    s.glow.scale.setScalar(7);
    s.glow.renderOrder = 3;
    s.scene.add(s.glow);
    // Embers rising over the rubble.
    const ec = this.mobile ? 50 : 90;
    s.emberBase = new Float32Array(ec * 3);
    for (let i = 0; i < ec; i += 1) {
      s.emberBase[i * 3] = 0.38 + rand() * 0.3;
      s.emberBase[i * 3 + 1] = rand();
      s.emberBase[i * 3 + 2] = rand() * 6.28;
    }
    const eg = this.track(new THREE.BufferGeometry());
    eg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ec * 3), 3));
    s.embers = new THREE.Points(eg, this.track(new THREE.PointsMaterial({
      color: 0xffa24a, size: 0.05, map: this.tex.soft, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    })));
    s.embers.frustumCulled = false;
    s.embers.renderOrder = 8;
    s.scene.add(s.embers);

    // --- Blood: marks on the walls and the floor of the damaged room, mapped onto
    // the depth model so they sit on the surfaces of the image.
    const decalMat = (tex) => this.track(new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, opacity: { value: 0 }, reveal: { value: 0 }, light: { value: 1 } },
      transparent: true, depthWrite: false, depthTest: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D map; uniform float opacity; uniform float reveal; uniform float light; varying vec2 vUv;
        void main(){ vec4 c = texture2D(map, vUv); float shown = 1.0 - smoothstep(reveal - 0.08, reveal, 1.0 - vUv.y);
          gl_FragColor = vec4(c.rgb * light, c.a * opacity * shown);
          #include <colorspace_fragment>
        }`,
    }));
    const decal = (box, kind, seed) => {
      const mat = decalMat(this.bloodTexture(kind, seed));
      const mesh = new THREE.Mesh(this.track(imageGeometry(dmgModel, box[0], box[1], box[2], box[3], 12, 16, 0.985)), mat);
      mesh.renderOrder = 1;
      mesh.frustumCulled = false;
      s.scene.add(mesh);
      return { mesh, mat, kind };
    };
    s.blood = [
      decal([0.172, 0.218, 0.4, 0.66], 'wall', 7),
      decal([0.302, 0.338, 0.2, 0.43], 'wall', 19),
      decal([0.29, 0.39, 0.85, 0.94], 'floor', 31),
      decal([0.66, 0.76, 0.77, 0.86], 'floor', 43),
      decal([0.5, 0.6, 0.9, 0.98], 'floor', 59),
    ];

    s.update = (beat, w) => this.updateHome(s, beat, w);
    return s;
  }

  updateHome(s, beat, weight) {
    const t = clamp((beat - 1.55) / 1.4, 0, 1);
    const inAttack = beat > 1.5 && beat < 3.6;
    const firstHit = s.trails[0].hit;
    const mainHit = s.trails[2].hit;
    const v = this.tmpV;

    // The house: intact until the strike, then the damaged-home image.
    const struck = inAttack ? smoothstep(mainHit - 0.004, mainHit + 0.018, t) : beat >= 3.6 ? 1 : 0;
    const [intact, damaged] = s.layers;
    damaged.mesh.visible = struck > 0.001;
    intact.mesh.visible = struck < 0.999;
    // Light: the day dims, the lights go out at the first impact.
    const out = inAttack ? smoothstep(firstHit - 0.004, firstHit + 0.03, t) : beat >= 3.6 ? 1 : 0;
    let dim = 0.32 * smoothstep(0.35, 1, beat);
    dim = lerp(dim, 0.12, smoothstep(1.35, 1.65, beat) * (1 - out));
    dim = lerp(dim, 0.5, out);
    dim = lerp(dim, 0.38, smoothstep(2.9, 3.2, beat));
    const flicker = out > 0 && out < 1 && !this.reducedMotion ? 0.5 + 0.5 * Math.sin(this.time * 60) : 1;
    intact.material.color.setScalar(1 - dim);
    damaged.material.color.setScalar(1 - dim);
    damaged.material.opacity = struck;
    s.lampHome.material.opacity = 0.85 * out * flicker;
    s.lampDamaged.material.opacity = 0.8 * struck;

    // Aircraft and trails, seen only through the window.
    s.aircraft.visible = inAttack && t > 0 && t < 0.82 && struck < 1;
    if (s.aircraft.visible) {
      s.airAt(t, s.aircraft.position);
    }
    let groundFlash = 0;
    for (const m of s.trails) {
      const p = clamp((t - m.release) / (m.hit - m.release), 0, 1);
      const fade = 1 - smoothstep(m.hit, m.hit + 0.3, t);
      const show = inAttack && p > 0 && fade > 0.01 && struck < 1;
      m.mesh.visible = show;
      m.head.visible = show && p < 1;
      if (show) {
        m.mesh.geometry.setDrawRange(0, Math.max(m.perSeg, Math.ceil(p * m.segs) * m.perSeg));
        m.mesh.material.opacity = 0.9 * fade;
        m.head.position.copy(m.curve.getPointAt(Math.min(p, 0.999)));
      }
      if (m.burst.length) {
        const b = inAttack ? smoothstep(m.hit - 0.005, m.hit + 0.02, t) * (1 - smoothstep(m.hit + 0.04, m.hit + 0.16, t)) : 0;
        const grow = smoothstep(m.hit, m.hit + 0.1, t);
        groundFlash = Math.max(groundFlash, b);
        for (const sp of m.burst) {
          sp.visible = b > 0.005 && struck < 1;
          sp.position.copy(m.end).addScaledVector(sp.userData.offset, lerp(0.4, 1, grow));
          sp.scale.setScalar(sp.userData.size * lerp(0.4, 1, grow));
          sp.material.opacity = b;
        }
      }
    }

    // The strike on the house: flash, blast, debris, dust.
    const flash = inAttack ? smoothstep(mainHit - 0.006, mainHit, t) * (1 - smoothstep(mainHit + 0.004, mainHit + 0.09, t)) : 0;
    s.flash.material.opacity = Math.max(flash * 0.38, groundFlash * 0.12);
    s.flash.visible = s.flash.material.opacity > 0.003;
    const tau = inAttack ? clamp((t - mainHit) / 0.16, 0, 1) : beat >= 3.6 ? 1 : 0;
    const blastK = inAttack ? smoothstep(mainHit - 0.002, mainHit + 0.01, t) * (1 - smoothstep(mainHit + 0.03, mainHit + 0.2, t)) : 0;
    for (const sp of s.blast) {
      sp.visible = blastK > 0.005;
      sp.position.copy(s.breach).addScaledVector(sp.userData.offset, lerp(0.3, 1, tau));
      sp.scale.setScalar(sp.userData.size * lerp(0.4, 1.2, tau));
      sp.material.opacity = blastK * 0.52;
    }
    const sim = tau * 1.15; // seconds of flight, tied to scroll
    for (const d of s.debris) {
      d.mesh.visible = struck > 0.5;
      if (!d.mesh.visible) continue;
      v.copy(d.p0).addScaledVector(d.vel, sim);
      v.y -= 4.9 * sim * sim;
      const landed = v.y < s.floorY + d.size * 0.4;
      if (landed) v.y = s.floorY + d.size * 0.4;
      d.mesh.position.copy(v);
      const spin = landed ? Math.min(sim, 0.7) : sim;
      d.mesh.rotation.set(d.spin.x * spin, d.spin.y * spin, d.spin.z * spin);
    }
    const cloudK = inAttack ? smoothstep(mainHit, mainHit + 0.03, t) * (1 - smoothstep(mainHit + 0.08, mainHit + 0.22, t)) : 0;
    for (const sp of s.cloud) {
      sp.visible = cloudK > 0.005;
      if (!sp.visible) continue;
      sp.position.copy(s.breach).addScaledVector(sp.userData.dir, 0.4 + tau * 1.6);
      sp.scale.setScalar(sp.userData.size * (0.6 + tau * 1.3));
      sp.material.opacity = cloudK * 0.5;
    }

    // Fire, smoke and embers after the strike.
    const after = 1 - smoothstep(2.85, 3.1, beat);
    const flames = inAttack ? smoothstep(mainHit + 0.02, mainHit + 0.1, t) * after : 0;
    const smoke = inAttack ? smoothstep(mainHit + 0.02, mainHit + 0.14, t) * lerp(1, 0.3, smoothstep(2.8, 3.2, beat)) * (1 - smoothstep(3.3, 3.6, beat)) : 0;
    const time = this.time;
    for (const sp of s.flames) {
      sp.visible = flames > 0.005;
      if (!sp.visible) continue;
      const ph = sp.userData.phase;
      const fl = 0.82 + 0.18 * Math.sin(time * 9 + ph) * Math.sin(time * 5.3 + ph * 2);
      const h = sp.userData.h * fl * lerp(0.5, 1, flames);
      sp.scale.set(h * 0.55, h, 1);
      sp.position.copy(sp.userData.base);
      sp.position.x += Math.sin(time * 2 + ph) * 0.02;
      sp.material.opacity = flames * 0.95;
    }
    for (const sp of s.smoke) {
      sp.visible = smoke > 0.005;
      if (!sp.visible) continue;
      const age = (sp.userData.phase + time * 0.05) % 1;
      sp.scale.setScalar(sp.userData.size * (0.6 + age * 1.6));
      sp.position.copy(sp.userData.base);
      sp.position.y += 0.3 + age * 3.2;
      sp.position.x += age * sp.userData.drift;
      sp.position.z += age * 1.2;
      sp.material.opacity = smoke * 0.75 * Math.sin(Math.PI * age);
    }
    s.embers.visible = flames > 0.005;
    if (s.embers.visible) {
      const arr = s.embers.geometry.attributes.position.array;
      const n = arr.length / 3;
      for (let i = 0; i < n; i += 1) {
        const age = (s.emberBase[i * 3 + 1] + time * 0.2) % 1;
        const ph = s.emberBase[i * 3 + 2];
        imagePoint(s.emberBase[i * 3] + Math.sin(time * 1.3 + ph) * 0.01 * age, 0.64 - age * 0.38, 5.6 - age * 0.8, v);
        arr[i * 3] = v.x;
        arr[i * 3 + 1] = v.y;
        arr[i * 3 + 2] = v.z;
      }
      s.embers.geometry.attributes.position.needsUpdate = true;
      s.embers.material.opacity = flames;
    }
    const glow = Math.max(blastK, flames * (0.55 + 0.1 * Math.sin(time * 7)));
    s.glow.visible = glow > 0.005;
    s.glow.material.opacity = glow * 0.7;
    s.fireLight.intensity = 30 * blastK + 6 * flames;

    // Blood: appears in the stillness after the strike, running down the walls.
    for (const b of s.blood) {
      const k = smoothstep(2.5, 2.85, beat) * struck;
      b.mesh.visible = k > 0.003;
      b.mat.uniforms.opacity.value = 0.92 * (b.kind === 'wall' ? 1 : k);
      b.mat.uniforms.reveal.value = b.kind === 'wall' ? smoothstep(2.5, 3.05, beat) * 1.1 : 1.1;
      b.mat.uniforms.light.value = 1 - dim * 0.9;
    }
    s.impact = inAttack ? smoothstep(mainHit - 0.004, mainHit + 0.01, t) * (1 - smoothstep(mainHit + 0.02, mainHit + 0.22, t)) : 0;
    this.updateDust(s, 1 - 0.5 * dim);
  }

  // -------------------------------------------------------------------------
  // Slides 2 – 4: open sand, the camp with water trucks, the last tent
  // -------------------------------------------------------------------------

  buildSand() {
    const s = this.makeSlide('sand', [5.5, 6.5], [this.images[6]]);
    s.update = () => this.updateDust(s, 1);
    return s;
  }

  groundPoint(model, u, v, target = new THREE.Vector3()) {
    return imagePoint(u, v, groundDepth(u, v, model), target);
  }

  buildTruck(rand) {
    const truck = new THREE.Group();
    const lam = (color) => this.track(new THREE.MeshLambertMaterial({ color, transparent: true }));
    const body = lam(0xd8d0bf);
    const tankMat = lam(0x9aa7ad);
    const darkMat = lam(0x1d1f22);
    const glass = lam(0x2a3540);
    const box = (w, h, d, m, x, y, z) => {
      const mesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), m);
      mesh.position.set(x, y, z);
      truck.add(mesh);
      return mesh;
    };
    // Built in metres along +x (forward), then scaled to the image.
    box(5.4, 0.35, 2.1, darkMat, 0, 0.75, 0); // chassis
    box(1.7, 1.75, 2.2, body, 2.0, 1.75, 0); // cab
    box(0.08, 0.7, 1.9, glass, 2.86, 2.1, 0); // windscreen
    box(1.0, 0.6, 0.05, glass, 2.1, 2.15, 1.11);
    box(1.0, 0.6, 0.05, glass, 2.1, 2.15, -1.11);
    const tank = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1.0, 1.0, 3.4, 20).rotateZ(Math.PI / 2)), tankMat);
    tank.position.set(-0.75, 1.95, 0);
    truck.add(tank);
    for (const x of [-2.15, 0.65]) box(0.12, 2.1, 2.05, darkMat, x, 1.9, 0); // tank straps
    box(0.4, 0.25, 0.25, darkMat, -2.55, 1.0, 0.7); // tap
    const wheels = [];
    for (const [x, z] of [[2.0, 1.05], [2.0, -1.05], [-1.3, 1.05], [-1.3, -1.05], [-2.2, 1.05], [-2.2, -1.05]]) {
      const w = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.48, 0.48, 0.34, 14).rotateX(Math.PI / 2)), darkMat);
      w.position.set(x, 0.48, z);
      truck.add(w);
      wheels.push(w);
    }
    truck.userData.wheels = wheels;
    truck.userData.tint = rand();
    return truck;
  }

  buildTents() {
    const s = this.makeSlide('tents', [6.5, 7.5], [this.images[7]]);
    const model = s.layers[0].model;
    const rand = seededRandom(5);
    // The ground's orientation in camera space, from three points on it.
    const a = this.groundPoint(model, 0.3, 0.7);
    const b = this.groundPoint(model, 0.7, 0.7);
    const c = this.groundPoint(model, 0.5, 0.92);
    s.groundUp = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    if (s.groundUp.y < 0) s.groundUp.negate();
    s.key = new THREE.DirectionalLight(0xffe0b0, 2.2);
    s.key.position.set(-5, 6, 7);
    s.scene.add(s.key, new THREE.HemisphereLight(0x8090a8, 0xc09a68, 1.9));
    const shadowTex = this.tex.dark;
    // Two water trucks arrive one after the other through the gap between the tents.
    const routes = [
      { from: [0.9, 0.62], to: [0.52, 0.665], start: 4.5, end: 5.15 },
      { from: [0.93, 0.55], to: [0.66, 0.575], start: 4.7, end: 5.3 },
    ];
    s.trucks = routes.map((r) => {
      const truck = this.buildTruck(rand);
      truck.traverse((o) => { o.renderOrder = 6; });
      const shadow = new THREE.Mesh(this.track(new THREE.PlaneGeometry(6.4, 3.2)), this.track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.5, depthWrite: false, depthTest: false })));
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = 5;
      const holder = new THREE.Group();
      holder.add(shadow, truck);
      s.scene.add(holder);
      const from = this.groundPoint(model, r.from[0], r.from[1]);
      const to = this.groundPoint(model, r.to[0], r.to[1]);
      // Scale matched by eye to the tents and water cans of the image (about 4.4 m per unit).
      holder.scale.setScalar(1 / 4.4);
      const dust = [];
      for (let i = 0; i < 6; i += 1) {
        const sp = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: this.tex.smoke, color: 0xc9a77a, transparent: true, depthWrite: false, depthTest: false, opacity: 0 })));
        sp.userData.phase = i / 6;
        sp.renderOrder = 4;
        s.scene.add(sp);
        dust.push(sp);
      }
      return { ...r, holder, truck, from, to, dust };
    });
    s.update = (beat) => this.updateTents(s, beat);
    return s;
  }

  updateTents(s, beat) {
    const q = new THREE.Quaternion();
    const fwd = this.tmpV;
    for (const tr of s.trucks) {
      const k = smoothstep(tr.start, tr.end, beat);
      const moving = k > 0 && k < 1;
      tr.holder.visible = beat > tr.start - 0.05;
      tr.holder.position.lerpVectors(tr.from, tr.to, k);
      fwd.copy(tr.to).sub(tr.from).normalize();
      // Stand on the ground, facing along the route.
      const m = new THREE.Matrix4();
      const right = new THREE.Vector3().crossVectors(fwd, s.groundUp).normalize();
      const f2 = new THREE.Vector3().crossVectors(s.groundUp, right).normalize();
      m.makeBasis(f2, s.groundUp, new THREE.Vector3().crossVectors(f2, s.groundUp));
      q.setFromRotationMatrix(m);
      tr.holder.quaternion.copy(q);
      const dist = tr.from.distanceTo(tr.to) * 4.4 * k;
      for (const w of tr.truck.userData.wheels) w.rotation.z = -dist / 0.48;
      // A little dust behind the wheels while driving.
      tr.dust.forEach((sp) => {
        const age = (sp.userData.phase + this.time * 0.8) % 1;
        sp.visible = moving;
        if (!moving) return;
        sp.position.copy(tr.holder.position).addScaledVector(fwd, -0.7 - age * 0.6).addScaledVector(s.groundUp, 0.1 + age * 0.25);
        sp.scale.setScalar(0.3 + age * 0.6);
        sp.material.opacity = 0.45 * Math.sin(Math.PI * age) * Math.min(1, k * 8, (1 - k) * 8);
      });
    }
    this.updateDust(s, 1);
  }

  buildEnd() {
    const s = this.makeSlide('end', [9.5, 10], [this.images[10]]);
    const model = s.layers[0].model;
    // The small lantern in the tent's entrance (u .437, v .775): a soft breathing glow.
    s.lantern = new THREE.Sprite(this.track(new THREE.SpriteMaterial({ map: this.tex.fire, color: 0xffb060, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0.4 })));
    s.lantern.position.copy(imagePoint(0.437, 0.765, groundDepth(0.437, 0.79, model) * 0.98));
    s.lantern.scale.setScalar(0.9);
    s.lantern.renderOrder = 5;
    s.scene.add(s.lantern);
    s.update = () => {
      const f = this.reducedMotion ? 0.5 : 0.5 + 0.25 * Math.sin(this.time * 3.1) * Math.sin(this.time * 1.7 + 1);
      s.lantern.material.opacity = 0.28 + 0.22 * f;
      this.updateDust(s, 1);
    };
    return s;
  }

  // -------------------------------------------------------------------------
  // Cameras, compositing, frame loop
  // -------------------------------------------------------------------------

  posePoint(slide, value, kind) {
    if (value === 'attack') return slide.attackPos;
    if (value === 'window') return this.viewW > this.viewH * 1.05 ? slide.attackLookWide : slide.attackLook;
    return this.tmpV2.set(value[0], value[1], value[2]).clone();
  }

  updateCamera(slide, beat) {
    const poses = slide.poses;
    let i = 0;
    while (i < poses.length - 2 && beat > poses[i + 1][0]) i += 1;
    const [b0, p0, l0] = poses[i];
    const [b1, p1, l1] = poses[Math.min(i + 1, poses.length - 1)];
    const f = b1 > b0 ? smootherstep(clamp((beat - b0) / (b1 - b0), 0, 1)) : 0;
    const cam = slide.camera;
    cam.position.lerpVectors(this.posePoint(slide, p0), this.posePoint(slide, p1), f);
    const look = new THREE.Vector3().lerpVectors(this.posePoint(slide, l0), this.posePoint(slide, l1), f);
    const p = this.pointer;
    if (!this.reducedMotion && p.enabled) {
      cam.position.x += p.sx * 0.12;
      cam.position.y -= p.sy * 0.06;
    }
    if (!this.reducedMotion) {
      // A slow hand-held drift keeps the frame alive between scrolls.
      const t = this.time;
      cam.position.x += Math.sin(t * 0.33) * 0.03 + Math.sin(t * 0.71) * 0.008;
      cam.position.y += Math.sin(t * 0.27 + 1.3) * 0.016;
      cam.position.z += slide.push || 0;
    }
    const shake = slide.impact && !this.reducedMotion ? slide.impact : 0;
    if (shake) {
      cam.position.x += Math.sin(beat * 160) * shake * 0.05;
      cam.position.y += Math.sin(beat * 113 + 1) * shake * 0.035;
    }
    // Screens narrower than the image: turn toward the slide's subject.
    const vis = Math.min(1, cam.aspect / IMG_ASPECT) / OVERSCAN;
    if (vis < 0.999) {
      const room = ((1 - vis) / 2) * 0.9;
      look.x += 2 * clamp((slide.focus ?? 0.5) - 0.5, -room, room) * TAN_H * Math.max(1, -look.z);
    }
    cam.lookAt(look);
    if (!this.reducedMotion && this.roll) cam.rotateZ(this.roll);
    const fov = (slide.baseFov || cam.fov) * (slide.zoom || 1);
    if (Math.abs(cam.fov - fov) > 1e-4) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  buildComposite() {
    this.rts = [0, 1].map(() => this.track(new THREE.WebGLRenderTarget(2, 2, { type: THREE.UnsignedByteType, depthBuffer: true })));
    this.compScene = new THREE.Scene();
    this.compCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.compMat = this.track(new THREE.ShaderMaterial({
      uniforms: {
        a: { value: null }, b: { value: null }, uMix: { value: 0 }, uDark: { value: 0 },
        uTime: { value: 0 }, uAspect: { value: 1 }, uGrain: { value: 0.035 }, uVig: { value: 0.55 },
        uSpeed: { value: 0 }, uWarp: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D a; uniform sampler2D b; uniform float uMix; uniform float uDark;
        uniform float uTime; uniform float uAspect; uniform float uGrain; uniform float uVig;
        uniform float uSpeed; uniform float uWarp; varying vec2 vUv;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
        vec4 shot(vec2 uv, float m){
          vec4 c = texture2D(a, uv) * (1.0 - uDark);
          return m > 0.0 ? mix(c, texture2D(b, uv), m) : c;
        }
        void main(){
          float m = 0.0; float edge = 0.0;
          if (uMix > 0.0) {
            vec2 q = vUv * vec2(uAspect, 1.0) * 4.0;
            float n = noise(q) * 0.6 + noise(q * 2.7) * 0.3 + noise(q * 7.3) * 0.1;
            float th = uMix * 1.3 - 0.15;
            m = smoothstep(n - 0.07, n + 0.07, th);
            edge = (1.0 - smoothstep(0.0, 0.09, abs(th - n))) * step(uMix, 0.999);
          }
          float amt = clamp(uSpeed, 0.0, 1.0) * 0.55 + uWarp;
          vec4 col;
          if (amt > 0.003) {
            // Zoom blur toward the centre and a slight colour split: motion on fast scroll and in transitions.
            vec2 dir = vUv - 0.5;
            float r = length(dir);
            vec4 acc = vec4(0.0);
            for (int k = 0; k < 8; k++) {
              float f = float(k) / 7.0;
              acc += shot(0.5 + dir * (1.0 - f * amt * 0.07 * (0.3 + r)), m);
            }
            col = acc / 8.0;
            float ca = amt * 0.006 * r;
            col.r = mix(col.r, shot(0.5 + dir * (1.0 + ca), m).r, 0.6);
            col.b = mix(col.b, shot(0.5 + dir * (1.0 - ca), m).b, 0.6);
          } else {
            col = shot(vUv, m);
          }
          col.rgb += vec3(1.0, 0.58, 0.28) * edge * 0.28;
          vec2 d = vUv - 0.5; d.x *= uAspect * 0.8;
          col.rgb *= 1.0 - uVig * smoothstep(0.32, 0.95, length(d) * 1.25);
          col.rgb += (hash(vUv * vec2(1931.0, 1453.0) + fract(uTime * 7.0) * vec2(17.0, 31.0)) - 0.5) * uGrain;
          gl_FragColor = vec4(max(col.rgb, 0.0), 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false, depthWrite: false,
    }));
    this.compScene.add(new THREE.Mesh(this.track(new THREE.PlaneGeometry(2, 2)), this.compMat));
  }

  /**
   * Shots visible at this beat. At each change of image the outgoing shot darkens while
   * its words fly apart, then the next one dissolves in where the particles settle.
   */
  activeSlides(beat) {
    const S = this.slides;
    if (!this.reducedMotion) {
      for (let j = 0; j < S.length - 1; j += 1) {
        const B = S[j].range[1];
        if (beat >= B - 0.35 && beat <= B + 0.36) {
          const mix = smoothstep(B + 0.04, B + 0.34, beat);
          return [
            { slide: S[j], weight: 1 - mix },
            { slide: S[j + 1], weight: mix, mix, dark: 0.62 * smoothstep(B - 0.35, B, beat), t: (beat - (B - 0.35)) / 0.71 },
          ];
        }
      }
    }
    const slide = S.find((x) => beat >= x.range[0] && beat < x.range[1]) || S[S.length - 1];
    return [{ slide, weight: 1 }];
  }

  renderSlide(slide, target) {
    const r = this.renderer;
    r.setRenderTarget(target);
    r.clear();
    slide.camera.layers.set(0);
    r.render(slide.scene, slide.camera);
    if (slide.windowCorners && (slide.aircraft.visible || slide.trails.some((m) => m.mesh.visible || m.burst.some((b) => b.visible)))) {
      // Things beyond the window are drawn only inside the window frame.
      let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
      for (const c of slide.windowCorners) {
        const p = this.tmpV.copy(c).project(slide.camera);
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      const W = this.viewW;
      const H = this.viewH;
      const sx = ((x0 + 1) / 2) * W;
      const sy = ((y0 + 1) / 2) * H;
      const sw = ((x1 - x0) / 2) * W;
      const sh = ((y1 - y0) / 2) * H;
      r.autoClear = false;
      if (target) {
        const k = target.width / W;
        target.scissor.set(sx * k, sy * k, sw * k, sh * k);
        target.scissorTest = true;
        r.setRenderTarget(target);
      } else {
        r.setScissorTest(true);
        r.setScissor(sx, sy, sw, sh);
      }
      slide.camera.layers.set(2);
      r.render(slide.scene, slide.camera);
      if (target) {
        target.scissorTest = false;
        r.setRenderTarget(target);
      } else {
        r.setScissorTest(false);
      }
      r.autoClear = true;
      slide.camera.layers.set(0);
    }
  }

  render() {
    const beat = this.currentProgress;
    const active = this.activeSlides(beat);
    const i = Math.floor(beat);
    const time = lerp(this.sceneTimes[i], this.sceneTimes[Math.min(i + 1, LAST_BEAT)], beat - i);
    for (const s of this.slides) { s.push = 0; s.zoom = 1; }
    if (active.length > 1 && !this.reducedMotion) {
      // Fly through: the outgoing shot rushes forward into its picture, the next one
      // arrives slightly wide and settles, under the dissolve.
      const t = clamp(active[1].t, 0, 1);
      active[0].slide.push = -0.9 * t * t;
      active[0].slide.zoom = 1 - 0.16 * t * t;
      active[1].slide.zoom = 1 + 0.07 * (1 - smoothstep(0.35, 1, t));
    }
    for (const { slide } of active) {
      this.requestTextures(slide);
      slide.update(time);
      this.updateCamera(slide, slide.portrait ? beat : time);
    }
    // Preload the images of nearby shots.
    for (const s of this.slides) if (beat > s.range[0] - 1.3 && beat < s.range[1] + 1.3) this.requestTextures(s);
    const u = this.compMat.uniforms;
    this.renderSlide(active[0].slide, this.rts[0]);
    u.a.value = this.rts[0].texture;
    u.uMix.value = 0;
    u.uDark.value = 0;
    if (active.length > 1) {
      this.renderSlide(active[1].slide, this.rts[1]);
      u.b.value = this.rts[1].texture;
      u.uMix.value = active[1].mix;
      u.uDark.value = active[1].dark;
    }
    u.uTime.value = this.reducedMotion ? 0 : this.time;
    u.uSpeed.value = this.reducedMotion ? 0 : this.speedFx;
    u.uWarp.value = active.length > 1 && !this.reducedMotion ? 0.75 * Math.sin(Math.PI * active[1].mix) : 0;
    u.uAspect.value = this.viewW / this.viewH;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compScene, this.compCamera);
    this.renderMorph(beat);
  }

  // -------------------------------------------------------------------------
  // Words into images: when a chapter ends, its text breaks into particles that
  // fly into the next image and take its colours; inside the home sequence
  // (same picture) they drift away as dust instead.
  // -------------------------------------------------------------------------

  buildMorph() {
    const n = this.mobile ? 14000 : 30000;
    const cols = Math.round(Math.sqrt(n * IMG_ASPECT));
    const rows = Math.ceil(n / cols);
    const rand = seededRandom(4242);
    const cells = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) cells.push([(c + rand()) / cols, (r + rand()) / rows]);
    }
    cells.length = n;
    cells.sort((p, q) => q[0] - p[0]); // right to left, like the text
    const uv = new Float32Array(n * 2);
    const rnd = new Float32Array(n * 4);
    cells.forEach(([x, y], k) => {
      uv[k * 2] = x;
      uv[k * 2 + 1] = 1 - y;
      for (let j = 0; j < 4; j += 1) rnd[k * 4 + j] = rand();
    });
    const g = this.track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aText', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    g.setAttribute('aTarget', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
    const m = this.track(new THREE.ShaderMaterial({
      uniforms: {
        uMVP: { value: new THREE.Matrix4() }, uMap: { value: null }, uHasMap: { value: 0 }, uDim: { value: 1 },
        uP: { value: 0 }, uTime: { value: 0 }, uMode: { value: 0 }, uSizeText: { value: 2 }, uSizeImg: { value: 4 },
        uPx: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: `attribute vec2 aUv; attribute vec2 aText; attribute vec3 aTarget; attribute vec4 aRand;
        uniform mat4 uMVP; uniform sampler2D uMap; uniform float uHasMap; uniform float uDim; uniform float uP;
        uniform float uTime; uniform float uMode; uniform float uSizeText; uniform float uSizeImg; uniform vec2 uPx;
        varying vec3 vColor; varying float vAlpha;
        void main(){
          float lag = mix(aRand.x, 1.0 - aUv.x, 0.55) * 0.34;
          float t = clamp((uP - lag) / 0.62, 0.0, 1.0);
          float e = t * t * (3.0 - 2.0 * t);
          vec2 src = aText + (aRand.yz - 0.5) * uPx * 2.0;
          vec2 dst;
          if (uMode < 0.5) { vec4 c = uMVP * vec4(aTarget, 1.0); dst = c.xy / max(c.w, 0.0001); }
          else { dst = aText + vec2((aRand.y - 0.5) * 0.9, 0.3 + aRand.z * 0.9); }
          float arc = sin(3.14159 * e);
          vec2 swirl = vec2(sin(aRand.y * 6.2831 + uTime * 0.7 + e * 4.0), cos(aRand.z * 6.2831 + uTime * 0.6 + e * 3.0)) * (0.06 + aRand.w * 0.22) * arc;
          vec2 lift = vec2(0.0, 0.05 * smoothstep(0.0, 0.25, t) * (1.0 - e));
          gl_Position = vec4(mix(src, dst, e) + swirl + lift, 0.0, 1.0);
          vec3 textC = vec3(0.9, 0.84, 0.76);
          vec3 imgC = uHasMap > 0.5 ? texture2D(uMap, aUv).rgb * uDim : vec3(0.35, 0.3, 0.26);
          vec3 dust = vec3(0.85, 0.55, 0.32);
          vColor = uMode < 0.5 ? mix(textC, imgC, smoothstep(0.2, 0.9, e)) : mix(textC, dust, e);
          float fadeIn = smoothstep(0.0, 0.05, uP);
          float fadeOut = uMode < 0.5 ? 1.0 - smoothstep(0.84, 1.0, uP) : 1.0 - e;
          vAlpha = fadeIn * fadeOut;
          gl_PointSize = mix(uSizeText, uMode < 0.5 ? uSizeImg : uSizeText * 1.4, e) * (0.75 + aRand.w * 0.5);
        }`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d); if (r > 0.25) discard;
          gl_FragColor = vec4(vColor, vAlpha * (1.0 - smoothstep(0.1, 0.25, r)));
          #include <colorspace_fragment>
        }`,
      transparent: true, depthTest: false, depthWrite: false,
    }));
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    this.morph = { n, points, material: m, geometry: g, chapter: -1, target: null, scene: new THREE.Scene(), camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
    this.morph.scene.add(points);
    this.textPoints = [];
  }

  /** Per chapter, the screen positions (NDC x, y pairs) of the pixels of its words. */
  setTextPoints(list) {
    this.textPoints = list.map((pts) => {
      if (!pts || pts.length < 4) return null;
      const pairs = [];
      for (let k = 0; k < pts.length; k += 2) pairs.push([pts[k], pts[k + 1]]);
      pairs.sort((p, q) => q[0] - p[0]);
      return pairs;
    });
    this.morph.chapter = -1;
    this.appliedProgress = -1;
    this.scheduleFrame();
  }

  morphTargetsFor(slide) {
    if (slide.morphTargets) return slide.morphTargets;
    const { n, geometry } = this.morph;
    const uv = geometry.attributes.aUv.array;
    const out = new Float32Array(n * 3);
    const model = slide.layers[0].model;
    const p = new THREE.Vector3();
    for (let k = 0; k < n; k += 1) {
      const u = uv[k * 2];
      const v = 1 - uv[k * 2 + 1];
      imagePoint(u, v, depthAt(model, u, v), p);
      out.set([p.x, p.y, p.z], k * 3);
    }
    slide.morphTargets = out;
    return out;
  }

  renderMorph(beat) {
    const M = this.morph;
    if (!M || this.reducedMotion) return;
    const c = Math.floor(beat - 0.18);
    const P = beat - c - 0.18;
    const pts = this.textPoints[c];
    if (c < 0 || c >= LAST_BEAT || P > 0.7 || !pts) return;
    const B = c + 0.5;
    const target = this.slides.find((x) => Math.abs(x.range[0] - B) < 1e-6) || null;
    const g = M.geometry;
    if (M.chapter !== c) {
      const a = g.attributes.aText.array;
      for (let k = 0; k < M.n; k += 1) {
        const q = pts[Math.min(pts.length - 1, Math.floor((k * pts.length) / M.n))];
        a[k * 2] = q[0];
        a[k * 2 + 1] = q[1];
      }
      g.attributes.aText.needsUpdate = true;
      if (target) {
        g.attributes.aTarget.array.set(this.morphTargetsFor(target));
        g.attributes.aTarget.needsUpdate = true;
      }
      M.chapter = c;
    }
    const un = M.material.uniforms;
    un.uP.value = P / 0.7;
    un.uTime.value = this.time;
    un.uMode.value = target ? 0 : 1;
    if (target) {
      const cam = target.camera;
      un.uMVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const layer = target.layers[0];
      un.uMap.value = layer.material.map;
      un.uHasMap.value = layer.material.map ? 1 : 0;
      un.uDim.value = layer.material.color.r;
    }
    const ratio = this.renderer.getPixelRatio();
    un.uSizeText.value = 1.9 * ratio;
    un.uSizeImg.value = Math.sqrt((this.viewW * this.viewH) / M.n) * 1.25 * ratio;
    un.uPx.value.set(2 / this.viewW, 2 / this.viewH);
    this.renderer.autoClear = false;
    this.renderer.render(M.scene, M.camera);
    this.renderer.autoClear = true;
  }

  async init() {
    const first = this.activeSlides(this.targetProgress)[0].slide;
    try {
      await Promise.all(first.layers.map(layer => this.loadImage(layer.src)));
    } catch (error) {
      this.fail(error);
      return this;
    }
    this.requestTextures(first);
    this.render();
    this.lastFrameTime = performance.now();
    this.scheduleFrame();
    return this;
  }

  resize() {
    if (this.disposed) return;
    const width = Math.max(1, window.innerWidth || this.canvas.clientWidth || 1);
    const height = Math.max(1, window.innerHeight || this.canvas.clientHeight || 1);
    const narrow = width < 760;
    const ratio = Math.min(window.devicePixelRatio || 1, narrow ? 1.5 : 1.75, Math.sqrt(2500000 / (width * height)));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.viewW = width;
    this.viewH = height;
    // Same framing as the image under object-fit: cover, slightly tightened.
    const aspect = width / height;
    const over = Math.max(1, aspect / IMG_ASPECT);
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(TAN_V / over / OVERSCAN));
    for (const s of this.slides) {
      s.camera.aspect = aspect;
      s.camera.clearViewOffset();
      s.camera.fov = fov;
      s.baseFov = fov;
      if (aspect < 0.8) {
        // Reserve the lower part of a phone screen for the story text.
        s.camera.setViewOffset(width, height * 0.71, 0, -height * 0.06, width, height);
      }
      s.camera.updateProjectionMatrix();
      if (s.flash) {
        const h = 2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)) * 0.3 * 1.2;
        s.flash.scale.setScalar(h * Math.max(aspect, 1.6));
      }
    }
    for (const rt of this.rts) rt.setSize(Math.round(width * ratio), Math.round(height * ratio));
    this.appliedProgress = -1;
    this.scheduleFrame();
  }

  scheduleFrame() {
    if (this.disposed || this.frameId || document.hidden) return;
    this.frameId = window.requestAnimationFrame(this.onFrame);
  }

  onFrame(time) {
    this.frameId = 0;
    if (this.disposed || document.hidden) return;
    const delta = Math.min(0.2, Math.max(0, (time - this.lastFrameTime) / 1000));
    this.lastFrameTime = time;
    if (this.reducedMotion) {
      this.currentProgress = Math.round(this.targetProgress);
    } else {
      this.time += delta;
      if (this.externalSmoothing) {
        this.currentProgress = this.targetProgress;
      } else {
        this.currentProgress += (this.targetProgress - this.currentProgress) * (1 - Math.exp(-4.5 * delta));
        if (Math.abs(this.targetProgress - this.currentProgress) < 0.0005) this.currentProgress = this.targetProgress;
      }
    }
    if (delta > 0) {
      const v = (this.currentProgress - (this.prevProgress ?? this.currentProgress)) / delta;
      const kv = 1 - Math.exp(-6 * delta);
      this.velocity = (this.velocity || 0) + (v - (this.velocity || 0)) * kv;
      this.speedFx = smoothstep(0.25, 2.2, Math.abs(this.velocity));
      this.roll = clamp(this.velocity * 0.01, -0.025, 0.025);
    }
    this.prevProgress = this.currentProgress;
    const p = this.pointer;
    const k = 1 - Math.exp(-3 * delta);
    const px = p.sx;
    const py = p.sy;
    p.sx += ((p.inside ? p.x : 0) - p.sx) * k;
    p.sy += ((p.inside ? p.y : 0) - p.sy) * k;
    const changed = Math.abs(this.currentProgress - this.appliedProgress) > 1e-5 || Math.abs(p.sx - px) + Math.abs(p.sy - py) > 1e-5;
    if (changed || !this.reducedMotion) {
      try {
        this.render();
      } catch (error) {
        this.fail(error);
        return;
      }
      this.appliedProgress = this.currentProgress;
    }
    if (!this.reducedMotion) this.scheduleFrame();
  }

  onVisibilityChange() {
    if (document.hidden) {
      if (this.frameId) window.cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    } else {
      this.lastFrameTime = performance.now();
      this.scheduleFrame();
    }
  }

  // -------------------------------------------------------------------------
  // Public API (same as the modelled scene)
  // -------------------------------------------------------------------------

  setStoryProgress(progress, { immediate = false } = {}) {
    this.targetProgress = clamp(progress, 0, LAST_BEAT);
    if (this.reducedMotion) this.currentProgress = Math.round(this.targetProgress);
    else if (immediate || this.externalSmoothing) this.currentProgress = this.targetProgress;
    this.scheduleFrame();
  }

  setExternalSmoothing(enabled) {
    this.externalSmoothing = Boolean(enabled);
  }

  setReducedMotion(enabled) {
    this.reducedMotion = Boolean(enabled);
    if (this.reducedMotion) this.currentProgress = Math.round(this.targetProgress);
    this.appliedProgress = -1;
    this.scheduleFrame();
  }

  setPointer(x, y, inside = true) {
    const p = this.pointer;
    p.enabled = true;
    p.x = clamp(x, -1, 1);
    p.y = clamp(y, -1, 1);
    p.inside = inside;
    this.scheduleFrame();
  }

  clearPointer() {
    this.pointer.inside = false;
    this.scheduleFrame();
  }

  fail(error) {
    if (this.failed || this.disposed) return;
    this.failed = true;
    this.onFatalError(error);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frameId) window.cancelAnimationFrame(this.frameId);
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    for (const r of this.disposables) r.dispose?.();
    this.renderer.dispose();
  }
}
