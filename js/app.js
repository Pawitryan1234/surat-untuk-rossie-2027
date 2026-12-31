import { MEMORIES, QUIZ, DEFAULT_BUCKET, MOOD_OPTIONS, FOOD_OPTIONS } from './data.js';
import { MusicBox } from './audio.js';
import {
  Confetti,
  initTiltCards,
  initScrollMotion,
  runDirectionalTransition,
  animateLightboxOpen,
  animateLightboxClose,
  playEnvelopeOpen
} from './motion.js';
import {
  initFirebase,
  signInWithGoogle,
  signOutGoogle,
  getCurrentUser,
  isAdminUser,
  fetchGiftSession,
  sanitizeFoodIds,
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
const FOOD_BY_ID = new Map(FOOD_OPTIONS.map((f) => [f.id, f]));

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

const rawStats = loadJSON(STORAGE_STATS_KEY, () => ({}));
let localStats = {
  markLeeAttempts: Number(rawStats?.markLeeAttempts) || 0,
  quizScore: Number(rawStats?.quizScore) || 0,
  quizCompleted: Boolean(rawStats?.quizCompleted),
  letterOpened: Boolean(rawStats?.letterOpened),
  letterOpenedAt: typeof rawStats?.letterOpenedAt === 'string' ? rawStats.letterOpenedAt : '',
  nextDateFoods: sanitizeFoodIds(rawStats?.nextDateFoods)
};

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
  const hasFoodPatch = 'nextDateFoods' in patch;
  const nextPatch = { ...patch };
  if (hasFoodPatch) {
    nextPatch.nextDateFoods = sanitizeFoodIds(nextPatch.nextDateFoods);
  }
  localStats = { ...localStats, ...nextPatch };
  saveJSON(STORAGE_STATS_KEY, localStats);
  if (getCurrentUser()) {
    syncGiftSession(localStats, { allowEmptyFoods: hasFoodPatch }).catch(() => {});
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

const lightboxDialog = document.getElementById('lightbox-dialog');
let activeLightboxIdx = 0;
let activeSourceEl = null;
let lightboxShowingVid = false;
let lightboxClosing = false;

function requestCloseDialog(dlg) {
  if (dlg === lightboxDialog) {
    if (!lightboxDialog.open || lightboxClosing) return;
    lightboxClosing = true;
    const rect = activeSourceEl?.getBoundingClientRect?.() || null;
    animateLightboxClose(lightboxDialog, rect, () => {
      closeTopLayer(lightboxDialog).finally(() => {
        lightboxClosing = false;
      });
    });
    return;
  }
  closeTopLayer(dlg);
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
      if (pressedOut && outside(e, dlg)) requestCloseDialog(dlg);
    });
  }
}

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    requestCloseDialog(dlg);
  });
}

const SVG_ICONS = {
  heart: '<svg viewBox="0 0 60 60" fill="none"><circle cx="30" cy="30" r="28" fill="#FDF0F3"/><path d="M30 45s-13-8.5-15.5-15.5c-2-6 2-11 7.5-11 3.7 0 6.2 2 8 4.8 1.8-2.8 4.3-4.8 8-4.8 5.5 0 9.5 5 7.5 11C43 36.5 30 45 30 45z" fill="#C85A74"/></svg>',
  tease: '<svg viewBox="0 0 60 60" fill="none"><circle cx="30" cy="30" r="28" fill="#F3EAE0"/><circle cx="30" cy="30" r="18" fill="#EBDCCF" stroke="#7C5642" stroke-width="2"/><circle cx="24" cy="26" r="2.2" fill="#3B2820"/><path d="M34 26c1.5-2 3.5-2 5 0" stroke="#3B2820" stroke-width="2.2" stroke-linecap="round"/><path d="M23 35c3 4 11 4 14 0" stroke="#3B2820" stroke-width="2.2" stroke-linecap="round"/></svg>',
  star: '<svg viewBox="0 0 60 60" fill="none"><circle cx="30" cy="30" r="28" fill="#F0F6FB"/><path d="M30 13l4.8 10.6L46 25l-8.4 7.8 2.2 11.2L30 38.4 20.2 44l2.2-11.2L14 25l11.2-1.4z" fill="#FFD166" stroke="#7C5642" stroke-width="2" stroke-linejoin="round"/></svg>'
};

