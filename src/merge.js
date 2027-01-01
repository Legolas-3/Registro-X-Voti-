'use strict';
/* ============ MOTORE DI MERGE E RISOLUZIONE CONFLITTI MULTI-DISPOSITIVO ============ */
import { norm } from './calc.js';

export const COLLECTIONS = ['materie', 'voti', 'eventi', 'assenze'];

const FIELDS = {
  materie: ['id', 'nome', 'colore', 'obiettivo'],
  voti: ['id', 'materiaId', 'valore', 'peso', 'tipo', 'descrizione', 'data', 'periodo', 'periodoManuale'],
  eventi: ['id', 'tipo', 'titolo', 'data', 'materiaId', 'votoId'],
  assenze: ['id', 'tipo', 'data', 'ore', 'minuti', 'oraEntrata', 'oraUscita', 'oraFineGiorno', 'oreGiorno', 'motivazione']
};

export function createDeviceId() {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent.includes('Android') ? 'and' : 'win') : 'dev';
  return `${ua}-${ts}-${rand}`;
}

export function ensureMeta(entity, deviceId, now = Date.now()) {
  if (!entity) return entity;
  return {
    ...entity,
    updatedAt: Number.isInteger(entity.updatedAt) ? entity.updatedAt : now,
    rev: Number.isInteger(entity.rev) && entity.rev >= 1 ? entity.rev : 1,
    deviceId: typeof entity.deviceId === 'string' && entity.deviceId ? entity.deviceId : deviceId,
    deletedAt: Number.isInteger(entity.deletedAt) ? entity.deletedAt : null
  };
}

export function touchEntity(entity, deviceId, now = Date.now()) {
  const prevTs = Number.isInteger(entity.updatedAt) ? entity.updatedAt : 0;
  const prevRev = Number.isInteger(entity.rev) ? entity.rev : 0;
  return {
    ...entity,
    updatedAt: Math.max(now, prevTs + 1),
    rev: prevRev + 1,
    deviceId,
    deletedAt: entity.deletedAt ?? null
  };
}

export function markDeleted(entity, deviceId, now = Date.now()) {
  const prevTs = Number.isInteger(entity.updatedAt) ? entity.updatedAt : 0;
  const prevRev = Number.isInteger(entity.rev) ? entity.rev : 0;
  return {
    ...entity,
    updatedAt: Math.max(now, prevTs + 1),
    rev: prevRev + 1,
    deviceId,
    deletedAt: now
  };
}

export function restoreDeleted(entity, deviceId, now = Date.now()) {
  const prevTs = Number.isInteger(entity.updatedAt) ? entity.updatedAt : 0;
  const prevRev = Number.isInteger(entity.rev) ? entity.rev : 0;
  return {
    ...entity,
    updatedAt: Math.max(now, prevTs + 1),
    rev: prevRev + 1,
    deviceId,
    deletedAt: null
  };
}

/** Confronta solo i campi semantici + stato cancellazione (ignora timestamp/deviceId) */
export function semanticEqual(type, a, b) {
  if (!a || !b) return false;
  if (Boolean(a.deletedAt) !== Boolean(b.deletedAt)) return false;
  const fields = FIELDS[type] || [];
  for (const f of fields) {
    if ((a[f] ?? null) !== (b[f] ?? null)) return false;
  }
  return true;
}

/** Decide il vincitore deterministico tra due versioni di una stessa entità */
export function pickWinner(a, b) {
  const ua = a.updatedAt || 0, ub = b.updatedAt || 0;
  if (ua !== ub) return ua > ub ? a : b;
  const ra = a.rev || 1, rb = b.rev || 1;
  if (ra !== rb) return ra > rb ? a : b;
  const da = a.deviceId || '', db = b.deviceId || '';
  return da >= db ? a : b;
}

/**
 * Unisce una collezione locale con una remota a livello di singola entità.
 * - Nessuna sovrascrittura silenziosa: se due dispositivi diversi hanno modificato
 *   lo stesso record con contenuti differenti in modo concorrente (o edit vs delete),
 *   il record perdente viene salvato in `conflicts` così l'utente può sempre recuperarlo.
 */
