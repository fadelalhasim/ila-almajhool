import { updateSound } from './sound.js';
const chapters = Array.from(document.querySelectorAll('.chapter'));
const chapterLinks = Array.from(document.querySelectorAll('.chapter-rail a'));
const railFills = chapterLinks.map((link) => link.querySelector('.seg i'));
const nowChapter = document.querySelector('#now-chapter');
const nowCount = document.querySelector('#now-count');
const nowTitle = document.querySelector('#now-title');
const menu = document.querySelector('#chapter-menu');
const menuToggle = document.querySelector('#menu-toggle');
const menuClose = document.querySelector('#menu-close');
const menuList = document.querySelector('#chapter-menu-list');
const arabicDigits = (n) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
const status = document.querySelector('#scene-status');
const canvas = document.querySelector('#story-canvas');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const chapterNames = chapterLinks.map((link) => link.getAttribute('aria-label'));
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
const GSAP_URL = 'https://cdn.jsdelivr.net/npm/gsap@3.13.0/index.js';
const SCROLLTRIGGER_URL = 'https://cdn.jsdelivr.net/npm/gsap@3.13.0/ScrollTrigger.js';
let storyScene = null;
let latestBeat = 0;
let scrollFramePending = false;
// True while GSAP ScrollTrigger scrubs the scene progress (motion allowed, GSAP loaded).
let gsapDriving = false;
// Cinema mode: WebGL scene running and motion allowed; text pinned, scroll plays the film.
let cinema = false;
let morphReady = false;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------------------
// Chapter text transitions, tied to the same beat as the scene.
//
// Each heading and narrative line is split into whole words (never letters, so
// Arabic shaping and joining are untouched; spaces stay as normal text so lines
// still break naturally). While a chapter is leaving, its words drift up and
// apart and fade — the narrative line first, the heading last. While a chapter
// is arriving, its words gather into place in reading order: eyebrow, heading,
// then the line. The whole block also moves a little slower than the page, so
// the text lingers with the scene it belongs to. Under reduced motion the
// block only fades.
// ---------------------------------------------------------------------------

function seeded(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function splitWords(element, units, seedBase) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = node.textContent.split(/(\s+)/);
    if (parts.length < 2 && !parts[0].trim()) continue;
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        frag.append(part);
      } else {
        const span = document.createElement('span');
        span.className = 'copy-word';
        span.textContent = part;
        frag.append(span);
        units.push({ el: span, word: true, heading: element.matches('h1, h2'), seed: seedBase + units.length });
      }
    }
    node.replaceWith(frag);
  }
}

const copyBlocks = chapters.map((chapter, index) => {
  const copy = chapter.querySelector('.chapter-copy');
  const units = [];
  if (!copy) return { copy, units };
  for (const child of copy.children) {
    if (child.matches('h1, h2, .chapter-line')) splitWords(child, units, index * 100);
    else units.push({ el: child, heading: false, seed: index * 100 + units.length });
  }
  units.forEach((u, i) => {
    u.order = units.length > 1 ? i / (units.length - 1) : 0;
    u.r1 = seeded(u.seed);
    u.r2 = seeded(u.seed + 0.5);
    u.last = -1;
  });
  return { copy, units, lastShift: null, lastFade: -1 };
});