const CARD_BLOOM_SVG =
  '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
  '<path d="M36 44c6-8 14-12 22-11-3 8-9 15-19 16" fill="#DCE9DF" stroke="#3F6B52" stroke-width="1.2" stroke-linecap="round"/>' +
  '<circle cx="28" cy="26" r="8" fill="#F7D4DC"/>' +
  '<circle cx="40" cy="28" r="7.5" fill="#FDF0F3"/>' +
  '<circle cx="34" cy="18" r="7.5" fill="#F7D4DC"/>' +
  '<circle cx="31" cy="36" r="7.5" fill="#F7D4DC"/>' +
  '<circle cx="40" cy="37" r="6.5" fill="#E691A6" opacity="0.6"/>' +
  '<circle cx="34" cy="28" r="4.2" fill="#E7C88B"/>' +
  '<circle cx="17" cy="40" r="4.5" fill="#DDEBF6"/>' +
  '<circle cx="17" cy="40" r="1.8" fill="#467299"/>' +
  '</svg>';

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
    msgExtra.innerHTML = '';
    const a = document.createElement('a');
    a.href = extraLink;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'btn btn-soft btn-sm';
    a.textContent = 'Buka di Browser buat Masuk';
    msgExtra.appendChild(a);
  } else {
    msgExtra.hidden = true;
    msgExtra.innerHTML = '';
  }
  msgOnClose = onClose;
  msgDialog.showModal();
}

// =========================================================================
// AUDIO BUTTONS + BACKGROUND YOUTUBE TRACK SWITCHER
// =========================================================================
document.getElementById('music-toggle-gate')?.addEventListener('click', () => MusicBox.toggle());
document.getElementById('music-toggle-main')?.addEventListener('click', () => MusicBox.toggle());
document.getElementById('btn-soundtrack-play')?.addEventListener('click', () => MusicBox.toggle());

document.querySelectorAll('.song-chip[data-yt-id]').forEach((chip) => {
  chip.addEventListener('click', () => {
    MusicBox.selectTrack(chip.dataset.ytId);
  });
});

// Auto-start background song on Rossie's very first interaction (except recap view or explicit music toggle)
const startOnFirstTap = (e) => {
  if (new URLSearchParams(window.location.search).get('view') === 'rekap') return;
  if (e.target.closest?.('#music-toggle-gate, #music-toggle-main, #btn-soundtrack-play')) return;
  if (!MusicBox.isPlaying()) MusicBox.start();
};
document.addEventListener('pointerdown', startOnFirstTap, { once: true });

// =========================================================================
// INTERACTIVE 5-TAB / SLIDE NAVIGATION
// =========================================================================
const TAB_ORDER = ['sec-wrapped', 'sec-memories', 'sec-quiz', 'sec-bucket', 'sec-letter'];
const shell = document.getElementById('app-shell');
const topBar = document.getElementById('top-bar');
const bottomNav = document.getElementById('bottom-nav');
const gateSection = document.getElementById('gate-section');
const storyMain = document.getElementById('story-main');
const recapSection = document.getElementById('recap-section');
const navTabs = [...document.querySelectorAll('#bottom-nav [data-tab]')];
const tabPanels = [...document.querySelectorAll('.chapter[data-tab-panel]')];
let activeTab = 'sec-wrapped';

function applyTabDOM(tabId, focusTab = false) {
  let nextPanel = null;
  for (const panel of tabPanels) {
    const isMatch = panel.id === tabId || panel.dataset.tabPanel === tabId;
    panel.hidden = !isMatch;
    if (isMatch) nextPanel = panel;
  }
  document.body.dataset.chapter = tabId;
  for (const btn of navTabs) {
    const selected = btn.dataset.tab === tabId;
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    btn.classList.toggle('is-active', selected);
    if (selected && focusTab) btn.focus({ preventScroll: true });
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
  if (nextPanel) initTiltCards(nextPanel);
  initScrollMotion();
  return nextPanel;
}

function switchTab(tabId, { focusTab = false, withPetals = true } = {}) {
  if (!TAB_ORDER.includes(tabId)) return;
  if (tabId === activeTab && !storyMain.hidden) return;
  const oldIdx = TAB_ORDER.indexOf(activeTab);
  const newIdx = TAB_ORDER.indexOf(tabId);
  const direction = newIdx >= oldIdx ? 'forward' : 'backward';
  activeTab = tabId;
  const nextPanel = tabPanels.find((p) => p.id === tabId || p.dataset.tabPanel === tabId) || document.getElementById(tabId);
  runDirectionalTransition(
    () => {
      applyTabDOM(tabId, focusTab);
    },
    direction,
    nextPanel,
    withPetals
  );
}

for (const btn of navTabs) {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
}

bottomNav?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const idx = navTabs.indexOf(document.activeElement);
  if (idx === -1) return;
  e.preventDefault();
  const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + navTabs.length) % navTabs.length;
  switchTab(navTabs[nextIdx].dataset.tab, { focusTab: true });
});

