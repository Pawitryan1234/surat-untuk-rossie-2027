// =========================================================================
// UNIFIED BACKGROUND MUSIC CONTROLLER
// Primary: Official YouTube IFrame Player API (real songs as background audio,
//          auto-starts on first user tap/click & loops seamlessly).
// Fallback: Soft warm Web Audio electric-piano synth if offline/blocked.
// =========================================================================

export const TRACKS = [
  { id: 'a7fzkqLozwA', short: 'I Like Me Better', title: 'Lauv — I Like Me Better' },
  { id: 'zuoSn3ObMz4', short: 'NCT DREAM • Candy', title: 'NCT DREAM — Candy' },
  { id: 'VbIf3z2SqHg', short: 'MARK • Child', title: 'MARK — Child (NCT LAB)' }
];

// Soft Web Audio fallback synthesizer (runs only while YT buffers or if offline)
const FallbackSynth = (() => {
  let ctx = null;
  let masterFilter = null;
  let playing = false;
  let timer = null;
  let step = 0;

  const melody = [
    523.25, 659.25, 783.99, 880.00, 783.99, 659.25,
    493.88, 587.33, 783.99, 659.25, 587.33, 0,
    440.00, 523.25, 659.25, 783.99, 659.25, 523.25,
    392.00, 493.88, 587.33, 659.25, 587.33, 0
  ];
  const chords = [
    [174.61, 220.00, 261.63],
    [164.81, 196.00, 246.94],
    [146.83, 220.00, 261.63],
    [196.00, 246.94, 293.66]
  ];

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.value = 1800;
      masterFilter.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function playNote(freq, dur = 1.5, gainPeak = 0.036, type = 'sine', offset = 0) {
    if (!ctx || !masterFilter || !freq) return;
    const now = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.connect(gain);
    gain.connect(masterFilter);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.start(now);
    osc.stop(now + dur + 0.06);
  }

  function tick() {
    if (!playing) return;
    const f = melody[step % melody.length];
    if (f) playNote(f, 1.45, 0.034, 'sine');
    if (step % 6 === 0) {
      const chord = chords[Math.floor(step / 6) % chords.length];
      chord.forEach((n, i) => playNote(n, 2.5, 0.015, 'triangle', i * 0.06));
    }
    step++;
    timer = setTimeout(tick, 470);
  }

  return {
    start() {
      if (playing) return;
      if (!ensureCtx()) return;
      playing = true;
      tick();
    },
    stop() {
      playing = false;
      clearTimeout(timer);
    },
    isPlaying: () => playing
  };
})();