export function mergeCollection(type, localList = [], remoteList = [], opts = {}) {
  const { pendingIds = new Set(), deviceId = 'local', now = Date.now(), conflictWindowMs = 24 * 60 * 60 * 1000 } = opts;
  const localMap = new Map(localList.map(x => [x.id, ensureMeta(x, deviceId, now)]));
  const remoteMap = new Map(remoteList.map(x => [x.id, ensureMeta(x, 'remote', now)]));
  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);
  const merged = [];
  const conflicts = [];
  const toPush = [];
  let changedLocal = false;

  for (const id of allIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (l && !r) {
      merged.push(l);
      toPush.push(l);
      continue;
    }
    if (!l && r) {
      merged.push(r);
      changedLocal = true;
      continue;
    }

    // Entrambi esistono
    if (semanticEqual(type, l, r)) {
      const winner = pickWinner(l, r);
      merged.push(winner);
      if (winner === r && (r.updatedAt > l.updatedAt || r.rev > l.rev)) changedLocal = true;
      continue;
    }

    // Contenuti diversi: controllo se è un conflitto reale multi-dispositivo
    const isDeleteVsEdit = Boolean(l.deletedAt) !== Boolean(r.deletedAt);
    const isPendingLocal = pendingIds.has(id);
    const diffDevice = (l.deviceId || '') !== (r.deviceId || '');
    const closeInTime = Math.abs((l.updatedAt || 0) - (r.updatedAt || 0)) <= conflictWindowMs;
    const isConflict = isPendingLocal || (isDeleteVsEdit && diffDevice) || (diffDevice && closeInTime && l.rev >= 1 && r.rev >= 1);

    const winner = pickWinner(l, r);
    const loser = winner === l ? r : l;

    merged.push(winner);
    if (winner === r) {
      changedLocal = true;
    } else {
      toPush.push(l);
    }

    if (isConflict) {
      conflicts.push({
        id: `${type}:${id}:${Math.min(l.updatedAt, r.updatedAt)}:${Math.max(l.updatedAt, r.updatedAt)}`,
        type,
        entityId: id,
        detectedAt: now,
        kind: isDeleteVsEdit ? 'delete-vs-edit' : 'edit-vs-edit',
        winnerSource: winner === l ? 'local' : 'remote',
        local: l,
        remote: r
      });
    }
  }

  return { merged, conflicts, toPush, changedLocal };
}

/**
 * Unisce impostazioni locali e remote usando updatedAt / rev.
 */
export function mergeSettings(localImp, localMeta, remoteImp, remoteMeta) {
  const lt = (localMeta && localMeta.updatedAt) || 0;
  const rt = (remoteMeta && remoteMeta.updatedAt) || 0;
  if (!remoteImp) return { impostazioni: localImp, meta: localMeta || { updatedAt: lt, rev: 1 }, changedLocal: false };
  if (!localImp) return { impostazioni: remoteImp, meta: remoteMeta || { updatedAt: rt, rev: 1 }, changedLocal: true };
  if (rt > lt) return { impostazioni: { ...localImp, ...remoteImp }, meta: remoteMeta, changedLocal: true };
  return { impostazioni: localImp, meta: localMeta || { updatedAt: lt, rev: 1 }, changedLocal: false };
}

/**
 * Risolve collisioni di nome tra materie attive dopo un merge (evita duplicati visivi).
 * Non cancella MAI i voti: se due materie diverse hanno lo stesso nome, rinomina la più recente con " (2)".
 */
export function dedupeActiveSubjectNames(materie) {
  const seen = new Map();
  const sorted = [...materie].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0) || (a.id < b.id ? -1 : 1));
  const out = [];
  for (const m of sorted) {
    if (m.deletedAt) { out.push(m); continue; }
    const key = norm(m.nome);
    if (!seen.has(key)) {
      seen.set(key, 1);
      out.push(m);
    } else {
      const count = seen.get(key) + 1;
      seen.set(key, count);
      const suffix = ` (${count})`;
      const base = m.nome.slice(0, Math.max(1, 40 - suffix.length));
      out.push({ ...m, nome: base + suffix });
    }
  }
  return out;
}

