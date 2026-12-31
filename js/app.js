import { MEMORIES, QUIZ, DEFAULT_BUCKET, MOOD_OPTIONS } from './data.js';
import { MusicBox } from './audio.js';
import { Confetti, initTiltCards, initScrollMotion, playEnvelopeOpen } from './motion.js';
import {
  initFirebase,
  signInWithGoogle,
  signOutGoogle,
  getCurrentUser,
  isAdminUser,
  syncGiftSession,
  migrateBucketItemsToCloud,
  subscribeUserBucket,
  toggleCloudBucketItem,
  addCloudBucketItem,
  deleteCloudBucketItem,
  sendCloudLetterReply,
  subscribeUserReplies,
  subscribeAdminRecap
} from './firebase-sync.js';

// =========================================================================
// LOCAL PERSISTENCE (instant offline UX + synced seamlessly on Google Sign-In)
// =========================================================================
const STORAGE_BUCKET_KEY = 'rossie_bucket_2027_v2';
const STORAGE_STATS_KEY = 'rossie_stats_2027_v2';
const STORAGE_REPLIES_KEY = 'rossie_replies_2027_v2';

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {}
  return typeof fallback === 'function' ? fallback() : fallback;
}

function saveJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

let localStats = loadJSON(STORAGE_STATS_KEY, () => ({
  markLeeAttempts: 0,
  quizScore: 0,
  quizCompleted: false,
  letterOpened: false,
  letterOpenedAt: ''
}));

let bucketItems = loadJSON(STORAGE_BUCKET_KEY, () =>
  DEFAULT_BUCKET.map((x) => ({ ...x }))
);
if (!Array.isArray(bucketItems) || bucketItems.length === 0) {
  bucketItems = DEFAULT_BUCKET.map((x) => ({ ...x }));
}

let localReplies = loadJSON(STORAGE_REPLIES_KEY, () => []);
let cloudMode = false;
let unsubBucket = null;
let unsubReplies = null;
let unsubRecap = null;

function persistStats(patch = {}) {
  localStats = { ...localStats, ...patch };
  saveJSON(STORAGE_STATS_KEY, localStats);
  if (getCurrentUser()) {
    syncGiftSession(localStats).catch(() => {});
  }
}

// =========================================================================
// TOP-LAYER DIALOG ANIMATION HELPERS (Modern Web Guidance)
// =========================================================================
let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) return false;
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
}

async function closeTopLayer(dialog) {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const anims = dialog.getAnimations({ subtree: true });
    if (anims.length > 0) {
      await Promise.race([
        Promise.allSettled(anims.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400))
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dlg) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOut = false;
    dlg.addEventListener('pointerdown', (e) => { pressedOut = outside(e, dlg); });
    dlg.addEventListener('pointerup', (e) => {
      if (pressedOut && outside(e, dlg)) closeTopLayer(dlg);
    });
  }
}

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeTopLayer(dlg);
  });
}

const SVG_ICONS = {
  heart: '<svg viewBox="0 0 60 60" fill="none"><circle cx="30" cy="30" r="28" fill="#FFE6EC"/><path d="M30 45s-13-8.5-15.5-15.5c-2-6 2-11 7.5-11 3.7 0 6.2 2 8 4.8 1.8-2.8 4.3-4.8 8-4.8 5.5 0 9.5 5 7.5 11C43 36.5 30 45 30 45z" fill="#D95770"/></svg>',
  tease: '<svg viewBox="0 0 60 60" fill="none"><circle cx="30" cy="30" r="28" fill="#FFE8DA"/><circle cx="30" cy="30" r="18" fill="#FFD8A8" stroke="#D98B4E" stroke-width="2"/><circle cx="24" cy="26" r="2.2" fill="#3A2329"/><path d="M34 26c1.5-2 3.5-2 5 0" stroke="#3A2329" stroke-width="2.2" stroke-linecap="round"/><path d="M23 35c3 4 11 4 14 0" stroke="#3A2329" stroke-width="2.2" stroke-linecap="round"/></svg>',
  star: '<svg viewBox="0 0 60 60" fill="none"><circle cx="30" cy="30" r="28" fill="#FFF0C7"/><path d="M30 13l4.8 10.6L46 25l-8.4 7.8 2.2 11.2L30 38.4 20.2 44l2.2-11.2L14 25l11.2-1.4z" fill="#FFD166" stroke="#C98617" stroke-width="2" stroke-linejoin="round"/></svg>'
};

const msgDialog = document.getElementById('message-dialog');
const msgExtra = document.getElementById('message-dialog-extra');
let msgOnClose = null;
msgDialog.addEventListener('close', () => {
  msgDialog.returnValue = '';
  if (typeof msgOnClose === 'function') {
    const cb = msgOnClose;
    msgOnClose = null;
    cb();
  }
});

