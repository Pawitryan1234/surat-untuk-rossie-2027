// =========================================================================
// BOTANICAL 3D MOTION ENGINE v3.0 — Editorial Taman & Kafe Hangat
// - 3D-tumbling botanical petals, blossoms, sage leaves & hearts on canvas
// - 3D pointer tilt + warm paper sheen + card bloom unfurl
// - Ambient scroll parallax + sibling-index() stagger fallback + IO reveal
// - Directional View Transitions (types) + 3D CSS fallback
// - Polaroid Zoom-Morph 3D lightbox WAAPI open/close
// - 3D opening floral envelope sequence
// =========================================================================

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

export const Confetti = (() => {
  const canvas = document.getElementById('confetti-canvas');
  const ctx = canvas ? canvas.getContext('2d') : null;
  const palette = [
    '#E691A6',
    '#F7D4DC',
    '#FFFFFF',
    '#8BB5D9',
    '#7AA689',
    '#C85A74',
    '#C8A88D'
  ];
  const MAX_PARTICLES = 220;
  let particles = [];
  let raf = null;

  function resize() {
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });

  function pushParticle(p) {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push(p);
  }

  function ensureLoop() {
    if (!raf && particles.length > 0 && ctx) {
      raf = requestAnimationFrame(loop);
    }
  }

  function drawPetalShape(s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.6);
    ctx.bezierCurveTo(-s * 0.72, s * 0.1, -s * 0.65, -s * 0.78, -s * 0.14, -s * 0.7);
    ctx.quadraticCurveTo(0, -s * 0.42, s * 0.14, -s * 0.7);
    ctx.bezierCurveTo(s * 0.65, -s * 0.78, s * 0.72, s * 0.1, 0, s * 0.6);
    ctx.fill();
  }

  function drawLeafShape(s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.85);
    ctx.bezierCurveTo(s * 0.62, -s * 0.35, s * 0.6, s * 0.42, 0, s * 0.85);
    ctx.bezierCurveTo(-s * 0.6, s * 0.42, -s * 0.62, -s * 0.35, 0, -s * 0.85);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = Math.max(0.8, s * 0.1);
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.55);
    ctx.lineTo(0, s * 0.55);
    ctx.stroke();
  }

  function drawBlossomShape(s, petalColor, centerColor) {
    ctx.fillStyle = petalColor;
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * s * 0.44, Math.sin(a) * s * 0.44, s * 0.34, s * 0.25, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = centerColor;
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawHeartShape(s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.42);
    ctx.bezierCurveTo(-s * 0.92, -s * 0.25, -s * 0.56, -s * 1.05, 0, -s * 0.38);
    ctx.bezierCurveTo(s * 0.56, -s * 1.05, s * 0.92, -s * 0.25, 0, s * 0.42);
    ctx.fill();
  }

  function drawEllipsePetal(s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.65, s * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function renderParticle(p) {
    const flipX = Math.cos(p.tumbleX);
    const tiltY = 0.65 + 0.35 * Math.cos(p.tumbleY);
    const alpha = Math.max(0, Math.min(1, p.life));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(Math.abs(flipX) < 0.14 ? (flipX < 0 ? -0.14 : 0.14) : flipX, tiltY);

    switch (p.kind) {
      case 'daisy':
        drawBlossomShape(p.size, '#FFFFFF', '#C8A88D');
        break;
      case 'forgetmenot':
        drawBlossomShape(p.size, '#8BB5D9', '#FAF6F0');
        break;
      case 'leaf':
        drawLeafShape(p.size, '#7AA689');
        break;
      case 'heart':
        drawHeartShape(p.size, p.color);
        break;
      case 'ellipse':
        drawEllipsePetal(p.size, p.color);
        break;
      default:
        drawPetalShape(p.size, p.color);
        break;
    }
    ctx.restore();
  }

  function burst(
    originX = window.innerWidth / 2,
    originY = window.innerHeight * 0.42,
    count = 48
  ) {
    if (!ctx || prefersReducedMotion()) return;
    const kinds = ['petal', 'leaf', 'ellipse', 'heart', 'daisy', 'forgetmenot'];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.4 + Math.random() * 6.8;
      const color = palette[i % palette.length];
      pushParticle({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3.2,
        gravity: 0.11 + Math.random() * 0.05,
        drag: 0.986,
        sway: 0.35 + Math.random() * 0.55,
        swayFreq: 0.05 + Math.random() * 0.04,
        phase: Math.random() * Math.PI * 2,
        size: 5.5 + Math.random() * 6.5,
        color,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.12,
        tumbleX: Math.random() * Math.PI * 2,
        vtumbleX: (Math.random() - 0.5) * 0.14,
        tumbleY: Math.random() * Math.PI * 2,
        vtumbleY: (Math.random() - 0.5) * 0.1,
        life: 1,
        decay: 0.0085 + Math.random() * 0.007,
        kind: kinds[i % kinds.length]
      });
    }
    ensureLoop();
  }

  function fireworks() {
    if (!ctx || prefersReducedMotion()) return;
    burst(window.innerWidth * 0.28, window.innerHeight * 0.34, 34);
    setTimeout(() => burst(window.innerWidth * 0.72, window.innerHeight * 0.29, 34), 220);
    setTimeout(() => burst(window.innerWidth * 0.5, window.innerHeight * 0.4, 46), 460);
  }

  function petalSweep(direction = 'forward') {
    if (!ctx || prefersReducedMotion()) return;
    const isForward = direction !== 'backward';
    const w = window.innerWidth;
    const h = window.innerHeight;
    const count = 20;
    const kinds = ['petal', 'petal', 'ellipse', 'leaf', 'daisy', 'forgetmenot'];

    for (let i = 0; i < count; i++) {
      const startX = isForward ? w * (0.72 + Math.random() * 0.34) : -w * (0.04 + Math.random() * 0.26);
      const startY = h * (0.06 + Math.random() * 0.82);
      const vxBase = isForward ? -(3.6 + Math.random() * 4.4) : (3.6 + Math.random() * 4.4);
      pushParticle({
        x: startX,
        y: startY,
        vx: vxBase,
        vy: -0.9 + Math.random() * 2.2,
        gravity: 0.025 + Math.random() * 0.02,
        drag: 0.992,
        sway: 0.55 + Math.random() * 0.65,
        swayFreq: 0.055 + Math.random() * 0.035,
        phase: Math.random() * Math.PI * 2,
        size: 6 + Math.random() * 6,
        color: palette[i % palette.length],
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.1,
        tumbleX: Math.random() * Math.PI * 2,
        vtumbleX: (Math.random() - 0.5) * 0.16,
        tumbleY: Math.random() * Math.PI * 2,
        vtumbleY: (Math.random() - 0.5) * 0.1,
        life: 0.98,
        decay: 0.011 + Math.random() * 0.007,
        kind: kinds[i % kinds.length]
      });
    }
    ensureLoop();
  }

  function bloomAt(
    x = window.innerWidth / 2,
    y = window.innerHeight / 2,
    count = 16
  ) {
    if (!ctx || prefersReducedMotion()) return;
    const kinds = ['petal', 'daisy', 'forgetmenot', 'leaf', 'heart'];
    const bloomColors = ['#E691A6', '#F7D4DC', '#FFFFFF', '#8BB5D9', '#7AA689', '#C85A74'];
    for (let i = 0; i < count; i++) {
      const baseAngle = (Math.PI * 2 * i) / count;
      const angle = baseAngle + (Math.random() - 0.5) * 0.35;
      const speed = 1.9 + Math.random() * 3.8;
      const kind = kinds[i % kinds.length];
      pushParticle({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.2,
        gravity: 0.075,
        drag: 0.96,
        sway: 0.25 + Math.random() * 0.35,
        swayFreq: 0.06,
        phase: Math.random() * Math.PI * 2,
        size: 5 + Math.random() * 5,
        color: bloomColors[i % bloomColors.length],
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.12,
        tumbleX: Math.random() * Math.PI * 2,
        vtumbleX: (Math.random() - 0.5) * 0.14,
        tumbleY: Math.random() * Math.PI * 2,
        vtumbleY: (Math.random() - 0.5) * 0.1,
        life: 1,
        decay: 0.015 + Math.random() * 0.008,
        kind
      });
    }
    ensureLoop();
  }

  function loop() {
    if (!ctx) {
      raf = null;
      return;
    }
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    particles = particles.filter((p) => p.life > 0);
    for (const p of particles) {
      p.phase += p.swayFreq;
      p.x += p.vx + Math.sin(p.phase) * p.sway;
      p.y += p.vy;
      p.vy += p.gravity;
      p.vx *= p.drag;
      p.rot += p.vrot;
      p.tumbleX += p.vtumbleX;
      p.tumbleY += p.vtumbleY;
      p.life -= p.decay;
      renderParticle(p);
    }
    if (particles.length > 0) {
      raf = requestAnimationFrame(loop);
    } else {
      raf = null;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  return { burst, fireworks, petalSweep, bloomAt };
})();

