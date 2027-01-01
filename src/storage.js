'use strict';
/* ============ PERSISTENZA AFFIDABILE: INDEXEDDB + FALLBACK LOCALSTORAGE + SNAPSHOT ============ */
import { KEY, normalizzaImpostazioni, statoVuoto, validaDati } from './calc.js';
import { createDeviceId, ensureMeta } from './merge.js';

const DB_NAME = 'registroVotiDB';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_SNAP = 'snapshots';
const LS_FALLBACK_KEY = 'registroVoti.pwa.state';
const LS_META_KEY = 'registroVoti.pwa.meta';
const LS_QUARANTINE_KEY = 'registroVoti.quarantine';
const MAX_SNAPSHOTS = 12;

let dbPromise = null;
let backendMode = 'unknown'; // 'indexeddb' | 'localstorage' | 'memory'

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB non disponibile'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
      if (!db.objectStoreNames.contains(STORE_SNAP)) {
        const st = db.createObjectStore(STORE_SNAP, { keyPath: 'id' });
        st.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Errore apertura IndexedDB'));
    req.onblocked = () => reject(new Error('Database bloccato da un\'altra scheda'));
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key, val) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put(val, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Errore scrittura IndexedDB'));
    tx.onabort = () => reject(tx.error || new Error('Transazione IndexedDB annullata'));
  });
}

async function idbGetAllSnapshots() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAP, 'readonly');
    const req = tx.objectStore(STORE_SNAP).getAll();
    req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.createdAt - a.createdAt));
    req.onerror = () => reject(req.error);
  });
}

async function idbPutSnapshot(snap) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAP, 'readwrite');
    tx.objectStore(STORE_SNAP).put(snap);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
  const all = await idbGetAllSnapshots();
  if (all.length > MAX_SNAPSHOTS) {
    const toRemove = all.slice(MAX_SNAPSHOTS);
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_SNAP, 'readwrite');
      const st = tx.objectStore(STORE_SNAP);
      toRemove.forEach(item => st.delete(item.id));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  }
}

export function getBackendMode() {
  return backendMode;
}

function hydrateState(obj, deviceId) {
  const now = Date.now();
  const s = {
    version: 3,
    impostazioni: normalizzaImpostazioni(obj.impostazioni || statoVuoto().impostazioni),
    materie: (obj.materie || []).map(m => ensureMeta(m, deviceId, now)),
    voti: (obj.voti || []).map(v => ensureMeta(v, deviceId, now)),
    eventi: (obj.eventi || []).map(e => ensureMeta(e, deviceId, now)),
    assenze: (obj.assenze || []).map(a => ensureMeta(a, deviceId, now))
  };
  return s;
}

/**
 * Carica lo stato iniziale con protezione contro corruzione e migrazione automatica
 * dal vecchio file HTML (`localStorage['registroVoti.v3']`).
 */
export async function loadInitialData() {
  let meta = {
    deviceId: null,
    lastSavedAt: null,
    lastSyncedAt: null,
    lastSyncedUid: null,
    settingsMeta: { updatedAt: 0, rev: 1 },
    outbox: [],
    conflicts: [],
    migratedFromLegacy: false
  };
  let quarantined = null;

  // 1. Prova IndexedDB
  try {
    const storedMeta = await idbGet('meta');
    if (storedMeta && typeof storedMeta === 'object') meta = { ...meta, ...storedMeta };
    if (!meta.deviceId) meta.deviceId = createDeviceId();

    const storedState = await idbGet('state');
    if (storedState) {
      const err = validaDati(storedState);
      if (!err) {
        backendMode = 'indexeddb';
        return {
          state: hydrateState(storedState, meta.deviceId),
          meta,
          backend: 'indexeddb',
          migrated: false,
          quarantined: null
        };
      }
      // Dati corrotti: NON sovrascrivere! Metti in quarantena.
      quarantined = { raw: JSON.stringify(storedState), reason: err, at: Date.now() };
      await idbPut('quarantine', quarantined).catch(() => {});
    }
    backendMode = 'indexeddb';
  } catch (_) {
    // Fallback a localStorage
    backendMode = 'localstorage';
  }

  // 2. Fallback meta/state da localStorage PWA
  try {
    const lm = localStorage.getItem(LS_META_KEY);
    if (lm) meta = { ...meta, ...JSON.parse(lm) };
    if (!meta.deviceId) meta.deviceId = createDeviceId();

    const lsState = localStorage.getItem(LS_FALLBACK_KEY);
    if (lsState) {
      const parsed = JSON.parse(lsState);
      const err = validaDati(parsed);
      if (!err) {
        return {
          state: hydrateState(parsed, meta.deviceId),
          meta,
          backend: backendMode,
          migrated: false,
          quarantined
        };
      }
      quarantined = { raw: lsState, reason: err, at: Date.now() };
      try { localStorage.setItem(LS_QUARANTINE_KEY, JSON.stringify(quarantined)); } catch (_) {}
    }
  } catch (_) {
    if (backendMode !== 'indexeddb') backendMode = 'memory';
  }

  // 3. Migrazione automatica dal vecchio Registro Voti HTML (`registroVoti.v3`)
  if (!meta.deviceId) meta.deviceId = createDeviceId();
  try {
    const legacyRaw = localStorage.getItem(KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      const err = validaDati(legacy);
      if (!err) {
        const migrated = hydrateState(legacy, meta.deviceId);
        meta.migratedFromLegacy = true;
        // Conserva anche lo snapshot originale della migrazione (NON cancella la vecchia chiave!)
        await saveSnapshot(migrated, 'migrazione-originale').catch(() => {});
        await saveAll(migrated, meta);
        return { state: migrated, meta, backend: backendMode, migrated: true, quarantined };
      }
      quarantined = { raw: legacyRaw, reason: err, at: Date.now() };
      try { localStorage.setItem(LS_QUARANTINE_KEY, JSON.stringify(quarantined)); } catch (_) {}
    }
  } catch (_) {}

  // 4. Primo avvio pulito
  const fresh = statoVuoto();
  await saveMeta(meta);
  return { state: fresh, meta, backend: backendMode, migrated: false, quarantined };
}