const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function updateCopy(beat, force = false) {
  const vh = window.innerHeight;
  const still = reducedMotion.matches;
  copyBlocks.forEach((block, index) => {
    if (!block.copy) return;
    const d = beat - index;
    const near = Math.abs(d) < 1.3;
    if (!near && !force && block.lastFade === (still ? 2 : 3)) return;

    if (still) {
      // Reduced motion: no movement, the block simply fades with the chapter change.
      const fade = 1 - smooth(0.3, 0.6, Math.abs(d));
      block.copy.style.transform = '';
      block.copy.style.opacity = fade.toFixed(3);
      if (block.lastFade !== 2) {
        for (const u of block.units) {
          u.el.style.transform = '';
          u.el.style.opacity = '';
          u.el.style.filter = '';
          u.last = -1;
        }
      }
      block.lastFade = near ? 1 : 2;
      return;
    }

    block.copy.style.opacity = '';
    if (cinema) {
      block.copy.classList.toggle('is-shown', Math.abs(d) < 0.98);
      block.copy.toggleAttribute('inert', Math.abs(d) > 0.5);
    }
    // In cinema mode the words leaving a chapter become the particles of the next shot.
    const handOff = cinema && morphReady && d > 0 && index < chapters.length - 1;
    const shift = Math.round(clamp(d, -1, 1) * vh * (cinema ? (handOff ? 0 : 0.05) : 0.22));
    if (shift !== block.lastShift) {
      block.copy.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : '';
      block.lastShift = shift;
    }
    const p = clamp((Math.abs(d) - 0.08) / 0.62, 0, 1);
    const leaving = d > 0;
    for (const u of block.units) {
      if (handOff && u.word) {
        const fade = smooth(0.16, 0.26, d);
        const key = 2000 + Math.round(fade * 1000);
        if (key === u.last && !force) continue;
        u.last = key;
        u.el.style.transform = '';
        u.el.style.filter = '';
        u.el.style.opacity = fade > 0 ? (1 - fade).toFixed(3) : '';
        continue;
      }
      // Later units in reading order lead when leaving and trail when arriving.
      const lateness = (1 - u.order) * 0.5 + u.r1 * 0.14;
      const raw = clamp(p * 1.65 - lateness, 0, 1);
      const e = raw * raw * (3 - 2 * raw);
      const key = Math.round(e * 1000);
      if (key === u.last && !force) continue;
      u.last = key;
      if (key === 0) {
        u.el.style.transform = '';
        u.el.style.opacity = '';
        u.el.style.filter = '';
        continue;
      }
      const scale = u.heading ? 0.65 : 1;
      const tx = (u.r2 - 0.5) * (leaving ? 38 : 20) * e * scale;
      const ty = (leaving ? -(10 + u.r1 * 26) : 12 + u.r1 * 20) * e * scale;
      if (cinema && !leaving) {
        // Words arrive out of depth: from behind the screen, tilted back, then stand up.
        const tz = -(160 + u.r1 * 220) * e;
        const rx = (55 + u.r2 * 25) * e;
        u.el.style.transform = `perspective(700px) translate3d(${tx.toFixed(1)}px, ${(ty * 1.6).toFixed(1)}px, ${tz.toFixed(0)}px) rotateX(${rx.toFixed(1)}deg)`;
      } else {
        u.el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
      }
      u.el.style.opacity = (1 - e).toFixed(3);
      u.el.style.filter = e > 0.02 ? `blur(${(e * 4).toFixed(2)}px)` : '';
    }
    block.lastFade = near ? 1 : 3;
  });
}

// Extra illustrations share the existing camera timeline with their neighbours.
const sceneTimes = chapters.map(chapter => Number(chapter.dataset.scene));
function cameraTime(beat) {
  const start = Math.floor(beat);
  const end = Math.min(start + 1, sceneTimes.length - 1);
  return sceneTimes[start] + (sceneTimes[end] - sceneTimes[start]) * (beat - start);
}

function renderStory(beat) {
  const time = cameraTime(beat);
  storyScene?.setStoryProgress(beat);
  updateSound(time);
  updateCopy(beat);
}

