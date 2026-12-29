'use strict';
/* ============ MOTORE DI SINCRONIZZAZIONE CLOUD (FIREBASE SPARK: AUTH + FIRESTORE) ============ */
import { COLLECTIONS, ensureMeta, mergeCollection, mergeSettings, dedupeActiveSubjectNames } from './merge.js';

const FB_VER = '13.5.1';
const FB_BASE = `https://www.gstatic.com/firebasejs/${FB_VER}`;

function mapAuthError(err) {
  const code = err && err.code ? err.code : '';
  const map = {
    'auth/invalid-email': 'Indirizzo email non valido.',
    'auth/user-disabled': 'Questo account è stato disabilitato.',
    'auth/user-not-found': 'Account non trovato. Controlla email o registrati.',
    'auth/wrong-password': 'Password errata.',
    'auth/invalid-credential': 'Email o password non corretti.',
    'auth/email-already-in-use': 'Esiste già un account con questa email.',
    'auth/weak-password': 'La password deve avere almeno 6 caratteri.',
    'auth/popup-closed-by-user': 'Accesso con Google annullato.',
    'auth/popup-blocked': 'Il browser ha bloccato la finestra di accesso Google. Consenti i popup o usa email/password.',
    'auth/network-request-failed': 'Nessuna connessione a Internet. Riprova quando sei online.',
    'auth/too-many-requests': 'Troppi tentativi ravvicinati. Attendi qualche minuto e riprova.',
    'auth/operation-not-allowed': 'Metodo di accesso non abilitato nel progetto Firebase (attivalo nella console).'
  };
  return map[code] || (err && err.message ? err.message : 'Errore di autenticazione.');
}

function mapSyncError(err) {
  const code = err && err.code ? err.code : '';
  if (code === 'permission-denied') return 'Permessi Firestore negati. Verifica di aver pubblicato firestore.rules.';
  if (code === 'unavailable' || code === 'deadline-exceeded') return 'Servizio cloud momentaneamente non raggiungibile. Le modifiche restano salvate sul dispositivo.';
  if (code === 'resource-exhausted') return 'Quota giornaliera gratuita raggiunta. Le modifiche restano salvate localmente e ripartiranno domani.';
  if (code === 'unauthenticated') return 'Sessione scaduta. Accedi di nuovo per sincronizzare.';
  return err && err.message ? err.message : 'Errore durante la sincronizzazione cloud.';
}

export class CloudSyncEngine {
  constructor(callbacks) {
    // callbacks: { getState, getMeta, onStateMerged, onMetaChanged, onStatusChange, onConflict, onSnapshotRequest }
    this.cb = callbacks;
    this.sdk = null;
    this.app = null;
    this.auth = null;
    this.db = null;
    this.user = null;
    this.config = null;
    this.unsubs = [];
    this.status = 'disabled'; // disabled | connecting | signed_out | syncing | synced | offline | error
    this.lastError = null;
    this.flushTimer = null;
    this.isFlushing = false;
    this.isPulling = false;
    this.remoteCache = { materie: [], voti: [], eventi: [], settings: null, settingsMeta: null };
    this.receivedCollections = new Set();
  }

  emitStatus(status, extra = {}) {
    this.status = status;
    if (status === 'error') this.lastError = extra.error || 'Errore sconosciuto';
    else if (status === 'synced') this.lastError = null;
    if (this.cb.onStatusChange) {
      this.cb.onStatusChange({
        status,
        user: this.user ? { uid: this.user.uid, email: this.user.email, displayName: this.user.displayName } : null,
        error: this.lastError,
        pending: (this.cb.getMeta().outbox || []).length,
        lastSyncedAt: this.cb.getMeta().lastSyncedAt || null,
        ...extra
      });
    }
  }

