// =========================================================================
// 3-LAYER MOTION ENGINE + CONFETTI FIREWORKS
// Layer 1: 3D Pointer Tilt + Specular Sheen + 3D Polaroid Flip
// Layer 2: Scroll-Driven Parallax & Staggered Reveal (with IO fallback)
// Layer 3: 3D Opening Envelope Sequence
// =========================================================================

const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const Confetti = (() => {
  const canvas = document.getElementById('confetti-canvas');
  const ctx = canvas ? canvas.getContext('2d') : null;
  const colors = ['#D95770', '#F49772', '#FFD166', '#FFA6BC', '#9CD9B8', '#B8A4E3'];
  let particles = [];
  let raf = null;

  function resize() {
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize);

  function drawHeart(x, y, s, color, rot, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.35);
    ctx.bezierCurveTo(-s, -s * 0.35, -s * 0.6, -s * 1.15, 0, -s * 0.45);
    ctx.bezierCurveTo(s * 0.6, -s * 1.15, s, -s * 0.35, 0, s * 0.35);
    ctx.fill();
    ctx.restore();
  }

  function burst(originX = window.innerWidth / 2, originY = window.innerHeight * 0.42, count = 48) {
    if (!ctx || prefersReducedMotion()) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 7.5;
      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3.5,
        size: 6 + Math.random() * 7,
        color: colors[i % colors.length],
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.16,
        life: 1,
        decay: 0.008 + Math.random() * 0.008,
        heart: i % 2 === 0
      });
    }
    if (!raf) loop();
  }

  function fireworks() {
    burst(window.innerWidth * 0.3, window.innerHeight * 0.35, 34);
    setTimeout(() => burst(window.innerWidth * 0.7, window.innerHeight * 0.3, 34), 240);
    setTimeout(() => burst(window.innerWidth * 0.5, window.innerHeight * 0.42, 46), 480);
  }

  function loop() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    particles = particles.filter((p) => p.life > 0);
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.16;
      p.vx *= 0.99;
      p.rot += p.vrot;
      p.life -= p.decay;
      if (p.heart) {
        drawHeart(p.x, p.y, p.size, p.color, p.rot, Math.max(0, p.life));
      } else {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
        ctx.restore();
      }
    }
    if (particles.length > 0) {
      raf = requestAnimationFrame(loop);
    } else {
      raf = null;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  return { burst, fireworks };
})();

/**
 * Layer 1: Lightweight 3D Tilt + Specular Sheen on [data-tilt] cards
 */
export function initTiltCards(root = document) {
  if (prefersReducedMotion()) return;
  const cards = root.querySelectorAll('[data-tilt]');
  for (const card of cards) {
    if (card.dataset.tiltBound === '1') continue;
    card.dataset.tiltBound = '1';
    let rafId = null;

    const applyTilt = (clientX, clientY) => {
      if (card.classList.contains('is-flipped')) return;
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      const py = Math.max(0, Math.min(1, (clientY - r.top) / r.height));
      const maxDeg = Number(card.dataset.tiltMax || 6);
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

/**
 * Layer 2: Scroll Parallax & Staggered Reveal
 * Uses native CSS Scroll-Driven Animations when supported,
 * and falls back cleanly to IntersectionObserver + passive scroll parallax.
 */
export function initScrollMotion() {
  if (prefersReducedMotion()) return;

  const supportsScrollDriven =
    window.CSS?.supports?.('(animation-timeline: view()) and (animation-range: entry)');

  // Staggered reveal fallback for browsers without view() timeline
  const revealEls = [...document.querySelectorAll('.reveal-item')];
  if (!supportsScrollDriven && revealEls.length > 0 && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('reveal-fallback-active');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
    );
    revealEls.forEach((el) => io.observe(el));
  }

  // Gentle scroll parallax for floating ambient shapes (compositor transform only)
  const ambientShapes = [...document.querySelectorAll('.ambient-dot[data-parallax]')];
  if (ambientShapes.length > 0) {
    let ticking = false;
    const updateParallax = () => {
      ticking = false;
      const y = window.scrollY || 0;
      for (const el of ambientShapes) {
        const speed = Number(el.dataset.parallax || 0.06);
        const offset = Math.max(-90, Math.min(90, -y * speed));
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
 * Layer 3: 3D Envelope Opening Sequence
 */
export function playEnvelopeOpen(envelopeBox, letterPaper, onOpened) {
  if (!envelopeBox || !letterPaper) return;
  if (envelopeBox.dataset.opening === '1') return;
  envelopeBox.dataset.opening = '1';

  if (prefersReducedMotion()) {
    envelopeBox.hidden = true;
    letterPaper.hidden = false;
    if (typeof onOpened === 'function') onOpened();
    return;
  }

  envelopeBox.classList.add('is-opening');

  // Burst hearts as the letter rises out of the 3D envelope
  setTimeout(() => {
    Confetti.fireworks();
  }, 420);

  setTimeout(() => {
    envelopeBox.hidden = true;
    envelopeBox.classList.remove('is-opening');
    envelopeBox.dataset.opening = '0';
    letterPaper.hidden = false;
    letterPaper.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (typeof onOpened === 'function') onOpened();
  }, 920);
}