export const MusicBox = (() => {
  let ytPlayer = null;
  let ytReady = false;
  let ytFailed = false;
  let ytIsPlaying = false;
  let wantPlaying = false;
  let currentTrack = TRACKS[0];
  let fallbackTimer = null;

  function updateUI() {
    const active = wantPlaying && (ytIsPlaying || FallbackSynth.isPlaying() || !ytFailed);
    const vinyl = document.getElementById('wrapped-vinyl');
    if (vinyl) vinyl.classList.toggle('is-spinning', active);

    for (const id of ['music-toggle-gate', 'music-toggle-main']) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      btn.classList.toggle('is-playing', active);
      btn.setAttribute(
        'aria-label',
        active ? `Jeda musik latar (${currentTrack.title})` : `Putar musik latar (${currentTrack.title})`
      );
      const lbl = btn.querySelector('.music-label');
      if (lbl) {
        lbl.textContent = active ? 'Jeda' : (id.includes('gate') ? 'Putar Lagu' : 'Musik');
      }
    }

    const playBtn = document.getElementById('btn-soundtrack-play');
    if (playBtn) {
      playBtn.textContent = active ? '⏸ Jeda Lagu Latar' : '▶ Putar Lagu Latar';
    }

    const nowEl = document.getElementById('yt-now-playing');
    if (nowEl) {
      const modeTag = ytIsPlaying
        ? 'Sedang diputar (YouTube)'
        : active && FallbackSynth.isPlaying()
          ? 'Memutar melodi lembut...'
          : 'Lagu latar terpilih';
      nowEl.innerHTML = `${modeTag}: <strong>${currentTrack.title}</strong>`;
    }

    const extLink = document.getElementById('yt-open-link');
    if (extLink) {
      extLink.href = `https://www.youtube.com/watch?v=${currentTrack.id}`;
    }

    document.querySelectorAll('.song-chip[data-yt-id]').forEach((chip) => {
      chip.classList.toggle('is-active', chip.dataset.ytId === currentTrack.id);
    });
  }

  function createYTPlayer() {
    if (ytPlayer || !window.YT?.Player) return;
    const hostEl = document.getElementById('yt-bg-player');
    if (!hostEl) return;

    ytPlayer = new window.YT.Player('yt-bg-player', {
      width: '200',
      height: '200',
      videoId: currentTrack.id,
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        iv_load_policy: 3,
        modestbranding: 1,
        playsinline: 1,
        rel: 0,
        loop: 1,
        playlist: currentTrack.id,
        origin: window.location.origin
      },
      events: {
        onReady: (e) => {
          ytReady = true;
          try {
            e.target.setVolume(65);
          } catch {}
          if (wantPlaying) {
            try {
              e.target.unMute();
              e.target.playVideo();
            } catch {}
          }
        },
        onStateChange: (e) => {
          const YTState = window.YT?.PlayerState;
          if (!YTState) return;
          if (e.data === YTState.PLAYING) {
            ytIsPlaying = true;
            clearTimeout(fallbackTimer);
            // Hand over cleanly from fallback synth to real YouTube song
            FallbackSynth.stop();
            updateUI();
          } else if (e.data === YTState.ENDED) {
            // Loop continuously as background music
            if (wantPlaying) {
              try {
                e.target.seekTo(0);
                e.target.playVideo();
              } catch {}
            }
          } else if (e.data === YTState.PAUSED) {
            ytIsPlaying = false;
            updateUI();
          }
        },
        onError: () => {
          ytFailed = true;
          ytIsPlaying = false;
          if (wantPlaying) FallbackSynth.start();
          updateUI();
        }
      }
    });
  }

  function loadYouTubeAPI() {
    if (window.YT?.Player) {
      createYTPlayer();
      return;
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') prev();
      createYTPlayer();
    };
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        ytFailed = true;
        if (wantPlaying) FallbackSynth.start();
        updateUI();
      };
      document.head.appendChild(s);
    }
  }

  function start() {
    wantPlaying = true;
    clearTimeout(fallbackTimer);

    if (ytReady && ytPlayer && !ytFailed) {
      try {
        ytPlayer.unMute();
        ytPlayer.setVolume(65);
        ytPlayer.playVideo();
      } catch {
        FallbackSynth.start();
      }
      // If browser blocks YT playback or network is slow, softly engage fallback after 2.6s
      fallbackTimer = setTimeout(() => {
        if (wantPlaying && !ytIsPlaying) {
          FallbackSynth.start();
          updateUI();
        }
      }, 2600);
    } else if (ytFailed) {
      FallbackSynth.start();
    } else {
      // YT API still loading: start gentle fallback immediately, stops automatically when YT begins playing
      FallbackSynth.start();
      loadYouTubeAPI();
    }

    updateUI();
  }

  function stop() {
    wantPlaying = false;
    ytIsPlaying = false;
    clearTimeout(fallbackTimer);
    FallbackSynth.stop();
    if (ytReady && ytPlayer) {
      try {
        ytPlayer.pauseVideo();
      } catch {}
    }
    updateUI();
  }

  function toggle() {
    if (wantPlaying) stop(); else start();
  }

  function selectTrack(trackId) {
    const found = TRACKS.find((t) => t.id === trackId);
    if (!found) return;
    currentTrack = found;
    wantPlaying = true;
    clearTimeout(fallbackTimer);

    if (ytReady && ytPlayer && !ytFailed) {
      try {
        ytPlayer.unMute();
        ytPlayer.setVolume(65);
        ytPlayer.loadVideoById({ videoId: found.id });
      } catch {
        FallbackSynth.start();
      }
    } else {
      start();
    }
    updateUI();
  }

  // Preload YouTube IFrame API immediately so it's ready before Rossie taps "Oke, Siap Senyum!"
  loadYouTubeAPI();

  return {
    start,
    stop,
    toggle,
    selectTrack,
    isPlaying: () => wantPlaying,
    getCurrentTrack: () => currentTrack
  };
})();