function updateFromScroll() {
  scrollFramePending = false;
  if (!chapters.length) return;

  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  latestBeat = maxScroll > 0
    ? clamp((window.scrollY / maxScroll) * (chapters.length - 1), 0, chapters.length - 1)
    : 0;

  const activeIndex = Math.round(latestBeat);
  const label = chapterNames[activeIndex] || 'الحكاية';

  chapters.forEach((chapter, index) => {
    chapter.classList.toggle('is-active', index === activeIndex);
    if (index === activeIndex) chapter.dataset.current = 'true';
    else delete chapter.dataset.current;
  });
  chapterLinks.forEach((link, index) => {
    if (index === activeIndex) {
      link.setAttribute('aria-current', 'step');
    } else {
      link.removeAttribute('aria-current');
    }
  });

  railFills.forEach((fill, index) => {
    if (!fill) return;
    const f = clamp(latestBeat - index + 0.5, 0, 1);
    const key = f.toFixed(3);
    if (fill.dataset.f !== key) {
      fill.dataset.f = key;
      fill.style.setProperty('--fill', key);
    }
  });
  if (nowChapter && nowChapter.dataset.index !== String(activeIndex)) {
    const first = nowChapter.dataset.index === undefined;
    nowChapter.dataset.index = String(activeIndex);
    const apply = () => {
      nowCount.textContent = `${arabicDigits(activeIndex + 1)} / ${arabicDigits(chapters.length)}`;
      nowTitle.textContent = label;
      nowChapter.classList.remove('is-changing');
    };
    if (first || reducedMotion.matches) apply();
    else {
      nowChapter.classList.add('is-changing');
      clearTimeout(nowChapter.timer);
      nowChapter.timer = setTimeout(apply, 170);
    }
  }
  menuList?.querySelectorAll('a').forEach((link, index) => {
    if (index === activeIndex) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  });

  if (!gsapDriving) {
    renderStory(latestBeat);
  }
}

function scheduleScrollUpdate() {
  if (scrollFramePending) return;
  scrollFramePending = true;
  window.requestAnimationFrame(updateFromScroll);
}

function revealStaticFallback(reason) {
  document.documentElement.classList.remove('has-webgl');
  storyScene?.dispose();
  storyScene = null;
  morphReady = false;
  setCinema(false);
  if (status) status.textContent = 'تُعرض الحكاية بصورها الثابتة.';
  if (reason) console.info('Using the static chapter images for the story.', reason);
}

window.addEventListener('scroll', scheduleScrollUpdate, { passive: true });
window.addEventListener('resize', scheduleScrollUpdate, { passive: true });
window.addEventListener('pageshow', scheduleScrollUpdate, { passive: true });
reducedMotion.addEventListener?.('change', (event) => {
  storyScene?.setReducedMotion(event.matches);
  setCinema(Boolean(storyScene) && document.documentElement.classList.contains('has-webgl') && !event.matches);
  updateCopy(latestBeat, true);
  if (!event.matches) enhanceWithGsap();
});

updateFromScroll();

// ---------------------------------------------------------------------------
// Chapter menu (all chapters with a thumbnail) and in-page jumps.
// ---------------------------------------------------------------------------

function goToChapter(index) {
  const target = chapters[index];
  if (!target) return;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const top = cinema ? (index / (chapters.length - 1)) * maxScroll : target.offsetTop;
  window.scrollTo({ top, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  history.replaceState(null, '', '#' + target.id);
}

if (menuList) {
  chapters.forEach((chapter, index) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#' + chapter.id;
    const img = document.createElement('img');
    img.src = chapter.querySelector('.chapter-still img')?.getAttribute('src') || '';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    const text = document.createElement('span');
    const n = document.createElement('small');
    n.textContent = 'الفصل ' + arabicDigits(index + 1);
    const t = document.createElement('b');
    t.textContent = chapterNames[index] || '';
    text.append(n, t);
    a.append(img, text);
    li.append(a);
    menuList.append(li);
  });
}

function setMenu(open) {
  if (!menu) return;
  menu.hidden = !open;
  menuToggle?.setAttribute('aria-expanded', String(open));
  document.documentElement.style.overflow = open ? 'hidden' : '';
  if (open) (menuList.querySelector('[aria-current]') || menuClose)?.focus();
  else menuToggle?.focus();
}
menuToggle?.addEventListener('click', () => setMenu(menu.hidden));
menuClose?.addEventListener('click', () => setMenu(false));
menu?.addEventListener('click', (event) => { if (event.target === menu) setMenu(false); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu && !menu.hidden) setMenu(false);
});