function showMessageModal({ title, text, buttonText = 'Oke!', icon = 'heart', extraLink = null, onClose = null }) {
  document.getElementById('message-dialog-icon').innerHTML = SVG_ICONS[icon] || SVG_ICONS.heart;
  document.getElementById('message-dialog-title').textContent = title;
  document.getElementById('message-dialog-text').textContent = text;
  document.getElementById('message-dialog-btn').textContent = buttonText;
  if (extraLink) {
    msgExtra.hidden = false;
    msgExtra.innerHTML = `<a href="${extraLink}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">Open in Browser to Sign In</a>`;
  } else {
    msgExtra.hidden = true;
    msgExtra.innerHTML = '';
  }
  msgOnClose = onClose;
  msgDialog.showModal();
}

// =========================================================================
// AUDIO BUTTONS + YOUTUBE MINI PLAYER TRACK SWITCHER
// =========================================================================
document.getElementById('music-toggle-gate').addEventListener('click', () => MusicBox.toggle());
document.getElementById('music-toggle-main').addEventListener('click', () => {
  const wrap = document.getElementById('yt-player-wrap');
  if (wrap) wrap.dataset.active = '0';
  MusicBox.toggle();
});

const ytChips = [...document.querySelectorAll('.song-chip[data-yt-id]')];
const ytFrame = document.getElementById('yt-player-frame');
const ytWrap = document.getElementById('yt-player-wrap');
const ytNowPlaying = document.getElementById('yt-now-playing');
const ytOpenLink = document.getElementById('yt-open-link');

ytChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    const id = chip.dataset.ytId;
    const title = chip.dataset.ytTitle || 'Lagu Favorit';
    ytChips.forEach((c) => c.classList.toggle('is-active', c === chip));
    if (ytWrap) ytWrap.dataset.active = '1';
    if (MusicBox.isPlaying()) MusicBox.stop();
    if (ytFrame) {
      ytFrame.src = `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&autoplay=1`;
      ytFrame.title = title;
    }
    if (ytNowPlaying) ytNowPlaying.innerHTML = `Lagu terpilih: <strong>${title}</strong>`;
    if (ytOpenLink) ytOpenLink.href = `https://www.youtube.com/watch?v=${id}`;
    const vinyl = document.getElementById('wrapped-vinyl');
    if (vinyl) vinyl.classList.add('is-spinning');
  });
});

// =========================================================================
// GATE INTERACTIVE FLOW
// =========================================================================
const shell = document.getElementById('app-shell');
const topBar = document.getElementById('top-bar');
const bottomNav = document.getElementById('bottom-nav');
const gateSection = document.getElementById('gate-section');
const storyMain = document.getElementById('story-main');
const recapSection = document.getElementById('recap-section');

const gateSteps = [...document.querySelectorAll('.gate-step')];
const gateDots = [...document.querySelectorAll('.gate-dot')];

function goGate(stepIndex) {
  gateSteps.forEach((el, i) => { el.hidden = i !== stepIndex; });
  gateDots.forEach((dot, i) => {
    dot.classList.toggle('is-active', i === stepIndex);
    dot.classList.toggle('is-done', i < stepIndex);
  });
}

document.getElementById('btn-gate-start').addEventListener('click', () => {
  MusicBox.start();
  goGate(1);
});

document.querySelectorAll('[data-gate-next]').forEach((btn) => {
  btn.addEventListener('click', () => goGate(Number(btn.dataset.gateNext)));
});

// Q1: Mark Lee button runs away + increments saved attempt counter!
const markBtn = document.getElementById('btn-mark-lee');
const dodgeZone = document.getElementById('dodge-zone');
const dodgeHint = document.getElementById('dodge-hint');
const dodgeLines = [
  'Eitss nggak kena~',
  'Maaf, Mark Lee lagi sibuk konser!',
  'Udah deh, yang seumur hidup aja~',
  'Tetep nggak bisa diklik hehe!',
  'Tombol ini punya radar cemburu!'
];
let dodgeCount = localStats.markLeeAttempts || 0;
let lastDodgeTs = 0;

function dodgeMark(e) {
  e.preventDefault();
  const now = performance.now();
  if (now - lastDodgeTs < 180) return;
  lastDodgeTs = now;
  dodgeCount++;
  persistStats({ markLeeAttempts: dodgeCount });
  const zr = dodgeZone.getBoundingClientRect();
  const br = markBtn.getBoundingClientRect();
  const padX = br.width / 2 + 12;
  const padY = br.height / 2 + 10;
  const minX = Math.min(padX, zr.width / 2);
  const maxX = Math.max(minX, zr.width - padX);
  const minY = Math.min(padY, zr.height / 2);
  const maxY = Math.max(minY, zr.height - padY);
  const cx = minX + Math.random() * (maxX - minX);
  const cy = minY + Math.random() * (maxY - minY);
  markBtn.style.left = `${cx.toFixed(1)}px`;
  markBtn.style.top = `${cy.toFixed(1)}px`;
  dodgeHint.textContent = dodgeLines[(dodgeCount - 1) % dodgeLines.length];
}

markBtn.addEventListener('pointerenter', (e) => {
  if (e.pointerType === 'mouse') dodgeMark(e);
});
markBtn.addEventListener('pointerdown', dodgeMark);
markBtn.addEventListener('click', dodgeMark);

