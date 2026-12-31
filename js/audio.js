// Soft warm electric-piano / music-box synthesizer (no external MP3 needed)
export const MusicBox = (() => {
  let ctx = null;
  let masterFilter = null;
  let playing = false;
  let timer = null;
  let step = 0;

  // Warm romantic ballad progression (Fmaj7 - Em7/C - Dm7 - Cmaj7/G feel)
  const melody = [
    523.25, 659.25, 783.99, 880.00, 783.99, 659.25,
    493.88, 587.33, 783.99, 659.25, 587.33, 0,
    440.00, 523.25, 659.25, 783.99, 659.25, 523.25,
    392.00, 493.88, 587.33, 659.25, 587.33, 0,
    523.25, 659.25, 987.77, 880.00, 783.99, 659.25,
    440.00, 523.25, 659.25, 783.99, 659.25, 0,
    349.23, 440.00, 587.33, 659.25, 587.33, 523.25,
    392.00, 493.88, 587.33, 523.25, 0, 0
  ];
  const chords = [
    [174.61, 220.00, 261.63], // Fmaj
    [164.81, 196.00, 246.94], // Em
    [146.83, 220.00, 261.63], // Dm7
    [196.00, 246.94, 293.66], // G
    [174.61, 220.00, 261.63], // Fmaj
    [220.00, 261.63, 329.63], // Am
    [146.83, 174.61, 220.00], // Dm
    [196.00, 246.94, 329.63]  // G6
  ];

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.value = 1850;
      masterFilter.Q.value = 0.7;
      masterFilter.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function playNote(freq, dur = 1.65, gainPeak = 0.048, type = 'sine', offset = 0) {
    if (!ctx || !masterFilter || !freq) return;
    const now = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const og = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);
    og.gain.setValueAtTime(0.11, now);

    osc.connect(gain);
    overtone.connect(og);
    og.connect(gain);
    gain.connect(masterFilter);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + dur + 0.08);
    overtone.stop(now + dur + 0.08);
  }

  function tick() {
    if (!playing) return;
    const f = melody[step % melody.length];
    if (f) playNote(f, 1.55, 0.042, 'sine');
    if (step % 6 === 0) {
      const chord = chords[Math.floor(step / 6) % chords.length];
      chord.forEach((note, idx) => {
        playNote(note, 2.8, 0.018, 'triangle', idx * 0.06);
      });
    }
    step++;
    timer = setTimeout(tick, 470);
  }

  function updateUI() {
    const vinyl = document.getElementById('wrapped-vinyl');
    const ytActive = document.getElementById('yt-player-wrap')?.dataset.active === '1';
    if (vinyl) vinyl.classList.toggle('is-spinning', playing || ytActive);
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