document.addEventListener('click', (event) => {
  const link = event.target instanceof Element && event.target.closest('a[href^="#chapter-"]');
  if (!link) return;
  const index = chapters.findIndex((c) => '#' + c.id === link.getAttribute('href'));
  if (index < 0) return;
  event.preventDefault();
  if (menu && !menu.hidden) {
    menu.hidden = true;
    menuToggle?.setAttribute('aria-expanded', 'false');
    document.documentElement.style.overflow = '';
  }
  goToChapter(index);
});

/** Switch the page between normal scrolling and pinned cinema mode, keeping the place in the story. */
function setCinema(on) {
  if (on === cinema) return;
  const beat = latestBeat;
  cinema = on;
  document.documentElement.classList.toggle('is-cinema', on);
  if (!on) {
    for (const block of copyBlocks) {
      block.copy?.classList.remove('is-shown');
      block.copy?.removeAttribute('inert');
    }
  }
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  window.scrollTo(0, Math.round((beat / (chapters.length - 1)) * maxScroll));
  window.__refreshScroll?.();
  updateFromScroll();
  updateCopy(latestBeat, true);
  if (on) queueTextSampling();
}

// ---------------------------------------------------------------------------
// Words to particles: draw each chapter's heading and line, word by word, where
// they sit on screen, and hand those pixels to the scene as particle sources.
// ---------------------------------------------------------------------------

let samplingTimer = 0;
function queueTextSampling() {
  clearTimeout(samplingTimer);
  samplingTimer = setTimeout(sampleText, 120);
}

function sampleText() {
  if (!storyScene || !cinema) return;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const k = Math.min(1, 900 / W);
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  const c2 = document.createElement('canvas');
  c2.width = cw;
  c2.height = ch;
  const ctx = c2.getContext('2d', { willReadFrequently: true });
  const lists = copyBlocks.map((block) => {
    if (!block.copy) return null;
    ctx.clearRect(0, 0, cw, ch);
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    const saved = block.copy.style.transform;
    block.copy.style.transform = '';
    let drawn = 0;
    for (const u of block.units) {
      if (!u.word) continue;
      const prev = u.el.style.transform;
      u.el.style.transform = '';
      const r = u.el.getBoundingClientRect();
      u.el.style.transform = prev;
      if (r.width < 1 || r.bottom < 0 || r.top > H) continue;
      const cs = getComputedStyle(u.el);
      const size = parseFloat(cs.fontSize) * k;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
      ctx.fillText(u.el.textContent, r.right * k, (r.top + r.height / 2) * k);
      drawn += 1;
    }
    block.copy.style.transform = saved;
    if (!drawn) return null;
    const data = ctx.getImageData(0, 0, cw, ch).data;
    const pts = [];
    const step = Math.max(1, Math.round(cw / 600));
    for (let y = 0; y < ch; y += step) {
      for (let x = 0; x < cw; x += step) {
        if (data[(y * cw + x) * 4 + 3] > 110) pts.push((x / cw) * 2 - 1, 1 - (y / ch) * 2);
      }
    }
    return pts.length > 8 ? pts : null;
  });
  storyScene.setTextPoints(lists);
  morphReady = lists.some(Boolean);
  updateCopy(latestBeat, true);
}

window.addEventListener('resize', () => { if (cinema) queueTextSampling(); }, { passive: true });

// ---------------------------------------------------------------------------
// Quiet pointer response and hover labels (desktop / fine pointers only).
// The label is decorative (aria-hidden): every object it names is already
// described in the chapter text or image alt text.
// ---------------------------------------------------------------------------

const hint = document.createElement('div');
hint.className = 'scene-hint';
hint.setAttribute('aria-hidden', 'true');
document.body.append(hint);
let hintVisible = false;

function showHint(label) {
  hintVisible = Boolean(label);
  if (label) hint.textContent = label;
  hint.classList.toggle('is-visible', hintVisible);
}