storyMain?.addEventListener('click', (e) => {
  const trigger = e.target.closest?.('[data-goto-tab]');
  if (!trigger) return;
  const targetTab = trigger.dataset.gotoTab;
  if (targetTab) switchTab(targetTab);
});

// =========================================================================
// GATE INTERACTIVE FLOW
// =========================================================================
const gateSteps = [...document.querySelectorAll('.gate-step')];
const gateDots = [...document.querySelectorAll('.gate-dot')];
let currentGateStep = 0;

function goGate(stepIndex) {
  const clamped = Math.max(0, Math.min(gateSteps.length - 1, stepIndex));
  const direction = clamped >= currentGateStep ? 'forward' : 'backward';
  const nextStepEl = gateSteps[clamped] || null;
  currentGateStep = clamped;
  runDirectionalTransition(
    () => {
      gateSteps.forEach((el, i) => { el.hidden = i !== clamped; });
      gateDots.forEach((dot, i) => {
        dot.classList.toggle('is-active', i === clamped);
        dot.classList.toggle('is-done', i < clamped);
      });
    },
    direction,
    nextStepEl,
    clamped > 0
  );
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
    Confetti.bloomAt(window.innerWidth / 2, window.innerHeight * 0.48, 22);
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
  dealHint.textContent = 'Hehe tombolnya aku umpetin dulu ya.';
});

document.getElementById('btn-deal').addEventListener('click', () => {
  Confetti.fireworks();
  goGate(5);
});

// Unlock main story
document.getElementById('btn-enter-main').addEventListener('click', () => {
  const firstPanel = tabPanels.find((p) => p.id === 'sec-wrapped') || document.getElementById('sec-wrapped');
  activeTab = 'sec-wrapped';
  runDirectionalTransition(
    () => {
      gateSection.hidden = true;
      shell.classList.remove('gate-mode');
      topBar.hidden = false;
      storyMain.hidden = false;
      bottomNav.hidden = false;
      applyTabDOM('sec-wrapped', false);
    },
    'forward',
    firstPanel,
    true
  );
  Confetti.bloomAt(window.innerWidth / 2, window.innerHeight * 0.35, 24);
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
  activeTab = 'sec-wrapped';
  for (const panel of tabPanels) {
    panel.hidden = panel.id !== 'sec-wrapped' && panel.dataset.tabPanel !== 'sec-wrapped';
  }
  for (const btn of navTabs) {
    const selected = btn.dataset.tab === 'sec-wrapped';
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    btn.classList.toggle('is-active', selected);
  }
  delete document.body.dataset.chapter;
  topBar.hidden = true;
  storyMain.hidden = true;
  bottomNav.hidden = true;
  gateSection.hidden = false;
  shell.classList.add('gate-mode');
  currentGateStep = 0;
  gateSteps.forEach((el, i) => { el.hidden = i !== 0; });
  gateDots.forEach((dot, i) => {
    dot.classList.toggle('is-active', i === 0);
    dot.classList.toggle('is-done', false);
  });
  window.scrollTo({ top: 0, behavior: 'auto' });
});

// =========================================================================
// 9-OPTION FOOD PICKER ("Pilih Jajan Kencan Berikutnya")
// =========================================================================
const foodGrid = document.getElementById('food-grid');
const foodCommentBox = document.getElementById('food-comment-box');
const foodSummaryEl = document.getElementById('food-selected-summary');
let hasFoodRenderedOnce = false;