/**
 * 3D Tilt + Warm Paper Sheen on [data-tilt] cards (unfurls .card-bloom on tilt)
 */
export function initTiltCards(root = document) {
  if (!root || prefersReducedMotion()) return;
  const cards = root.querySelectorAll('[data-tilt]');
  for (const card of cards) {
    if (card.dataset.tiltBound === '1') continue;
    card.dataset.tiltBound = '1';
    let rafId = null;

    const applyTilt = (clientX, clientY) => {
      if (card.classList.contains('is-flipped')) return;
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = clamp((clientX - r.left) / r.width, 0, 1);
      const py = clamp((clientY - r.top) / r.height, 0, 1);
      const maxDeg = Number(card.dataset.tiltMax || 5);
      const rx = (0.5 - py) * maxDeg * 2;
      const ry = (px - 0.5) * maxDeg * 2;
      card.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      card.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
      card.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
      card.classList.add('is-tilting');
    };

    card.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && !e.isPrimary) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => applyTilt(e.clientX, e.clientY));
    });

    const reset = () => {
      if (rafId) cancelAnimationFrame(rafId);
      card.classList.remove('is-tilting');
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    };

    card.addEventListener('pointerleave', reset);
    card.addEventListener('pointerup', reset);
    card.addEventListener('pointercancel', reset);
  }
}