function onPointerMove(event) {
  if (!storyScene || event.pointerType === 'touch') return;
  const overCopy = event.target instanceof Element
    && event.target.closest('.chapter-copy, .site-header, .chapter-rail, a, button');
  const x = (event.clientX / window.innerWidth) * 2 - 1;
  const y = (event.clientY / window.innerHeight) * 2 - 1;
  storyScene.setPointer(x, y, !overCopy);
  if (overCopy && hintVisible) showHint(null);
  hint.style.transform = `translate(${event.clientX - 14}px, ${event.clientY + 18}px) translateX(-100%)`;
}

function enablePointer() {
  if (!finePointer.matches) return;
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => {
    storyScene?.clearPointer();
    showHint(null);
  });
  window.addEventListener('scroll', () => { if (hintVisible) showHint(null); }, { passive: true });
}

// ---------------------------------------------------------------------------
// GSAP + ScrollTrigger: smooth scrubbing of the scene timeline and gentle
// chapter-copy timing (the text follows the same smoothed beat as the scene). Loaded as an optional enhancement; if it is missing or
// motion is reduced, the plain scroll handler above drives everything.
// ---------------------------------------------------------------------------

let gsapRequested = false;

async function enhanceWithGsap() {
  // Not needed with reduced motion (and ScrollTrigger would keep a frame loop running).
  // If the preference changes later, the media-query listener loads it then.
  if (gsapRequested || reducedMotion.matches) return;
  gsapRequested = true;
  let gsap;
  let ScrollTrigger;
  try {
    [{ gsap }, { ScrollTrigger }] = await Promise.all([import(GSAP_URL), import(SCROLLTRIGGER_URL)]);
  } catch (error) {
    console.info('GSAP not available; using the built-in scroll handling.', error);
    return;
  }
  gsap.registerPlugin(ScrollTrigger);
  const mm = gsap.matchMedia();
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const lastBeat = chapters.length - 1;
    const proxy = { beat: 0 };
    // fromTo so the range is always 0 → last, even when the page reloads mid-story.
    gsap.fromTo(proxy, { beat: 0 }, {
      beat: lastBeat,
      ease: 'none',
      // Same range as updateFromScroll (whole document), so the scene and the
      // chapter indicator always agree on the current beat.
      scrollTrigger: {
        start: 0,
        end: 'max',
        // A longer catch-up gives the scroll the glide of a moving camera.
        scrub: 1.1,
        invalidateOnRefresh: true,
      },
      onUpdate: () => {
        renderStory(proxy.beat);
      },
    });
    gsapDriving = true;
    storyScene?.setExternalSmoothing(true);


    return () => {
      gsapDriving = false;
      storyScene?.setExternalSmoothing(false);
      updateFromScroll();
    };
  });
  window.__refreshScroll = () => ScrollTrigger.refresh();
  window.addEventListener('load', () => ScrollTrigger.refresh(), { once: true });
  document.documentElement.classList.add('has-gsap');
}

async function startThreeScene() {
  if (!canvas) return;
  try {
    // The original story images (same sources and order as the static stills) are the scenery.
    const { ImageStoryScene } = await import('./image-scene.js');
    const images = chapters.map((c) => c.querySelector('.chapter-still img')?.getAttribute('src') || '');
    const candidate = new ImageStoryScene(canvas, {
      images, sceneTimes,
      reducedMotion: reducedMotion.matches,
      onFatalError: revealStaticFallback,
    });
    storyScene = candidate;
    candidate.setStoryProgress(latestBeat, { immediate: true });
    await candidate.init();
    if (candidate.failed) return;
    document.documentElement.classList.add('has-webgl');
    candidate.setExternalSmoothing(gsapDriving);
    candidate.setStoryProgress(latestBeat, { immediate: true });
    if (!reducedMotion.matches) {
      const hash = chapters.findIndex((c) => '#' + c.id === location.hash);
      setCinema(true);
      if (hash > 0) goToChapter(hash);
      document.fonts?.ready.then(queueTextSampling);
    }
    enablePointer();
  } catch (error) {
    revealStaticFallback(error);
  }
}

startThreeScene();
enhanceWithGsap();
