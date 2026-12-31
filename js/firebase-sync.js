import { ADMIN_EMAIL, DEFAULT_BUCKET } from './data.js';

const FIREBASE_CDN = 'https://www.gstatic.com/firebasejs/11.10.0';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
});

let firebaseMod = null;
let app = null;
let auth = null;
let db = null;
let currentUser = null;
let ready = false;
let initPromise = null;

function buildAuthInfo(user) {
  return {
    userId: user?.uid ?? null,
    email: user?.email ?? null,
    emailVerified: user?.emailVerified ?? null,
    isAnonymous: user?.isAnonymous ?? null,
    tenantId: user?.tenantId ?? null,
    providerInfo:
      user?.providerData?.map((p) => ({
        providerId: p.providerId ?? null,
        email: p.email ?? null
      })) || []
  };
}

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: buildAuthInfo(auth?.currentUser || null)
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isAdminUser(user = currentUser) {
  return Boolean(
    user &&
      user.emailVerified === true &&
      typeof user.email === 'string' &&
      user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
}

export function getCurrentUser() {
  return currentUser;
}

export function isCloudReady() {
  return ready;
}

/**
 * Dynamically loads Firebase Web SDK v11 ESM modules and config.
 * Gracefully returns false if offline or blocked without crashing the UI.
 */
export function initFirebase(onAuthChange) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const cfgRes = await fetch('./firebase-applet-config.json', { cache: 'no-cache' });
      if (!cfgRes.ok) throw new Error(`Config fetch HTTP ${cfgRes.status}`);
      const firebaseConfig = await cfgRes.json();

      const [appSdk, authSdk, fsSdk] = await Promise.all([
        import(`${FIREBASE_CDN}/firebase-app.js`),
        import(`${FIREBASE_CDN}/firebase-auth.js`),
        import(`${FIREBASE_CDN}/firebase-firestore.js`)
      ]);

      firebaseMod = { appSdk, authSdk, fsSdk };
      app = appSdk.initializeApp(firebaseConfig);
      auth = authSdk.getAuth(app);
      db = fsSdk.getFirestore(app, firebaseConfig.firestoreDatabaseId);
      ready = true;

      authSdk.onAuthStateChanged(auth, (user) => {
        currentUser = user || null;
        if (typeof onAuthChange === 'function') onAuthChange(currentUser);
      });

      return true;
    } catch (err) {
      console.warn('Cloud sync running in offline/local fallback mode:', err?.message || err);
      ready = false;
      if (typeof onAuthChange === 'function') onAuthChange(null);
      return false;
    }
  })();
  return initPromise;
}

/**
 * Deferred 1-tap Google Sign-In (signInWithPopup only).
 * Normalizes 127.0.0.1 -> localhost and surfaces clean fallback info for popups/webviews.
 */
export async function signInWithGoogle() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return { redirected: true };
  }

  await initFirebase();
  if (!ready || !firebaseMod || !auth) {
    return {
      ok: false,
      code: 'cloud-unavailable',
      message: 'Koneksi Cloud sedang offline. Perubahan kamu tetap aman tersimpan di HP ini.'
    };
  }

  try {
    const provider = new firebaseMod.authSdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await firebaseMod.authSdk.signInWithPopup(auth, provider);
    currentUser = result.user;
    return { ok: true, user: result.user };
  } catch (err) {
    const code = err?.code || 'auth/unknown';
    const needsStandalone =
      window.self !== window.top ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    return {
      ok: false,
      code,
      needsStandalone,
      standaloneUrl: standaloneUrl.toString(),
      message:
        code === 'auth/popup-closed-by-user'
          ? 'Login Google dibatalkan. Klik lagi kapan saja kalau mau sinkron ke Cloud.'
          : 'Popup login terblokir atau halaman dibuka di preview internal. Buka di browser utama (Chrome/Safari) lalu coba lagi.'
    };
  }
}