let scrollParallaxBound = false;
let revealObserver = null;

/**
 * Ambient botanical parallax + sibling-index() fallback + IO scroll reveal fallback
 * Safe to invoke repeatedly when switching tabs.
 */
export function initScrollMotion() {
  if (prefersReducedMotion()) return;

  // Dynamic sibling-index() fallback (literal time value in CSS.supports check — never var())
  const supportsSiblingIndex =
    window.CSS?.supports?.('animation-delay: calc(sibling-index() * 0.1s)');
  if (!supportsSiblingIndex) {
    const staggerContainers = document.querySelectorAll('.food-grid, .bucket-list, .quiz-options');
    for (const container of staggerContainers) {
      [...container.children].forEach((el, idx) => {
        el.style.setProperty('--sibling-index', String(idx + 1));
      });
    }
  }

  // Scroll-driven reveal fallback for browsers without view() timeline
  const supportsScrollDriven =
    window.CSS?.supports?.('(animation-timeline: view()) and (animation-range: entry)');
  const revealEls = [...document.querySelectorAll('.reveal-item')];
  if (!supportsScrollDriven && revealEls.length > 0 && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('reveal-fallback-active');
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              revealObserver.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.06, rootMargin: '0px 0px -24px 0px' }
      );
    }
    for (const el of revealEls) {
      if (el.dataset.revealObserved === '1') continue;
      el.dataset.revealObserved = '1';
      revealObserver.observe(el);
    }
  }

  // Gentle passive scroll parallax for floating botanical elements
  const ambientShapes = [...document.querySelectorAll('.ambient-dot[data-parallax]')];
  if (ambientShapes.length > 0 && !scrollParallaxBound) {
    scrollParallaxBound = true;
    let ticking = false;
    const updateParallax = () => {
      ticking = false;
      const y = window.scrollY || 0;
      const nodes = document.querySelectorAll('.ambient-dot[data-parallax]');
      for (const el of nodes) {
        const speed = Number(el.dataset.parallax || 0.06);
        const depth = Number(el.dataset.depth || 1);
        const offset = clamp(-y * speed * (0.85 + depth * 0.15), -95, 95);
        el.style.setProperty('--py', `${offset.toFixed(1)}px`);
      }
    };
    window.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(updateParallax);
        }
      },
      { passive: true }
    );
    updateParallax();
  }
}