// Q2: Salting popup
document.getElementById('btn-biasa-aja').addEventListener('click', () => {
  showMessageModal({
    title: 'Halah, bohong banget',
    text: 'Kelihatan kok dari sini senyum-senyum tipisnya. Ngaku aja yuk princess!',
    buttonText: 'Iya deh, senyum dikit',
    icon: 'tease'
  });
});

// Q3: Jarak transform
const nggakTauBtn = document.getElementById('btn-nggak-tau');
const distHint = document.getElementById('distance-hint');
let distTransformed = false;
nggakTauBtn.addEventListener('click', () => {
  if (!distTransformed) {
    distTransformed = true;
    nggakTauBtn.textContent = 'Salah, karena sayang';
    nggakTauBtn.classList.add('transformed-btn');
    distHint.textContent = 'Nah, sekarang tinggal klik jawabannya~';
  } else {
    Confetti.burst(window.innerWidth / 2, window.innerHeight * 0.48, 22);
    goGate(4);
  }
});

// Q4: Tahun Baru
const pikirBtn = document.getElementById('btn-pikir-dulu');
const dealHint = document.getElementById('deal-hint');
pikirBtn.addEventListener('click', () => {
  pikirBtn.classList.add('is-gone');
  pikirBtn.setAttribute('aria-hidden', 'true');
  pikirBtn.tabIndex = -1;
  dealHint.textContent = 'Ups, tombol itu otomatis hilang dari sistem.';
});

document.getElementById('btn-deal').addEventListener('click', () => {
  Confetti.fireworks();
  goGate(5);
});

// Unlock main story
document.getElementById('btn-enter-main').addEventListener('click', () => {
  gateSection.hidden = true;
  shell.classList.remove('gate-mode');
  topBar.hidden = false;
  storyMain.hidden = false;
  bottomNav.hidden = false;
  window.scrollTo({ top: 0, behavior: 'auto' });
  Confetti.burst(window.innerWidth / 2, window.innerHeight * 0.35, 30);
  initTiltCards(storyMain);
  initScrollMotion();
});

document.getElementById('btn-replay-gate').addEventListener('click', () => {
  distTransformed = false;
  nggakTauBtn.textContent = 'Nggak tau';
  nggakTauBtn.classList.remove('transformed-btn');
  distHint.textContent = '';
  pikirBtn.classList.remove('is-gone');
  pikirBtn.removeAttribute('aria-hidden');
  pikirBtn.tabIndex = 0;
  dealHint.textContent = '';
  markBtn.style.left = '';
  markBtn.style.top = '';
  dodgeHint.textContent = '';
  topBar.hidden = true;
  storyMain.hidden = true;
  bottomNav.hidden = true;
  gateSection.hidden = false;
  shell.classList.add('gate-mode');
  goGate(0);
  window.scrollTo({ top: 0, behavior: 'auto' });
});

// =========================================================================
// LAYER 1B: SCRAPBOOK 3D FLIP POLAROIDS + LIVE PHOTO + LIGHTBOX
// =========================================================================
const timelineEl = document.getElementById('timeline-list');
const lightboxDialog = document.getElementById('lightbox-dialog');
const lightboxMedia = document.getElementById('lightbox-media');
const lightboxTitle = document.getElementById('lightbox-title');
const lightboxCaption = document.getElementById('lightbox-caption');
const lightboxLiveBtn = document.getElementById('lightbox-live-btn');
let activeLightboxMem = null;
let lightboxShowingVid = false;