/**
 * Unisce un JSON importato nei dati esistenti senza perdere nulla.
 * Rileva duplicati esatti (stesso contenuto voto nella stessa data/materia) per evitare doppioni.
 */
export function mergeImportedData(current, incoming, deviceId, now = Date.now()) {
  const res = {
    version: 3,
    impostazioni: current.impostazioni,
    materie: current.materie.map(m => ensureMeta(m, deviceId, now)),
    voti: current.voti.map(v => ensureMeta(v, deviceId, now)),
    eventi: current.eventi.map(e => ensureMeta(e, deviceId, now))
  };

  // Mappa nomi materie esistenti -> id (per evitare materie doppie importate da file diversi)
  const matNameToId = new Map();
  const matIdMap = new Map();
  res.materie.filter(m => !m.deletedAt).forEach(m => matNameToId.set(norm(m.nome), m.id));
  const existingMatIds = new Set(res.materie.map(m => m.id));

  let addedMaterie = 0, addedVoti = 0, skippedVoti = 0, addedEventi = 0, skippedEventi = 0;

  for (const im of incoming.materie || []) {
    if (im.deletedAt) continue;
    if (existingMatIds.has(im.id)) {
      matIdMap.set(im.id, im.id);
      continue;
    }
    const existingByName = matNameToId.get(norm(im.nome));
    if (existingByName) {
      matIdMap.set(im.id, existingByName);
      continue;
    }
    const nm = touchEntity(ensureMeta(im, deviceId, now), deviceId, now);
    nm.deletedAt = null;
    res.materie.push(nm);
    existingMatIds.add(nm.id);
    matNameToId.set(norm(nm.nome), nm.id);
    matIdMap.set(im.id, nm.id);
    addedMaterie++;
  }

  const voteKey = v => `${v.materiaId}|${v.data}|${v.valore}|${v.peso}|${v.tipo}|${norm(v.descrizione)}`;
  const existingVoteIds = new Set(res.voti.map(v => v.id));
  const existingVoteKeys = new Set(res.voti.filter(v => !v.deletedAt).map(voteKey));
  const voteIdMap = new Map();

  for (const iv of incoming.voti || []) {
    if (iv.deletedAt) continue;
    const mappedMat = matIdMap.get(iv.materiaId) || iv.materiaId;
    if (!existingMatIds.has(mappedMat)) { skippedVoti++; continue; }
    const candidate = { ...iv, materiaId: mappedMat };
    if (existingVoteIds.has(iv.id) || existingVoteKeys.has(voteKey(candidate))) {
      voteIdMap.set(iv.id, iv.id);
      skippedVoti++;
      continue;
    }
    const nv = touchEntity(ensureMeta(candidate, deviceId, now), deviceId, now);
    nv.deletedAt = null;
    res.voti.push(nv);
    existingVoteIds.add(nv.id);
    existingVoteKeys.add(voteKey(nv));
    voteIdMap.set(iv.id, nv.id);
    addedVoti++;
  }

  const evKey = e => `${e.tipo}|${e.data}|${norm(e.titolo)}|${e.materiaId || ''}`;
  const existingEvIds = new Set(res.eventi.map(e => e.id));
  const existingEvKeys = new Set(res.eventi.filter(e => !e.deletedAt).map(evKey));

  for (const ie of incoming.eventi || []) {
    if (ie.deletedAt) continue;
    const mappedMat = ie.materiaId ? (matIdMap.get(ie.materiaId) || null) : null;
    const mappedVoto = ie.votoId ? (voteIdMap.get(ie.votoId) || null) : null;
    const candidate = { ...ie, materiaId: mappedMat, votoId: mappedVoto };
    if (existingEvIds.has(ie.id) || existingEvKeys.has(evKey(candidate))) {
      skippedEventi++;
      continue;
    }
    const ne = touchEntity(ensureMeta(candidate, deviceId, now), deviceId, now);
    ne.deletedAt = null;
    res.eventi.push(ne);
    existingEvIds.add(ne.id);
    existingEvKeys.add(evKey(ne));
    addedEventi++;
  }

  return {
    merged: res,
    summary: { addedMaterie, addedVoti, skippedVoti, addedEventi, skippedEventi }
  };
}