/**
 * Directional navigation transition using View Transitions API `types`
 * with safe catch + 3D CSS fallback classes (.slide-enter-forward / .slide-enter-backward).
 */
export function runDirectionalTransition(
  updateDOM,
  direction = 'forward',
  targetEl = null,
  withPetals = true
) {
  const dir = direction === 'backward' ? 'backward' : 'forward';
  const safeUpdate = typeof updateDOM === 'function' ? updateDOM : () => {};

  if (withPetals && !prefersReducedMotion()) {
    Confetti.petalSweep(dir);
  }

  if (prefersReducedMotion()) {
    safeUpdate();
    return;
  }

  const applyFallbackSlide = () => {
    if (!targetEl || !(targetEl instanceof HTMLElement)) return;
    targetEl.classList.remove('slide-enter-forward', 'slide-enter-backward');
    void targetEl.offsetWidth;
    const cls = dir === 'backward' ? 'slide-enter-backward' : 'slide-enter-forward';
    targetEl.classList.add(cls);
    const cleanup = () => {
      targetEl.classList.remove(cls);
      targetEl.removeEventListener('animationend', cleanup);
    };
    targetEl.addEventListener('animationend', cleanup);
    setTimeout(cleanup, 520);
  };

  let didUpdate = false;
  const runOnce = () => {
    if (didUpdate) return;
    didUpdate = true;
    safeUpdate();
  };

  if (typeof document.startViewTransition === 'function') {
    try {
      const vt = document.startViewTransition({
        update: runOnce,
        types: [dir]
      });
      vt?.ready?.catch(() => {});
      vt?.updateCallbackDone?.catch(() => {});
      vt?.finished?.catch(() => {});
      return vt;
    } catch {
      runOnce();
      applyFallbackSlide();
      return;
    }
  }

  runOnce();
  applyFallbackSlide();
}

/**
 * Polaroid Zoom-Morph 3D Lightbox Open
 */