function updateFoodSummary(lastFood = null, wasAdded = false) {
  const picked = sanitizeFoodIds(localStats.nextDateFoods);
  if (foodSummaryEl) {
    if (picked.length === 0) {
      foodSummaryEl.textContent = 'Belum pilih nih — tap makanan yang paling pengen kamu makan bareng!';
    } else {
      const names = picked.map((id) => FOOD_BY_ID.get(id)?.name).filter(Boolean);
      foodSummaryEl.textContent = `Pilihan kencan kita berikutnya: ${names.join(', ')}`;
    }
  }
  if (foodCommentBox) {
    if (lastFood) {
      if (wasAdded) {
        foodCommentBox.textContent = lastFood.note;
        foodCommentBox.classList.add('has-note');
      } else if (picked.length > 0) {
        foodCommentBox.textContent = `Oke, ${lastFood.name} di-skip dulu ya. Mau ganti yang lain?`;
        foodCommentBox.classList.add('has-note');
      } else {
        foodCommentBox.textContent = 'Sip, pilih lagi aja kapan pun kamu lagi ngidam sesuatu ya!';
        foodCommentBox.classList.remove('has-note');
      }
    } else if (picked.length > 0) {
      const latest = FOOD_BY_ID.get(picked[picked.length - 1]);
      if (latest) {
        foodCommentBox.textContent = latest.note;
        foodCommentBox.classList.add('has-note');
      }
    } else if (!hasFoodRenderedOnce && foodCommentBox.textContent.trim() === '') {
      foodCommentBox.textContent = 'Tap jajan favorit kamu — nanti otomatis aku catat buat rencana kencan kita!';
    }
  }
}

function renderFoods() {
  if (!foodGrid) return;
  const pickedSet = new Set(sanitizeFoodIds(localStats.nextDateFoods));
  foodGrid.innerHTML = '';

  FOOD_OPTIONS.forEach((food) => {
    const isSelected = pickedSet.has(food.id);
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'food-tile' + (isSelected ? ' is-selected' : '');
    tile.dataset.foodId = food.id;
    tile.dataset.color = food.color;
    tile.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

    const icon = document.createElement('span');
    icon.className = 'food-tile-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = food.svg;

    const name = document.createElement('span');
    name.className = 'food-tile-name';
    name.textContent = food.name;

    const tag = document.createElement('span');
    tag.className = 'food-tile-tag';
    tag.textContent = food.tag;

    tile.append(icon, name, tag);

    tile.addEventListener('click', () => {
      const current = sanitizeFoodIds(localStats.nextDateFoods);
      const exists = current.includes(food.id);
      const nextList = exists
        ? current.filter((id) => id !== food.id)
        : [...current, food.id];
      persistStats({ nextDateFoods: nextList });

      const nowSelected = !exists;
      tile.classList.toggle('is-selected', nowSelected);
      tile.setAttribute('aria-pressed', nowSelected ? 'true' : 'false');
      updateFoodSummary(food, nowSelected);

      const rect = tile.getBoundingClientRect();
      Confetti.bloomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 14);
    });

    foodGrid.appendChild(tile);
  });

  updateFoodSummary(null, false);
  hasFoodRenderedOnce = true;
}

renderFoods();