export async function saveAll(state, meta) {
  const now = Date.now();
  const nextMeta = { ...meta, lastSavedAt: now };

  // Tentativo 1: IndexedDB
  if (backendMode !== 'memory') {
    try {
      await idbPut('state', state);
      await idbPut('meta', nextMeta);
      backendMode = 'indexeddb';
      // Copia di sicurezza leggera anche su localStorage se ci sta (<4MB)
      try {
        const json = JSON.stringify(state);
        if (json.length < 3_800_000) {
          localStorage.setItem(LS_FALLBACK_KEY, json);
          localStorage.setItem(LS_META_KEY, JSON.stringify({
            deviceId: nextMeta.deviceId,
            lastSavedAt: nextMeta.lastSavedAt,
            lastSyncedAt: nextMeta.lastSyncedAt,
            lastSyncedUid: nextMeta.lastSyncedUid,
            settingsMeta: nextMeta.settingsMeta
          }));
        }
      } catch (_) {}
      return { ok: true, backend: 'indexeddb', savedAt: now, meta: nextMeta };
    } catch (e) {
      // Fallback a localStorage
      try {
        localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(state));
        localStorage.setItem(LS_META_KEY, JSON.stringify(nextMeta));
        backendMode = 'localstorage';
        return { ok: true, backend: 'localstorage', savedAt: now, meta: nextMeta };
      } catch (e2) {
        backendMode = 'memory';
        return { ok: false, backend: 'memory', error: e2.message || e.message || 'Archivio locale non disponibile', meta };
      }
    }
  }

  // Se era in modalità memoria, riprova sempre a salvare in caso lo spazio si sia liberato!
  try {
    await idbPut('state', state);
    await idbPut('meta', nextMeta);
    backendMode = 'indexeddb';
    return { ok: true, backend: 'indexeddb', savedAt: now, meta: nextMeta };
  } catch (_) {
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(state));
      localStorage.setItem(LS_META_KEY, JSON.stringify(nextMeta));
      backendMode = 'localstorage';
      return { ok: true, backend: 'localstorage', savedAt: now, meta: nextMeta };
    } catch (e2) {
      return { ok: false, backend: 'memory', error: e2.message || 'Spazio esaurito o archiviazione bloccata', meta };
    }
  }
}

export async function saveMeta(meta) {
  try {
    await idbPut('meta', meta);
    return true;
  } catch (_) {
    try { localStorage.setItem(LS_META_KEY, JSON.stringify(meta)); return true; } catch (__) { return false; }
  }
}

export async function saveSnapshot(state, reason = 'auto') {
  const snap = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    reason,
    counts: {
      materie: state.materie.filter(m => !m.deletedAt).length,
      voti: state.voti.filter(v => !v.deletedAt).length,
      eventi: state.eventi.filter(e => !e.deletedAt).length
    },
    data: JSON.parse(JSON.stringify(state))
  };
  try {
    await idbPutSnapshot(snap);
    return { ok: true, snapshot: snap };
  } catch (_) {
    return { ok: false };
  }
}

export async function listSnapshots() {
  try {
    return await idbGetAllSnapshots();
  } catch (_) {
    return [];
  }
}

export async function getQuarantine() {
  try {
    const q = await idbGet('quarantine');
    if (q) return q;
  } catch (_) {}
  try {
    const raw = localStorage.getItem(LS_QUARANTINE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export async function clearQuarantine() {
  try { await idbPut('quarantine', null); } catch (_) {}
  try { localStorage.removeItem(LS_QUARANTINE_KEY); } catch (_) {}
}