export async function signOutGoogle() {
  if (!ready || !firebaseMod || !auth) return;
  await firebaseMod.authSdk.signOut(auth);
  currentUser = null;
}

/**
 * Syncs the current user's funny stats (Mark Lee dodge attempts, quiz score, letter opened)
 */
export async function syncGiftSession(localStats) {
  if (!ready || !db || !currentUser) return false;
  const { doc, getDoc, setDoc, serverTimestamp } = firebaseMod.fsSdk;
  const uid = currentUser.uid;
  const path = `gift_sessions/${uid}`;
  const ref = doc(db, 'gift_sessions', uid);
  try {
    const existing = await getDoc(ref);
    const prev = existing.exists() ? existing.data() : null;
    const payload = {
      uid,
      displayName: (currentUser.displayName || 'Rossie').slice(0, 80),
      markLeeAttempts: Math.min(999, Math.max(prev?.markLeeAttempts || 0, Number(localStats.markLeeAttempts) || 0)),
      quizScore: Math.min(5, Math.max(prev?.quizScore || 0, Number(localStats.quizScore) || 0)),
      quizCompleted: Boolean(prev?.quizCompleted || localStats.quizCompleted),
      letterOpened: Boolean(prev?.letterOpened || localStats.letterOpened),
      letterOpenedAt: String(prev?.letterOpenedAt || localStats.letterOpenedAt || '').slice(0, 40),
      createdAt: prev?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    await setDoc(ref, payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, existingErrorOp(err), path);
  }
}

function existingErrorOp() {
  return OperationType.WRITE;
}

/**
 * Seeds or migrates local Bucket List items into Firestore for the signed-in user.
 */
export async function migrateBucketItemsToCloud(localItems) {
  if (!ready || !db || !currentUser) return;
  const { collection, query, where, getDocs, doc, setDoc, serverTimestamp } = firebaseMod.fsSdk;
  const uid = currentUser.uid;
  const colRef = collection(db, 'bucket_items');
  try {
    const snap = await getDocs(query(colRef, where('ownerId', '==', uid)));
    const existingKeys = new Set();
    snap.forEach((d) => {
      const k = d.data()?.itemKey;
      if (k) existingKeys.add(k);
    });

    const source = Array.isArray(localItems) && localItems.length > 0 ? localItems : DEFAULT_BUCKET;
    for (let i = 0; i < source.length; i++) {
      const it = source[i];
      const key = String(it.itemKey || `b${i + 1}`).slice(0, 64);
      if (existingKeys.has(key)) continue;
      const docId = `${uid}_${key}`;
      await setDoc(doc(db, 'bucket_items', docId), {
        ownerId: uid,
        itemKey: key,
        title: String(it.title || '').slice(0, 100),
        desc: String(it.desc || '').slice(0, 240),
        status: String(it.status || 'Harapan baru').slice(0, 40),
        done: Boolean(it.done),
        isCustom: Boolean(it.isCustom),
        sortOrder: Math.min(1000, Math.max(0, Number(it.sortOrder ?? i + 1))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'bucket_items');
  }
}

/**
 * Real-time listener for current user's bucket items.
 */
export function subscribeUserBucket(onItems, onErr) {
  if (!ready || !db || !currentUser) return () => {};
  const { collection, query, where, onSnapshot } = firebaseMod.fsSdk;
  const q = query(collection(db, 'bucket_items'), where('ownerId', '==', currentUser.uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = [];
      snap.forEach((d) => items.push({ docId: d.id, ...d.data() }));
      items.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
      onItems(items);
    },
    (err) => {
      if (typeof onErr === 'function') onErr(err);
      else handleFirestoreError(err, OperationType.LIST, 'bucket_items');
    }
  );
}

export async function toggleCloudBucketItem(item, nextDone) {
  if (!ready || !db || !currentUser || !item.docId) return;
  const { doc, updateDoc, serverTimestamp } = firebaseMod.fsSdk;
  const path = `bucket_items/${item.docId}`;
  try {
    await updateDoc(doc(db, 'bucket_items', item.docId), {
      done: Boolean(nextDone),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function addCloudBucketItem({ title, desc, sortOrder }) {
  if (!ready || !db || !currentUser) return null;
  const { doc, setDoc, serverTimestamp } = firebaseMod.fsSdk;
  const key = `c_${Date.now()}`;
  const docId = `${currentUser.uid}_${key}`;
  const path = `bucket_items/${docId}`;
  try {
    await setDoc(doc(db, 'bucket_items', docId), {
      ownerId: currentUser.uid,
      itemKey: key,
      title: String(title).slice(0, 100),
      desc: String(desc || '').slice(0, 240),
      status: 'Harapan baru',
      done: false,
      isCustom: true,
      sortOrder: Math.min(1000, Math.max(1, Number(sortOrder) || 10)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteCloudBucketItem(docId) {
  if (!ready || !db || !currentUser || !docId) return;
  const { doc, deleteDoc } = firebaseMod.fsSdk;
  const path = `bucket_items/${docId}`;
  try {
    await deleteDoc(doc(db, 'bucket_items', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Send an immutable New Year letter reply.
 */
export async function sendCloudLetterReply({ message, mood }) {
  if (!ready || !db || !currentUser) return null;
  const { collection, addDoc, serverTimestamp } = firebaseMod.fsSdk;
  const allowedMoods = ['terharu', 'senyum', 'kangen', 'semangat'];
  const safeMood = allowedMoods.includes(mood) ? mood : 'senyum';
  const payload = {
    authorId: currentUser.uid,
    authorName: (currentUser.displayName || 'Rossie').slice(0, 80),
    message: String(message || '').trim().slice(0, 2000),
    mood: safeMood,
    createdAt: serverTimestamp()
  };
  try {
    const ref = await addDoc(collection(db, 'letter_replies'), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'letter_replies');
  }
}

/**
 * Subscribe to the signed-in user's own sent letter replies.
 */
export function subscribeUserReplies(onReplies, onErr) {
  if (!ready || !db || !currentUser) return () => {};
  const { collection, query, where, onSnapshot } = firebaseMod.fsSdk;
  const q = query(collection(db, 'letter_replies'), where('authorId', '==', currentUser.uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      onReplies(list);
    },
    (err) => {
      if (typeof onErr === 'function') onErr(err);
      else handleFirestoreError(err, OperationType.LIST, 'letter_replies');
    }
  );
}

/**
 * Owner Recap real-time subscriptions (?view=rekap, admin febrianto142004@gmail.com only).
 */
export function subscribeAdminRecap({ onSessions, onBucket, onReplies, onErr }) {
  if (!ready || !db || !isAdminUser()) return () => {};
  const { collection, onSnapshot } = firebaseMod.fsSdk;

  const u1 = onSnapshot(
    collection(db, 'gift_sessions'),
    (snap) => {
      const arr = [];
      snap.forEach((d) => arr.push({ id: d.id, ...d.data() }));
      onSessions(arr);
    },
    (err) => onErr?.(err, 'gift_sessions')
  );

  const u2 = onSnapshot(
    collection(db, 'bucket_items'),
    (snap) => {
      const arr = [];
      snap.forEach((d) => arr.push({ id: d.id, ...d.data() }));
      arr.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
      onBucket(arr);
    },
    (err) => onErr?.(err, 'bucket_items')
  );

  const u3 = onSnapshot(
    collection(db, 'letter_replies'),
    (snap) => {
      const arr = [];
      snap.forEach((d) => arr.push({ id: d.id, ...d.data() }));
      arr.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      onReplies(arr);
    },
    (err) => onErr?.(err, 'letter_replies')
  );

  return () => {
    u1();
    u2();
    u3();
  };
}