function renderMemories() {
  timelineEl.innerHTML = '';
  MEMORIES.forEach((m, idx) => {
    const flipWrap = document.createElement('article');
    flipWrap.className = 'polaroid-flip reveal-item';
    flipWrap.dataset.tilt = '';
    flipWrap.dataset.tiltMax = '4';
    flipWrap.style.setProperty('--tilt', m.tilt);
    flipWrap.style.setProperty('--stagger', `${idx * 60}ms`);

    const inner = document.createElement('div');
    inner.className = 'polaroid-inner';

    // --- FRONT FACE ---
    const front = document.createElement('div');
    front.className = 'polaroid-face polaroid-front';

    const washi = document.createElement('span');
    washi.className = 'washi';
    washi.style.setProperty('--wtilt', m.wtilt);
    washi.style.setProperty('--wcolor', m.wcolor);
    washi.setAttribute('aria-hidden', 'true');
    front.appendChild(washi);

    const frame = document.createElement('div');
    frame.className = 'media-frame' + (m.portrait ? ' is-portrait' : '');

    const img = document.createElement('img');
    img.src = m.img;
    img.alt = `${m.title} — ${m.date}`;
    img.loading = 'lazy';
    img.decoding = 'async';
    frame.appendChild(img);

    let video = null;
    if (m.vid) {
      video = document.createElement('video');
      video.src = m.vid;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.preload = 'metadata';
      video.hidden = true;
      frame.appendChild(video);

      const liveBtn = document.createElement('button');
      liveBtn.type = 'button';
      liveBtn.className = 'live-badge';
      liveBtn.innerHTML = '<span class="live-ring" aria-hidden="true"></span><span>LIVE</span>';
      liveBtn.setAttribute('aria-label', `Putar Live Photo ${m.title}`);
      liveBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (video.hidden) {
          video.hidden = false;
          img.hidden = true;
          video.currentTime = 0;
          video.play().catch(() => {});
          liveBtn.classList.add('is-playing');
          liveBtn.querySelector('span:last-child').textContent = 'JEDA';
        } else {
          video.pause();
          video.hidden = true;
          img.hidden = false;
          liveBtn.classList.remove('is-playing');
          liveBtn.querySelector('span:last-child').textContent = 'LIVE';
        }
      });
      frame.appendChild(liveBtn);
    }

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'media-open-btn';
    openBtn.setAttribute('aria-label', `Perbesar foto ${m.title}`);
    openBtn.addEventListener('click', () => openLightbox(m));
    frame.appendChild(openBtn);
    front.appendChild(frame);

    const meta = document.createElement('div');
    meta.className = 'polaroid-meta';
    const dateSpan = document.createElement('span');
    dateSpan.className = 'polaroid-date';
    dateSpan.textContent = m.date;

    const flipBtn = document.createElement('button');
    flipBtn.type = 'button';
    flipBtn.className = 'flip-trigger';
    flipBtn.setAttribute('aria-label', `Balik foto ${m.title} untuk membaca catatan belakang`);
    flipBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0115-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 01-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg><span>Balik Foto</span>';
    flipBtn.addEventListener('click', () => {
      if (video && !video.paused) video.pause();
      flipWrap.classList.remove('is-tilting');
      flipWrap.classList.add('is-flipped');
    });

    meta.append(dateSpan, flipBtn);
    front.appendChild(meta);

    const h3 = document.createElement('h3');
    h3.className = 'polaroid-title';
    h3.textContent = m.title;
    front.appendChild(h3);

    const p = document.createElement('p');
    p.className = 'polaroid-caption';
    p.textContent = m.caption;
    front.appendChild(p);

    // --- BACK FACE (3D Secret Note) ---
    const back = document.createElement('div');
    back.className = 'polaroid-face polaroid-back';
    back.innerHTML = `
      <div>
        <span class="polaroid-back-tag">✦ ${m.backTag}</span>
        <h3 class="polaroid-title">${m.title}</h3>
        <p class="polaroid-back-note">“${m.backNote}”</p>
      </div>
      <div class="polaroid-back-footer">
        <span class="polaroid-date">${m.date}</span>
      </div>
    `;
    const unflipBtn = document.createElement('button');
    unflipBtn.type = 'button';
    unflipBtn.className = 'flip-trigger';
    unflipBtn.textContent = '↺ Lihat Foto';
    unflipBtn.addEventListener('click', () => {
      flipWrap.classList.remove('is-flipped');
    });
    back.querySelector('.polaroid-back-footer').appendChild(unflipBtn);

    inner.append(front, back);
    flipWrap.appendChild(inner);
    timelineEl.appendChild(flipWrap);
  });
}

function renderLightboxMedia() {
  lightboxMedia.innerHTML = '';
  if (!activeLightboxMem) return;
  if (lightboxShowingVid && activeLightboxMem.vid) {
    const v = document.createElement('video');
    v.src = activeLightboxMem.vid;
    v.controls = true;
    v.autoplay = true;
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    lightboxMedia.appendChild(v);
    lightboxLiveBtn.textContent = 'Lihat Foto';
  } else {
    const im = document.createElement('img');
    im.src = activeLightboxMem.img;
    im.alt = activeLightboxMem.title;
    lightboxMedia.appendChild(im);
    lightboxLiveBtn.textContent = 'Putar Live Photo';
  }
}

function openLightbox(m) {
  activeLightboxMem = m;
  lightboxShowingVid = false;
  lightboxTitle.textContent = m.title;
  lightboxCaption.textContent = m.caption;
  lightboxLiveBtn.hidden = !m.vid;
  renderLightboxMedia();
  lightboxDialog.showModal();
}

lightboxLiveBtn.addEventListener('click', () => {
  lightboxShowingVid = !lightboxShowingVid;
  renderLightboxMedia();
});
document.getElementById('lightbox-close-btn').addEventListener('click', () => closeTopLayer(lightboxDialog));
lightboxDialog.addEventListener('close', () => { lightboxMedia.innerHTML = ''; });

renderMemories();

// =========================================================================
// QUIZ (5 SOAL)
// =========================================================================
let quizIdx = 0;
let quizScore = 0;
let quizLocked = false;
const quizActiveView = document.getElementById('quiz-active-view');
const quizResultView = document.getElementById('quiz-result-view');
const quizStepLabel = document.getElementById('quiz-step-label');
const quizScoreBadge = document.getElementById('quiz-score-badge');
const quizBarFill = document.getElementById('quiz-bar-fill');
const quizTopic = document.getElementById('quiz-topic');
const quizQuestion = document.getElementById('quiz-question');
const quizOptions = document.getElementById('quiz-options');
const quizFeedback = document.getElementById('quiz-feedback');
const LETTERS = ['A', 'B', 'C', 'D'];