// =========================================================================
// SCRAPBOOK 3D FLIP POLAROIDS + LIVE PHOTO + ZOOM-MORPH 3D LIGHTBOX
// =========================================================================
const timelineEl = document.getElementById('timeline-list');
const lightboxCounter = document.getElementById('lightbox-counter');
const lightboxPrevBtn = document.getElementById('lightbox-prev');
const lightboxNextBtn = document.getElementById('lightbox-next');
const lightboxMedia = document.getElementById('lightbox-media');
const lightboxTitle = document.getElementById('lightbox-title');
const lightboxCaption = document.getElementById('lightbox-caption');
const lightboxLiveBtn = document.getElementById('lightbox-live-btn');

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
    frame.dataset.memIndex = String(idx);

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
    openBtn.addEventListener('click', () => openLightbox(idx, frame));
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
    flipBtn.setAttribute('aria-label', `Balik foto ${m.title} buat baca catatan kecil di belakangnya`);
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

    // --- BACK FACE (3D Secret Note + Corner Floral Bloom) ---
    const back = document.createElement('div');
    back.className = 'polaroid-face polaroid-back';

    const bloom = document.createElement('span');
    bloom.className = 'card-bloom';
    bloom.setAttribute('aria-hidden', 'true');
    bloom.innerHTML = CARD_BLOOM_SVG;

    const backContent = document.createElement('div');
    const backTagEl = document.createElement('span');
    backTagEl.className = 'polaroid-back-tag';
    backTagEl.textContent = `✦ ${m.backTag}`;

    const backTitle = document.createElement('h3');
    backTitle.className = 'polaroid-title';
    backTitle.textContent = m.title;

    const backNote = document.createElement('p');
    backNote.className = 'polaroid-back-note';
    backNote.textContent = `“${m.backNote}”`;
    backContent.append(backTagEl, backTitle, backNote);

    const backFooter = document.createElement('div');
    backFooter.className = 'polaroid-back-footer';
    const backDate = document.createElement('span');
    backDate.className = 'polaroid-date';
    backDate.textContent = m.date;

    const unflipBtn = document.createElement('button');
    unflipBtn.type = 'button';
    unflipBtn.className = 'flip-trigger';
    unflipBtn.textContent = '↺ Lihat Foto';
    unflipBtn.addEventListener('click', () => {
      flipWrap.classList.remove('is-flipped');
    });
    backFooter.append(backDate, unflipBtn);

    back.append(bloom, backContent, backFooter);

    inner.append(front, back);
    flipWrap.appendChild(inner);
    timelineEl.appendChild(flipWrap);
  });
}

let slideAnimTimer = null;
function renderLightboxMedia(slideDir = null) {
  const m = MEMORIES[activeLightboxIdx];
  lightboxMedia.innerHTML = '';
  if (!m) return;

  if (lightboxCounter) {
    lightboxCounter.textContent = `${activeLightboxIdx + 1} / ${MEMORIES.length}`;
  }
  lightboxTitle.textContent = m.title;
  lightboxCaption.textContent = m.caption;
  lightboxLiveBtn.hidden = !m.vid;

  if (lightboxShowingVid && m.vid) {
    const v = document.createElement('video');
    v.src = m.vid;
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
    im.src = m.img;
    im.alt = m.title;
    lightboxMedia.appendChild(im);
    lightboxLiveBtn.textContent = 'Putar Live Photo';
  }

  if (slideDir === 'next' || slideDir === 'prev') {
    const cls = slideDir === 'next' ? 'lightbox-slide-next' : 'lightbox-slide-prev';
    lightboxMedia.classList.remove('lightbox-slide-next', 'lightbox-slide-prev');
    void lightboxMedia.offsetWidth;
    lightboxMedia.classList.add(cls);
    clearTimeout(slideAnimTimer);
    slideAnimTimer = setTimeout(() => {
      lightboxMedia.classList.remove('lightbox-slide-next', 'lightbox-slide-prev');
    }, 360);
  }
}

function openLightbox(idx, sourceEl = null) {
  if (MEMORIES.length === 0) return;
  activeLightboxIdx = ((idx % MEMORIES.length) + MEMORIES.length) % MEMORIES.length;
  activeSourceEl = sourceEl || timelineEl.querySelector(`.media-frame[data-mem-index="${activeLightboxIdx}"]`);
  lightboxShowingVid = false;
  lightboxClosing = false;
  renderLightboxMedia(null);
  animateLightboxOpen(lightboxDialog, activeSourceEl?.getBoundingClientRect?.() || null);
}

function navigateLightbox(delta) {
  if (!lightboxDialog.open || MEMORIES.length === 0) return;
  activeLightboxIdx = (activeLightboxIdx + delta + MEMORIES.length) % MEMORIES.length;
  lightboxShowingVid = false;
  activeSourceEl = timelineEl.querySelector(`.media-frame[data-mem-index="${activeLightboxIdx}"]`) || activeSourceEl;
  renderLightboxMedia(delta >= 0 ? 'next' : 'prev');
}

lightboxPrevBtn?.addEventListener('click', () => navigateLightbox(-1));
lightboxNextBtn?.addEventListener('click', () => navigateLightbox(1));

lightboxLiveBtn.addEventListener('click', () => {
  lightboxShowingVid = !lightboxShowingVid;
  renderLightboxMedia(null);
});

