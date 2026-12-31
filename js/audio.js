export const MusicBox = (() => {
  let ctx = null;
  let playing = false;
  let timer = null;
  let step = 0;

  const melody = [
    523.25, 659.25, 783.99, 659.25, 523.25, 0,
    440.00, 523.25, 659.25, 783.99, 659.25, 0,
    349.23, 440.00, 523.25, 659.25, 523.25, 0,
    392.00, 493.88, 587.33, 659.25, 587.33, 0,
    523.25, 659.25, 880.00, 783.99, 659.25, 0,
    440.00, 587.33, 783.99, 659.25, 523.25, 0,
    349.23, 440.00, 659.25, 587.33, 523.25, 0,
    392.00, 493.88, 587.33, 523.25, 0, 0
  ];
  const bass = [261.63, 220.00, 174.61, 196.00];

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function pluck(freq, dur = 1.15, gainPeak = 0.06, type = 'sine') {
    if (!ctx || !freq) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.18, now);
    osc.connect(gain);
    overtone.connect(og);
    og.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.start(now);
    overtone.start(now);
    osc.stop(now + dur + 0.05);
    overtone.stop(now + dur + 0.05);
  }

  function tick() {
    if (!playing) return;
    const f = melody[step % melody.length];
    if (f) pluck(f, 1.05, 0.055, 'sine');
    if (step % 6 === 0) {
      const b = bass[Math.floor(step / 6) % bass.length];
      pluck(b, 2.2, 0.032, 'triangle');
    }
    step++;
    timer = setTimeout(tick, 410);
  }

  function updateUI() {
    const vinyl = document.getElementById('wrapped-vinyl');
    if (vinyl) vinyl.classList.toggle('is-spinning', playing);
    for (const id of ['music-toggle-gate', 'music-toggle-main']) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      btn.classList.toggle('is-playing', playing);
      btn.setAttribute('aria-label', playing ? 'Jeda musik latar lembut' : 'Putar musik latar lembut');
      const lbl = btn.querySelector('.music-label');
      if (lbl) lbl.textContent = playing ? 'Jeda' : (id.includes('gate') ? 'Putar Musik' : 'Musik');
    }
  }

  return {
    start() {
      if (playing) return;
      if (!ensureCtx()) return;
      playing = true;
      updateUI();
      tick();
    },
    stop() {
      playing = false;
      clearTimeout(timer);
      updateUI();
    },
    toggle() {
      if (playing) this.stop(); else this.start();
    },
    isPlaying: () => playing
  };
})();