function renderQuiz() {
  if (quizIdx >= QUIZ.length) {
    quizActiveView.hidden = true;
    quizResultView.hidden = false;
    persistStats({ quizScore: QUIZ.length, quizCompleted: true });
    Confetti.fireworks();
    return;
  }
  quizActiveView.hidden = false;
  quizResultView.hidden = true;
  quizLocked = false;
  const q = QUIZ[quizIdx];
  quizStepLabel.textContent = `Soal ${quizIdx + 1} dari ${QUIZ.length}`;
  quizScoreBadge.textContent = `Skor: ${quizScore}/${QUIZ.length}`;
  quizBarFill.style.inlineSize = `${(quizIdx / QUIZ.length) * 100}%`;
  quizTopic.textContent = q.topic;
  quizQuestion.textContent = q.question;
  quizFeedback.textContent = '';
  quizOptions.innerHTML = '';

  q.options.forEach((optText, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quiz-opt';
    btn.innerHTML = `<span class="quiz-opt-key">${LETTERS[i]}</span><span>${optText}</span>`;
    btn.addEventListener('click', () => handleQuizAnswer(btn, i, q));
    quizOptions.appendChild(btn);
  });
}

function handleQuizAnswer(btn, choiceIdx, q) {
  if (quizLocked) return;
  if (choiceIdx === q.correct) {
    quizLocked = true;
    quizScore++;
    persistStats({ quizScore: Math.max(localStats.quizScore || 0, quizScore) });
    quizScoreBadge.textContent = `Skor: ${quizScore}/${QUIZ.length}`;
    quizBarFill.style.inlineSize = `${((quizIdx + 1) / QUIZ.length) * 100}%`;
    btn.classList.add('is-right');
    Confetti.burst(window.innerWidth / 2, window.innerHeight * 0.45, 28);
    showMessageModal({
      title: 'Jawaban Benar!',
      text: q.popup,
      buttonText: quizIdx + 1 < QUIZ.length ? 'Lanjut Soal Berikutnya →' : 'Lihat Hasil Akhir!',
      icon: 'star',
      onClose: () => {
        quizIdx++;
        renderQuiz();
      }
    });
  } else {
    btn.classList.add('is-wrong', 'shake');
    quizFeedback.textContent = 'Eitss belum tepat nih, coba pilih lagi ya princess~';
    setTimeout(() => btn.classList.remove('shake'), 420);
  }
}

document.getElementById('btn-quiz-fireworks').addEventListener('click', () => Confetti.fireworks());
document.getElementById('btn-quiz-retry').addEventListener('click', () => {
  quizIdx = 0;
  quizScore = 0;
  renderQuiz();
});
renderQuiz();

// =========================================================================
// BUCKET LIST 2027 (Local + Firestore Real-Time Sync)
// =========================================================================
const bucketListEl = document.getElementById('bucket-list');
const bucketCountEl = document.getElementById('bucket-count');
const bucketSummaryEl = document.getElementById('bucket-summary-text');
const syncBar = document.getElementById('sync-bar');
const syncInfo = document.getElementById('sync-info');
const syncBtn = document.getElementById('btn-cloud-sync');

function renderBucket() {
  bucketListEl.innerHTML = '';
  let doneCount = 0;
  for (const item of bucketItems) {
    if (item.done) doneCount++;
    const li = document.createElement('li');
    li.className = 'bucket-item' + (item.done ? ' is-checked' : '');

    const label = document.createElement('label');
    label.className = 'bucket-label';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'bucket-check';
    cb.checked = Boolean(item.done);
    cb.addEventListener('change', async () => {
      const nextDone = cb.checked;
      item.done = nextDone;
      saveJSON(STORAGE_BUCKET_KEY, bucketItems);
      if (nextDone) Confetti.burst(window.innerWidth / 2, window.innerHeight * 0.55, 18);
      if (cloudMode && item.docId) {
        try {
          await toggleCloudBucketItem(item, nextDone);
        } catch {
          renderBucket();
        }
      } else {
        renderBucket();
      }
    });

    const body = document.createElement('div');
    body.className = 'bucket-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'bucket-title-row';
    const titleEl = document.createElement('span');
    titleEl.className = 'bucket-title';
    titleEl.textContent = item.title;
    const statusEl = document.createElement('span');
    statusEl.className = 'status-chip';
    statusEl.textContent = item.done ? 'Tercapai ✓' : item.status;
    titleRow.append(titleEl, statusEl);
    body.appendChild(titleRow);

    if (item.desc) {
      const descEl = document.createElement('p');
      descEl.className = 'bucket-desc';
      descEl.textContent = item.desc;
      body.appendChild(descEl);
    }

    label.append(cb, body);
    li.appendChild(label);

    if (item.isCustom) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'bucket-del';
      del.setAttribute('aria-label', `Hapus ${item.title}`);
      del.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
      del.addEventListener('click', async () => {
        if (cloudMode && item.docId) {
          await deleteCloudBucketItem(item.docId).catch(() => {});
        } else {
          bucketItems = bucketItems.filter((x) => x.itemKey !== item.itemKey);
          saveJSON(STORAGE_BUCKET_KEY, bucketItems);
          renderBucket();
        }
      });
      li.appendChild(del);
    }

    bucketListEl.appendChild(li);
  }
  bucketCountEl.textContent = `${doneCount} / ${bucketItems.length}`;
  bucketSummaryEl.textContent =
    doneCount === bucketItems.length && bucketItems.length > 0
      ? 'Semua target 2027 tercapai bareng! Hebat!'
      : doneCount > 0
        ? `${doneCount} harapan udah dicentang, gas lanjut lagi!`
        : 'Ayo wujudkan satu per satu bareng di 2027!';
}