  async loadSDK() {
    if (this.sdk) return this.sdk;
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`${FB_BASE}/firebase-app.js`),
      import(`${FB_BASE}/firebase-auth.js`),
      import(`${FB_BASE}/firebase-firestore.js`)
    ]);
    this.sdk = { appMod, authMod, fsMod };
    return this.sdk;
  }

  async init(config) {
    this.stopListeners();
    this.config = config;
    if (!config) {
      this.user = null;
      this.emitStatus('disabled');
      return { ok: true, mode: 'local' };
    }
    if (!navigator.onLine) {
      this.emitStatus('offline');
    } else {
      this.emitStatus('connecting');
    }
    try {
      const { appMod, authMod, fsMod } = await this.loadSDK();
      const existing = appMod.getApps().find(a => a.name === 'registro-voti');
      if (existing) {
        await appMod.deleteApp(existing).catch(() => {});
      }
      this.app = appMod.initializeApp(config, 'registro-voti');
      this.auth = authMod.getAuth(this.app);
      // Persistenza locale esplicita (IndexedDB/localStorage)
      try {
        await authMod.setPersistence(this.auth, authMod.browserLocalPersistence);
      } catch (_) {}
      this.db = fsMod.getFirestore(this.app);

      return new Promise((resolve) => {
        let first = true;
        authMod.onAuthStateChanged(this.auth, async (user) => {
          this.user = user || null;
          if (!user) {
            this.stopListeners();
            this.emitStatus(navigator.onLine ? 'signed_out' : 'offline');
            if (first) { first = false; resolve({ ok: true, signedIn: false }); }
            return;
          }
          // Utente autenticato: avvia sync in tempo reale
          this.receivedCollections.clear();
          if (navigator.onLine) {
            this.emitStatus('syncing');
            this.startRealtimeListeners();
            await this.flushOutbox();
          } else {
            this.emitStatus('offline');
          }
          if (first) { first = false; resolve({ ok: true, signedIn: true, user }); }
        });
      });
    } catch (err) {
      const msg = !navigator.onLine
        ? 'Sei offline: il SDK cloud verrà caricato automaticamente appena torna la connessione.'
        : mapSyncError(err);
      this.emitStatus(navigator.onLine ? 'error' : 'offline', { error: msg });
      return { ok: false, error: msg };
    }
  }

  stopListeners() {
    while (this.unsubs.length) {
      const u = this.unsubs.pop();
      try { u(); } catch (_) {}
    }
  }

  destroy() {
    this.stopListeners();
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
  }

  async signInEmail(email, password) {
    if (!this.auth || !this.sdk) return { ok: false, error: 'Configura prima la sincronizzazione Firebase.' };
    try {
      const cred = await this.sdk.authMod.signInWithEmailAndPassword(this.auth, email.trim(), password);
      return { ok: true, user: cred.user };
    } catch (err) {
      return { ok: false, error: mapAuthError(err) };
    }
  }

  async signUpEmail(email, password) {
    if (!this.auth || !this.sdk) return { ok: false, error: 'Configura prima la sincronizzazione Firebase.' };
    try {
      const cred = await this.sdk.authMod.createUserWithEmailAndPassword(this.auth, email.trim(), password);
      return { ok: true, user: cred.user };
    } catch (err) {
      return { ok: false, error: mapAuthError(err) };
    }
  }

  async signInGoogle() {
    if (!this.auth || !this.sdk) return { ok: false, error: 'Configura prima la sincronizzazione Firebase.' };
    try {
      const provider = new this.sdk.authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await this.sdk.authMod.signInWithPopup(this.auth, provider);
      return { ok: true, user: cred.user };
    } catch (err) {
      return { ok: false, error: mapAuthError(err) };
    }
  }

  async resetPassword(email) {
    if (!this.auth || !this.sdk) return { ok: false, error: 'Configura prima la sincronizzazione Firebase.' };
    try {
      await this.sdk.authMod.sendPasswordResetEmail(this.auth, email.trim());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapAuthError(err) };
    }
  }

  async signOut() {
    this.stopListeners();
    if (!this.auth || !this.sdk) { this.user = null; this.emitStatus('disabled'); return { ok: true }; }
    try {
      await this.sdk.authMod.signOut(this.auth);
      this.user = null;
      this.emitStatus('signed_out');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapAuthError(err) };
    }
  }

  /** Accoda una modifica locale nell'outbox persistente */
  async queueMutation(collectionName, entityId, payload) {
    const meta = this.cb.getMeta();
    const outbox = [...(meta.outbox || [])];
    // Deduplica: se la stessa entità è già in coda, sostituisci con la versione più recente
    const idx = outbox.findIndex(op => op.col === collectionName && op.id === entityId);
    const op = {
      col: collectionName,
      id: entityId,
      data: payload ? JSON.parse(JSON.stringify(payload)) : null,
      queuedAt: Date.now()
    };
    if (idx >= 0) outbox[idx] = op;
    else outbox.push(op);

    await this.cb.onMetaChanged({ ...meta, outbox });

    if (!this.config) {
      this.emitStatus('disabled');
      return;
    }
    if (!this.user) {
      this.emitStatus(navigator.onLine ? 'signed_out' : 'offline');
      return;
    }
    if (!navigator.onLine) {
      this.emitStatus('offline');
      return;
    }

    this.emitStatus('syncing');
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => { this.flushOutbox(); }, 250);
  }

  /** Accoda tutto lo stato locale (es. primo login su un nuovo progetto o dopo import) */
  async queueFullUpload() {
    const state = this.cb.getState();
    const meta = this.cb.getMeta();
    const outbox = [];
    for (const col of COLLECTIONS) {
      for (const item of state[col] || []) {
        outbox.push({ col, id: item.id, data: JSON.parse(JSON.stringify(ensureMeta(item, meta.deviceId))), queuedAt: Date.now() });
      }
    }
    outbox.push({
      col: 'meta',
      id: 'settings',
      data: {
        impostazioni: JSON.parse(JSON.stringify(state.impostazioni)),
        updatedAt: (meta.settingsMeta && meta.settingsMeta.updatedAt) || Date.now(),
        rev: (meta.settingsMeta && meta.settingsMeta.rev) || 1,
        deviceId: meta.deviceId
      },
      queuedAt: Date.now()
    });
    await this.cb.onMetaChanged({ ...meta, outbox });
    if (this.user && navigator.onLine) {
      await this.flushOutbox();
    }
  }

  /** Invia tutte le modifiche pendenti a Firestore usando batch atomici */
  async flushOutbox() {
    if (this.isFlushing || !this.user || !this.db || !navigator.onLine) return { ok: false };
    const meta = this.cb.getMeta();
    const outbox = [...(meta.outbox || [])];
    if (!outbox.length) {
      this.emitStatus('synced');
      return { ok: true, sent: 0 };
    }

    this.isFlushing = true;
    this.emitStatus('syncing');
    const { fsMod } = this.sdk;
    const uid = this.user.uid;
    let remaining = [...outbox];
    let sent = 0;

    try {
      // Firestore batch limit is 500 ops; we chunk at 250 for safety
      while (remaining.length > 0) {
        const chunk = remaining.slice(0, 250);
        const batch = fsMod.writeBatch(this.db);
        for (const op of chunk) {
          const ref = fsMod.doc(this.db, 'users', uid, op.col, op.id);
          if (op.data) {
            batch.set(ref, op.data, { merge: false });
          } else {
            batch.delete(ref);
          }
        }
        await batch.commit();
        sent += chunk.length;
        remaining = remaining.slice(chunk.length);
        // Aggiorna outbox dopo ogni batch confermato dal server
        const curMeta = this.cb.getMeta();
        const sentKeys = new Set(chunk.map(o => `${o.col}:${o.id}:${o.queuedAt}`));
        const filteredOutbox = (curMeta.outbox || []).filter(o => !sentKeys.has(`${o.col}:${o.id}:${o.queuedAt}`));
        await this.cb.onMetaChanged({
          ...curMeta,
          outbox: filteredOutbox,
          lastSyncedAt: Date.now(),
          lastSyncedUid: uid
        });
      }
      this.emitStatus('synced');
      return { ok: true, sent };
    } catch (err) {
      const msg = mapSyncError(err);
      this.emitStatus(navigator.onLine ? 'error' : 'offline', { error: msg });
      return { ok: false, error: msg };
    } finally {
      this.isFlushing = false;
    }
  }

  /** Avvia listener in tempo reale Firestore -> locale */
  startRealtimeListeners() {
    this.stopListeners();
    if (!this.user || !this.db || !this.sdk) return;
    const { fsMod } = this.sdk;
    const uid = this.user.uid;

    for (const colName of COLLECTIONS) {
      const colRef = fsMod.collection(this.db, 'users', uid, colName);
      const unsub = fsMod.onSnapshot(
        colRef,
        (snapshot) => {
          const docs = [];
          snapshot.forEach(d => docs.push(d.data()));
          this.remoteCache[colName] = docs;
          this.receivedCollections.add(colName);
          this.applyRemoteMerge();
        },
        (err) => {
          const msg = mapSyncError(err);
          this.emitStatus(navigator.onLine ? 'error' : 'offline', { error: msg });
        }
      );
      this.unsubs.push(unsub);
    }

    const settingsRef = fsMod.doc(this.db, 'users', uid, 'meta', 'settings');
    const unsubSettings = fsMod.onSnapshot(
      settingsRef,
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          this.remoteCache.settings = d.impostazioni || null;
          this.remoteCache.settingsMeta = { updatedAt: d.updatedAt || 0, rev: d.rev || 1, deviceId: d.deviceId || 'remote' };
        }
        this.receivedCollections.add('settings');
        this.applyRemoteMerge();
      },
      (err) => {
        const msg = mapSyncError(err);
        this.emitStatus(navigator.onLine ? 'error' : 'offline', { error: msg });
      }
    );
    this.unsubs.push(unsubSettings);
  }

  /** Forza un controllo/sincronizzazione manuale */
  async forceSync() {
    if (!this.config) return { ok: false, error: 'Sincronizzazione cloud non configurata.' };
    if (!navigator.onLine) {
      this.emitStatus('offline');
      return { ok: false, error: 'Sei offline. Le modifiche verranno sincronizzate al ripristino della connessione.' };
    }
    if (!this.sdk) {
      return await this.init(this.config);
    }
    if (!this.user) {
      this.emitStatus('signed_out');
      return { ok: false, error: 'Accedi al tuo account per sincronizzare.' };
    }
    this.emitStatus('syncing');
    if (!this.unsubs.length) this.startRealtimeListeners();
    const res = await this.flushOutbox();
    await this.pullOnce();
    return res;
  }

  async pullOnce() {
    if (this.isPulling || !this.user || !this.db || !navigator.onLine) return;
    this.isPulling = true;
    const { fsMod } = this.sdk;
    const uid = this.user.uid;
    try {
      for (const colName of COLLECTIONS) {
        const snap = await fsMod.getDocs(fsMod.collection(this.db, 'users', uid, colName));
        const docs = [];
        snap.forEach(d => docs.push(d.data()));
        this.remoteCache[colName] = docs;
        this.receivedCollections.add(colName);
      }
      const sSnap = await fsMod.getDoc(fsMod.doc(this.db, 'users', uid, 'meta', 'settings'));
      if (sSnap.exists()) {
        const d = sSnap.data();
        this.remoteCache.settings = d.impostazioni || null;
        this.remoteCache.settingsMeta = { updatedAt: d.updatedAt || 0, rev: d.rev || 1, deviceId: d.deviceId || 'remote' };
      }
      this.receivedCollections.add('settings');
      await this.applyRemoteMerge();
    } catch (err) {
      this.emitStatus(navigator.onLine ? 'error' : 'offline', { error: mapSyncError(err) });
    } finally {
      this.isPulling = false;
    }
  }

  /** Esegue il merge deterministico e sicuro di tutte le collezioni remote ricevute */
  async applyRemoteMerge() {
    if (!this.user) return;
    // Aspetta la prima ricezione completa di tutte le collezioni per evitare riferimenti temporanei mancanti
    if (!COLLECTIONS.every(c => this.receivedCollections.has(c))) return;

    const localState = this.cb.getState();
    const meta = this.cb.getMeta();
    const pendingByCol = {};
    for (const col of COLLECTIONS) {
      pendingByCol[col] = new Set((meta.outbox || []).filter(o => o.col === col).map(o => o.id));
    }

    const nextState = { ...localState };
    const newConflicts = [];
    const newPushes = [];
    let anyLocalChange = false;

    for (const col of COLLECTIONS) {
      const res = mergeCollection(col, localState[col] || [], this.remoteCache[col] || [], {
        pendingIds: pendingByCol[col],
        deviceId: meta.deviceId,
        now: Date.now()
      });
      nextState[col] = col === 'materie' ? dedupeActiveSubjectNames(res.merged) : res.merged;
      if (res.changedLocal) anyLocalChange = true;
      res.conflicts.forEach(c => newConflicts.push(c));
      res.toPush.forEach(item => newPushes.push({ col, id: item.id, data: item, queuedAt: Date.now() }));
    }

    let nextSettingsMeta = meta.settingsMeta || { updatedAt: 0, rev: 1 };
    if (this.remoteCache.settings) {
      const sRes = mergeSettings(localState.impostazioni, meta.settingsMeta, this.remoteCache.settings, this.remoteCache.settingsMeta);
      if (sRes.changedLocal) {
        nextState.impostazioni = sRes.impostazioni;
        nextSettingsMeta = sRes.meta;
        anyLocalChange = true;
      }
    } else if (meta.settingsMeta && meta.settingsMeta.updatedAt > 0) {
      // Push local settings if remote doesn't have them yet
      newPushes.push({
        col: 'meta',
        id: 'settings',
        data: {
          impostazioni: localState.impostazioni,
          updatedAt: meta.settingsMeta.updatedAt,
          rev: meta.settingsMeta.rev || 1,
          deviceId: meta.deviceId
        },
        queuedAt: Date.now()
      });
    }

    // Deduplica conflitti già presenti
    const existingConfIds = new Set((meta.conflicts || []).map(c => c.id));
    const mergedConflicts = [...(meta.conflicts || [])];
    let addedConflict = false;
    for (const c of newConflicts) {
      if (!existingConfIds.has(c.id)) {
        mergedConflicts.push(c);
        existingConfIds.add(c.id);
        addedConflict = true;
      }
    }

    // Salva snapshot di sicurezza prima di applicare modifiche remote rilevanti
    if (anyLocalChange && this.cb.onSnapshotRequest) {
      await this.cb.onSnapshotRequest('pre-sync-merge');
    }

    // Aggiungi eventuali elementi presenti solo in locale alla coda di invio
    const curOutbox = [...(meta.outbox || [])];
    const outboxKeys = new Set(curOutbox.map(o => `${o.col}:${o.id}`));
    let pushedNew = false;
    for (const p of newPushes) {
      const k = `${p.col}:${p.id}`;
      if (!outboxKeys.has(k)) {
        curOutbox.push(p);
        outboxKeys.add(k);
        pushedNew = true;
      }
    }

    const updatedMeta = {
      ...meta,
      settingsMeta: nextSettingsMeta,
      conflicts: mergedConflicts,
      outbox: curOutbox,
      lastSyncedAt: Date.now(),
      lastSyncedUid: this.user.uid
    };

    if (anyLocalChange) {
      await this.cb.onStateMerged(nextState, updatedMeta);
    } else {
      await this.cb.onMetaChanged(updatedMeta);
    }

    if (addedConflict && this.cb.onConflict) {
      this.cb.onConflict(mergedConflicts);
    }

    if (pushedNew && navigator.onLine && !this.isFlushing) {
      setTimeout(() => this.flushOutbox(), 200);
    } else if (!this.isFlushing) {
      this.emitStatus(curOutbox.length ? 'syncing' : 'synced');
    }
  }
}