document.getElementById('lightbox-close-btn').addEventListener('click', () => {
  requestCloseDialog(lightboxDialog);
});

document.addEventListener('keydown', (e) => {
  if (!lightboxDialog.open) return;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    navigateLightbox(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    navigateLightbox(1);
  }
});

let swipeStartX = 0;
let swipeStartY = 0;
let swipeActive = false;

lightboxMedia.addEventListener('pointerdown', (e) => {
  if (e.target.closest?.('video')) return;
  swipeActive = true;
  swipeStartX = e.clientX;
  swipeStartY = e.clientY;
});

lightboxMedia.addEventListener('pointerup', (e) => {
  if (!swipeActive) return;
  swipeActive = false;
  const dx = e.clientX - swipeStartX;
  const dy = e.clientY - swipeStartY;
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    navigateLightbox(dx < 0 ? 1 : -1);
  }
});

lightboxMedia.addEventListener('pointercancel', () => {
  swipeActive = false;
});

lightboxDialog.addEventListener('close', () => {
  clearTimeout(slideAnimTimer);
  lightboxClosing = false;
  lightboxMedia.classList.remove('lightbox-slide-next', 'lightbox-slide-prev');
  lightboxMedia.innerHTML = '';
  lightboxDialog.classList.remove('is-bloomed');
});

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
    const key = document.createElement('span');
    key.className = 'quiz-opt-key';
    key.textContent = LETTERS[i];
    const lbl = document.createElement('span');
    lbl.textContent = optText;
    btn.append(key, lbl);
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
    const r = btn.getBoundingClientRect();
    Confetti.bloomAt(r.left + r.width / 2, r.top + r.height / 2, 22);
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
// BUCKET LIST 2027 (Local + Real-Time Sync Bareng)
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
      if (nextDone) {
        const r = cb.getBoundingClientRect();
        Confetti.bloomAt(r.left + r.width / 2 || window.innerWidth / 2, r.top + r.height / 2 || window.innerHeight * 0.55, 16);
      }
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
      ? 'Semua rencana 2027 udah kecentang bareng! Keren banget!'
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
  Confetti.bloomAt(window.innerWidth / 2, window.innerHeight * 0.65, 18);
});