document.getElementById('bucket-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const titleInput = document.getElementById('bucket-input-title');
  const descInput = document.getElementById('bucket-input-desc');
  const title = titleInput.value.trim();
  const desc = descInput.value.trim();
  if (!title) return;

  if (cloudMode && getCurrentUser()) {
    await addCloudBucketItem({ title, desc, sortOrder: bucketItems.length + 1 }).catch(() => {});
  } else {
    bucketItems.push({
      itemKey: 'c_' + Date.now(),
      title,
      desc,
      status: 'Harapan baru',
      done: false,
      isCustom: true,
      sortOrder: bucketItems.length + 1
    });
    saveJSON(STORAGE_BUCKET_KEY, bucketItems);
    renderBucket();
  }
  titleInput.value = '';
  descInput.value = '';
  Confetti.burst(window.innerWidth / 2, window.innerHeight * 0.65, 20);
});

syncBtn.addEventListener('click', async () => {
  if (getCurrentUser()) {
    await signOutGoogle();
    return;
  }
  syncBtn.disabled = true;
  syncBtn.textContent = 'Menghubungkan...';
  const res = await signInWithGoogle();
  syncBtn.disabled = false;
  if (res?.redirected) return;
  if (!res?.ok) {
    syncBtn.textContent = 'Sinkronkan';
    showMessageModal({
      title: 'Belum Tersambung ke Cloud',
      text: res?.message || 'Coba lagi sebentar ya.',
      icon: 'tease',
      extraLink: res?.needsStandalone ? res.standaloneUrl : null
    });
  }
});

renderBucket();

// =========================================================================
// LAYER 3: 3D OPENING ENVELOPE + BALAS SURAT
// =========================================================================
const envelopeBox = document.getElementById('envelope-box');
const letterPaper = document.getElementById('letter-paper');
const replyCard = document.getElementById('reply-card');

document.getElementById('btn-open-letter').addEventListener('click', () => {
  playEnvelopeOpen(envelopeBox, letterPaper, () => {
    replyCard.hidden = false;
    if (!localStats.letterOpened) {
      persistStats({
        letterOpened: true,
        letterOpenedAt: new Date().toISOString()
      });
    }
  });
});

document.getElementById('btn-fireworks-again').addEventListener('click', () => Confetti.fireworks());

// Mood selector pills for Balas Surat
let selectedMood = 'senyum';
const moodPillsEl = document.getElementById('mood-pills');
function renderMoodPills() {
  moodPillsEl.innerHTML = '';
  for (const m of MOOD_OPTIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mood-pill' + (m.value === selectedMood ? ' is-selected' : '');
    b.textContent = m.label;
    b.addEventListener('click', () => {
      selectedMood = m.value;
      renderMoodPills();
    });
    moodPillsEl.appendChild(b);
  }
}
renderMoodPills();

const sentRepliesEl = document.getElementById('sent-replies');
const replyFeedback = document.getElementById('reply-feedback');

function moodLabel(val) {
  return MOOD_OPTIONS.find((x) => x.value === val)?.label || val;
}

function renderSentReplies(list) {
  if (!Array.isArray(list) || list.length === 0) {
    sentRepliesEl.hidden = true;
    sentRepliesEl.innerHTML = '';
    return;
  }
  sentRepliesEl.hidden = false;
  sentRepliesEl.innerHTML = '';
  for (const r of list) {
    const item = document.createElement('div');
    item.className = 'sent-reply-item';
    const meta = document.createElement('div');
    meta.className = 'sent-reply-meta';
    const tag = document.createElement('span');
    tag.textContent = `${r.authorName || 'Rossie'} • ${moodLabel(r.mood)}`;
    const badge = document.createElement('span');
    badge.textContent = r.synced === false ? 'Tersimpan Lokal' : 'Terkirim ✓';
    meta.append(tag, badge);

    const msg = document.createElement('p');
    msg.className = 'sent-reply-msg';
    msg.textContent = r.message;
    item.append(meta, msg);
    sentRepliesEl.appendChild(item);
  }
}

renderSentReplies(localReplies);