export function animateLightboxOpen(dialog, sourceRect) {
  if (!dialog) return;
  dialog.removeAttribute('data-closing');
  dialog.classList.add('is-bloomed');
  if (!dialog.open) {
    dialog.showModal();
  }

  if (prefersReducedMotion() || !dialog.animate) {
    return;
  }

  const dialogRect = dialog.getBoundingClientRect();
  const hasSource = sourceRect && sourceRect.width > 12 && sourceRect.height > 12;

  if (dialog._morphAnim) {
    try { dialog._morphAnim.cancel(); } catch {}
    dialog._morphAnim = null;
  }

  let fromTransform = 'perspective(960px) translate3d(0, 18px, 0) scale(0.92)';
  if (hasSource && dialogRect.width > 0 && dialogRect.height > 0) {
    const sx = sourceRect.width / dialogRect.width;
    const sy = sourceRect.height / dialogRect.height;
    const scale = clamp(Math.min(sx, sy), 0.28, 0.92);
    const dx = (sourceRect.left + sourceRect.width / 2) - (dialogRect.left + dialogRect.width / 2);
    const dy = (sourceRect.top + sourceRect.height / 2) - (dialogRect.top + dialogRect.height / 2);
    const rotY = dx < 0 ? -9 : 9;
    const rotZ = dx < 0 ? -2.8 : 2.8;
    fromTransform = `perspective(1000px) translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotateY(${rotY}deg) rotateZ(${rotZ}deg)`;
  }

  dialog.classList.add('is-morphing');
  const anim = dialog.animate(
    [
      { transform: fromTransform, opacity: 0.72 },
      { transform: 'perspective(1000px) translate3d(0, 0, 0) scale(1) rotateY(0deg) rotateZ(0deg)', opacity: 1 }
    ],
    { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  );
  dialog._morphAnim = anim;

  const done = () => {
    if (dialog._morphAnim === anim) dialog._morphAnim = null;
    dialog.classList.remove('is-morphing');
  };
  anim.finished.then(done, done);
  setTimeout(done, 480);

  // Localized floral petal burst at dialog corners as the Polaroid lands
  setTimeout(() => {
    if (!dialog.open) return;
    const r = dialog.getBoundingClientRect();
    Confetti.bloomAt(r.left + 12, r.top + 12, 10);
    Confetti.bloomAt(r.right - 12, r.bottom - 12, 10);
  }, 140);
}

/**
 * Polaroid Zoom-Morph 3D Lightbox Close
 */
export function animateLightboxClose(dialog, sourceRect, closeFn) {
  if (!dialog) {
    if (typeof closeFn === 'function') closeFn();
    return;
  }
  if (dialog.dataset.morphClosing === '1') return;

  let finished = false;
  const finish = async (anim = null) => {
    if (finished) return;
    finished = true;
    dialog.dataset.morphClosing = '0';
    dialog.classList.remove('is-bloomed');
    if (typeof closeFn === 'function') {
      await Promise.resolve(closeFn());
    } else if (dialog.open) {
      dialog.close();
    }
    if (anim) {
      try { anim.cancel(); } catch {}
    }
    if (dialog._morphAnim === anim) dialog._morphAnim = null;
    dialog.classList.remove('is-morphing');
  };

  if (!dialog.open || prefersReducedMotion() || !dialog.animate) {
    finish();
    return;
  }

  dialog.dataset.morphClosing = '1';
  if (dialog._morphAnim) {
    try { dialog._morphAnim.cancel(); } catch {}
    dialog._morphAnim = null;
  }

  const dialogRect = dialog.getBoundingClientRect();
  const inViewport =
    sourceRect &&
    sourceRect.width > 12 &&
    sourceRect.height > 12 &&
    sourceRect.bottom > -80 &&
    sourceRect.top < window.innerHeight + 80;

  let toTransform = 'perspective(960px) translate3d(0, 14px, 0) scale(0.9)';
  if (inViewport && dialogRect.width > 0 && dialogRect.height > 0) {
    const scale = clamp(Math.min(sourceRect.width / dialogRect.width, sourceRect.height / dialogRect.height), 0.3, 0.88);
    const dx = (sourceRect.left + sourceRect.width / 2) - (dialogRect.left + dialogRect.width / 2);
    const dy = (sourceRect.top + sourceRect.height / 2) - (dialogRect.top + dialogRect.height / 2);
    const rotZ = dx < 0 ? -2.4 : 2.4;
    toTransform = `perspective(1000px) translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotateZ(${rotZ}deg)`;
  }

  dialog.classList.add('is-morphing');
  const anim = dialog.animate(
    [
      { transform: 'perspective(1000px) translate3d(0, 0, 0) scale(1) rotateZ(0deg)', opacity: 1 },
      { transform: toTransform, opacity: 0 }
    ],
    { duration: 290, easing: 'cubic-bezier(0.32, 0, 0.67, 0)', fill: 'forwards' }
  );
  dialog._morphAnim = anim;

  anim.finished.then(() => finish(anim), () => finish(anim));
  setTimeout(() => finish(anim), 360);
}

/**
 * 3D Opening Floral Envelope Sequence
 */
export function playEnvelopeOpen(envelopeBox, letterPaper, onOpened) {
  if (!envelopeBox || !letterPaper) return;
  if (envelopeBox.dataset.opening === '1') return;
  envelopeBox.dataset.opening = '1';

  if (prefersReducedMotion()) {
    envelopeBox.hidden = true;
    envelopeBox.dataset.opening = '0';
    letterPaper.hidden = false;
    if (typeof onOpened === 'function') onOpened();
    return;
  }

  const seal = envelopeBox.querySelector('.wax-seal');
  if (seal) {
    const r = seal.getBoundingClientRect();
    Confetti.bloomAt(r.left + r.width / 2, r.top + r.height / 2, 18);
  }

  envelopeBox.classList.add('is-opening');

  setTimeout(() => {
    Confetti.fireworks();
    Confetti.petalSweep('forward');
  }, 390);

  setTimeout(() => {
    envelopeBox.hidden = true;
    envelopeBox.classList.remove('is-opening');
    envelopeBox.dataset.opening = '0';
    letterPaper.hidden = false;
    letterPaper.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (typeof onOpened === 'function') onOpened();
  }, 940);
}