syncBtn.addEventListener('click', async () => {
  if (getCurrentUser()) {
    await signOutGoogle();
    return;
  }
  syncBtn.disabled = true;
  syncBtn.textContent = 'Bentar ya...';
  const res = await signInWithGoogle();
  syncBtn.disabled = false;
  if (res?.redirected) return;
  if (!res?.ok) {
    syncBtn.textContent = 'Simpan Bareng';
    showMessageModal({
      title: 'Belum Nyambung Nih',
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
    badge.textContent = r.synced === false ? 'Di HP ini dulu' : 'Terkirim ✓';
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
    sendBtn.textContent = 'Buka Google bentar...';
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
      replyFeedback.textContent = 'Balasannya kesimpen di HP ini dulu. Masuk Google kapan aja kalau mau dikirim ke HP aku.';
      showMessageModal({
        title: 'Kesimpen Dulu di HP',
        text: res?.message || 'Masuk Google sekali biar balasannya langsung nyampe ke HP aku ya.',
        icon: 'heart',
        extraLink: res?.needsStandalone ? res.standaloneUrl : null
      });
      return;
    }
  }

  sendBtn.textContent = 'Mengirim...';
  try {
    await sendCloudLetterReply({ message: text, mood: selectedMood });
    await syncGiftSession(localStats, { allowEmptyFoods: false }).catch(() => {});
    textarea.value = '';
    replyFeedback.hidden = false;
    replyFeedback.className = 'reply-feedback';
    replyFeedback.textContent = 'Yeay! Balasan surat kamu udah terkirim & tersimpan buat aku baca.';
    Confetti.fireworks();
  } catch {
    replyFeedback.hidden = false;
    replyFeedback.className = 'reply-feedback is-warn';
    replyFeedback.textContent = 'Belum terkirim nih, coba pencet kirim sekali lagi ya.';
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Kirim Balasan Surat';
  }
});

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
  const pickedFoodIds = new Set();

  for (const s of sessions) {
    if ((s.markLeeAttempts || 0) > maxMarkLee) maxMarkLee = s.markLeeAttempts;
    if ((s.quizScore || 0) > maxQuiz) maxQuiz = s.quizScore;
    if (s.letterOpened) {
      const parsed = s.letterOpenedAt ? new Date(s.letterOpenedAt) : null;
      letterOpenText =
        parsed && Number.isFinite(parsed.getTime())
          ? parsed.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
          : 'Sudah ✓';
    }
    for (const id of sanitizeFoodIds(s.nextDateFoods)) {
      pickedFoodIds.add(id);
    }
  }

  document.getElementById('recap-marklee').textContent = `${maxMarkLee}×`;
  document.getElementById('recap-quiz').textContent = `${maxQuiz}/5`;
  document.getElementById('recap-letter').textContent = letterOpenText;

  const doneCnt = bucket.filter((b) => b.done).length;
  document.getElementById('recap-bucket-ratio').textContent = `${doneCnt}/${bucket.length}`;

  const foodsEl = document.getElementById('recap-foods');
  if (foodsEl) {
    foodsEl.innerHTML = '';
    if (pickedFoodIds.size === 0) {
      const empty = document.createElement('p');
      empty.className = 'stat-note';
      empty.textContent = 'Belum ada jajan yang dipilih nih.';
      foodsEl.appendChild(empty);
    } else {
      for (const id of pickedFoodIds) {
        const food = FOOD_BY_ID.get(id);
        if (!food) continue;
        const chip = document.createElement('span');
        chip.className = 'recap-food-chip';
        chip.dataset.color = food.color;
        chip.textContent = `✓ ${food.name}`;
        foodsEl.appendChild(chip);
      }
    }
  }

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
    bList.innerHTML = '<li class="stat-note">Belum ada rencana bareng yang masuk nih.</li>';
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
      statusEl.innerHTML = 'Masuk pakai akun Google kamu (<strong>febrianto142004@gmail.com</strong>) buat lihat balasan surat, pilihan jajan, sama rencana bareng.';
      inBtn.hidden = false;
      outBtn.hidden = true;
      contentEl.hidden = true;
      return;
    }

    inBtn.hidden = true;
    outBtn.hidden = false;
    if (!isAdminUser(user)) {
      statusEl.textContent = `Lagi masuk sebagai ${user.email || 'kamu'}. Catatan ini cuma bisa dibuka sama aku ya.`;
      contentEl.hidden = true;
      return;
    }

    statusEl.textContent = `Udah masuk (${user.email}) — catatan langsung ke-update ✓`;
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
    syncInfo.textContent = 'Udah nyambung bareng sama HP aku ✓';
    syncBtn.textContent = 'Keluar';

    const remoteSession = await fetchGiftSession();
    if (
      remoteSession &&
      Array.isArray(remoteSession.nextDateFoods) &&
      sanitizeFoodIds(localStats.nextDateFoods).length === 0
    ) {
      const mergedFoods = sanitizeFoodIds(remoteSession.nextDateFoods);
      if (mergedFoods.length > 0) {
        localStats = { ...localStats, nextDateFoods: mergedFoods };
        saveJSON(STORAGE_STATS_KEY, localStats);
        renderFoods();
      }
    }

    await syncGiftSession(localStats, { allowEmptyFoods: false }).catch(() => {});
    await migrateBucketItemsToCloud(bucketItems).catch(() => {});

    // Migrate any offline local replies once, retaining entries that fail to upload
    const unsynced = localReplies.filter((r) => r.synced === false);
    if (unsynced.length > 0) {
      const remaining = localReplies.filter((r) => r.synced !== false);
      for (const r of unsynced) {
        try {
          const id = await sendCloudLetterReply({ message: r.message, mood: r.mood });
          if (!id) remaining.push(r);
        } catch {
          remaining.push(r);
        }
      }
      localReplies = remaining;
      saveJSON(STORAGE_REPLIES_KEY, localReplies);
      if (localReplies.length > 0) renderSentReplies(localReplies);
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
    syncInfo.textContent = 'Masih tersimpan di HP ini dulu. Masuk Google sekali biar langsung nyambung ke HP aku juga!';
    syncBtn.textContent = 'Simpan Bareng';
  }
}

initTiltCards(document);
initScrollMotion();
initFirebase(onAuthUpdated);