document.getElementById('reply-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const textarea = document.getElementById('reply-message');
  const sendBtn = document.getElementById('btn-send-reply');
  const text = textarea.value.trim();
  if (!text) return;

  sendBtn.disabled = true;
  replyFeedback.hidden = true;

  // Deferred 1-tap Google Sign-In on Save so Rossie never hits a login wall on entry
  if (!getCurrentUser()) {
    sendBtn.textContent = 'Menghubungkan Google...';
    const res = await signInWithGoogle();
    if (res?.redirected) return;
    if (!res?.ok) {
      // Save gracefully to localStorage so Rossie's words are never lost
      localReplies.unshift({
        authorName: 'Rossie',
        mood: selectedMood,
        message: text,
        synced: false
      });
      saveJSON(STORAGE_REPLIES_KEY, localReplies);
      renderSentReplies(localReplies);
      textarea.value = '';
      sendBtn.disabled = false;
      sendBtn.textContent = 'Kirim Balasan Surat';
      replyFeedback.hidden = false;
      replyFeedback.className = 'reply-feedback is-warn';
      replyFeedback.textContent = 'Balasan disimpan di HP ini. Masuk Google kapan saja kalau mau kirim ke HP aku.';
      showMessageModal({
        title: 'Disimpan Sementara di HP',
        text: res?.message || 'Masuk dengan Google agar balasan langsung terkirim ke HP aku.',
        icon: 'heart',
        extraLink: res?.needsStandalone ? res.standaloneUrl : null
      });
      return;
    }
  }

  sendBtn.textContent = 'Mengirim...';
  try {
    await sendCloudLetterReply({ message: text, mood: selectedMood });
    await syncGiftSession(localStats).catch(() => {});
    textarea.value = '';
    replyFeedback.hidden = false;
    replyFeedback.className = 'reply-feedback';
    replyFeedback.textContent = 'Yeay! Balasan surat kamu udah terkirim & tersimpan buat aku baca.';
    Confetti.fireworks();
  } catch (err) {
    replyFeedback.hidden = false;
    replyFeedback.className = 'reply-feedback is-warn';
    replyFeedback.textContent = 'Gagal mengirim ke Cloud, silakan coba sekali lagi ya.';
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Kirim Balasan Surat';
  }
});

// =========================================================================
// ACTIVE BOTTOM NAV HIGHLIGHT ON SCROLL
// =========================================================================
const navLinks = [...document.querySelectorAll('.nav-pill')];
const chapters = [...document.querySelectorAll('.chapter')];
if ('IntersectionObserver' in window) {
  const obs = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const id = entry.target.id;
          navLinks.forEach((a) => a.classList.toggle('is-active', a.dataset.nav === id));
        }
      }
    },
    { rootMargin: '-32% 0px -55% 0px', threshold: 0.05 }
  );
  chapters.forEach((ch) => obs.observe(ch));
}

// =========================================================================
// OWNER RECAP VIEW (?view=rekap)
// =========================================================================
const isRecapMode = new URLSearchParams(window.location.search).get('view') === 'rekap';

function enterRecapUI() {
  gateSection.hidden = true;
  storyMain.hidden = true;
  bottomNav.hidden = true;
  topBar.hidden = true;
  shell.classList.remove('gate-mode');
  recapSection.hidden = false;
}

function renderAdminRecap(sessions, bucket, replies) {
  let maxMarkLee = 0;
  let maxQuiz = 0;
  let letterOpenText = 'Belum';

  for (const s of sessions) {
    if ((s.markLeeAttempts || 0) > maxMarkLee) maxMarkLee = s.markLeeAttempts;
    if ((s.quizScore || 0) > maxQuiz) maxQuiz = s.quizScore;
    if (s.letterOpened) {
      letterOpenText = s.letterOpenedAt
        ? new Date(s.letterOpenedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
        : 'Sudah ✓';
    }
  }

  document.getElementById('recap-marklee').textContent = `${maxMarkLee}×`;
  document.getElementById('recap-quiz').textContent = `${maxQuiz}/5`;
  document.getElementById('recap-letter').textContent = letterOpenText;

  const doneCnt = bucket.filter((b) => b.done).length;
  document.getElementById('recap-bucket-ratio').textContent = `${doneCnt}/${bucket.length}`;

  const rList = document.getElementById('recap-replies');
  if (replies.length === 0) {
    rList.innerHTML = '<p class="stat-note">Belum ada balasan surat yang masuk.</p>';
  } else {
    rList.innerHTML = '';
    for (const r of replies) {
      const box = document.createElement('div');
      box.className = 'sent-reply-item';
      const meta = document.createElement('div');
      meta.className = 'sent-reply-meta';
      const who = document.createElement('span');
      who.textContent = `${r.authorName || 'Rossie'} • ${moodLabel(r.mood)}`;
      const dt = document.createElement('span');
      dt.textContent = r.createdAt?.toDate
        ? r.createdAt.toDate().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Baru saja';
      meta.append(who, dt);
      const msg = document.createElement('p');
      msg.className = 'sent-reply-msg';
      msg.textContent = r.message;
      box.append(meta, msg);
      rList.appendChild(box);
    }
  }

  const bList = document.getElementById('recap-bucket-list');
  bList.innerHTML = '';
  if (bucket.length === 0) {
    bList.innerHTML = '<li class="stat-note">Belum ada Bucket List tersinkron ke Cloud.</li>';
  } else {
    for (const b of bucket) {
      const li = document.createElement('li');
      li.className = 'bucket-item' + (b.done ? ' is-checked' : '');
      li.innerHTML = `<div class="bucket-body"><div class="bucket-title-row"><span class="bucket-title"></span><span class="status-chip"></span></div><p class="bucket-desc"></p></div>`;
      li.querySelector('.bucket-title').textContent = b.title;
      li.querySelector('.status-chip').textContent = b.done ? 'Tercapai ✓' : b.status;
      li.querySelector('.bucket-desc').textContent = b.desc || '';
      bList.appendChild(li);
    }
  }
}

document.getElementById('btn-recap-signin').addEventListener('click', async () => {
  const errEl = document.getElementById('recap-error');
  errEl.hidden = true;
  const res = await signInWithGoogle();
  if (res?.redirected) return;
  if (!res?.ok) {
    errEl.hidden = false;
    errEl.textContent = res?.message || 'Gagal masuk Google.';
  }
});

document.getElementById('btn-recap-signout').addEventListener('click', () => signOutGoogle());

if (isRecapMode) {
  enterRecapUI();
}

// =========================================================================
// FIREBASE AUTH STATE & LIVE SYNC BINDING
// =========================================================================
async function onAuthUpdated(user) {
  unsubBucket?.();
  unsubBucket = null;
  unsubReplies?.();
  unsubReplies = null;
  unsubRecap?.();
  unsubRecap = null;

  if (isRecapMode) {
    const statusEl = document.getElementById('recap-auth-status');
    const inBtn = document.getElementById('btn-recap-signin');
    const outBtn = document.getElementById('btn-recap-signout');
    const contentEl = document.getElementById('recap-content');
    const errEl = document.getElementById('recap-error');

    if (!user) {
      statusEl.innerHTML = 'Masuk dengan akun Google kamu (<strong>febrianto142004@gmail.com</strong>) untuk melihat balasan surat, Bucket List tersinkron, dan statistik lucu.';
      inBtn.hidden = false;
      outBtn.hidden = true;
      contentEl.hidden = true;
      return;
    }

    inBtn.hidden = true;
    outBtn.hidden = false;
    if (!isAdminUser(user)) {
      statusEl.textContent = `Masuk sebagai ${user.email || 'pengguna'}. Panel Rekap hanya bisa diakses oleh akun admin pembuat hadiah.`;
      contentEl.hidden = true;
      return;
    }

    statusEl.textContent = `Tersambung sebagai Admin (${user.email}) — Sinkronisasi Real-Time Aktif ✓`;
    contentEl.hidden = false;
    let latestSessions = [];
    let latestBucket = [];
    let latestReplies = [];
    unsubRecap = subscribeAdminRecap({
      onSessions: (s) => { latestSessions = s; renderAdminRecap(latestSessions, latestBucket, latestReplies); },
      onBucket: (b) => { latestBucket = b; renderAdminRecap(latestSessions, latestBucket, latestReplies); },
      onReplies: (r) => { latestReplies = r; renderAdminRecap(latestSessions, latestBucket, latestReplies); },
      onErr: (err, col) => {
        errEl.hidden = false;
        errEl.textContent = `Gagal memuat ${col}: ${err.message}`;
      }
    });
    return;
  }

  // Normal Gift View
  if (user) {
    cloudMode = true;
    syncBar.classList.add('is-synced');
    syncInfo.textContent = `Tersinkron real-time ke Cloud (${user.displayName || 'Rossie'}) ✓`;
    syncBtn.textContent = 'Keluar';

    await syncGiftSession(localStats).catch(() => {});
    await migrateBucketItemsToCloud(bucketItems).catch(() => {});

    // Migrate any offline local replies once
    const unsynced = localReplies.filter((r) => r.synced === false);
    if (unsynced.length > 0) {
      for (const r of unsynced) {
        await sendCloudLetterReply({ message: r.message, mood: r.mood }).catch(() => {});
      }
      localReplies = [];
      saveJSON(STORAGE_REPLIES_KEY, []);
    }

    unsubBucket = subscribeUserBucket(
      (items) => {
        if (items.length > 0) {
          bucketItems = items;
          saveJSON(STORAGE_BUCKET_KEY, items);
          renderBucket();
        }
      },
      () => {}
    );

    unsubReplies = subscribeUserReplies(
      (replies) => {
        renderSentReplies(replies);
      },
      () => {}
    );
  } else {
    cloudMode = false;
    syncBar.classList.remove('is-synced');
    syncInfo.textContent = 'Tersimpan di HP ini. Masuk Google (1 tap) biar langsung sinkron ke HP aku juga!';
    syncBtn.textContent = 'Sinkronkan';
  }
}

initTiltCards(document);
initFirebase(onAuthUpdated);
