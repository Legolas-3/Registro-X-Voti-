'use strict';
import {
  MESI, PALETTE, PERIODI, PRESETS, LAYOUTS, DENSITA, STATI, TIPI, LIV,
  annoScolasticoDi, aggiungiGiorni, applicaLayout, arr2, calcolaRiepilogoAgenda, calcolaWrapped, cmpData,
  configurazioniSbloccate, cssPreset, dataMDvalida, dataTreMesiPrima, dataValida,
  etichettaVoto, filtra, fmtMinOre, fmtOreDec, impacchetta, impattoVoti, interpolaBolla, limitaCursore,
  mediaGenerale, mediaGiorno, mediaRaw, medieMateria, mesiScolastici,
  normalizzaImpostazioni, notazione, obiettivoInverso, parseOrarioMin, parseVoto, periodoDaData,
  preparaExport, raggioBolla, ricostruisciAData, serieMensili, simula, sommaPesata,
  stato, statoEvento, statistiche, statoVuoto, testiWrapped, toRgba, trend,
  validaDati, vistaAttiva, widgetsCompleti, widgetVisibili, norm
} from './calc.js';
import {
  COLLECTIONS, markDeleted, mergeImportedData, restoreDeleted, touchEntity
} from './merge.js';
import {
  clearFirebaseConfig, loadFirebaseConfig, parseFirebaseConfigInput, saveFirebaseConfig
} from './config.js';
import {
  clearQuarantine, getBackendMode, getQuarantine, listSnapshots, loadInitialData,
  saveAll, saveMeta, saveSnapshot
} from './storage.js';
import { CloudSyncEngine } from './sync.js';

/* ============ STATO APPLICAZIONE ============ */
let rawState = statoVuoto(); // include anche record soft-deleted (cestino / tombstone sync)
let S = vistaAttiva(rawState); // vista filtrata attiva per calcoli e UI
let meta = {
  deviceId: 'init',
  lastSavedAt: null,
  lastSyncedAt: null,
  lastSyncedUid: null,
  settingsMeta: { updatedAt: 0, rev: 1 },
  outbox: [],
  conflicts: []
};
let backendMode = 'indexeddb';
let memOnly = false;
let saveBusy = false;
let lastSaveError = null;
let syncState = { status: 'disabled', user: null, error: null, pending: 0, lastSyncedAt: null };
let quarantinedData = null;
let localBackupCandidate = null;
let dirtySinceBackup = false;
let deferredInstallPrompt = null;
const isLocalHost = () => location.hostname === 'localhost' || location.hostname === '127.0.0.1';
let installDismissed = false;
let settingsTab = 'aspetto'; // 'aspetto' | 'cloud' | 'backup' | 'regole'
let ricarica = null;
let vista = 'home';

const U = {
  ho: 'nome',
  anno: 'all',
  vo: { per: '', tipo: '', q: '', selMat: null },
  an: { mat: 'gen', perGraf: 'anno', selPt: null, tipo: '', fascia: '', da: '', a: '', scope: 'gen', per: 'anno', T: '', n: '1', w: '1' },
  rp: { medie: true, voti: false, graf: true },
  cal: 2026,
  calPer: 'anno',
  mt: { rif: '', conf: 'oggi', altra: '' },
  edit: false,
  gr: new Set()
};

const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const I = () => S.impostazioni;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = x => x === null || x === undefined || !isFinite(x) ? '—' : (Math.round(x * 100) / 100).toFixed(2).replace('.', ',');
const fv = x => String(x).replace('.', ',');
const fmtData = d => (d && /^\d{4}-\d\d-\d\d$/.test(d)) ? d.split('-').reverse().join('/') : '—';
const fmtOra = ts => {
  if (!ts) return '';
  const d = new Date(ts);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const fmtDataOra = ts => {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const p2 = n => String(n).padStart(2, '0');
const oggi = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const st = m => stato(m, I().sogliaSufficiente, I().sogliaRecupero);
const matById = id => S.materie.find(x => x.id === id);
const lista = () => S.materie.map(m => {
  const v = S.voti.filter(x => x.materiaId === m.id && (U.anno === 'all' || String(annoScolasticoDi(x.data)) === String(U.anno)));
  return { m, v, me: medieMateria(v) };
});
const perNome = (a, b) => a.m.nome.localeCompare(b.m.nome, 'it');
const generali = L => ['anno', 'tri', 'pen'].map(l => mediaGenerale(L.map(x => x.v), l, I().criterioGenerale));
const opt = (l, sel) => l.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${t}</option>`).join('');
const pulisci = s => String(s || '').trim().replace(/\s+/g, ' ');

U.cal = annoScolasticoDi(oggi());
U.mt.rif = dataTreMesiPrima(oggi());

function syncView() {
  S = vistaAttiva(rawState);
}

/* ============ ICONE SVG ============ */
const IC = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  voti: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  agenda: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2M9 12h6M9 16h4',
  sim: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 100 4 2 2 0 100-4M9 15a2 2 0 100 4 2 2 0 100-4',
  ana: 'M5 20V12M12 20V5M19 20v-9',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  tema: 'M12 3a9 9 0 100 18zM12 3a9 9 0 010 18',
  menu: 'M4 6h16M4 12h16M4 18h16',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19.4 13a7.6 7.6 0 000-2l2-1.6-2-3.4-2.4 1a7.7 7.7 0 00-1.7-1L15 3.5h-4l-.4 2.5a7.7 7.7 0 00-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 000 2l-2 1.6 2 3.4 2.4-1a7.7 7.7 0 001.7 1l.4 2.5h4l.4-2.5a7.7 7.7 0 001.7-1l2.4 1 2-3.4z',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  x: 'M6 6l12 12M18 6L6 18',
  cloud: 'M18 10h-1.26A8 8 0 109 20h9a5 5 0 000-10z',
  restore: 'M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8M3 3v5h5',
  download: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3'
};
const ico = (d, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[d]}"/></svg>`;
const ib = (a, id, d, l) => `<button class="ib" data-a="${a}" data-id="${esc(id)}" aria-label="${esc(l)}" title="${esc(l)}">${ico(d, 20)}</button>`;

/* ============ TOAST CON UNDO ============ */
let tt = null;
let undoHandler = null;
function avviso(msg, opts = {}) {
  // Retrocompatibilità: avviso(msg, 1) -> errore
  const err = opts === 1 || opts === true || opts.error;
  const undoLabel = opts && opts.onUndo ? (opts.undoLabel || 'Annulla') : null;
  undoHandler = opts && opts.onUndo ? opts.onUndo : null;
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undoLabel ? `<button class="btn sm pri" data-a="undo">${esc(undoLabel)}</button>` : ''}`;
  t.className = 'show' + (err ? ' ba' : opts && opts.ok ? ' ok' : '');
  clearTimeout(tt);
  tt = setTimeout(() => { t.className = ''; undoHandler = null; }, undoLabel ? 7000 : (err ? 6500 : 4200));
}

/* ============ MOTORE DI SINCRONIZZAZIONE CLOUD ============ */
const sync = new CloudSyncEngine({
  getState: () => rawState,
  getMeta: () => meta,
  onStateMerged: async (nextState, nextMeta) => {
    rawState = nextState;
    meta = nextMeta;
    syncView();
    ricalcola(false);
    await persistOnly();
    applicaTema();
    render();
  },
  onMetaChanged: async (nextMeta) => {
    meta = nextMeta;
    await saveMeta(meta);
    updateStatusPill();
  },
  onStatusChange: (info) => {
    syncState = info;
    updateStatusPill();
  },
  onConflict: (conflicts) => {
    avviso(`Rilevato ${conflicts.length} conflitto tra dispositivi. Nessun dato perso: controlla in alto per scegliere la versione.`, { ok: false });
    render();
  },
  onSnapshotRequest: async (reason) => {
    await saveSnapshot(rawState, reason);
  }
});

/* ============ PERSISTENZA LOCALE (NON MENTE MAI) ============ */
function updateStatusPill() {
  const btn = $('#statusBtn');
  if (!btn) return;
  const txt = btn.querySelector('.stext');
  const pending = (meta.outbox || []).length;
  btn.classList.remove('ok', 'wa', 'ba', 'nv', 'pulse');

  if (memOnly) {
    btn.classList.add('ba');
    txt.innerHTML = 'Solo in memoria';
    btn.title = lastSaveError ? `Attenzione: ${lastSaveError}` : 'Salvataggio non disponibile: esporta un backup!';
    return;
  }
  if (saveBusy) {
    btn.classList.add('wa', 'pulse');
    txt.innerHTML = 'Salvo...';
    return;
  }
  if (syncState.status === 'syncing') {
    btn.classList.add('wa', 'pulse');
    txt.innerHTML = pending ? `Sync (${pending})...` : 'Sincronizzo...';
    btn.title = 'Sincronizzazione cloud in corso';
    return;
  }
  if (syncState.status === 'error') {
    btn.classList.add('ba');
    txt.innerHTML = `Errore sync`;
    btn.title = syncState.error || 'Errore di sincronizzazione: tocca per dettagli';
    return;
  }
  if (syncState.status === 'offline') {
    btn.classList.add('wa');
    txt.innerHTML = pending ? `Offline · ${pending}` : 'Offline';
    btn.title = pending ? `Salvato in locale. ${pending} modifiche pronte per la sincronizzazione.` : 'Modalità offline attiva: i dati sono salvati sul dispositivo.';
    return;
  }
  if (syncState.status === 'synced') {
    btn.classList.add('ok');
    const ora = fmtOra(meta.lastSyncedAt || meta.lastSavedAt);
    txt.innerHTML = `Sync${ora ? ` <span class="stext-long">· ${ora}</span>` : ''}`;
    btn.title = `Sincronizzato con il cloud alle ${ora || '—'}`;
    return;
  }
  if (syncState.status === 'signed_out') {
    btn.classList.add('wa');
    txt.innerHTML = pending ? `Locale · ${pending}` : 'Accedi sync';
    btn.title = 'Salvato sul dispositivo. Accedi per sincronizzare tra PC e Android.';
    return;
  }
  // Modalità locale pura (cloud non configurato)
  btn.classList.add('ok');
  const ora = fmtOra(meta.lastSavedAt);
  txt.innerHTML = `Salvato${ora ? ` <span class="stext-long">· ${ora}</span>` : ''}`;
  btn.title = `Salvato in locale (${backendMode}) alle ${ora || '—'}. Tocca per attivare il cloud o fare backup.`;
}

async function persistOnly() {
  saveBusy = true;
  updateStatusPill();
  const res = await saveAll(rawState, meta);
  saveBusy = false;
  if (res.ok) {
    memOnly = false;
    lastSaveError = null;
    backendMode = res.backend;
    meta = res.meta;
  } else {
    memOnly = true;
    lastSaveError = res.error;
    avviso(`Attenzione: salvataggio non riuscito (${res.error}). Esporta subito un backup JSON!`, 1);
  }
  updateStatusPill();
  return res;
}

async function salva({ queueSettings = false, queueItems = [] } = {}) {
  syncView();
  if (queueSettings) {
    const prevTs = (meta.settingsMeta && meta.settingsMeta.updatedAt) || 0;
    const prevRev = (meta.settingsMeta && meta.settingsMeta.rev) || 0;
    const nextMeta = {
      updatedAt: Math.max(Date.now(), prevTs + 1),
      rev: prevRev + 1,
      deviceId: meta.deviceId
    };
    meta = { ...meta, settingsMeta: nextMeta };
  }
  const res = await persistOnly();

  if (queueSettings) {
    await sync.queueMutation('meta', 'settings', {
      impostazioni: rawState.impostazioni,
      updatedAt: meta.settingsMeta.updatedAt,
      rev: meta.settingsMeta.rev,
      deviceId: meta.deviceId
    });
  }
  for (const item of queueItems) {
    await sync.queueMutation(item.col, item.id, item.data);
  }
  return res;
}

function ricalcola(markDirty = true) {
  const dirty = [];
  for (const v of rawState.voti) {
    if (!v.periodoManuale) {
      const np = periodoDaData(v.data, I().inizioPentamestre);
      if (v.periodo !== np) {
        if (markDirty) {
          const updated = touchEntity({ ...v, periodo: np }, meta.deviceId);
          Object.assign(v, updated);
          dirty.push({ col: 'voti', id: v.id, data: v });
        } else {
          v.periodo = np;
        }
      }
    }
  }
  syncView();
  return dirty;
}

async function agg(syncOpts = {}) {
  dirtySinceBackup = true;
  await salva(syncOpts);
  render();
}

/* ============ UTILITÀ UI ============ */
const mb = (et, m, big, sv) => {
  const s = st(m);
  return `<div class="m ${s}${big ? ' big' : ''}"><small>${et}</small><b>${fmt(m)}</b><span>${STATI[s]}</span>${sv !== undefined && sv !== null ? `<em class="simv">Simulata ${fmt(sv)}</em>` : ''}</div>`;
};
const RR = 44, CC = 2 * Math.PI * RR;
const anello = m => `<svg class="ring ${st(m)}" viewBox="0 0 100 100" role="img" aria-label="Media generale annuale ${fmt(m)} su 10"><defs><linearGradient id="gR"><stop offset="0" style="stop-color:var(--c)"/><stop offset="1" style="stop-color:color-mix(in srgb,var(--c),var(--ac2) var(--gm))"/></linearGradient></defs><g class="rg"><circle class="tr" cx="50" cy="50" r="${RR}"/><circle class="fg" cx="50" cy="50" r="${RR}" transform="rotate(-90 50 50)" stroke-dasharray="${CC}" stroke-dashoffset="${CC * (1 - (m === null ? 0 : Math.min(m, 10) / 10))}"/></g><text class="rt" x="50" y="57" text-anchor="middle">${fmt(m)}</text></svg>`;

function spark(v, col) {
  const o = [...v].filter(x => x.tipo !== 'giustifica').sort(cmpData);
  if (o.length < 2) return '';
  const W = 240, H = 56, pad = 8;
  const x = i => pad + i * (W - pad * 2) / (o.length - 1);
  const y = n => H - pad - n / 10 * (H - pad * 2);
  const pts = o.map((e, i) => [x(i), y(e.valore)]);
  // Curva morbida Bezier cubica
  let d = `M ${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    d += ` C ${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  const area = `${d} L ${pts[pts.length - 1][0].toFixed(1)},${H} L ${pts[0][0].toFixed(1)},${H} Z`;
  const gid = 'sg' + Math.random().toString(36).slice(2, 7);
  const last = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="Andamento dei voti nel tempo"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${col}" stop-opacity="0.32"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></linearGradient></defs><line class="ln6" x1="0" x2="${W}" y1="${y(6).toFixed(1)}" y2="${y(6).toFixed(1)}"/><path d="${area}" fill="url(#${gid})"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linecap="round"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="4" fill="${col}" stroke="var(--s2)" stroke-width="1.5"/></svg>`;
}

function trendPill(v) {
  const tr = trend(v);
  if (tr === '↑') return `<span class="trend-pill ok">↗ In crescita</span>`;
  if (tr === '↓') return `<span class="trend-pill ba">↘ In calo</span>`;
  if (tr === '→') return `<span class="trend-pill nv">→ Stabile</span>`;
  return `<span class="trend-pill nv">${v.length === 0 ? 'Nessun voto' : v.length === 1 ? '1 voto' : `${v.length} voti`}</span>`;
}

const votoBadge = v => v.tipo === 'giustifica' ? `<b class="vv giust" title="Giustifica (non fa media)">G</b>` : `<b class="vv">${fv(v.valore)}</b>`;
const riga = v => `<div class="li ${v.tipo === 'giustifica' ? 'nv' : st(v.valore)}">${votoBadge(v)}<div class="d"><span>${esc(v.descrizione) || (v.tipo === 'giustifica' ? '<em>Giustifica</em>' : '<em>Senza descrizione</em>')}</span><small>${fmtData(v.data)}${v.tipo !== 'giustifica' && v.peso !== 1 ? ` · peso ${fv(v.peso)}` : ''} · ${v.tipo === 'giustifica' ? 'giustifica (non fa media)' : v.tipo}</small></div>${ib('edv', v.id, 'edit', 'Modifica voto')}${ib('delv', v.id, 'trash', 'Elimina voto')}</div>`;
const sezione = (p, v) => `<div class="per"><h4><span>${p}</span><span>${v.length}</span></h4>${v.length ? [...v].sort(cmpData).reverse().map(riga).join('') : '<p class="mu" style="margin:4px 0 0;font-size:13px">Nessun voto</p>'}</div>`;
const VUOTO = `<div class="empty gl"><h2>Qui compariranno le tue materie</h2><p>Inizia aggiungendo una materia con il pulsante + qui sotto, oppure importa un backup JSON esistente.</p><div class="empty-actions"><button class="btn pri" data-a="nm">Aggiungi materia</button><button class="btn" data-a="impf">Importa JSON</button><button class="btn" data-a="openCloud">Attiva sincronizzazione</button></div></div>`;

function topBanners() {
  let html = '';
  if (memOnly) {
    html += `<div class="alert-bar ba"><div class="msg"><b>Attenzione: salvataggio locale bloccato</b><small>I dati risiedono solo in memoria finché non liberi spazio o disattivi la navigazione privata.</small></div><div class="actions"><button class="btn sm pri" data-a="esp">Esporta subito</button></div></div>`;
  }
  if (quarantinedData) {
    html += `<div class="alert-bar wa"><div class="msg"><b>Dati precedenti messi in sicurezza</b><small>Un archivio danneggiato è stato messo in quarantena senza sovrascriverlo (${esc(quarantinedData.reason)}).</small></div><div class="actions"><button class="btn sm" data-a="dlQuarantine">Scarica copia</button><button class="btn sm" data-a="clearQuarantine">Chiudi avviso</button></div></div>`;
  }
  if (localBackupCandidate) {
    const nm = localBackupCandidate.materie.length, nv = localBackupCandidate.voti.length, ne = localBackupCandidate.eventi.length;
    html += `<div class="alert-bar ok"><div class="msg"><b>Trovato il tuo backup JSON locale (${nm} materie, ${nv} voti, ${ne} eventi)</b><small>Clicca per caricare i tuoi veri dati (eventuali dati di prova verranno prima salvati negli snapshot).</small></div><div class="actions"><button class="btn sm pri" data-a="applyLocalBackup">Carica il mio backup</button><button class="btn sm" data-a="dismissLocalBackup">Ignora</button></div></div>`;
  }
  if (dirtySinceBackup && (S.materie.length || S.voti.length || (S.assenze || []).length)) {
    html += `<div class="alert-bar ok"><div class="msg"><b>Hai nuove modifiche non ancora esportate su file JSON</b><small>Prima di chiudere l'app puoi scaricare una copia aggiornata (non sovrascrive i vecchi backup).</small></div><div class="actions"><button class="btn sm pri" data-a="esp">Salva JSON aggiornato</button><button class="btn sm" data-a="dismissDirty">Dopo</button></div></div>`;
  }
  if (meta.conflicts && meta.conflicts.length) {
    const n = meta.conflicts.length;
    html += `<div class="alert-bar wa"><div class="msg"><b>${n} ${n === 1 ? 'conflitto' : 'conflitti'} di sincronizzazione</b><small>Due dispositivi hanno modificato lo stesso dato. Entrambe le versioni sono conservate.</small></div><div class="actions"><button class="btn sm pri" data-a="openConflicts">Risolvi</button></div></div>`;
  }
  if (deferredInstallPrompt && !installDismissed && !isStandalone()) {
    html += `<div class="alert-bar ok"><div class="msg"><b>Installa Registro Voti sul dispositivo</b><small>Aggiungila come vera applicazione sul desktop o sul telefono per aprirla subito e usarla offline.</small></div><div class="actions"><button class="btn sm pri" data-a="installApp">Installa</button><button class="btn sm" data-a="dismissInstall">Non ora</button></div></div>`;
  }
  const OG = oggi(), d48 = aggiungiGiorni(OG, 2);
  const proxVer = S.eventi.filter(e => e.tipo === 'verifica' && !e.votoId && e.data >= OG && e.data <= d48).sort(cmpData);
  if (proxVer.length) {
    const first = proxVer[0], m = first.materiaId && matById(first.materiaId);
    html += `<div class="alert-bar wa"><div class="msg"><b>Promemoria: ${proxVer.length === 1 ? 'verifica imminente' : `${proxVer.length} verifiche entro 48 ore`}</b><small>${esc(first.titolo)}${m ? ` (${esc(m.nome)})` : ''} · ${first.data === OG ? 'Oggi' : fmtData(first.data)}</small></div><div class="actions"><button class="btn sm" data-a="giorno" data-id="${first.data}">Apri</button></div></div>`;
  }
  return html;
}

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

/* ============ VISTE ============ */
function vVoti() {
  const o = U.vo, L = lista().sort(perNome);
  if (!L.length) return VUOTO;
  const smRes = simAttiva() ? simulaAttiva() : null;

  // Vista dettaglio split: tutti i voti della materia selezionata a sinistra + riepilogo/azioni a destra
  if (o.selMat) {
    const item = L.find(x => x.m.id === o.selMat);
    if (!item) { o.selMat = null; }
    else {
      const { m, v, me } = item;
      const gCount = v.filter(x => x.tipo === 'giustifica').length;
      const isMot = /motor|sport|ginnast/i.test(m.nome);
      const s = st(me.anno);
      return bannerSim() + `<div class="tb" style="margin-bottom:12px">
        <button class="btn" data-a="votiBack">← Tutte le materie</button>
        <button class="btn pri" data-a="addvMat" data-id="${m.id}">+ Aggiungi voto</button>
        <button class="btn" style="color:#60a5fa;border-color:rgba(59,130,246,.45)" data-a="addGiust" data-id="${m.id}">+ Giustifica (G)</button>
      </div>
      <div class="voti-split">
        <section class="card gl" style="--a:${m.colore}">
          <header>
            <div style="display:flex;align-items:center"><span class="sub-ico" aria-hidden="true">${subjectIcon(m.nome)}</span><h2 style="font-size:20px">${esc(m.nome)}</h2></div>
            <span class="anno-pill ${s}">Anno ${fmt(me.anno)}</span>
          </header>
          ${PERIODI.map(p => sezione(p, v.filter(x => x.periodo === p))).join('')}
        </section>
        <aside class="card gl voti-side" style="--a:${m.colore}">
          <h3>Riepilogo ${esc(m.nome)}</h3>
          <div class="avgs">${mb('Anno', me.anno, 1)}<div class="two">${mb('Trimestre', me.tri)}${mb('Pentamestre', me.pen)}</div></div>
          <div class="bar ${s}" role="progressbar" aria-label="Media Anno" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${me.anno === null ? 0 : arr2(me.anno)}"><i style="--p:${me.anno === null ? 0 : Math.min(me.anno / 10, 1)}"></i></div>
          <div class="meta"><span class="badge ${s}">${STATI[s]}</span>${trendPill(v)}${gCount || isMot ? `<span class="giust-pill">${gCount} G</span>` : ''}</div>
          ${spark(v, m.colore)}
          <div class="rw" style="justify-content:flex-start;margin-top:16px">
            <button class="btn sm" data-a="simQuick" data-id="${m.id}">Se prendo...</button>
            <button class="btn sm" data-a="det" data-id="${m.id}">Modifica materia</button>
          </div>
        </aside>
      </div>`;
    }
  }

  const q = norm(o.q || '');
  const blocchi = L.map(x => {
    const matMatch = !q || norm(x.m.nome).includes(q);
    const vv = x.v.filter(v => (!o.tipo || v.tipo === o.tipo) && (!o.per || v.periodo === o.per) && (matMatch || norm(v.descrizione).includes(q) || (v.tipo === 'giustifica' ? 'g giustifica'.includes(q) : fv(v.valore).includes(q))));
    if (!vv.length) return '';
    const simTxt = smRes && smRes.materie[x.m.id] && smRes.materie[x.m.id].dopo.anno !== null
      ? `<em class="simv">Simulata ${fmt(smRes.materie[x.m.id].dopo.anno)}</em>` : '';
    return `<section class="card gl" style="--a:${x.m.colore}"><header><button class="lk" data-a="votiOpenMat" data-id="${x.m.id}"><span class="sub-ico" aria-hidden="true">${subjectIcon(x.m.nome)}</span><span>${esc(x.m.nome)}</span></button><span class="anno-pill ${st(x.me.anno)}">Anno ${fmt(x.me.anno)}</span>${simTxt}</header>${(o.per ? [o.per] : PERIODI).map(p => sezione(p, vv.filter(v => v.periodo === p))).join('')}</section>`;
  }).join('');
  return bannerSim() + `<div class="filt"><label>Cerca<input type="search" data-u="vo.q" data-f="r" placeholder="Materia, descrizione, voto..." value="${esc(o.q || '')}"></label><label>Periodo<select data-u="vo.per" data-f="r">${opt([['', 'Anno (tutti)'], ['Trimestre', 'Trimestre'], ['Pentamestre', 'Pentamestre']], o.per)}</select></label><label>Tipo di prova<select data-u="vo.tipo" data-f="r">${opt(TIPI, o.tipo)}</select></label></div>` + (blocchi ? `<div class="grid">${blocchi}</div>` : '<p class="note gl">Nessun voto con questi filtri.</p>');
}

const inFascia = (x, f) => !f || (f === 'a' ? x <= 4 : f === 'b' ? x > 4 && x < 6 : f === 'c' ? x >= 6 && x < 8 : x >= 8);

function vAnalisi() {
  const a = U.an, L = lista().sort(perNome);
  if (!L.length) return VUOTO;
  return `<section class="pan gl">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
    <div><h3>Andamento dell'anno scolastico</h3><p class="mu" style="margin:2px 0 0">Analizza la tua evoluzione scegliendo materia e periodo.</p></div>
  </div>
  <div class="filt">
    <label>Materia<select data-u="an.mat" data-f="anaChart">${opt([['gen', 'Tutte le materie (Media generale)'], ...L.map(x => [x.m.id, esc(x.m.nome)])], a.mat)}</select></label>
    <label>Periodo<select data-u="an.perGraf" data-f="anaChart">${opt([['anno', 'Tutto l\'anno'], ['Trimestre', 'Solo Trimestre'], ['Pentamestre', 'Solo Pentamestre']], a.perGraf)}</select></label>
  </div>
  <div id="anaChartBox"></div>
</section>
<section class="pan gl"><h3>Generatore di obiettivi</h3><p class="mu">Calcola che voto ti serve nelle prossime verifiche per raggiungere la media desiderata.</p><div class="filt">
<label>Dove<select data-u="an.scope" data-f="goal">${opt([['gen', 'Media generale (tutti i voti)'], ...L.map(x => [x.m.id, esc(x.m.nome)])], a.scope)}</select></label>
<label>Periodo<select data-u="an.per" data-f="goal">${opt([['anno', 'Anno'], ['tri', 'Trimestre'], ['pen', 'Pentamestre']], a.per)}</select></label>
<label>Media da raggiungere<input data-u="an.T" data-f="goal" inputmode="decimal" placeholder="es. 7,5" value="${esc(a.T)}"></label>
<label>Verifiche future<input type="number" min="1" max="50" data-u="an.n" data-f="goal" value="${esc(a.n)}"></label>
<label>Peso di ciascuna<select data-u="an.w" data-f="goal">${opt(Array.from({ length: 10 }, (_, k) => [(k + 1) / 2, fv((k + 1) / 2)]), a.w)}</select></label></div><div id="gr" aria-live="polite"></div></section>
<section class="pan gl"><h3>Macchina del tempo</h3><p class="mu">Ricostruisce le medie usando solo i voti fino a una data e mostra i voti più influenti.</p><div class="filt">
<label>Data di riferimento<input type="date" max="${oggi()}" data-u="mt.rif" data-f="tempo" value="${U.mt.rif}"></label>
<label>Confronta con<select data-u="mt.conf" data-f="r">${opt([['oggi', 'Oggi'], ['altra', 'Un\'altra data']], U.mt.conf)}</select></label>
${U.mt.conf === 'altra' ? `<label>Data di confronto<input type="date" max="${oggi()}" data-u="mt.altra" data-f="tempo" value="${U.mt.altra}"></label>` : ''}</div><div id="mt" aria-live="polite"></div></section>
<section class="pan gl"><h3>Heatmap prestazioni</h3><div class="filt"><label>Tipo di prova<select data-u="an.tipo" data-f="heat">${opt(TIPI, a.tipo)}</select></label>
<label>Fascia di voto<select data-u="an.fascia" data-f="heat">${opt([['', 'Tutte'], ['a', '≤ 4'], ['b', '4–6'], ['c', '6–8'], ['d', '≥ 8']], a.fascia)}</select></label>
<label>Dal<input type="date" data-u="an.da" data-f="heat" value="${a.da}"></label><label>Al<input type="date" data-u="an.a" data-f="heat" value="${a.a}"></label></div><div id="hm"></div></section>
<section class="pan gl"><h3>Report PDF e riepilogo</h3><p class="mu">Scegli cosa includere nel documento stampabile A4.</p>
<label class="chk"><input type="checkbox" data-u="rp.medie" ${U.rp.medie ? 'checked' : ''}>Tabella delle medie</label><label class="chk"><input type="checkbox" data-u="rp.graf" ${U.rp.graf ? 'checked' : ''}>Grafico della Media Anno</label><label class="chk"><input type="checkbox" data-u="rp.voti" ${U.rp.voti ? 'checked' : ''}>Elenco dei voti</label>
<div class="rw"><button class="btn" data-a="wrap">School Wrapped</button><button class="btn pri" data-a="rep">Crea report</button></div></section>`;
}

let anaPointsCache = [];
function renderAnaPopup() {
  const popEl = $('#anaPointPopup');
  if (!popEl) return;
  const idx = U.an.selPt;
  const pt = idx !== null && idx !== undefined ? anaPointsCache[idx] : null;
  if (!pt) { popEl.innerHTML = ''; return; }
  const m = matById(pt.materiaId);
  popEl.innerHTML = `<div class="ana-popup">
    ${votoBadge(pt.raw)}
    <div class="d">
      <span><b>${esc(m ? m.nome : 'Materia')}</b>${pt.descrizione ? ' · ' + esc(pt.descrizione) : ''}</span>
      <small>${fmtData(pt.data)} · ${pt.tipo} · media progressiva <b>${fmt(pt.media)}</b></small>
    </div>
    <button type="button" class="ib" data-a="anaPtClose" aria-label="Chiudi dettaglio punto">${ico('x', 18)}</button>
  </div>`;
}

function anaChart() {
  const box = $('#anaChartBox'); if (!box) return;
  const a = U.an, per = a.perGraf === 'anno' ? null : a.perGraf;
  const isGen = a.mat === 'gen';
  const mat = isGen ? null : matById(a.mat);
  const votiSrc = (isGen ? S.voti : S.voti.filter(v => v.materiaId === a.mat))
    .filter(v => v.tipo !== 'giustifica' && (!per || v.periodo === per))
    .sort(cmpData);

  if (!votiSrc.length) {
    anaPointsCache = [];
    U.an.selPt = null;
    box.innerHTML = '<p class="mu" style="margin-top:12px">Nessun voto disponibile per questa selezione.</p>';
    return;
  }

  let accW = 0, accVW = 0;
  const points = votiSrc.map(v => {
    accW += v.peso;
    accVW += v.valore * v.peso;
    const m = matById(v.materiaId);
    return {
      raw: v,
      materiaId: v.materiaId,
      colore: m ? m.colore : '#f2b35a',
      data: v.data,
      tipo: v.tipo,
      descrizione: v.descrizione,
      voto: v.valore,
      media: accVW / accW
    };
  });
  anaPointsCache = points;
  if (U.an.selPt !== null && U.an.selPt >= points.length) U.an.selPt = null;

  const vals = points.flatMap(p => [p.voto, p.media]);
  const minVal = Math.max(0, Math.floor(Math.min(5, ...vals, ...(mat && mat.obiettivo ? [mat.obiettivo] : []))) - 0.5);
  const maxVal = 10;
  const W = 680, H = 260, l = 34, r = 18, t = 18, b = 32;
  const x = i => points.length === 1 ? (W + l - r) / 2 : l + i * (W - l - r) / (points.length - 1);
  const y = v => t + (maxVal - v) / (maxVal - minVal) * (H - t - b);
  const col = mat ? mat.colore : 'var(--ac)';

  let pathD = `M ${x(0).toFixed(1)},${y(points[0].voto).toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const x0 = x(i - 1), y0 = y(points[i - 1].voto), x1 = x(i), y1 = y(points[i].voto), cx = (x0 + x1) / 2;
    pathD += ` C ${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  const areaD = points.length > 1
    ? `${pathD} L ${x(points.length - 1).toFixed(1)},${(H - b).toFixed(1)} L ${x(0).toFixed(1)},${(H - b).toFixed(1)} Z`
    : '';

  let grid = '';
  for (let k = Math.ceil(minVal); k <= 10; k++) {
    grid += `<line class="gl2" x1="${l}" x2="${W - r}" y1="${y(k).toFixed(1)}" y2="${y(k).toFixed(1)}"/><text x="${l - 6}" y="${(y(k) + 4).toFixed(1)}" text-anchor="end">${k}</text>`;
  }

  const objLine = mat && mat.obiettivo !== null
    ? `<line x1="${l}" x2="${W - r}" y1="${y(mat.obiettivo).toFixed(1)}" y2="${y(mat.obiettivo).toFixed(1)}" stroke="var(--ac2)" stroke-dasharray="6 4" stroke-width="1.8"/><text x="${W - r}" y="${(y(mat.obiettivo) - 5).toFixed(1)}" text-anchor="end" style="fill:var(--ac2);font-weight:700">Obiettivo ${fv(mat.obiettivo)}</text>`
    : '';

  const s = statistiche(votiSrc);
  const mediaAtt = mediaRaw(votiSrc);
  const svg = `<svg class="ana-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafico andamento annuale">
    <defs><linearGradient id="anaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${col}" stop-opacity="0.30"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    ${grid}
    <line x1="${l}" x2="${W - r}" y1="${y(6).toFixed(1)}" y2="${y(6).toFixed(1)}" stroke="var(--ok)" stroke-dasharray="5 4" stroke-width="1.5"/>
    ${objLine}
    ${areaD ? `<path d="${areaD}" fill="url(#anaGrad)"/>` : ''}
    ${points.length > 1 ? `<path d="${pathD}" fill="none" stroke="${col}" stroke-width="2.8" stroke-linecap="round"/>` : ''}
    ${points.map((p, i) => {
      const sel = U.an.selPt === i;
      const cx = x(i).toFixed(1), cy = y(p.voto).toFixed(1);
      return `<g class="ana-dot" data-a="anaPt" data-id="${i}" role="button" tabindex="0" aria-label="Voto ${fv(p.voto)}">
        <circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/>
        ${sel ? `<circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="${p.colore}" stroke-width="2.5"/>` : ''}
        <circle cx="${cx}" cy="${cy}" r="${sel ? 6.5 : 5.5}" fill="${p.colore}" stroke="var(--s2)" stroke-width="2"/>
      </g>`;
    }).join('')}
    <text x="${l}" y="${H - 8}">${fmtData(points[0].data)}</text>
    ${points.length > 1 ? `<text x="${W - r}" y="${H - 8}" text-anchor="end">${fmtData(points[points.length - 1].data)}</text>` : ''}
  </svg>`;

  box.innerHTML = `<div class="sum" style="margin:12px 0 8px">
    <div><b class="${st(mediaAtt)}" style="color:var(--c)">${fmt(mediaAtt)}</b><span>Media periodo</span></div>
    <div><b>${s.n}</b><span>Prove svolte</span></div>
    <div><b class="ok" style="color:var(--c)">${fv(s.max.valore)}</b><span>Voto più alto</span></div>
    <div><b class="ba" style="color:var(--c)">${fv(s.min.valore)}</b><span>Voto più basso</span></div>
  </div>
  <div id="anaPointPopup"></div>
  ${svg}
  <p class="mu" style="margin:6px 0 0">Ogni puntino colorato è un voto e l'onda li collega esattamente punto per punto. <b>Clicca su un puntino</b> per vedere i dettagli qui sopra.</p>`;
  renderAnaPopup();
}

function heat() {
  const hmEl = $('#hm'); if (!hmEl) return;
  const a = U.an, vf = S.voti.filter(v => (!a.tipo || v.tipo === a.tipo) && inFascia(v.valore, a.fascia) && (!a.da || v.data >= a.da) && (!a.a || v.data <= a.a));
  const L = S.materie.map(m => ({ m, v: vf.filter(x => x.materiaId === m.id) })).sort(perNome), c = m => `<td class="${st(m)}">${fmt(m)}</td>`;
  const G = ['anno', 'tri', 'pen'].map(l => mediaGenerale(L.map(x => x.v), l, I().criterioGenerale));
  hmEl.innerHTML = `<div class="scr"><table class="hm"><tr><th></th><th>Anno</th><th>Trim.</th><th>Pent.</th></tr><tr class="gen"><th>Generale</th>${G.map(c).join('')}</tr>${L.map(x => { const me = medieMateria(x.v); return `<tr><th scope="row">${esc(x.m.nome)}</th>${c(me.anno)}${c(me.tri)}${c(me.pen)}</tr>`; }).join('')}</table></div><p class="mu">${vf.length} voti considerati</p>`;
}

function goal() {
  const el = $('#gr'); if (!el) return;
  const a = U.an, T = parseFloat(String(a.T).replace(',', '.')), n = parseInt(a.n, 10), w = parseFloat(a.w);
  const msg = (t, c = 'nv') => { el.innerHTML = `<div class="res ${c}">${t}</div>`; };
  if (!String(a.T).trim()) return msg('Inserisci la media che vuoi raggiungere.');
  if (!(T >= 0 && T <= 10)) return msg('La media da raggiungere deve essere tra 0 e 10.', 'ba');
  if (!(n >= 1 && n <= 50)) return msg('Le verifiche future devono essere tra 1 e 50.', 'ba');
  const vs = filtra(a.scope === 'gen' ? S.voti : S.voti.filter(v => v.materiaId === a.scope), LIV[a.per]);
  const { somma, W } = sommaPesata(vs), r = obiettivoInverso(somma, W, n, w, T);
  const att = `Media attuale: ${fmt(mediaRaw(vs))}. `;
  if (r.esito === 'impossibile') msg(att + '<b>Obiettivo non raggiungibile con questi pesi</b>', 'ba');
  else if (r.esito === 'raggiunto') msg(att + '<b>Obiettivo già raggiunto</b>', 'ok');
  else msg(att + `Serve un voto medio di <b>${fmt(r.x)}</b> in ciascuna delle ${n} verifiche (peso ${fv(w)}).`, r.x >= 8 ? 'wa' : 'ok');
}

const FN = { heat, goal, tempo, anaChart };
const VISTE = [
  ['home', 'Home', vHome],
  ['voti', 'Voti', vVoti],
  ['cal', 'Calendario', vCal],
  ['agenda', 'Agenda', vAgenda],
  ['sim', 'Simulatore', vSim],
  ['ana', 'Analisi', vAnalisi]
];

function render() {
  const v = VISTE.find(x => x[0] === vista) || VISTE[0];
  $('#tit').textContent = v[1];
  $('#main').innerHTML = topBanners() + v[2]();
  document.querySelectorAll('#nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.v === vista));
  if (vista === 'ana' && S.materie.length) { anaChart(); heat(); tempo(); goal(); }
  if (vista === 'sim') simRis();
  if (vista === 'home') dnaDisegna();
  const OG = oggi(), fine14 = aggiungiGiorni(OG, 14);
  const calCount = S.eventi.filter(e => {
    const stEv = statoEvento(e, S.voti, OG);
    return stEv === 'da valutare' || (stEv === 'programmata' && e.data <= fine14);
  }).length;
  const calBtn = document.querySelector('#nav button[data-v="cal"]');
  if (calBtn) {
    const oldBadge = calBtn.querySelector('.nav-badge');
    if (oldBadge) oldBadge.remove();
    if (calCount > 0) calBtn.insertAdjacentHTML('beforeend', `<span class="nav-badge" aria-label="${calCount} verifiche in arrivo o da valutare">${calCount}</span>`);
  }
  updateStatusPill();
}

/* ============ FOGLIO INFERIORE / MODALE ============ */
const SH = $('#sheet'), PN = $('#panel');
function apri(html, init, { focus = true } = {}) {
  ricarica = null;
  PN.innerHTML = '<div class="grab" aria-hidden="true"></div>' + html;
  SH.classList.add('on');
  if (init) init();
  if (focus) {
    const f = PN.querySelector('input:not([type=checkbox]):not([type=color]),select,button.big');
    if (f) f.focus();
  }
}
let cancelConfirm = null;
function chiudi() {
  SH.classList.remove('on');
  PN.style.transform = '';
  ricarica = null;
  if (cancelConfirm) { const fn = cancelConfirm; cancelConfirm = null; fn(); }
}
/** Finestra di conferma interna (evita i popup nativi confirm() che bloccano le PWA su Windows/Android) */
function conferma(titolo, messaggio, { okLabel = 'Conferma', cancelLabel = 'Annulla', danger = false } = {}) {
  return new Promise(resolve => {
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      if (cancelConfirm) cancelConfirm = null;
      resolve(val);
    };
    const prevRicarica = ricarica;
    apri(`<h2>${esc(titolo)}</h2><p class="step-note" style="font-size:14.5px;color:var(--tx);margin:10px 0 4px">${esc(messaggio)}</p><div class="rw"><button type="button" class="btn" id="cfmNo">${esc(cancelLabel)}</button><button type="button" class="btn ${danger ? 'dng-solid' : 'pri'}" id="cfmYes">${esc(okLabel)}</button></div>`, () => {
      cancelConfirm = () => { if (prevRicarica && !settled) finish(false); else finish(false); };
      $('#cfmNo').onclick = () => { chiudi(); finish(false); };
      $('#cfmYes').onclick = () => { cancelConfirm = null; chiudi(); finish(true); };
    }, { focus: false });
    void prevRicarica;
  });
}
function scheda(titolo, corpo, ok, init, btn = 'Salva', onCancel = null) {
  apri(`<h2>${titolo}</h2><form novalidate autocomplete="off">${corpo}<p class="err" role="alert"></p><div class="rw"><button type="button" class="btn" id="cancelBtn">Annulla</button><button class="btn pri">${btn}</button></div></form>`, () => {
    const f = PN.querySelector('form');
    f.querySelector('#cancelBtn').onclick = () => { if (onCancel) onCancel(); else chiudi(); };
    f.onsubmit = async e => {
      e.preventDefault();
      const er = await ok(f.elements, f);
      if (er) f.querySelector('.err').textContent = er;
      else if (er !== false) {
        if (onCancel) onCancel();
        else chiudi();
      }
    };
    if (init) init(f.elements, f);
  });
}
let dy0 = null;
PN.addEventListener('pointerdown', e => { if (e.target.closest('.grab')) { dy0 = e.clientY; PN.classList.add('drag'); PN.setPointerCapture(e.pointerId); } });
PN.addEventListener('pointermove', e => { if (dy0 !== null) PN.style.transform = `translateY(${Math.max(0, e.clientY - dy0)}px)`; });
const fineDrag = e => { if (dy0 === null) return; const d = e.clientY - dy0; dy0 = null; PN.classList.remove('drag'); PN.style.transform = ''; if (d > 80) chiudi(); };
PN.addEventListener('pointerup', fineDrag);
PN.addEventListener('pointercancel', fineDrag);
SH.addEventListener('click', e => { if (e.target === SH) chiudi(); });

function valNome(v, escludi) {
  const n = pulisci(v);
  if (!n) return 'Il nome della materia è obbligatorio.';
  if (n.length > 40) return 'Il nome può avere al massimo 40 caratteri.';
  if (S.materie.some(m => m.id !== escludi && norm(m.nome) === norm(n))) return 'Esiste già una materia con questo nome.';
  return null;
}

const MENU = '<h2>Aggiungi</h2><div style="margin-top:16px"><button class="btn big" data-a="nv">Nuovo voto</button><button class="btn big" data-a="nm">Nuova materia</button><button class="btn big" data-a="nev">Nuovo evento calendario</button></div>';

function formMateria() {
  scheda('Nuova materia', '<label>Nome<input name="nome" placeholder="es. Matematica" maxlength="40"></label><p class="mu" id="ok1" aria-live="polite"></p>', async (f, fm) => {
    const er = valNome(f.nome.value); if (er) return er;
    const nome = pulisci(f.nome.value);
    const colore = PALETTE.find(c => !S.materie.some(m => m.colore === c)) || PALETTE[S.materie.length % PALETTE.length];
    const m = touchEntity({ id: nid(), nome, colore, obiettivo: null, deletedAt: null }, meta.deviceId);
    rawState.materie.push(m);
    f.nome.value = '';
    fm.querySelector('#ok1').textContent = 'Aggiunta: ' + nome;
    await agg({ queueItems: [{ col: 'materie', id: m.id, data: m }] });
    f.nome.focus();
    return false;
  }, null, 'Aggiungi');
}

function formVoto(vid, pre) {
  if (!S.materie.length) { avviso('Aggiungi prima una materia.'); return formMateria(); }
  const v = vid ? rawState.voti.find(x => x.id === vid && !x.deletedAt) : null;
  const i = I();
  const isGiustInit = v ? v.tipo === 'giustifica' : Boolean(pre && pre.giustifica);
  const nt0 = v ? (isGiustInit ? '' : notazione(v.valore, i.modificatore)) : '';
  const pm = pre || {}, dd = pm.data || oggi();
  const dv = v || {
    materiaId: S.materie.some(m => m.id === pm.materiaId) ? pm.materiaId : S.materie[0].id,
    descrizione: '',
    data: dd,
    tipo: isGiustInit ? 'giustifica' : 'scritto',
    periodo: periodoDaData(dd, i.inizioPentamestre),
    periodoManuale: false,
    peso: 1
  };
  let man = dv.periodoManuale;
  const leggi = f => {
    if (f.tipo.value === 'giustifica') return { valore: 0, giustifica: true };
    return v && !isGiustInit && f.voto.value.trim() === nt0 ? { valore: v.valore } : parseVoto(f.voto.value, i.modificatore);
  };
  const backToDay = pm.returnToDay ? () => giornoSheet(pm.returnToDay, pm.returnToDay.slice(0, 7)) : null;

  const quick = [4, 5, 6, 7, 8, 9, 10].map(n => `<button type="button" class="qbtn" data-qv="${n}">${n}</button>`).join('')
    + ['-', '½', '+'].map(m => `<button type="button" class="qbtn mod" data-qm="${m}">${m}</button>`).join('')
    + `<button type="button" class="qbtn" style="color:#60a5fa;border-color:rgba(59,130,246,.45)" id="btnGiustQuick">G (Giustifica)</button>`;

  scheda(
    v ? 'Modifica voto' : (isGiustInit ? 'Nuova giustifica (G)' : 'Nuovo voto'),
    `<label>Materia<select name="mat">${opt(S.materie.map(m => [m.id, esc(m.nome)]), dv.materiaId)}</select></label>
<label id="lblVoto">Voto<input name="voto" value="${esc(nt0)}" inputmode="decimal" placeholder="7, 7+, 6½, 7,25" aria-describedby="pv"></label>
<div class="qgrades" aria-label="Inserimento rapido voto">${quick}</div>
<p id="pv" class="prev" aria-live="polite"></p>
<label>Descrizione (facoltativa)<input name="desc" maxlength="80" placeholder="${isGiustInit ? 'es. Certificato / Assenza' : ''}" value="${esc(dv.descrizione)}"></label>
<div class="grid2"><label>Data<input type="date" name="data" value="${dv.data}"></label><label>Tipo<select name="tipo">${opt(TIPI.slice(1), dv.tipo)}</select></label>
<label>Periodo<select name="per">${opt(PERIODI.map(p => [p, p]), dv.periodo)}</select></label><label>Peso<select name="peso">${opt(Array.from({ length: 10 }, (_, k) => [(k + 1) / 2, fv((k + 1) / 2)]), dv.peso)}</select></label></div>
<button type="button" class="btn sm" id="autoPerBtn" style="display:${man ? 'inline-flex' : 'none'}">Ripristina periodo automatico</button>`,
    async f => {
      const r = leggi(f); if (r.errore) return r.errore;
      if (!dataValida(f.data.value)) return 'Inserisci una data valida.';
      const o = {
        materiaId: f.mat.value,
        valore: r.giustifica ? 0 : r.valore,
        peso: r.giustifica ? 1 : +f.peso.value,
        tipo: f.tipo.value,
        descrizione: f.desc.value.trim(),
        data: f.data.value,
        periodo: f.per.value,
        periodoManuale: man
      };
      const queue = [];
      if (v) {
        Object.assign(v, touchEntity({ ...v, ...o }, meta.deviceId));
        queue.push({ col: 'voti', id: v.id, data: v });
      } else {
        const nv = touchEntity({ id: nid(), ...o, deletedAt: null }, meta.deviceId);
        rawState.voti.push(nv);
        queue.push({ col: 'voti', id: nv.id, data: nv });
        const ev = pm.eventoId && rawState.eventi.find(x => x.id === pm.eventoId && !x.deletedAt);
        if (ev) {
          Object.assign(ev, touchEntity({ ...ev, votoId: nv.id }, meta.deviceId));
          queue.push({ col: 'eventi', id: ev.id, data: ev });
        }
      }
      await agg({ queueItems: queue });
      avviso(o.tipo === 'giustifica' ? 'Giustifica (G) salvata (non fa media).' : (v ? 'Voto aggiornato.' : `Voto ${fmt(r.valore)} salvato.`), { ok: true });
    },
    (f, fm) => {
      const pv = fm.querySelector('#pv');
      const autoBtn = fm.querySelector('#autoPerBtn');
      const prev = () => {
        if (f.tipo.value === 'giustifica') {
          f.voto.disabled = true;
          f.peso.disabled = true;
          pv.className = 'prev';
          pv.style.color = '#60a5fa';
          pv.textContent = 'G → Giustifica blu (non influisce sulle medie)';
          return;
        }
        f.voto.disabled = false;
        f.peso.disabled = false;
        pv.style.color = '';
        const t = f.voto.value.trim(), r = leggi(f);
        pv.className = 'prev ' + (r.errore ? 'ba' : 'ok');
        pv.textContent = !t ? '' : r.errore || `${t} → ${fmt(r.valore)}`;
      };
      f.voto.oninput = prev;
      f.tipo.onchange = prev;
      prev();
      f.data.onchange = () => { if (!man && dataValida(f.data.value)) f.per.value = periodoDaData(f.data.value, i.inizioPentamestre); };
      f.per.onchange = () => { man = true; autoBtn.style.display = 'inline-flex'; };
      autoBtn.onclick = () => {
        man = false;
        autoBtn.style.display = 'none';
        if (dataValida(f.data.value)) f.per.value = periodoDaData(f.data.value, i.inizioPentamestre);
      };
      fm.querySelector('#btnGiustQuick').onclick = () => { f.tipo.value = 'giustifica'; prev(); };
      fm.querySelectorAll('[data-qv]').forEach(b => {
        b.onclick = () => { if (f.tipo.value === 'giustifica') f.tipo.value = 'scritto'; f.voto.value = b.dataset.qv; prev(); f.voto.focus(); };
      });
      fm.querySelectorAll('[data-qm]').forEach(b => {
        b.onclick = () => {
          if (f.tipo.value === 'giustifica') f.tipo.value = 'scritto';
          const cur = f.voto.value.replace(/[+-½]+$/, '').trim();
          f.voto.value = (cur || '6') + b.dataset.qm;
          prev();
          f.voto.focus();
        };
      });
    },
    'Salva',
    backToDay
  );
}

async function delVoto(id) {
  const v = rawState.voti.find(x => x.id === id && !x.deletedAt);
  if (!v) return;
  const m = matById(v.materiaId);
  if (!await conferma('Eliminare voto?', `Il voto ${fv(v.valore)} di «${m ? m.nome : 'Materia'}» (${fmtData(v.data)}) verrà spostato nel cestino. Potrai ripristinarlo.`, { okLabel: 'Sposta nel cestino', danger: true })) return;

  const del = markDeleted(v, meta.deviceId);
  Object.assign(v, del);
  const queue = [{ col: 'voti', id: v.id, data: v }];
  const linkedEvents = [];
  rawState.eventi.forEach(e => {
    if (!e.deletedAt && e.votoId === id) {
      linkedEvents.push({ id: e.id, oldVotoId: id });
      Object.assign(e, touchEntity({ ...e, votoId: null }, meta.deviceId));
      queue.push({ col: 'eventi', id: e.id, data: e });
    }
  });
  await agg({ queueItems: queue });
  if (SH.classList.contains('on') && ricarica) ricarica();

  avviso('Voto spostato nel cestino.', {
    onUndo: async () => {
      Object.assign(v, restoreDeleted(v, meta.deviceId));
      const rq = [{ col: 'voti', id: v.id, data: v }];
      linkedEvents.forEach(le => {
        const ev = rawState.eventi.find(e => e.id === le.id);
        if (ev) {
          Object.assign(ev, touchEntity({ ...ev, votoId: le.oldVotoId }, meta.deviceId));
          rq.push({ col: 'eventi', id: ev.id, data: ev });
        }
      });
      await agg({ queueItems: rq });
      if (SH.classList.contains('on') && ricarica) ricarica();
    }
  });
}

async function delMateria(id) {
  const m = rawState.materie.find(x => x.id === id && !x.deletedAt);
  if (!m) return;
  const matVoti = rawState.voti.filter(v => v.materiaId === id && !v.deletedAt);
  if (!await conferma('Eliminare materia?', `«${m.nome}» e i suoi ${matVoti.length} voti verranno spostati nel cestino. Potrai ripristinarli dal Cestino.`, { okLabel: 'Sposta nel cestino', danger: true })) return;

  await saveSnapshot(rawState, `prima-elimina-${m.nome.slice(0, 20)}`);
  const queue = [];
  Object.assign(m, markDeleted(m, meta.deviceId));
  queue.push({ col: 'materie', id: m.id, data: m });

  const affectedVoteIds = [];
  matVoti.forEach(v => {
    affectedVoteIds.push(v.id);
    Object.assign(v, markDeleted(v, meta.deviceId));
    queue.push({ col: 'voti', id: v.id, data: v });
  });
  const affectedEvents = [];
  rawState.eventi.forEach(e => {
    if (!e.deletedAt && (e.materiaId === id || affectedVoteIds.includes(e.votoId))) {
      affectedEvents.push({ id: e.id, prevMat: e.materiaId, prevVoto: e.votoId });
      Object.assign(e, touchEntity({
        ...e,
        materiaId: e.materiaId === id ? null : e.materiaId,
        votoId: affectedVoteIds.includes(e.votoId) ? null : e.votoId
      }, meta.deviceId));
      queue.push({ col: 'eventi', id: e.id, data: e });
    }
  });

  chiudi();
  await agg({ queueItems: queue });

  avviso(`«${m.nome}» spostata nel cestino.`, {
    onUndo: async () => {
      const rq = [];
      Object.assign(m, restoreDeleted(m, meta.deviceId));
      rq.push({ col: 'materie', id: m.id, data: m });
      affectedVoteIds.forEach(vid => {
        const v = rawState.voti.find(x => x.id === vid);
        if (v) { Object.assign(v, restoreDeleted(v, meta.deviceId)); rq.push({ col: 'voti', id: v.id, data: v }); }
      });
      affectedEvents.forEach(ae => {
        const ev = rawState.eventi.find(e => e.id === ae.id);
        if (ev) {
          Object.assign(ev, touchEntity({ ...ev, materiaId: ae.prevMat, votoId: ae.prevVoto }, meta.deviceId));
          rq.push({ col: 'eventi', id: ev.id, data: ev });
        }
      });
      await agg({ queueItems: rq });
    }
  });
}

function dettaglio(id) {
  const m = rawState.materie.find(x => x.id === id && !x.deletedAt);
  if (!m) return avviso('Materia non trovata.', 1);
  const v = S.voti.filter(x => x.materiaId === id), me = medieMateria(v), s = statistiche(v);
  scheda(esc(m.nome), `<div class="avgs">${mb('Anno', me.anno, 1)}<div class="two">${mb('Trimestre', me.tri)}${mb('Pentamestre', me.pen)}</div></div>
<p class="mu">${s.n ? `${s.n} ${s.n === 1 ? 'voto' : 'voti'} · massimo ${fv(s.max.valore)} · minimo ${fv(s.min.valore)} · ultimo ${fv(s.ultimo.valore)}` : 'Nessun voto'}</p>${spark(v, m.colore)}
<div style="height:16px"></div><label>Nome<input name="nome" maxlength="40" value="${esc(m.nome)}"></label><div class="grid2"><label>Colore<input type="color" name="col" value="${m.colore}"></label>
<label>Obiettivo (media)<input name="ob" inputmode="decimal" placeholder="es. 7,5" value="${m.obiettivo === null ? '' : fv(m.obiettivo)}"></label></div>
<div class="rw" style="justify-content:space-between;margin-top:8px"><button type="button" class="btn dng" data-a="delm" data-id="${id}">Elimina materia</button><button type="button" class="btn" data-a="addvMat" data-id="${id}">+ Voto qui</button></div>`, async f => {
    const er = valNome(f.nome.value, id); if (er) return er;
    const t = f.ob.value.trim().replace(',', '.'), ob = t === '' ? null : parseFloat(t);
    if (ob !== null && (!(ob >= 0 && ob <= 10) || isNaN(ob))) return 'L\'obiettivo deve essere una media tra 0 e 10.';
    Object.assign(m, touchEntity({ ...m, nome: pulisci(f.nome.value), colore: f.col.value, obiettivo: ob }, meta.deviceId));
    await agg({ queueItems: [{ col: 'materie', id: m.id, data: m }] });
  });
}

/* ============ REPORT A4 PDF ============ */
function barre(L) {
  const R = L.filter(x => x.me.anno !== null); if (!R.length) return '<p>Nessun voto.</p>';
  const h = R.length * 26 + 8, x0 = 130, wd = 340;
  return `<svg viewBox="0 0 480 ${h}" width="100%" role="img" aria-label="Media Anno per materia">${R.map((x, i) => { const y = i * 26 + 4, w = x.me.anno / 10 * wd; return `<g class="${st(x.me.anno)}"><text x="0" y="${y + 14}" font-size="12">${esc(x.m.nome.slice(0, 20))}</text><rect x="${x0}" y="${y + 2}" width="${w.toFixed(1)}" height="16" rx="4" fill="var(--c)"/><text x="${(x0 + w + 6).toFixed(1)}" y="${y + 14}" font-size="12">${fmt(x.me.anno)}</text></g>`; }).join('')}<line x1="${x0 + wd * 0.6}" x2="${x0 + wd * 0.6}" y1="0" y2="${h}" stroke="#888" stroke-dasharray="3 3"/></svg><p style="font-size:12px;margin:2px 0">La linea tratteggiata indica il 6.</p>`;
}

function creaReport() {
  if (!S.materie.length) return avviso('Aggiungi almeno una materia.', 1);
  const o = U.rp, L = lista().sort(perNome), G = generali(L), cel = m => `<td class="c ${st(m)}">${fmt(m)}<br><small>${STATI[st(m)]}</small></td>`;
  let h = `<h1>Registro voti</h1><p>Report generato il ${fmtData(oggi())}</p>`;
  if (o.medie) h += `<h2>Medie</h2><table><tr><th></th><th>Anno</th><th>Trimestre</th><th>Pentamestre</th></tr><tr><th>Generale</th>${G.map(cel).join('')}</tr>${L.map(x => `<tr><th>${esc(x.m.nome)}</th>${cel(x.me.anno)}${cel(x.me.tri)}${cel(x.me.pen)}</tr>`).join('')}</table>`;
  if (o.graf) h += `<h2>Media Anno per materia</h2>${barre(L)}`;
  if (o.voti) h += '<h2>Elenco dei voti</h2>' + L.map(x => `<h3>${esc(x.m.nome)}</h3>` + (x.v.length ? `<table><tr><th>Periodo</th><th>Data</th><th>Voto</th><th>Tipo</th><th>Descrizione</th><th>Peso</th></tr>${[...x.v].sort((a, b) => PERIODI.indexOf(a.periodo) - PERIODI.indexOf(b.periodo) || cmpData(a, b)).map(v => `<tr><td>${v.periodo}</td><td>${fmtData(v.data)}</td><td class="c ${st(v.valore)}">${fv(v.valore)}</td><td>${v.tipo}</td><td>${esc(v.descrizione)}</td><td>${fv(v.peso)}</td></tr>`).join('')}</table>` : '<p>Nessun voto.</p>')).join('');
  if (!o.medie && !o.graf && !o.voti) h += '<p>Nessuna sezione selezionata.</p>';
  $('#rv .paper').innerHTML = h;
  $('#rv').classList.add('on');
  $('#rv').scrollTop = 0;
}

/* ============ ESPORTAZIONE / IMPORTAZIONE / BACKUP ============ */
function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function esporta(includeMeta = false) {
  const [yy, mm, dd] = oggi().split('-');
  const dataIt = `${dd}-${mm}-${yy}`;
  const payload = preparaExport(rawState, includeMeta);
  const nome = includeMeta ? `Json Voti completo aggiornato ${dataIt}.json` : `Json Voti aggiornato ${dataIt}.json`;
  downloadJson(payload, nome);
  dirtySinceBackup = false;
  render();
  avviso(`Salvato "${nome}".`, { ok: true });
}

async function importa(e) {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let o;
  try { o = JSON.parse(await f.text()); }
  catch (_) { return avviso('File rifiutato: JSON non valido. I dati esistenti non sono stati modificati.', 1); }

  const er = validaDati(o);
  if (er) return avviso('File rifiutato: ' + er + ' I dati esistenti non sono stati modificati.', 1);

  const nM = (o.materie || []).filter(m => !m.deletedAt).length;
  const nV = (o.voti || []).filter(v => !v.deletedAt).length;
  const nE = (o.eventi || []).filter(x => !x.deletedAt).length;

  // Se il registro è vuoto, importa direttamente
  if (!S.materie.length && !S.voti.length && !S.eventi.length) {
    await executeImportReplace(o);
    return;
  }

  // Altrimenti lascia scegliere Unisci (sicuro, no duplicati) o Sostituisci (con backup automatico)
  apri(`<h2>Importa backup</h2>
<p class="step-note">Trovati nel file: <b>${nM} materie</b>, <b>${nV} voti</b>, <b>${nE} eventi</b>.</p>
<div class="sync-card">
  <h3>Unisci con i dati attuali (Consigliato)</h3>
  <p class="step-note">Aggiunge solo materie, voti ed eventi mancanti. Evita duplicati e non cancella nulla di ciò che hai già.</p>
  <button class="btn pri" id="btnImpMerge">Unisci dati</button>
</div>
<div class="sync-card">
  <h3>Sostituisci tutto</h3>
  <p class="step-note">Prima di sostituire, salva automaticamente una copia di sicurezza dei dati attuali negli snapshot locali.</p>
  <button class="btn dng" id="btnImpReplace">Sostituisci dati</button>
</div>
<div class="rw"><button class="btn" data-a="cl">Annulla</button></div>`, () => {
    $('#btnImpMerge').onclick = async () => {
      await saveSnapshot(rawState, 'pre-import-unisci');
      const { merged, summary } = mergeImportedData(rawState, o, meta.deviceId);
      rawState = merged;
      chiudi();
      await agg({ queueSettings: false });
      await sync.queueFullUpload();
      avviso(`Uniti: +${summary.addedMaterie} materie, +${summary.addedVoti} voti (${summary.skippedVoti} già presenti), +${summary.addedEventi} eventi.`, { ok: true });
    };
    $('#btnImpReplace').onclick = async () => {
      if (!await conferma('Sostituire tutti i dati?', 'Verrà prima salvato automaticamente uno snapshot di sicurezza dei dati attuali.', { okLabel: 'Sostituisci', danger: true })) return;
      await executeImportReplace(o);
    };
  });
}

async function executeImportReplace(o) {
  await saveSnapshot(rawState, 'pre-import-sostituisci');
  const now = Date.now();
  rawState = {
    version: 3,
    impostazioni: normalizzaImpostazioni(o.impostazioni),
    materie: (o.materie || []).map(m => touchEntity({ ...m, deletedAt: m.deletedAt ?? null }, meta.deviceId, now)),
    voti: (o.voti || []).map(v => touchEntity({ ...v, deletedAt: v.deletedAt ?? null }, meta.deviceId, now)),
    eventi: (o.eventi || []).map(e => touchEntity({ ...e, deletedAt: e.deletedAt ?? null }, meta.deviceId, now))
  };
  ricalcola(false);
  applicaTema();
  chiudi();
  await agg({ queueSettings: true });
  await sync.queueFullUpload();
  avviso('Dati importati con backup di sicurezza salvato.', { ok: true });
}

function applicaTema() {
  const i = I(), r = document.documentElement, t = i.tema;
  const theme = (t === 'sistema' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'chiaro' : 'scuro') : t) === 'chiaro' ? 'light' : 'dark';
  r.dataset.theme = theme;
  r.dataset.preset = i.preset;
  r.dataset.luce = i.effettiLuce;
  r.dataset.layout = i.layout;
  r.dataset.wallpaper = i.wallpaper || 'none';
  r.style.setProperty('--densita', { compatta: 0.82, comoda: 1, ampia: 1.22 }[i.densita]);

  // Pulizia override custom
  ['--bg1', '--bg2', '--s2', '--gl', '--tx', '--ac', '--ac2', '--fc', '--grad', '--bgfx'].forEach(k => r.style.removeProperty(k));
  const ct = i.customTheme || {};
  r.style.setProperty('--glass-pct', Math.round((ct.glass || 0.72) * 100) + '%');

  if (i.preset === 'custom') {
    r.style.setProperty('--bg1', ct.bg1 || '#07050c');
    r.style.setProperty('--bg2', ct.bg2 || '#130a24');
    r.style.setProperty('--s2', ct.s2 || '#171026');
    r.style.setProperty('--gl', `color-mix(in srgb, ${ct.s2 || '#171026'} ${Math.round((ct.glass || 0.72) * 100)}%, transparent)`);
    r.style.setProperty('--tx', ct.tx || '#f4efff');
    r.style.setProperty('--ac', ct.ac || '#a855f7');
    r.style.setProperty('--ac2', ct.ac2 || '#f43f5e');
    r.style.setProperty('--fc', ct.ac || '#a855f7');
    r.style.setProperty('--grad', `linear-gradient(135deg, ${ct.ac || '#a855f7'}, ${ct.ac2 || '#f43f5e'})`);
    r.style.setProperty('--bgfx', `radial-gradient(600px 320px at 85% -5%, ${toRgba(ct.ac || '#a855f7', 0.18)}, transparent)`);
  }

  // Sfondo trasparente (Gengar o immagine personalizzata)
  if (i.wallpaper === 'gengar') {
    r.style.setProperty('--bgimg', 'url("./icons/gengar-bg.jpg")');
    r.style.setProperty('--bgimg-op', theme === 'dark' ? '0.42' : '0.18');
  } else if (i.wallpaper === 'custom') {
    let customUrl = '';
    try { customUrl = localStorage.getItem('registroVoti.customBg') || ''; } catch (_) {}
    r.style.setProperty('--bgimg', customUrl ? `url("${customUrl}")` : 'none');
    r.style.setProperty('--bgimg-op', customUrl ? (theme === 'dark' ? '0.35' : '0.20') : '0');
  } else {
    r.style.setProperty('--bgimg', 'none');
    r.style.setProperty('--bgimg-op', '0');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = getComputedStyle(r).getPropertyValue('--bg1').trim() || '#0b0f14';
}

/* ============ CALENDARIO & AGENDA ============ */
const SIMB = {
  verifica: 'M6 1l5 5-5 5-5-5z',
  compito: 'M6 1.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9z',
  obiettivo: 'M6 1l1.5 3.2 3.5.4-2.6 2.4.7 3.5L6 8.7 2.9 10.5l.7-3.5L1 4.6l3.5-.4z',
  altro: 'M6 3.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z'
};
const evCls = s => s === 'programmata' ? 'e-p' : s === 'da valutare' ? 'e-d' : s === 'con voto' ? 'e-v' : 'e-n';
const simbolo = (tipo, cls) => `<svg class="ev ${cls}" viewBox="0 0 12 12" aria-hidden="true"><path d="${SIMB[tipo]}"/></svg>`;
const evSvg = e => simbolo(e.tipo, evCls(statoEvento(e, S.voti, oggi())));

const AG_LABEL = {
  assenza: { sig: 'A', nome: 'Assenza' },
  ritardo_breve: { sig: 'RB', nome: 'Ritardo breve' },
  ritardo: { sig: 'R', nome: 'Ritardo' },
  uscita: { sig: 'U', nome: 'Uscita anticipata' },
  assemblea: { sig: 'ASM', nome: 'Assemblea (4 ore)' }
};

function datiGiorni() {
  const gv = {}, ge = {}, ga = {};
  S.voti.forEach(v => (gv[v.data] = gv[v.data] || []).push(v));
  S.eventi.forEach(e => (ge[e.data] = ge[e.data] || []).push(e));
  (S.assenze || []).forEach(a => (ga[a.data] = ga[a.data] || []).push(a));
  return { gv, ge, ga };
}

function cella(d, ix, grande, OG) {
  const v = ix.gv[d] || [], e = ix.ge[d] || [], ag = ix.ga[d] || [], n = +d.slice(8), cls = ['dy'];
  const votiVal = v.filter(x => x.tipo !== 'giustifica');
  const hasA = ag.some(x => x.tipo === 'assenza');
  const hasR = ag.some(x => x.tipo === 'ritardo');
  const hasRB = ag.some(x => x.tipo === 'ritardo_breve');
  const hasU = ag.some(x => x.tipo === 'uscita');

  if (hasA) cls.push('ag-a');
  else if (hasR) cls.push('ag-r');
  else if (hasRB) cls.push('ag-rb');
  else if (hasU) cls.push('ag-u');
  else if (votiVal.length) cls.push('hv', st(mediaGiorno(votiVal, d)));

  if (d === OG) cls.push('oggi');
  if (d.slice(5) === I().inizioPentamestre) cls.push('ip');

  let badge = '';
  if (hasA) badge = '<span class="ag-tag a">A</span>';
  else if (hasR) badge = '<span class="ag-tag r">R</span>';
  else if (hasRB) badge = '<span class="ag-tag rb">RB</span>';
  else if (hasU) badge = '<span class="ag-tag u">U</span>';

  const inner = `<span>${n}</span><span class="dr">${badge}${'<i></i>'.repeat(Math.min(v.length, hasA || hasR || hasRB || hasU ? 1 : 3))}${e.slice(0, hasA || hasR || hasRB || hasU ? 0 : 2).map(evSvg).join('')}</span>`;
  return grande
    ? `<button class="${cls.join(' ')}" data-a="giorno" data-id="${d}" aria-label="${n} ${MESI[+d.slice(5, 7) - 1].toLowerCase()}: ${v.length} voti, ${e.length} eventi, ${ag.length} voci agenda">${inner}</button>`
    : `<span class="${cls.join(' ')}">${inner}</span>`;
}

function griglia(a, m, ix, grande) {
  const OG = oggi(), nd = new Date(a, m, 0).getDate(), off = (new Date(a, m - 1, 1).getDay() + 6) % 7;
  let h = ['L', 'M', 'M', 'G', 'V', 'S', 'D'].map(x => `<span class="dw" aria-hidden="true">${x}</span>`).join('') + '<span></span>'.repeat(off);
  for (let d = 1; d <= nd; d++) h += cella(`${a}-${p2(m)}-${p2(d)}`, ix, grande, OG);
  return `<span class="mg${grande ? ' lg' : ''}">${h}</span>`;
}

function vCal() {
  const a0 = U.cal, ix = datiGiorni(), tuttiMesi = mesiScolastici(a0);
  const OG = oggi(), curYM = OG.slice(0, 7);
  const ip = I().inizioPentamestre;
  const mesi = U.calPer === 'anno'
    ? tuttiMesi
    : tuttiMesi.filter(m => periodoDaData(`${m.chiave}-15`, ip) === U.calPer);

  const segHtml = `<div class="cal-seg" role="group" aria-label="Periodo calendario">
    <button data-a="calPer" data-id="anno" aria-pressed="${U.calPer === 'anno'}">Intero anno</button>
    <button data-a="calPer" data-id="Trimestre" aria-pressed="${U.calPer === 'Trimestre'}">Trimestre</button>
    <button data-a="calPer" data-id="Pentamestre" aria-pressed="${U.calPer === 'Pentamestre'}">Pentamestre</button>
  </div>`;

  const nav = `<div class="cy"><button class="ib" data-a="cy" data-id="-1" aria-label="Anno scolastico precedente">${ico('left')}</button><b>${a0}/${String(a0 + 1).slice(2)}</b><button class="ib" data-a="cy" data-id="1" aria-label="Anno scolastico successivo">${ico('right')}</button>${segHtml}</div>`;

  const vFilt = S.voti.filter(v => v.tipo !== 'giustifica' && mesi.some(m => v.data.startsWith(m.chiave)));
  const nVerifiche = vFilt.filter(v => v.tipo === 'scritto').length;
  const nInterr = vFilt.filter(v => v.tipo === 'orale').length;
  const nTotVoti = vFilt.length;
  const agFilt = (S.assenze || []).filter(a => mesi.some(m => a.data.startsWith(m.chiave)));
  const agSum = calcolaRiepilogoAgenda(agFilt);

  const statsBar = `<div class="sum" style="margin-bottom:14px">
    <div><b>${nVerifiche}</b><span>Verifiche (scritto)</span></div>
    <div><b>${nInterr}</b><span>Interrogazioni (orale)</span></div>
    <div><b>${nTotVoti}</b><span>Voti totali</span></div>
    <div><b style="color:${agSum.minAssenze > 0 ? '#f87171' : 'var(--tx)'}">${fmtMinOre(agSum.minAssenze)}</b><span>Ore d'assenza</span></div>
  </div>`;

  const leg = [
    ['<span class="ag-tag a" style="background:#dc2626;padding:2px 5px">A</span>', 'Assenza'],
    ['<span class="ag-tag r" style="background:rgba(249,115,22,.22);padding:2px 5px">R</span>', 'Ritardo'],
    ['<span class="ag-tag rb" style="background:rgba(234,179,8,.22);padding:2px 5px">RB</span>', 'Ritardo breve'],
    ['<span class="ag-tag u" style="background:rgba(250,204,21,.22);padding:2px 5px">U</span>', 'Uscita'],
    [simbolo('verifica', 'e-p'), 'Verifica programmata'],
    [simbolo('verifica', 'e-d'), 'Da valutare'],
    [simbolo('verifica', 'e-v'), 'Con voto']
  ];

  const zoomed = U.calPer !== 'anno';
  return nav + statsBar + `<div class="cgrid${zoomed ? ' zoomed' : ''}">${mesi.map(x => {
    const nv = S.voti.filter(v => v.data.startsWith(x.chiave)).length;
    return `<button class="mn gl${x.chiave === curYM ? ' cur-m' : ''}" data-a="mese" data-id="${x.chiave}" aria-label="${MESI[x.mese - 1]} ${x.anno}: ${nv} voti"><span class="mh"><span>${MESI[x.mese - 1]} ${zoomed ? x.anno : ''}</span><span class="mu">${nv ? nv + ' voti' : ''}</span></span>${griglia(x.anno, x.mese, ix, false)}</button>`;
  }).join('')}</div><div class="leg">${leg.map(([s, t]) => `<span>${s}${t}</span>`).join('')}<span>Linea ambra: inizio del Pentamestre</span></div>`;
}

function vAgenda() {
  const list = [...(S.assenze || [])].sort((a, b) => a.data < b.data ? 1 : a.data > b.data ? -1 : (b.updatedAt || 0) - (a.updatedAt || 0));
  const sum = calcolaRiepilogoAgenda(list);

  const quickBtns = `<div class="ag-quick">
    <button class="btn" style="background:rgba(220,38,38,.18);border-color:rgba(220,38,38,.55);color:#fca5a5" data-a="newAg" data-id="assenza">+ Assenza (A)</button>
    <button class="btn" style="background:rgba(234,179,8,.16);border-color:rgba(234,179,8,.5);color:#fde047" data-a="newAg" data-id="ritardo_breve">+ Ritardo breve (RB)</button>
    <button class="btn" style="background:rgba(249,115,22,.16);border-color:rgba(249,115,22,.5);color:#fdba74" data-a="newAg" data-id="ritardo">+ Ritardo (R)</button>
    <button class="btn" style="background:rgba(250,204,21,.15);border-color:rgba(250,204,21,.45);color:#fef08a" data-a="newAg" data-id="uscita">+ Uscita (U)</button>
    <button class="btn" style="background:rgba(168,85,247,.16);border-color:rgba(168,85,247,.5);color:#d8b4fe" data-a="newAg" data-id="assemblea">+ Assemblea (4h)</button>
  </div>`;

  const missBanner = sum.senzaMotivazione > 0
    ? `<div class="alert-bar wa"><div class="msg"><b>${sum.senzaMotivazione} ${sum.senzaMotivazione === 1 ? 'voce senza' : 'voci senza'} motivazione</b><small>Ricordati di scrivere la motivazione per assenze, ritardi e uscite.</small></div></div>`
    : '';

  const rows = list.length ? `<div class="rec gl">${list.map(a => {
    const info = AG_LABEL[a.tipo] || { sig: '?', nome: a.tipo };
    let det = fmtData(a.data);
    if (a.tipo === 'assenza') det += ` · ${a.oreGiorno || 6} ore (${fmtMinOre(a.minuti)})`;
    else if (a.tipo === 'ritardo_breve' || a.tipo === 'ritardo') det += ` · entrata ${a.oraEntrata || '—'} · ${fmtMinOre(a.minuti)}`;
    else if (a.tipo === 'uscita') det += ` · uscita ${a.oraUscita || '—'} (fine ${a.oraFineGiorno || '—'}) · ${fmtMinOre(a.minuti)}`;
    else if (a.tipo === 'assemblea') det += ` · giornata da 4 ore`;
    return `<div class="li">
      <b class="ag-badge ${a.tipo}">${info.sig}</b>
      <div class="d">
        <span><b>${info.nome}</b>${a.motivazione ? `: ${esc(a.motivazione)}` : ' · <em class="mu">Motivazione mancante</em>'}</span>
        <small>${det}</small>
      </div>
      ${ib('edAg', a.id, 'edit', 'Modifica')}
      ${ib('delAg', a.id, 'trash', 'Elimina')}
    </div>`;
  }).join('')}</div>` : '<div class="empty gl"><h2>Nessuna annotazione in Agenda</h2><p>Usa i pulsanti qui sopra per registrare assenze, ritardi, uscite o assemblee.</p></div>';

  return missBanner + `<section class="pan gl">
    <h3>Riepilogo presenze e orari</h3>
    <div class="sum" style="margin:12px 0">
      <div><b style="color:#f87171">${sum.nAssenze}</b><span>Assenze (${fmtMinOre(sum.minAssenze)})</span></div>
      <div><b style="color:#fb923c">${sum.nRitardiTotali}</b><span>Ritardi: ${sum.nRB} RB · ${sum.nR} R</span></div>
      <div><b style="color:#fde047">${sum.nUscite}</b><span>Uscite (${fmtMinOre(sum.minUscite)})</span></div>
      <div><b style="color:#c084fc">${sum.nAssemblee}</b><span>Assemblee (4h)</span></div>
    </div>
    <p class="step-note" style="margin:4px 0 0">
      Tempo perso dai ritardi: <b>${fmtMinOre(sum.minRitardiTotali)}</b> (${fmtOreDec(sum.minRitardiTotali)} ore) ·
      <b>Totale complessivo ore perse (assenze + ritardi + uscite): ${fmtMinOre(sum.minTotali)}</b> (${fmtOreDec(sum.minTotali)} ore)
    </p>
  </section>` + quickBtns + rows;
}

function formAssenza(id = null, tipoPre = 'assenza', dataPre = null) {
  const existing = id ? (rawState.assenze || []).find(x => x.id === id && !x.deletedAt) : null;
  const d0 = existing ? existing.data : (dataPre || oggi());
  const hasAsm = (S.assenze || []).some(x => x.tipo === 'assemblea' && x.data === d0);
  const dv = existing || {
    tipo: tipoPre || 'assenza',
    data: d0,
    oraEntrata: tipoPre === 'ritardo_breve' ? '08:10' : '09:00',
    oraUscita: '12:00',
    oraFineGiorno: '14:00',
    oreGiorno: hasAsm ? 4 : 6,
    motivazione: ''
  };

  scheda(existing ? 'Modifica voce Agenda' : 'Nuova voce Agenda',
    `<label>Tipo<select name="tipo" id="agTipo">${opt([
      ['assenza', 'Assenza (A — rosso)'],
      ['ritardo_breve', 'Ritardo breve (RB — giallo, 08:00–08:20)'],
      ['ritardo', 'Ritardo normale (R — arancione)'],
      ['uscita', 'Uscita anticipata (U — giallo)'],
      ['assemblea', 'Assemblea (giornata da 4 ore)']
    ], dv.tipo)}</select></label>
    <label>Data<input type="date" name="data" value="${dv.data}"></label>
    <div id="agDyn"></div>
    <p id="agPrev" class="prev ok" aria-live="polite"></p>
    <label>Motivazione<input name="mot" maxlength="120" placeholder="es. Visita medica, traffico, febbre..." value="${esc(dv.motivazione || '')}"></label>`,
    async f => {
      const tipo = f.tipo.value;
      const data = f.data.value;
      if (!dataValida(data)) return 'Inserisci una data valida.';
      let minuti = 0, oreGiorno = 6, oraEntrata = null, oraUscita = null, oraFineGiorno = null;

      if (tipo === 'assenza') {
        oreGiorno = parseFloat(String(f.oreGiorno.value).replace(',', '.'));
        if (!(oreGiorno >= 0.5 && oreGiorno <= 12)) return 'Inserisci le ore della giornata (es. 4 o 6).';
        minuti = Math.round(oreGiorno * 60);
      } else if (tipo === 'ritardo_breve') {
        oraEntrata = f.oraEntrata.value;
        const m = parseOrarioMin(oraEntrata);
        if (m === null || m < 480 || m > 500) return 'Il ritardo breve deve essere compreso tra 08:00 e 08:20.';
        minuti = m - 480;
      } else if (tipo === 'ritardo') {
        oraEntrata = f.oraEntrata.value;
        const m = parseOrarioMin(oraEntrata);
        if (m === null || m <= 480) return 'Inserisci un orario di entrata successivo alle 08:00.';
        minuti = m - 480;
      } else if (tipo === 'uscita') {
        oraUscita = f.oraUscita.value;
        oraFineGiorno = f.oraFineGiorno.value;
        const mu = parseOrarioMin(oraUscita), mf = parseOrarioMin(oraFineGiorno);
        if (mu === null || mf === null || mf <= mu) return 'L\'orario di fine giornata deve essere successivo all\'orario di uscita.';
        minuti = mf - mu;
      } else if (tipo === 'assemblea') {
        oreGiorno = 4;
        minuti = 0;
      }

      const motivazione = f.mot.value.trim();
      if (tipo !== 'assemblea' && !motivazione) {
        const procedi = await conferma('Motivazione mancante', 'Non hai ancora scritto la motivazione. Vuoi salvare comunque e aggiungerla più tardi?', { okLabel: 'Salva senza motivazione', cancelLabel: 'Scrivi ora' });
        if (!procedi) { f.mot.focus(); return false; }
      }

      const o = { tipo, data, ore: arr2(minuti / 60), minuti, oraEntrata, oraUscita, oraFineGiorno, oreGiorno, motivazione };
      if (!Array.isArray(rawState.assenze)) rawState.assenze = [];
      if (existing) {
        Object.assign(existing, touchEntity({ ...existing, ...o }, meta.deviceId));
        await agg({ queueItems: [{ col: 'assenze', id: existing.id, data: existing }] });
      } else {
        const na = touchEntity({ id: nid(), ...o, deletedAt: null }, meta.deviceId);
        rawState.assenze.push(na);
        await agg({ queueItems: [{ col: 'assenze', id: na.id, data: na }] });
      }
      avviso(`${AG_LABEL[tipo].nome} salvata${minuti ? ` (${fmtMinOre(minuti)})` : ''}.`, { ok: true });
    },
    (f, fm) => {
      const dyn = fm.querySelector('#agDyn'), pv = fm.querySelector('#agPrev');
      const updPrev = () => {
        const t = f.tipo.value;
        if (t === 'assenza') {
          const oh = parseFloat(String((f.oreGiorno && f.oreGiorno.value) || 6).replace(',', '.'));
          pv.textContent = isFinite(oh) && oh > 0 ? `Ore assenza calcolate: ${fmtMinOre(oh * 60)}` : '';
        } else if (t === 'ritardo_breve' || t === 'ritardo') {
          const m = parseOrarioMin((f.oraEntrata && f.oraEntrata.value) || '');
          pv.textContent = m !== null && m >= 480 ? `Ritardo calcolato dalle 08:00: ${fmtMinOre(m - 480)}` : '';
        } else if (t === 'uscita') {
          const mu = parseOrarioMin((f.oraUscita && f.oraUscita.value) || '');
          const mf = parseOrarioMin((f.oraFineGiorno && f.oraFineGiorno.value) || '');
          pv.textContent = mu !== null && mf !== null && mf > mu ? `Ore perse calcolate: ${fmtMinOre(mf - mu)}` : '';
        } else {
          pv.textContent = 'Giornata impostata a 4 ore (le assenze di questo giorno useranno 4 ore).';
        }
      };
      const renderDyn = () => {
        const t = f.tipo.value;
        const asmToday = (S.assenze || []).some(x => x.tipo === 'assemblea' && x.data === f.data.value);
        if (t === 'assenza') {
          dyn.innerHTML = `<label>Ore della giornata (es. 6 normale, 4 assemblea)<input name="oreGiorno" type="number" step="0.5" min="0.5" max="12" value="${existing ? existing.oreGiorno : (asmToday ? 4 : 6)}"></label>`;
          f.oreGiorno.oninput = updPrev;
        } else if (t === 'ritardo_breve') {
          dyn.innerHTML = `<label>Ora di entrata (tra 08:00 e 08:20)<input name="oraEntrata" type="time" min="08:00" max="08:20" value="${dv.oraEntrata || '08:10'}"></label>`;
          f.oraEntrata.oninput = updPrev;
        } else if (t === 'ritardo') {
          dyn.innerHTML = `<label>Ora di entrata (es. 09:20)<input name="oraEntrata" type="time" value="${dv.oraEntrata || '09:20'}"></label>`;
          f.oraEntrata.oninput = updPrev;
        } else if (t === 'uscita') {
          dyn.innerHTML = `<div class="grid2"><label>Ora di uscita<input name="oraUscita" type="time" value="${dv.oraUscita || '12:00'}"></label><label>Ora fine lezioni di oggi<input name="oraFineGiorno" type="time" value="${dv.oraFineGiorno || '14:00'}"></label></div>`;
          f.oraUscita.oninput = updPrev; f.oraFineGiorno.oninput = updPrev;
        } else {
          dyn.innerHTML = '';
        }
        updPrev();
      };
      f.tipo.onchange = renderDyn;
      f.data.onchange = () => { if (f.tipo.value === 'assenza' && !existing) renderDyn(); };
      renderDyn();
    }
  );
}

async function delAssenza(id) {
  const a = (rawState.assenze || []).find(x => x.id === id && !x.deletedAt);
  if (!a) return;
  if (!await conferma('Eliminare voce Agenda?', `Rimuovere ${AG_LABEL[a.tipo].nome} del ${fmtData(a.data)}?`, { okLabel: 'Elimina', danger: true })) return;
  Object.assign(a, markDeleted(a, meta.deviceId));
  await agg({ queueItems: [{ col: 'assenze', id: a.id, data: a }] });
  if (SH.classList.contains('on') && ricarica) ricarica();
  avviso('Voce spostata nel cestino.', {
    onUndo: async () => {
      Object.assign(a, restoreDeleted(a, meta.deviceId));
      await agg({ queueItems: [{ col: 'assenze', id: a.id, data: a }] });
      if (SH.classList.contains('on') && ricarica) ricarica();
    }
  });
}

function meseSheet(chiave) {
  const [a, m] = chiave.split('-').map(Number), ix = datiGiorni(), OG = oggi();
  const vm = S.voti.filter(v => v.data.startsWith(chiave)), em = S.eventi.filter(e => e.data.startsWith(chiave));
  const nev = s => em.filter(e => e.tipo === 'verifica' && statoEvento(e, S.voti, OG) === s).length, med = mediaRaw(vm);
  const serie = [...new Set(vm.map(v => v.data))].sort().map(d => ({ data: d, valore: mediaGiorno(vm, d) }));
  apri(`<h2>${MESI[m - 1]} ${a}</h2><div class="sum"><div><b class="${st(med)}" style="color:var(--c)">${fmt(med)}</b><span>Media del mese</span></div><div><b>${vm.length}</b><span>Voti</span></div><div><b>${nev('programmata')}</b><span>Verifiche programmate</span></div><div><b>${nev('da valutare')}</b><span>Verifiche da valutare</span></div><div><b>${em.filter(e => e.tipo === 'obiettivo').length}</b><span>Obiettivi</span></div></div>
${serie.length > 1 ? `<p class="lb">Medie giornaliere</p>${spark(serie, 'var(--ac)')}` : ''}<p class="lb" style="margin-top:16px">Tocca un giorno</p>${griglia(a, m, ix, true)}<div class="rw"><button class="btn" data-a="cl">Chiudi</button></div>`);
}

function giornoSheet(d, dalMese) {
  const vv = S.voti.filter(v => v.data === d), ee = S.eventi.filter(e => e.data === d), ag = (S.assenze || []).filter(a => a.data === d), OG = oggi();
  const evr = e => {
    const s = statoEvento(e, S.voti, OG), m = e.materiaId && matById(e.materiaId);
    return `<div class="evr ${evCls(s)}">${evSvg(e)}<div class="d"><span><b>${esc(e.titolo)}</b></span><small>${e.tipo}${m ? ' · ' + esc(m.nome) : ''}</small></div>${s ? `<span class="tag">${s}</span>` : ''}${s === 'da valutare' ? `<button class="btn sm pri" data-a="ivo" data-id="${e.id}">Inserisci voto</button>` : ''}${ib('eev', e.id, 'edit', 'Modifica evento')}${ib('dev', e.id, 'trash', 'Elimina evento')}</div>`;
  };
  const agr = a => {
    const info = AG_LABEL[a.tipo] || { sig: '?', nome: a.tipo };
    return `<div class="li"><b class="ag-badge ${a.tipo}">${info.sig}</b><div class="d"><span><b>${info.nome}</b>${a.motivazione ? `: ${esc(a.motivazione)}` : ' · <em class="mu">Nessuna motivazione</em>'}</span><small>${a.minuti ? fmtMinOre(a.minuti) : (a.tipo === 'assemblea' ? '4 ore' : '')}</small></div>${ib('edAg', a.id, 'edit', 'Modifica')}${ib('delAg', a.id, 'trash', 'Elimina')}</div>`;
  };
  apri(`<h2>${fmtData(d)}</h2>${dalMese ? `<button class="btn sm" data-a="mese" data-id="${dalMese}">← ${MESI[+dalMese.slice(5) - 1]}</button>` : ''}
<h3 class="sec">Agenda (assenze, ritardi, uscite)</h3>${ag.length ? ag.map(agr).join('') : '<p class="mu">Nessuna annotazione.</p>'}
<h3 class="sec">Voti</h3>${vv.length ? vv.map(v => { const m = matById(v.materiaId); return `<p class="lb" style="margin:8px 0 0">${esc(m ? m.nome : 'Materia rimossa')}</p>${riga(v)}`; }).join('') : '<p class="mu">Nessun voto.</p>'}
<h3 class="sec">Eventi</h3>${ee.length ? ee.map(evr).join('') : '<p class="mu">Nessun evento.</p>'}
<div class="rw"><button class="btn" data-a="newAgDay" data-id="${d}">+ Agenda</button><button class="btn" data-a="nevDay" data-id="${d}">Nuovo evento</button><button class="btn" data-a="cl">Chiudi</button></div>`);
  ricarica = () => giornoSheet(d, dalMese);
}

function formEvento(id, dataPre, returnToDay = null) {
  const ev = id ? rawState.eventi.find(x => x.id === id && !x.deletedAt) : null;
  const dv = ev || { tipo: 'verifica', titolo: '', data: dataPre || oggi(), materiaId: null };
  const back = returnToDay ? () => giornoSheet(returnToDay, returnToDay.slice(0, 7)) : null;
  scheda(ev ? 'Modifica evento' : 'Nuovo evento',
    `<label>Tipo<select name="tipo">${opt([['verifica', 'Verifica'], ['compito', 'Compito'], ['obiettivo', 'Obiettivo'], ['altro', 'Altro']], dv.tipo)}</select></label>
<label>Titolo<input name="titolo" maxlength="60" value="${esc(dv.titolo)}"></label><div class="grid2"><label>Data<input type="date" name="data" value="${dv.data}"></label>
<label>Materia (facoltativa)<select name="mat">${opt([['', 'Nessuna'], ...S.materie.map(m => [m.id, esc(m.nome)])], dv.materiaId || '')}</select></label></div>`,
    async f => {
      const t = pulisci(f.titolo.value);
      if (!t) return 'Il titolo è obbligatorio.';
      if (t.length > 60) return 'Il titolo può avere al massimo 60 caratteri.';
      if (!dataValida(f.data.value)) return 'Inserisci una data valida.';
      const o = { tipo: f.tipo.value, titolo: t, data: f.data.value, materiaId: f.mat.value || null };
      if (ev) {
        Object.assign(ev, touchEntity({ ...ev, ...o }, meta.deviceId));
        await agg({ queueItems: [{ col: 'eventi', id: ev.id, data: ev }] });
      } else {
        const ne = touchEntity({ id: nid(), votoId: null, ...o, deletedAt: null }, meta.deviceId);
        rawState.eventi.push(ne);
        await agg({ queueItems: [{ col: 'eventi', id: ne.id, data: ne }] });
      }
    },
    null,
    'Salva',
    back
  );
}

async function delEvento(id) {
  const ev = rawState.eventi.find(x => x.id === id && !x.deletedAt);
  if (!ev) return;
  if (!await conferma('Eliminare evento?', `L'evento «${ev.titolo}» verrà spostato nel cestino. Potrai ripristinarlo.`, { okLabel: 'Sposta nel cestino', danger: true })) return;
  Object.assign(ev, markDeleted(ev, meta.deviceId));
  await agg({ queueItems: [{ col: 'eventi', id: ev.id, data: ev }] });
  if (SH.classList.contains('on') && ricarica) ricarica();
  avviso('Evento spostato nel cestino.', {
    onUndo: async () => {
      Object.assign(ev, restoreDeleted(ev, meta.deviceId));
      await agg({ queueItems: [{ col: 'eventi', id: ev.id, data: ev }] });
      if (SH.classList.contains('on') && ricarica) ricarica();
    }
  });
}

/* ============ SIMULATORE (in memoria, mai salvato) ============ */
const SIMS = { n: 3, ver: [] }, PESI2 = Array.from({ length: 10 }, (_, k) => [(k + 1) / 2, fv((k + 1) / 2)]);
const simReset = () => { SIMS.n = 3; SIMS.ver = Array.from({ length: 10 }, () => ({ materiaId: S.materie[0] ? S.materie[0].id : '', peso: 1, valore: 6, attiva: false })); };
const verAttive = () => SIMS.ver.slice(0, SIMS.n).filter(v => v.attiva && S.materie.some(m => m.id === v.materiaId));
const simAttiva = () => verAttive().length > 0;
const simulaAttiva = () => {
  const p = periodoDaData(oggi(), I().inizioPentamestre);
  return simula(S, verAttive().map(v => ({ materiaId: v.materiaId, valore: v.valore, peso: v.peso, periodo: p })));
};
const bannerSim = () => simAttiva() ? '<div class="bn gl"><span><b>Simulazione attiva</b>: i valori reali restano invariati</span><button class="btn sm" data-v="sim">Apri simulatore</button><button class="btn sm" data-a="simz">Azzera</button></div>' : '';
const simOut = x => { const t = etichettaVoto(x, I().modificatore); return fmt(x) + (t ? ` <small>${t}</small>` : ''); };

function vSim() {
  if (!S.materie.length) return '<div class="empty gl"><h2>Nessuna materia</h2><p>Aggiungi almeno una materia con il pulsante +, poi torna qui per simulare i voti.</p></div>';
  SIMS.ver.forEach(v => { if (!S.materie.some(m => m.id === v.materiaId)) v.materiaId = S.materie[0].id; });
  const righe = SIMS.ver.slice(0, SIMS.n).map((v, i) => {
    const m = matById(v.materiaId);
    return `<div class="sim-card${v.attiva ? ' on' : ''}" style="border-left:4px solid ${m ? m.colore : 'var(--ac)'}">
      <div class="row"><label>Prova ${i + 1}<select data-sv="${i}" data-sf="materiaId">${opt(S.materie.map(x => [x.id, esc(x.nome)]), v.materiaId)}</select></label><label>Peso<select data-sv="${i}" data-sf="peso">${opt(PESI2, v.peso)}</select></label></div>
      <div class="sl"><input type="range" min="2" max="10" step="0.25" value="${v.valore}" data-sv="${i}" data-sf="valore" aria-label="Voto della verifica ${i + 1}"><output id="sl${i}" class="${v.attiva ? '' : 'off'}">${simOut(v.valore)}</output></div>
    </div>`;
  }).join('');
  return `<div class="sim-layout">
    <section class="pan gl">
      <h3>Simulatore voti</h3>
      <p class="mu">Muovi un cursore per attivare la prova. Nessuna modifica viene salvata.</p>
      <div class="seg" role="group" aria-label="Numero di verifiche simulate">${[3, 5, 10].map(n => `<button data-a="simn" data-id="${n}" aria-pressed="${SIMS.n === n}">${n} prove</button>`).join('')}</div>
      ${righe}
      <div class="rw"><button class="btn" data-a="simz">Azzera simulazione</button></div>
    </section>
    <section class="pan gl sim-sticky">
      <h3>Media finale stimata</h3>
      <div class="fin"><div id="simRing"></div><div><b id="sfin">—</b><div id="sdl" style="margin-top:4px"></div></div></div>
      <div class="imp" id="simp" role="img" aria-label="Impatto sul voto finale, scala da 0 a 10"><i></i><u></u></div>
      <div id="simres"></div>
    </section>
  </div>`;
}

function simBarre(sim) {
  const L = [...S.materie].sort((a, b) => a.nome.localeCompare(b.nome, 'it'));
  return `<svg class="sg2" viewBox="0 0 340 ${L.length * 40 + 4}" role="img" aria-label="Media Anno reale e simulata per materia">${L.map((m, i) => {
    const d = sim.materie[m.id], y = i * 40 + 2, r = d.prima.anno, s = d.dopo.anno;
    return `<g><text x="0" y="${y + 16}" font-size="12">${esc(m.nome.slice(0, 14))}</text>${r === null ? '' : `<rect class="${st(r)}" x="100" y="${y + 2}" width="${(r * 15).toFixed(1)}" height="12" rx="3" fill="var(--c)" opacity=".4"/>`}${s === null ? '' : `<rect class="${st(s)}" x="100" y="${y + 18}" width="${(s * 15).toFixed(1)}" height="12" rx="3" fill="var(--c)"/>`}<text x="256" y="${y + 26}" font-size="11">${fmt(r)} → ${fmt(s)}</text></g>`;
  }).join('')}</svg><p class="mu">Barra chiara: media reale. Barra piena: media simulata.</p>`;
}

let rafSim = 0, tFin = 0;
function simRis() {
  const fe = $('#sfin'); if (!fe) return;
  const ver = verAttive(), sim = simulaAttiva(), g = sim.generale, dl = g.delta.anno, fin = sim.votoFinale;
  const nulla = !ver.length || ((dl === null || Math.abs(dl) < 1e-9) && Object.values(sim.materie).every(x => x.delta.anno === null || Math.abs(x.delta.anno) < 1e-9));
  const tx = fmt(fin); if (fe.textContent !== tx) { fe.textContent = tx; fe.classList.add('chg'); clearTimeout(tFin); tFin = setTimeout(() => fe.classList.remove('chg'), 200); }
  const ringEl = $('#simRing'); if (ringEl) ringEl.innerHTML = anello(fin);
  $('#sdl').innerHTML = nulla ? 'Nessun cambiamento' : `Reale ${fmt(g.prima.anno)} · <span class="m ${dl === null ? 'nv' : dl > 0 ? 'ok' : dl < 0 ? 'ba' : 'nv'}">${dl === null ? 'nuova media' : (dl >= 0 ? '+' : '−') + fmt(Math.abs(dl))}</span>`;
  const a = g.prima.anno === null ? (fin === null ? 0 : fin) : g.prima.anno, b = fin === null ? 0 : fin, ip = $('#simp');
  ip.className = 'imp ' + (nulla || b === a ? 'nv' : b > a ? 'ok' : 'ba');
  ip.style.setProperty('--x', Math.min(a, b) * 10 + '%'); ip.style.setProperty('--s', Math.abs(b - a) / 10); ip.style.setProperty('--r', a * 10 + '%');
  const ob = S.materie.filter(m => m.obiettivo !== null).sort((x, y) => x.nome.localeCompare(y.nome, 'it')).map(m => {
    const o = sim.obiettivi[m.id];
    return `<div class="li"><div class="d"><span>${esc(m.nome)}</span><small>Obiettivo ${fmt(m.obiettivo)}</small></div>${o.mancano === null ? '<span class="ob nv">Nessun voto</span>' : o.raggiunto ? '<span class="ob ok glow">Raggiunto nella simulazione</span>' : `<span class="ob wa">Mancano ${fmt(o.mancano)}</span>`}</div>`;
  }).join('');
  $('#simres').innerHTML = simBarre(sim) + `<h3 class="sec">Obiettivi</h3>${ob || '<p class="mu">Imposta un obiettivo nel dettaglio di una materia per vederlo qui.</p>'}`;
}

/* ============ MACCHINA DEL TEMPO ============ */
const generaliDati = d => { const gr = d.materie.map(m => d.voti.filter(v => v.materiaId === m.id)); return ['anno', 'tri', 'pen'].map(l => mediaGenerale(gr, l, d.impostazioni.criterioGenerale)); };
const annoMat = (d, m) => mediaRaw(d.voti.filter(v => v.materiaId === m.id));

function tempo() {
  const el = $('#mt'); if (!el) return;
  const OG = oggi(), q = U.mt, D = q.rif || dataTreMesiPrima(OG), C = q.conf === 'oggi' ? OG : (q.altra || OG);
  const msg = t => { el.innerHTML = `<div class="res nv">${t}</div>`; };
  if (!dataValida(D) || !dataValida(C)) return msg('Scegli date valide.');
  if (D > OG || C > OG) return msg('Non puoi scegliere una data futura.');
  if (C < D) return msg('La data di confronto deve essere successiva alla data di riferimento.');
  const r = ricostruisciAData(S, D);
  if (!r.voti.length) return msg('Nessun dato in questa data');
  const c = ricostruisciAData(S, C), gR = generaliDati(r), gC = generaliDati(c);
  const dl = (x, y) => x === null || y === null ? '—' : (y - x >= 0 ? '+' : '−') + fmt(Math.abs(y - x)), cl = (x, y) => x === null || y === null ? 'nv' : y > x ? 'ok' : y < x ? 'ba' : 'nv';
  const riga2 = (et, x, y) => `<tr><th scope="row">${et}</th><td class="${st(x)} x">${fmt(x)}</td><td class="${st(y)} x">${fmt(y)}</td><td class="${cl(x, y)} x">${dl(x, y)}</td></tr>`;
  const top = S.materie.map(x => ({ x, v: annoMat(r, x) })).filter(y => y.v !== null).sort((a, b) => b.v - a.v).slice(0, 3);
  const ob = S.materie.filter(x => x.obiettivo !== null && annoMat(r, x) !== null && annoMat(r, x) >= x.obiettivo);
  const svolte = r.eventi.filter(e => e.tipo === 'verifica' && e.votoId && r.voti.some(v => v.id === e.votoId)).length;
  const imp = S.materie.flatMap(x => impattoVoti(S, x.id, D, C).map(i => ({ ...i, mat: x }))).sort((a, b) => Math.abs(b.impatto ?? 0) - Math.abs(a.impatto ?? 0)).slice(0, 10);
  el.innerHTML = `<div class="sum"><div><b>${fmt(gR[0])}</b><span>Generale Anno al ${fmtData(D)}</span></div><div><b>${fmt(gR[1])}</b><span>Trimestre</span></div><div><b>${fmt(gR[2])}</b><span>Pentamestre</span></div><div><b>${svolte}</b><span>Verifiche svolte</span></div></div>
<p class="lb">Materie più forti al ${fmtData(D)}</p>${top.map(y => `<div class="li ${st(y.v)}"><b class="vv">${fmt(y.v)}</b><div class="d">${esc(y.x.nome)}</div></div>`).join('')}
<p class="lb" style="margin-top:12px">Obiettivi raggiunti al ${fmtData(D)}</p><p>${ob.length ? ob.map(x => esc(x.nome)).join(', ') : '<span class="mu">Nessuno</span>'}</p>
<p class="lb" style="margin-top:12px">Confronto</p><div class="scr"><table class="tt"><tr><th></th><th>${fmtData(D)}</th><th>${fmtData(C)}</th><th>Delta</th></tr>${riga2('Generale Anno', gR[0], gC[0])}${riga2('Generale Trim.', gR[1], gC[1])}${riga2('Generale Pent.', gR[2], gC[2])}${S.materie.map(x => riga2(esc(x.nome) + ' (Anno)', annoMat(r, x), annoMat(c, x))).join('')}</table></div>
<p class="lb" style="margin-top:12px">Voti che spiegano il cambiamento</p><p class="mu">Impatto = media della materia con il voto meno media senza.</p>${imp.length ? imp.map(i => `<div class="li ${i.impatto === null ? 'nv' : i.impatto > 0 ? 'ok' : i.impatto < 0 ? 'ba' : 'nv'}"><b class="vv">${i.impatto === null ? '—' : (i.impatto >= 0 ? '+' : '−') + fmt(Math.abs(i.impatto))}</b><div class="d"><span>${esc(i.mat.nome)}: voto ${fv(i.voto.valore)}${i.voto.descrizione ? ' · ' + esc(i.voto.descrizione) : ''}</span><small>${fmtData(i.voto.data)}</small></div></div>`).join('') : '<p class="mu">Nessun voto tra le due date.</p>'}`;
}

/* ============ DASHBOARD, DNA, WRAPPED ============ */
const SUBJECT_ICONS = [
  [/matem|geometr|algebra|analis/, '📐'],
  [/italian|letterat|grammat|latino|greco/, '📖'],
  [/storia|filosof/, '🏛️'],
  [/inglese|frances|spagnol|tedesc|lingua/, '🗣️'],
  [/progett|costruz|impiant|architet/, '🏗️'],
  [/topograf|geograf|cartograf/, '🧭'],
  [/motor|sport|ginnast/, '🏃'],
  [/civica|diritto|econom/, '⚖️'],
  [/inform|coding|sistemi|reti/, '💻'],
  [/fisic|chimic|scienz|biolog/, '🧪'],
  [/arte|disegn|storia dell/, '🎨'],
  [/music/, '🎵']
];
const subjectIcon = nome => {
  const n = norm(nome);
  const hit = SUBJECT_ICONS.find(([re]) => re.test(n));
  return hit ? hit[1] : '📚';
};

function cardMateria({ m, v, me }, SM) {
  const s = st(me.anno), sm = SM ? SM.materie[m.id].dopo : {};
  const delta = me.tri !== null && me.pen !== null ? me.pen - me.tri : null;
  const deltaHtml = delta !== null ? `<span class="m ${delta > 0.05 ? 'ok' : delta < -0.05 ? 'ba' : 'nv'}">Δ ${delta >= 0 ? '+' : '−'}${fmt(Math.abs(delta))}</span>` : '';
  const hitObj = m.obiettivo !== null && me.anno !== null && me.anno >= m.obiettivo;
  const objHtml = m.obiettivo !== null ? `<span class="obj-pill${hitObj ? ' hit' : ''}" title="Obiettivo materia">${hitObj ? '✓' : '🎯'} ${fv(m.obiettivo)}</span>` : '';
  const gCount = v.filter(x => x.tipo === 'giustifica').length;
  const gHtml = gCount ? `<span class="giust-pill" title="Giustifiche (non fanno media)">${gCount} G</span>` : '';
  return `<article class="card gl" style="--a:${m.colore}"><header><button class="lk" data-a="det" data-id="${m.id}"><span class="sub-ico" aria-hidden="true">${subjectIcon(m.nome)}</span><span>${esc(m.nome)}</span></button>${objHtml}</header><div class="avgs">${mb('Anno', me.anno, 1, sm.anno)}<div class="two">${mb('Trimestre', me.tri, 0, sm.tri)}${mb('Pentamestre', me.pen, 0, sm.pen)}</div></div><div class="bar ${s}" role="progressbar" aria-label="Media Anno" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${me.anno === null ? 0 : arr2(me.anno)}"><i style="--p:${me.anno === null ? 0 : Math.min(me.anno / 10, 1)}"></i></div><div class="meta"><span class="badge ${s}">${STATI[s]}</span>${trendPill(v)}${gHtml}${deltaHtml}<button class="btn sm" data-a="simQuick" data-id="${m.id}">Se prendo...</button></div>${spark(v, m.colore)}</article>`;
}
const raggiunto = x => x.m.obiettivo !== null && x.me.anno !== null && x.me.anno >= x.m.obiettivo;

function graficoMensile(sm, hid) {
  const W = 360, H = 200, l = 26, r = 8, t = 10, b = 22, n = sm.mesi.length, att = S.materie.filter(m => !hid.has(m.id));
  const vals = [...sm.gen, ...att.flatMap(m => sm.mat[m.id])].filter(v => v !== null);
  if (!vals.length) return '<p class="mu">Nessun voto in questo anno scolastico.</p>';
  const lo = Math.max(0, Math.floor(Math.min(5, ...vals)) - 1), x = i => l + i * (W - l - r) / (n - 1), y = v => t + (10 - v) / (10 - lo) * (H - t - b);
  const linea = (serie, col, w, nome) => {
    let out = '', seg = [];
    const chiudi2 = () => { if (seg.length > 1) out += `<polyline fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round" points="${seg.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>`; seg = []; };
    serie.forEach((v, i) => { if (v === null) return chiudi2(); seg.push([x(i), y(v)]); out += `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${w + 1}" fill="${col}"><title>${esc(nome)}, ${MESI[sm.mesi[i].mese - 1]}: ${fmt(v)}</title></circle>`; });
    chiudi2(); return out;
  };
  let g = ''; for (let k = lo; k <= 10; k++) g += `<line class="gl2" x1="${l}" x2="${W - r}" y1="${y(k)}" y2="${y(k)}"/><text x="${l - 5}" y="${y(k) + 4}" text-anchor="end">${k}</text>`;
  return `<svg class="cg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Media ponderata mensile dell'anno scolastico">${g}<line x1="${l}" x2="${W - r}" y1="${y(6)}" y2="${y(6)}" stroke="var(--ok)" stroke-dasharray="5 4"/>${sm.mesi.map((q, i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${MESI[q.mese - 1][0]}</text>`).join('')}${att.map(m => linea(sm.mat[m.id], m.colore, 1.5, m.nome)).join('')}${linea(sm.gen, 'var(--tx)', 3, 'Generale')}</svg>`;
}

const WT = { 'media-generale': 'Media generale', materie: 'Materie', 'voti-recenti': 'Voti recenti', 'grafico-andamento': 'Andamento mensile', obiettivi: 'Obiettivi', 'calendario-prossimi': 'Prossimi 14 giorni', dna: 'DNA scolastico' };
const titolo = (id, h) => `<h3 class="wt">${WT[id]}</h3>${h}`;
const WR = {
  'media-generale': c => { const sg = c.SM ? c.SM.generale.dopo : {}; return `<section class="hero gl">${anello(c.G[0])}<div class="gen">${mb('Generale Anno', c.G[0], 1, sg.anno)}${mb('Trimestre', c.G[1], 0, sg.tri)}${mb('Pentamestre', c.G[2], 0, sg.pen)}</div></section>`; },
  materie: c => {
    const dir = U.ho === 'asc' ? 1 : -1;
    const ord = [...c.L].sort(
      U.ho === 'nome' ? perNome
        : U.ho === 'nvoti' ? (a, b) => (b.v.length - a.v.length) || perNome(a, b)
          : (a, b) => {
            const x = a.me.anno, y = b.me.anno;
            if (x === null || y === null) return x === y ? perNome(a, b) : x === null ? 1 : -1;
            return (x - y) * dir || perNome(a, b);
          }
    );
    return titolo('materie', `<label class="srt">Ordina le materie<select data-u="ho" data-f="r">${opt([['nome', 'Per nome'], ['nvoti', 'Più voti'], ['asc', 'Media crescente'], ['desc', 'Media decrescente']], U.ho)}</select></label><div class="grid">${ord.map(x => cardMateria(x, c.SM)).join('')}</div>`);
  },
  'voti-recenti': () => {
    const tutti = [...S.voti].sort((a, b) => cmpData(b, a));
    const rec = tutti.slice(0, 5);
    return titolo('voti-recenti', rec.length ? `<div class="rec gl">${rec.map(v => {
      const m = matById(v.materiaId);
      return `<div class="li ${v.tipo === 'giustifica' ? 'nv' : st(v.valore)}">${votoBadge(v)}<div class="d"><span>${esc(m ? m.nome : 'Materia')}${v.descrizione ? ': ' + esc(v.descrizione) : v.tipo === 'giustifica' ? ': Giustifica' : ''}</span><small>${fmtData(v.data)}</small></div></div>`;
    }).join('')}${tutti.length > 5 ? `<div class="rw" style="margin-top:8px;justify-content:center"><button class="btn sm" data-a="allRecent">Vedi tutti (${tutti.length})</button></div>` : ''}</div>` : '<p class="mu">Ancora nessun voto.</p>');
  },
  'grafico-andamento': () => {
    const sm = serieMensili(S, annoScolasticoDi(oggi()));
    const chip = [...S.materie].sort((a, b) => a.nome.localeCompare(b.nome, 'it')).map(m => `<button class="chip" style="--a:${m.colore}" data-a="chip" data-id="${m.id}" aria-pressed="${!U.gr.has(m.id)}">${esc(m.nome)}</button>`).join('');
    return titolo('grafico-andamento', `<div class="pan gl" style="padding:12px"><div class="chips">${chip}</div>${graficoMensile(sm, U.gr)}<p class="mu">Linea spessa: media generale. Tratteggio verde: il 6.</p></div>`);
  },
  obiettivi: c => {
    const o = c.L.filter(x => x.m.obiettivo !== null);
    return titolo('obiettivi', o.length ? `<div class="rec gl">${o.map(x => {
      const me = x.me.anno, ok = raggiunto(x);
      return `<div class="li"><div class="d"><span>${esc(x.m.nome)}</span><small>Obiettivo ${fmt(x.m.obiettivo)} · media ${fmt(me)}</small></div><span class="badge ${ok ? 'ok' : me === null ? 'nv' : 'wa'}">${ok ? 'Raggiunto' : me === null ? 'Nessun voto' : 'Mancano ' + fmt(arr2(x.m.obiettivo - me))}</span></div>`;
    }).join('')}</div>` : '<p class="note gl">Imposta un obiettivo nel dettaglio di una materia.</p>');
  },
  'calendario-prossimi': () => {
    const OG = oggi(), fine = aggiungiGiorni(OG, 14), ev = S.eventi.filter(e => e.data >= OG && e.data <= fine).sort(cmpData);
    return titolo('calendario-prossimi', ev.length ? `<div class="rec gl">${ev.map(e => {
      const s = statoEvento(e, S.voti, OG);
      return `<button class="evb ${evCls(s)}" data-a="giorno" data-id="${e.data}">${evSvg(e)}<span class="d"><b>${esc(e.titolo)}</b><small>${fmtData(e.data)} · ${e.tipo}</small></span>${s ? `<span class="tag">${s}</span>` : ''}</button>`;
    }).join('')}</div>` : '<p class="mu">Nessun evento nei prossimi 14 giorni.</p>');
  },
  dna: () => titolo('dna', '<div class="dnaw gl"><div class="dna" id="dna"></div></div>')
};

function widget(w, c) {
  const nome = WT[w.id], corpo = w.visibile ? WR[w.id](c) : '';
  const barra = U.edit ? `<div class="wbar gl"><button class="ib wh" data-w="${w.id}" aria-label="Riordina ${nome}" title="Trascina per riordinare">${ico('grip')}</button><span class="nm">${nome}</span><button class="btn sm" data-a="wcol" data-id="${w.id}">${w.colonne} ${w.colonne === 1 ? 'colonna' : 'colonne'}</button><button class="btn sm" data-a="wvis" data-id="${w.id}">${w.visibile ? 'Nascondi' : 'Mostra'}</button></div>` : '';
  return `<div class="wdg${w.colonne === 2 ? ' w2' : ''}${w.visibile ? '' : ' off'}" data-wid="${w.id}">${barra}${corpo}</div>`;
}

function vHome() {
  const L = lista();
  if (!L.length) return VUOTO;
  const anni = [...new Set([annoScolasticoDi(oggi()), ...S.voti.map(v => annoScolasticoDi(v.data))])].sort((a, b) => b - a);
  const annoOpts = [['all', 'Tutti gli anni'], ...anni.map(a => [String(a), `A.S. ${a}/${String(a + 1).slice(2)}`])];
  const c = { L, G: generali(L), SM: simAttiva() ? simulaAttiva() : null };
  const ws = U.edit ? widgetsCompleti(I()) : widgetVisibili(I());
  const tb = `<div class="tb">${U.edit ? '<button class="btn pri" data-a="edfine">Fatto</button><button class="btn" data-a="ripr">Ripristina layout</button>' : '<button class="btn" data-a="edit">Personalizza</button>'}<button class="btn" data-a="wrap">School Wrapped</button><button class="btn" data-a="pagella">Pagella rapida</button><button class="btn" data-a="nv">+ Voto rapido</button><select style="width:auto;min-height:44px" aria-label="Filtra anno scolastico" data-u="anno" data-f="r">${opt(annoOpts, U.anno)}</select></div>`;
  return bannerSim() + tb + (ws.length ? `<div class="dash${U.edit ? ' edit' : ''}">${ws.map(w => widget(w, c)).join('')}</div>` : '<p class="note gl">Nessun widget visibile. Premi Personalizza per sceglierli.</p>');
}

const editabili = () => widgetsCompleti(I()).map(w => ({ ...w }));
const salvaWidgets = async l => { I().widgets = l; I().layout = 'personalizzato'; applicaTema(); await agg({ queueSettings: true }); };

function formRipristina() {
  scheda('Ripristina layout', `<label>Layout di partenza<select name="l">${opt(LAYOUTS.filter(x => x !== 'personalizzato').map(x => [x, x[0].toUpperCase() + x.slice(1)]), 'standard')}</select></label>`, async f => {
    const a = applicaLayout(f.l.value);
    Object.assign(I(), { layout: a.layout, widgets: a.widgets, densita: a.densita });
    applicaTema();
    await agg({ queueSettings: true });
  }, null, 'Ripristina');
}

/* ============ IMPOSTAZIONI A SCHEDE (ASPETTO / CLOUD / BACKUP & CESTINO / REGOLE) ============ */
function countTrash() {
  return rawState.materie.filter(m => m.deletedAt).length
    + rawState.voti.filter(v => v.deletedAt).length
    + rawState.eventi.filter(e => e.deletedAt).length;
}

async function impostazioni(tab = settingsTab) {
  settingsTab = tab;
  const trashN = countTrash();
  const tabsHtml = `<div class="set-tabs" role="tablist">
    <button role="tab" data-a="setTab" data-id="aspetto" aria-selected="${tab === 'aspetto'}">Aspetto</button>
    <button role="tab" data-a="setTab" data-id="regole" aria-selected="${tab === 'regole'}">Calcoli</button>
    <button role="tab" data-a="setTab" data-id="cloud" aria-selected="${tab === 'cloud'}">Sync Cloud</button>
    <button role="tab" data-a="setTab" data-id="backup" aria-selected="${tab === 'backup'}">Backup${trashN ? ` (${trashN})` : ''}</button>
  </div>`;

  let body = '';
  const i = I(), cap = x => x[0].toUpperCase() + x.slice(1);

  if (tab === 'aspetto') {
    const presetNames = { minimal: 'Minimal', professionale: 'Professionale', gaming: 'Gaming', neon: 'Neon', gengar: 'Gengar (Viola & Nero)', custom: 'Personalizzato' };
    const ct = i.customTheme || {};
    body = `<div class="grid2">
      <label>Tema<select data-i="tema">${opt([['scuro', 'Scuro'], ['chiaro', 'Chiaro'], ['sistema', 'Come il sistema']], i.tema)}</select></label>
      <label>Preset stile<select data-i="preset">${opt(PRESETS.map(x => [x, presetNames[x] || cap(x)]), i.preset)}</select></label>
      <label>Densità<select data-i="densita">${opt(DENSITA.map(x => [x, cap(x)]), i.densita)}</select></label>
      <label>Effetti luce<select data-i="effettiLuce">${opt([['attivi', 'Attivi'], ['ridotti', 'Ridotti']], i.effettiLuce)}</select></label>
    </div>
    <div class="sync-card">
      <h3>Sfondo e trasparenza</h3>
      <div class="grid2">
        <label>Immagine di sfondo<select data-i="wallpaper">${opt([['none', 'Nessuno (colore pieno)'], ['gengar', 'Pokemon Gengar'], ['custom', 'Foto personalizzata']], i.wallpaper || 'none')}</select></label>
        <label>Opacità card (${Math.round((ct.glass || 0.72) * 100)}%)<input type="range" min="0.35" max="0.95" step="0.05" data-ct="glass" value="${ct.glass || 0.72}"></label>
      </div>
      <div class="rw" style="justify-content:flex-start;margin-top:4px">
        <button type="button" class="btn sm" id="btnPickBg">Carica foto sfondo dal dispositivo</button>
        <input type="file" id="bgFile" accept="image/*" hidden>
      </div>
    </div>
    ${i.preset === 'custom' ? `<div class="sync-card">
      <h3>Crea il tuo tema personalizzato</h3>
      <div class="grid2">
        <label>Sfondo alto<input type="color" data-ct="bg1" value="${ct.bg1 || '#07050c'}"></label>
        <label>Sfondo basso<input type="color" data-ct="bg2" value="${ct.bg2 || '#130a24'}"></label>
        <label>Colore card<input type="color" data-ct="s2" value="${ct.s2 || '#171026'}"></label>
        <label>Accento 1<input type="color" data-ct="ac" value="${ct.ac || '#a855f7'}"></label>
        <label>Accento 2<input type="color" data-ct="ac2" value="${ct.ac2 || '#f43f5e'}"></label>
        <label>Colore testo<input type="color" data-ct="tx" value="${ct.tx || '#f4efff'}"></label>
      </div>
    </div>` : ''}
    <label>Layout della Home<select data-i="layout">${opt(LAYOUTS.map(x => [x, cap(x)]), i.layout)}</select></label>
    <div class="sync-card">
      <h3>Scarica / Installa app</h3>
      <button type="button" class="btn pri" style="width:100%;margin-bottom:10px" data-a="installApp">${ico('download', 18)} Installa Registro Voti</button>
      <p class="step-note" style="margin:0"><b>Guida — Installa come applicazione:</b><br>
        ${deferredInstallPrompt
          ? 'Il browser è pronto: premi il pulsante qui sopra per installarla subito con la sua icona!'
          : '• <b>Windows (Chrome / Edge):</b> clicca l\'icona di installazione nella barra degli indirizzi oppure menu <b>⋮ → Trasmetti, salva e condividi → Installa pagina come app</b> (su Edge: <b>⋯ → App → Installa questo sito come app</b>).<br>• <b>Android (Chrome):</b> menu <b>⋮ → Installa app / Aggiungi a schermata Home</b>.'}
      </p>
    </div>`;
  } else if (tab === 'regole') {
    const [mm, gg] = i.inizioPentamestre.split('-').map(Number);
    const mesi = MESI.map((n, k) => [k + 1, n]);
    body = `<div class="grid2">
      <label>Valore di + e −<input data-i="mod" inputmode="decimal" value="${fv(i.modificatore)}"></label>
      <label>Inizio pentamestre, giorno<input type="number" min="1" max="31" data-i="gg" value="${gg}"></label>
      <label>Mese inizio pentamestre<select data-i="mm">${opt(mesi, mm)}</select></label>
      <label>Soglia sufficienza<input data-i="suf" inputmode="decimal" value="${fv(i.sogliaSufficiente)}"></label>
      <label>Soglia recupero<input data-i="rec" inputmode="decimal" value="${fv(i.sogliaRecupero)}"></label>
    </div>
    <label>Media generale<select data-i="criterioGenerale">${opt([['media-materie', 'Media delle medie per materia'], ['tutti-voti', 'Su tutti i voti']], i.criterioGenerale)}</select></label>
    <p class="err" id="ierr" role="alert"></p>
    <p class="step-note">Le modifiche numeriche vengono applicate quando confermi il campo (Invio o uscita dal campo).</p>`;
  } else if (tab === 'cloud') {
    const loaded = loadFirebaseConfig();
    const pending = (meta.outbox || []).length;
    const statusLabel = {
      disabled: 'Non configurato (solo locale)',
      connecting: 'Connessione al cloud...',
      signed_out: 'Configurato — accedi per sincronizzare',
      syncing: 'Sincronizzazione in corso...',
      synced: 'Sincronizzato in tempo reale',
      offline: 'Offline (modifiche salvate in coda)',
      error: 'Errore di connessione/permessi'
    }[syncState.status] || syncState.status;

    body = `<div class="sync-card">
      <h3>${ico('cloud', 18)} Stato sincronizzazione</h3>
      <p><span class="pill-info ${syncState.status === 'synced' ? 'ok' : syncState.status === 'error' ? 'ba' : 'wa'}">${esc(statusLabel)}</span></p>
      <p class="step-note">
        Dispositivo: <code>${esc(meta.deviceId)}</code><br>
        Ultimo salvataggio locale: <b>${fmtDataOra(meta.lastSavedAt)}</b> (${esc(backendMode)})<br>
        Ultima sincronizzazione cloud: <b>${fmtDataOra(meta.lastSyncedAt)}</b><br>
        Modifiche in attesa di invio: <b>${pending}</b>
        ${syncState.error ? `<br><span class="err">${esc(syncState.error)}</span>` : ''}
      </p>
      ${syncState.user ? `<div class="rw" style="justify-content:flex-start;margin-top:8px">
        <button class="btn sm pri" data-a="syncNow">Sincronizza ora</button>
        <button class="btn sm" data-a="uploadAll">Invia tutto al cloud</button>
        <button class="btn sm dng" data-a="signOut">Esci (${esc(syncState.user.email || 'Account')})</button>
      </div>` : ''}
    </div>`;

    if (loaded.config && !syncState.user) {
      body += `<div class="sync-card">
        <h3>Account dedicato Registro Voti (${esc(loaded.config.projectId)})</h3>
        <p class="step-note"><b>La tua password Google è al sicuro:</b> qui puoi creare un account indipendente per questa app usando un <b>nome utente qualsiasi</b> (es. <code>mario</code>) oppure la tua email con una <b>password diversa e inventata apposta per il registro</b>.</p>
        <form id="authForm" novalidate>
          <label>Nome utente o Email<input type="text" name="email" placeholder="es. mario oppure tuo@email.it" autocomplete="username"></label>
          <label>Password dedicata (min. 6 caratteri)<input type="password" name="password" placeholder="Password nuova solo per Registro Voti" autocomplete="current-password"></label>
          <p class="err" id="authErr" role="alert"></p>
          <div class="rw" style="justify-content:flex-start">
            <button type="submit" class="btn pri" data-authmode="login">Accedi</button>
            <button type="button" class="btn" id="btnSignUp">Crea nuovo account</button>
          </div>
          <p style="margin:8px 0 0"><button type="button" class="btn sm" id="btnResetPwd">Password dimenticata?</button></p>
        </form>
      </div>`;
    }

    body += `<div class="sync-card">
      <h3>Configurazione Firebase gratuita (Piano Spark)</h3>
      <p class="step-note">${loaded.config ? `Progetto collegato: <b>${esc(loaded.config.projectId)}</b> (origine: ${loaded.source === 'file' ? 'file config.js' : 'salvata in questo browser'}).` : 'Per la sincronizzazione automatica gratuita PC ↔ Android, incolla qui la configurazione web del tuo progetto Firebase Spark (senza carta di credito). Vedi <b>GUIDA-INSTALLAZIONE.md</b>.'}</p>
      <label>Incolla JSON o snippet <code>firebaseConfig</code><textarea id="fbCfgInput" placeholder='{ "apiKey": "...", "authDomain": "...", "projectId": "...", "appId": "..." }'></textarea></label>
      <p class="err" id="cfgErr" role="alert"></p>
      <div class="rw" style="justify-content:flex-start">
        <button class="btn sm pri" id="btnSaveCfg">Salva configurazione</button>
        ${loaded.source === 'settings' ? '<button class="btn sm dng" id="btnClearCfg">Rimuovi configurazione</button>' : ''}
      </div>
    </div>`;
  } else if (tab === 'backup') {
    const snaps = await listSnapshots();
    const trashedMat = rawState.materie.filter(m => m.deletedAt);
    const trashedVoti = rawState.voti.filter(v => v.deletedAt);
    const trashedEv = rawState.eventi.filter(e => e.deletedAt);

    body = `<div class="sync-card">
      <h3>Esporta e importa dati</h3>
      <p class="step-note">Il backup standard è compatibile al 100% con il vecchio file HTML (schema v3). Il backup completo conserva anche il cestino e i metadati di sincronizzazione.</p>
      <div class="grid2">
        <button class="btn pri" data-a="esp">${ico('download', 18)} Esporta JSON</button>
        <button class="btn" data-a="impf">Importa JSON</button>
      </div>
      <div class="rw" style="justify-content:flex-start;margin-top:8px">
        <button class="btn sm" data-a="espFull">Backup completo (+cestino)</button>
        <button class="btn sm" data-a="makeSnap">Crea snapshot locale</button>
      </div>
    </div>
    <div class="sync-card">
      <h3>Snapshot automatici locali (${snaps.length})</h3>
      <p class="step-note">Salvati automaticamente in IndexedDB prima di operazioni importanti.</p>
      ${snaps.length ? snaps.map(sn => `<div class="snap-row">
        <div class="d"><b>${fmtDataOra(sn.createdAt)}</b><small>${esc(sn.reason)} · ${sn.counts.materie} mat., ${sn.counts.voti} voti, ${sn.counts.eventi} ev.</small></div>
        <button class="btn sm" data-a="restoreSnap" data-id="${esc(sn.id)}">${ico('restore', 16)} Ripristina</button>
      </div>`).join('') : '<p class="mu">Nessuno snapshot ancora presente.</p>'}
    </div>
    <div class="sync-card">
      <h3>Cestino (${trashN})</h3>
      <p class="step-note">Gli elementi eliminati restano recuperabili qui e vengono segnalati come cancellati agli altri dispositivi.</p>
      ${!trashN ? '<p class="mu">Il cestino è vuoto.</p>' : `
        ${trashedMat.map(m => `<div class="snap-row"><div class="d"><b>Materia: ${esc(m.nome)}</b><small>Eliminata il ${fmtDataOra(m.deletedAt)}</small></div><button class="btn sm" data-a="restoreItem" data-id="materie:${esc(m.id)}">Ripristina</button><button class="btn sm dng" data-a="purgeItem" data-id="materie:${esc(m.id)}">Elimina</button></div>`).join('')}
        ${trashedVoti.map(v => { const m = rawState.materie.find(x => x.id === v.materiaId); return `<div class="snap-row"><div class="d"><b>Voto ${fv(v.valore)} · ${esc(m ? m.nome : 'Materia')}</b><small>${fmtData(v.data)} · eliminato il ${fmtDataOra(v.deletedAt)}</small></div><button class="btn sm" data-a="restoreItem" data-id="voti:${esc(v.id)}">Ripristina</button><button class="btn sm dng" data-a="purgeItem" data-id="voti:${esc(v.id)}">Elimina</button></div>`; }).join('')}
        ${trashedEv.map(e => `<div class="snap-row"><div class="d"><b>Evento: ${esc(e.titolo)}</b><small>${fmtData(e.data)} · eliminato il ${fmtDataOra(e.deletedAt)}</small></div><button class="btn sm" data-a="restoreItem" data-id="eventi:${esc(e.id)}">Ripristina</button><button class="btn sm dng" data-a="purgeItem" data-id="eventi:${esc(e.id)}">Elimina</button></div>`).join('')}
        <div class="rw"><button class="btn sm dng" data-a="emptyTrash">Svuota cestino definitivamente</button></div>
      `}
    </div>`;
  }

  apri(`<h2>Impostazioni</h2>${tabsHtml}${body}<div class="rw"><button class="btn" data-a="cl">Chiudi</button></div>`, () => {
    if (tab === 'cloud') wireCloudPanel();
    if (tab === 'aspetto') {
      const btnBg = $('#btnPickBg'), bgF = $('#bgFile');
      if (btnBg && bgF) {
        btnBg.onclick = () => bgF.click();
        bgF.onchange = async () => {
          const file = bgF.files[0]; if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            try {
              localStorage.setItem('registroVoti.customBg', String(reader.result));
              I().wallpaper = 'custom';
              applicaTema();
              await agg({ queueSettings: true });
              impostazioni('aspetto');
              avviso('Sfondo personalizzato applicato!', { ok: true });
            } catch (_) {
              avviso('Immagine troppo grande per il browser: usa una foto più leggera (< 2 MB).', 1);
            }
          };
          reader.readAsDataURL(file);
        };
      }
    }
  }, { focus: false });
}

function wireCloudPanel() {
  const saveBtn = $('#btnSaveCfg');
  if (saveBtn) {
    saveBtn.onclick = async () => {
      const parsed = parseFirebaseConfigInput($('#fbCfgInput').value);
      if (!parsed.ok) { $('#cfgErr').textContent = parsed.error; return; }
      const saved = saveFirebaseConfig(parsed.config);
      if (!saved.ok) { $('#cfgErr').textContent = saved.error; return; }
      avviso('Configurazione Firebase salvata. Connessione in corso...', { ok: true });
      await sync.init(saved.config);
      impostazioni('cloud');
    };
  }
  const clearBtn = $('#btnClearCfg');
  if (clearBtn) {
    clearBtn.onclick = async () => {
      if (!await conferma('Scollegare cloud?', 'Questo dispositivo verrà scollegato dalla sincronizzazione. Tutti i dati locali resteranno intatti.', { okLabel: 'Scollega', danger: true })) return;
      clearFirebaseConfig();
      await sync.signOut();
      await sync.init(null);
      impostazioni('cloud');
      avviso('Sincronizzazione scollegata. Dati locali conservati.');
    };
  }
  const authForm = $('#authForm');
  if (authForm) {
    const errEl = $('#authErr');
    const normalizeAuthId = raw => {
      const s = String(raw || '').trim().toLowerCase();
      if (!s) return '';
      if (s.includes('@')) return s;
      return s.replace(/[^a-z0-9._-]/g, '') + '@registro-voti.local';
    };
    authForm.onsubmit = async e => {
      e.preventDefault();
      errEl.textContent = '';
      const email = normalizeAuthId(authForm.elements.email.value);
      const pwd = authForm.elements.password.value;
      if (!email || !pwd) { errEl.textContent = 'Inserisci nome utente (o email) e password.'; return; }
      const res = await sync.signInEmail(email, pwd);
      if (!res.ok) errEl.textContent = res.error;
      else { avviso('Accesso effettuato! Sincronizzazione avviata.', { ok: true }); impostazioni('cloud'); }
    };
    const btnUp = $('#btnSignUp');
    if (btnUp) btnUp.onclick = async () => {
      errEl.textContent = '';
      const email = normalizeAuthId(authForm.elements.email.value);
      const pwd = authForm.elements.password.value;
      if (!email || !pwd) { errEl.textContent = 'Inserisci nome utente (o email) e password (min. 6 caratteri).'; return; }
      const res = await sync.signUpEmail(email, pwd);
      if (!res.ok) errEl.textContent = res.error;
      else { avviso('Account dedicato creato! Dati sincronizzati.', { ok: true }); await sync.queueFullUpload(); impostazioni('cloud'); }
    };
    const btnR = $('#btnResetPwd');
    if (btnR) btnR.onclick = async () => {
      const raw = authForm.elements.email.value.trim();
      if (!raw || !raw.includes('@')) { errEl.textContent = 'Per il reset serve un indirizzo email reale.'; return; }
      const res = await sync.resetPassword(raw);
      if (!res.ok) errEl.textContent = res.error;
      else avviso('Email di ripristino password inviata.', { ok: true });
    };
  }
}

async function impostaCampo(el) {
  const k = el.dataset.i, i = I(), num = s => parseFloat(String(s).replace(',', '.')), q = n => { const x = $(`[data-i=${n}]`); return x ? x.value : ''; };
  let e = '';
  let recalcDirty = [];
  if (['tema', 'preset', 'densita', 'effettiLuce', 'criterioGenerale', 'wallpaper'].includes(k)) {
    i[k] = el.value;
    if (k === 'preset' && el.value === 'gengar') { i.wallpaper = 'gengar'; i.tema = 'scuro'; }
    if (k === 'preset') setTimeout(() => { if (SH.classList.contains('on') && settingsTab === 'aspetto') impostazioni('aspetto'); }, 10);
  } else if (k === 'layout') {
    if (el.value === 'personalizzato') {
      if (!Array.isArray(i.widgets)) i.widgets = widgetsCompleti(i);
      i.layout = el.value;
    } else {
      const a = applicaLayout(el.value);
      Object.assign(i, { layout: a.layout, widgets: a.widgets, densita: a.densita });
      const dEl = $('[data-i=densita]'); if (dEl) dEl.value = a.densita;
    }
  } else if (k === 'mod') {
    const m = num(el.value);
    if (m >= 0.01 && m <= 1) { i.modificatore = m; }
    else e = 'Il valore di + e − deve essere tra 0,01 e 1.';
  } else if (k === 'gg' || k === 'mm') {
    const md = `${p2(q('mm'))}-${p2(q('gg'))}`;
    if (dataMDvalida(md)) { i.inizioPentamestre = md; recalcDirty = ricalcola(true); }
    else e = 'La data di inizio pentamestre non è valida.';
  } else if (k === 'suf' || k === 'rec') {
    const su = num(q('suf')), re = num(q('rec'));
    if (su >= 0 && su <= 10 && re >= 0 && re <= su) { i.sogliaSufficiente = su; i.sogliaRecupero = re; }
    else e = 'Le soglie devono stare tra 0 e 10, con recupero non oltre la sufficienza.';
  }
  const errEl = $('#ierr');
  if (errEl) errEl.textContent = e;
  if (!e) {
    applicaTema();
    await agg({ queueSettings: true, queueItems: recalcDirty });
  }
}

/* ============ RISOLUZIONE CONFLITTI ============ */
function describeEntity(type, item) {
  if (!item) return 'Nessun dato';
  if (item.deletedAt) return `ELIMINATO (${fmtDataOra(item.deletedAt)})`;
  if (type === 'materie') return `${item.nome} · Obiettivo: ${item.obiettivo ?? '—'} · Colore: ${item.colore}`;
  if (type === 'voti') {
    const m = rawState.materie.find(x => x.id === item.materiaId);
    return `Voto ${fv(item.valore)} (peso ${fv(item.peso)}) · ${m ? m.nome : 'Materia'} · ${fmtData(item.data)} · ${item.tipo}${item.descrizione ? ` · "${item.descrizione}"` : ''}`;
  }
  if (type === 'eventi') return `${item.tipo}: ${item.titolo} · ${fmtData(item.data)}`;
  return JSON.stringify(item);
}

function openConflictsSheet() {
  const list = meta.conflicts || [];
  if (!list.length) {
    chiudi();
    return avviso('Nessun conflitto da risolvere.', { ok: true });
  }
  const cards = list.map((c, idx) => `<div class="conflict-card">
    <p class="lb">${esc(c.type)} · ${c.kind === 'delete-vs-edit' ? 'Eliminazione vs Modifica' : 'Modifica simultanea'}</p>
    <div class="conflict-diff">
      <div class="conflict-box"><b>Locale (${fmtDataOra(c.local.updatedAt)})</b>${esc(describeEntity(c.type, c.local))}</div>
      <div class="conflict-box"><b>Cloud (${fmtDataOra(c.remote.updatedAt)})</b>${esc(describeEntity(c.type, c.remote))}</div>
    </div>
    <div class="rw" style="justify-content:flex-start;margin-top:8px">
      <button class="btn sm pri" data-a="resConf" data-id="${idx}:local">Mantieni locale</button>
      <button class="btn sm" data-a="resConf" data-id="${idx}:remote">Mantieni cloud</button>
    </div>
  </div>`).join('');
  apri(`<h2>Conflitti da risolvere (${list.length})</h2><p class="step-note">Scegli la versione corretta per ciascun elemento. La scelta verrà sincronizzata su tutti i dispositivi.</p>${cards}<div class="rw"><button class="btn" data-a="cl">Chiudi</button></div>`, null, { focus: false });
}

async function resolveConflict(spec) {
  const [idxStr, choice] = spec.split(':');
  const idx = parseInt(idxStr, 10);
  const c = (meta.conflicts || [])[idx];
  if (!c) return;
  const chosen = choice === 'local' ? c.local : c.remote;
  const updated = touchEntity({ ...chosen }, meta.deviceId);
  const arr = rawState[c.type];
  const existingIdx = arr.findIndex(x => x.id === c.entityId);
  if (existingIdx >= 0) arr[existingIdx] = updated;
  else arr.push(updated);

  meta = { ...meta, conflicts: meta.conflicts.filter((_, i) => i !== idx) };
  await agg({ queueItems: [{ col: c.type, id: updated.id, data: updated }] });
  avviso('Conflitto risolto e messo in sincronizzazione.', { ok: true });
  if (meta.conflicts.length) openConflictsSheet();
  else chiudi();
}

/* ============ DNA SCOLASTICO ============ */
const DNA = { prev: {}, linee: new Set(), raf: 0 };
function dnaDisegna() {
  const el = $('#dna'); if (!el) return;
  const L = lista().sort((a, b) => b.v.length - a.v.length || perNome(a, b)).slice(0, 20);
  if (!L.length) { el.innerHTML = ''; return; }
  const W = Math.max(240, el.clientWidth || 480);
  const Rmax = Math.min(0.22 * W, W / (2 * Math.sqrt(L.length) + 1.5));
  const pos = impacchetta(L.map(x => ({ id: x.m.id, r: raggioBolla(x.me.anno, Rmax) })), 4), tgt = {};
  pos.forEach(p => { tgt[p.id] = { x: p.x, y: p.y, r: p.r }; });
  const x0 = Math.min(...pos.map(p => p.x - p.r)), x1 = Math.max(...pos.map(p => p.x + p.r));
  const y0 = Math.min(...pos.map(p => p.y - p.r)), y1 = Math.max(...pos.map(p => p.y + p.r)), pd = 14;
  const vw = Math.max(W, x1 - x0 + 2 * pd), cx = (x0 + x1) / 2;
  const ridotto = matchMedia('(prefers-reduced-motion: reduce)').matches, luce = I().effettiLuce === 'attivi', sd = I().preset === 'neon' ? 8 : 3;
  const start = {}; L.forEach(x => { const id = x.m.id; start[id] = ridotto ? tgt[id] : (DNA.prev[id] || { x: tgt[id].x, y: tgt[id].y, r: 0 }); });
  const cfg = configurazioniSbloccate(L.map(x => ({ id: x.m.id, raggiunto: raggiunto(x), x: tgt[x.m.id].x }))), chiavi = new Set(cfg.map(c => c.da + '|' + c.a));
  const bolla = x => {
    const m = x.m, a = start[m.id], t = tgt[m.id], nul = x.me.anno === null, rg = raggiunto(x);
    const lab = t.r >= 34 ? `<text class="bt" y="-2">${esc(m.nome.slice(0, 11))}</text><text class="bn2" y="16">${fmt(x.me.anno)}</text>` : t.r >= 20 ? `<text class="bn2" y="5">${fmt(x.me.anno)}</text>` : '';
    return `<g class="bb ${st(x.me.anno)}" data-a="det" data-id="${m.id}" data-b="${m.id}" transform="translate(${a.x.toFixed(1)} ${a.y.toFixed(1)})" role="button" tabindex="0" aria-label="${esc(m.nome)}: media ${fmt(x.me.anno)}${rg ? ', obiettivo raggiunto' : ''}">${rg ? `<circle class="gc" r="${(a.r + 6).toFixed(1)}"${luce ? ' filter="url(#dg)"' : ''}/>` : ''}<circle class="bc" r="${a.r.toFixed(1)}" fill="${m.colore}" fill-opacity="${nul ? 0.12 : 0.85}" stroke="var(--c)" stroke-width="3"${nul ? ' stroke-dasharray="6 5"' : ''}/>${lab}</g>`;
  };
  el.innerHTML = `<svg viewBox="${(cx - vw / 2).toFixed(1)} ${(y0 - pd).toFixed(1)} ${vw.toFixed(1)} ${(y1 - y0 + 2 * pd).toFixed(1)}" role="group" aria-label="DNA scolastico: una bolla per materia"><defs><filter id="dg" filterUnits="userSpaceOnUse" x="-3000" y="-3000" width="6000" height="6000"><feGaussianBlur stdDeviation="${sd}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${cfg.map(c => `<line class="cfg${DNA.linee.has(c.da + '|' + c.a) ? '' : ' new'}" data-l="${c.da}|${c.a}" pathLength="1"${luce ? ' filter="url(#dg)"' : ''}/>`).join('')}${L.map(bolla).join('')}</svg>${S.materie.length > 20 ? '<p class="mu">Il DNA mostra le prime 20 materie per numero di voti</p>' : ''}`;
  const ap = cur => {
    for (const id in cur) {
      const g = el.querySelector(`[data-b="${id}"]`); if (!g) continue;
      const s = cur[id];
      g.setAttribute('transform', `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`);
      g.querySelector('.bc').setAttribute('r', s.r.toFixed(1));
      const gc = g.querySelector('.gc'); if (gc) gc.setAttribute('r', (s.r + 6).toFixed(1));
    }
    el.querySelectorAll('.cfg').forEach(l => {
      const [a, b] = l.dataset.l.split('|');
      if (cur[a] && cur[b]) { l.setAttribute('x1', cur[a].x.toFixed(1)); l.setAttribute('y1', cur[a].y.toFixed(1)); l.setAttribute('x2', cur[b].x.toFixed(1)); l.setAttribute('y2', cur[b].y.toFixed(1)); }
    });
  };
  ap(start); DNA.linee = chiavi; cancelAnimationFrame(DNA.raf);
  if (ridotto) { DNA.prev = tgt; return; }
  const t0 = performance.now(), loop = now => {
    const k = Math.min(1, (now - t0) / 300), e = 1 - (1 - k) * (1 - k), cur = {};
    for (const id in tgt) cur[id] = interpolaBolla(start[id], tgt[id], e, false);
    ap(cur); DNA.prev = cur; if (k < 1) DNA.raf = requestAnimationFrame(loop);
  };
  DNA.raf = requestAnimationFrame(loop);
}

/* ============ SCHOOL WRAPPED ============ */
const WS = { i: 0, t: null };
function wrapRender() {
  const o = I().wrapped, w = calcolaWrapped(S, o.periodo), t = testiWrapped(S, w, o);
  WS.t = t; WS.i = Math.max(0, Math.min(WS.i, t.slide.length - 1));
  const s = t.slide[WS.i], ultima = WS.i === t.slide.length - 1;
  $('#wprog').innerHTML = t.slide.map((_, k) => `<i class="${k <= WS.i ? 'on' : ''}"></i>`).join('');
  $('#wsl').innerHTML = `<div class="wsl-in"><p class="lb">${esc(s.titolo)}</p><div class="wbig">${esc(s.grande)}</div>${s.righe.map(r => `<p>${esc(r)}</p>`).join('')}${ultima && t.note.length ? `<p class="mu" style="margin-top:16px">Slide saltate: ${t.note.map(esc).join(' · ')}</p>` : ''}</div>`;
}
function wrapVai(d) { WS.i += d; wrapRender(); }
function wrapOpzioni() {
  const w = I().wrapped, voci = [['media', 'Media generale'], ['miglioramento', 'Miglioramento maggiore'], ['stabile', 'Materia più stabile'], ['migliore', 'Voto più alto'], ['obiettivi', 'Obiettivi raggiunti'], ['riepilogo', 'Riepilogo finale']];
  apri(`<h2>Opzioni di School Wrapped</h2><label>Periodo<select data-wi="periodo">${opt([['Anno', 'Anno'], ['Trimestre', 'Trimestre'], ['Pentamestre', 'Pentamestre']], w.periodo)}</select></label><label class="chk"><input type="checkbox" data-wi="nascondiNomi" ${w.nascondiNomi ? 'checked' : ''}>Nascondi i nomi delle materie</label>
${voci.map(([k, t]) => `<label class="chk"><input type="checkbox" data-wi="${k}" ${w.includi[k] ? 'checked' : ''}>${t}</label>`).join('')}<div class="rw"><button class="btn pri" data-a="cl">Fatto</button></div>`);
}
async function wrapCampo(el) {
  const w = I().wrapped, k = el.dataset.wi;
  if (k === 'periodo') w.periodo = el.value;
  else if (k === 'nascondiNomi') w.nascondiNomi = el.checked;
  else w.includi[k] = el.checked;
  await salva({ queueSettings: true });
  WS.i = 0; wrapRender();
}
async function wrapEsporta() {
  const o = I().wrapped, t = testiWrapped(S, calcolaWrapped(S, o.periodo), o);
  if (t.vuoto) return avviso('Nessun dato da esportare in questo periodo.', 1);
  const cs = getComputedStyle(document.documentElement), col = n => cs.getPropertyValue(n).trim() || '#888', FONT = '-apple-system, "Segoe UI", system-ui, sans-serif';
  const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1350; const g = cv.getContext('2d');
  const fondo = g.createLinearGradient(0, 0, 1080, 1350);
  fondo.addColorStop(0, col('--bg1')); fondo.addColorStop(1, col('--bg2'));
  g.fillStyle = fondo; g.fillRect(0, 0, 1080, 1350);
  const lu = g.createRadialGradient(920, 120, 0, 920, 120, 620);
  lu.addColorStop(0, toRgba(col('--ac'), 0.34)); lu.addColorStop(1, toRgba(col('--ac'), 0));
  g.fillStyle = lu; g.fillRect(0, 0, 1080, 1350);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = col('--ac'); g.font = `700 34px ${FONT}`; g.fillText('SCHOOL WRAPPED', 80, 120);
  g.fillStyle = col('--tx'); g.font = `800 66px ${FONT}`; g.fillText(t.slide[0].grande, 80, 205, 920);
  const bl = t.slide.slice(1), passo = Math.min(200, 880 / Math.max(1, bl.length));
  bl.forEach((s, k) => {
    const y = 330 + k * passo;
    g.fillStyle = col('--mu'); g.font = `600 28px ${FONT}`; g.fillText(s.titolo, 80, y, 920);
    g.fillStyle = col('--tx'); g.font = `800 64px ${FONT}`; g.fillText(s.grande, 80, y + 66, 920);
    g.fillStyle = col('--mu'); g.font = `400 28px ${FONT}`; s.righe.slice(0, 2).forEach((r, j) => g.fillText(r, 80, y + 104 + j * 34, 920));
  });
  g.fillStyle = col('--mu'); g.font = `600 30px ${FONT}`; g.fillText('Registro voti', 80, 1290);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  if (!blob) return avviso('Impossibile generare l\'immagine PNG.', 1);
  const file = new File([blob], 'school-wrapped.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'School Wrapped' }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = 'school-wrapped.png'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

/* ============ AZIONI ED EVENTI ============ */
const AZ = {
  plus: () => apri(MENU),
  nm: formMateria,
  nv: () => formVoto(),
  addvMat: id => formVoto(null, { materiaId: id }),
  addGiust: id => formVoto(null, { materiaId: id, giustifica: true }),
  votiOpenMat: id => { U.vo.selMat = id; render(); window.scrollTo(0, 0); },
  votiBack: () => { U.vo.selMat = null; render(); },
  anaPt: id => { U.an.selPt = +id; anaChart(); },
  anaPtClose: () => { U.an.selPt = null; anaChart(); },
  det: dettaglio,
  edv: id => {
    const v = rawState.voti.find(x => x.id === id);
    const day = SH.classList.contains('on') && ricarica && v ? v.data : null;
    formVoto(id, day ? { returnToDay: day } : undefined);
  },
  delv: delVoto,
  delm: delMateria,
  imp: () => impostazioni(settingsTab),
  status: () => impostazioni(loadFirebaseConfig().config ? 'cloud' : 'backup'),
  openCloud: () => impostazioni('cloud'),
  setTab: tab => impostazioni(tab),
  cl: chiudi,
  rep: creaReport,
  allRecent: () => {
    const tutti = [...S.voti].sort((a, b) => cmpData(b, a));
    apri(`<h2>Cronologia voti (${tutti.length})</h2>
<p class="step-note">Tutti i voti in ordine dal più recente al più vecchio.</p>
<div class="rec gl" style="margin-top:8px">${tutti.map(v => {
      const m = matById(v.materiaId);
      return `<div class="li ${v.tipo === 'giustifica' ? 'nv' : st(v.valore)}">${votoBadge(v)}<div class="d"><span><b>${esc(m ? m.nome : 'Materia')}</b>${v.descrizione ? ': ' + esc(v.descrizione) : v.tipo === 'giustifica' ? ': Giustifica' : ''}</span><small>${fmtData(v.data)}${v.tipo !== 'giustifica' && v.peso !== 1 ? ` · peso ${fv(v.peso)}` : ''} · ${v.tipo}</small></div>${ib('edv', v.id, 'edit', 'Modifica voto')}</div>`;
    }).join('')}</div>
<div class="rw"><button class="btn" data-a="cl">Chiudi</button></div>`, null, { focus: false });
  },
  pagella: () => { U.rp = { medie: true, graf: true, voti: false }; creaReport(); },
  simQuick: id => {
    const m = matById(id); if (!m) return;
    const per = periodoDaData(oggi(), I().inizioPentamestre);
    apri(`<h2>Se prendo... (${esc(m.nome)})</h2>
<p class="step-note">Simula un singolo voto futuro senza salvare nulla.</p>
<label>Peso<select id="sqW">${opt(PESI2, 1)}</select></label>
<div class="sl"><input id="sqR" type="range" min="2" max="10" step="0.25" value="7"><output id="sqO">${simOut(7)}</output></div>
<div id="sqRes" class="res" style="margin-top:12px"></div>
<div class="rw"><button class="btn" data-a="cl">Chiudi</button></div>`, () => {
      const rEl = $('#sqR'), wEl = $('#sqW'), oEl = $('#sqO'), resEl = $('#sqRes');
      const upd = () => {
        const val = limitaCursore(parseFloat(rEl.value)), w = parseFloat(wEl.value);
        oEl.innerHTML = simOut(val);
        const sim = simula(S, [{ materiaId: id, valore: val, peso: w, periodo: per }]);
        const dm = sim.materie[id], dg = sim.generale;
        resEl.className = `res ${st(dm.dopo.anno)}`;
        resEl.innerHTML = `Media ${esc(m.nome)}: <b>${fmt(dm.dopo.anno)}</b> (prima ${fmt(dm.prima.anno)})<br><small>Media generale stimata: ${fmt(dg.dopo.anno)}</small>`;
      };
      rEl.oninput = upd; wEl.onchange = upd; upd();
    }, { focus: false });
  },
  chr: () => $('#rv').classList.remove('on'),
  pdf: () => window.print(),
  esp: () => esporta(false),
  espFull: () => esporta(true),
  impf: () => $('#file').click(),
  undo: () => { if (undoHandler) { const fn = undoHandler; undoHandler = null; $('#toast').className = ''; fn(); } },
  tema: async () => {
    I().tema = document.documentElement.dataset.theme === 'dark' ? 'chiaro' : 'scuro';
    applicaTema();
    await salva({ queueSettings: true });
  },
  cy: id => { U.cal += +id; render(); },
  calPer: id => { U.calPer = id; render(); },
  newAg: id => formAssenza(null, id),
  newAgDay: id => formAssenza(null, 'assenza', id),
  edAg: id => formAssenza(id),
  delAg: delAssenza,
  mese: meseSheet,
  giorno: id => giornoSheet(id, id.slice(0, 7)),
  nev: id => formEvento(null, id),
  nevDay: id => formEvento(null, id, id),
  eev: id => {
    const ev = rawState.eventi.find(x => x.id === id);
    const day = SH.classList.contains('on') && ricarica && ev ? ev.data : null;
    formEvento(id, null, day);
  },
  dev: delEvento,
  ivo: id => {
    const e = S.eventi.find(x => x.id === id);
    if (!e) return;
    formVoto(null, { materiaId: e.materiaId, data: e.data, eventoId: e.id, returnToDay: e.data });
  },
  simn: id => { SIMS.n = +id; render(); },
  simz: () => { simReset(); render(); },
  edit: () => { U.edit = true; render(); },
  edfine: () => { U.edit = false; render(); },
  ripr: formRipristina,
  wcol: async id => { const l = editabili(), w = l.find(x => x.id === id); w.colonne = w.colonne === 1 ? 2 : 1; await salvaWidgets(l); },
  wvis: async id => { const l = editabili(), w = l.find(x => x.id === id); w.visibile = !w.visibile; await salvaWidgets(l); },
  chip: id => { if (U.gr.has(id)) U.gr.delete(id); else U.gr.add(id); render(); },
  wrap: () => { WS.i = 0; $('#wr').classList.add('on'); wrapRender(); },
  wchiudi: () => $('#wr').classList.remove('on'),
  wprev: () => wrapVai(-1),
  wnext: () => wrapVai(1),
  wopt: wrapOpzioni,
  wexp: wrapEsporta,
  syncNow: async () => {
    const res = await sync.forceSync();
    if (!res.ok && res.error) avviso(res.error, 1);
    else avviso('Sincronizzazione completata.', { ok: true });
    if (settingsTab === 'cloud' && SH.classList.contains('on')) impostazioni('cloud');
  },
  uploadAll: async () => {
    if (!await conferma('Caricare tutti i dati?', 'Tutti i dati locali verranno inviati al cloud senza eliminare eventuali dati già presenti.', { okLabel: 'Invia tutto' })) return;
    await sync.queueFullUpload();
    avviso('Invio completo avviato.', { ok: true });
    if (settingsTab === 'cloud' && SH.classList.contains('on')) impostazioni('cloud');
  },
  signOut: async () => {
    await sync.signOut();
    avviso('Disconnesso dal cloud. I dati restano salvati su questo dispositivo.');
    impostazioni('cloud');
  },
  makeSnap: async () => {
    const r = await saveSnapshot(rawState, 'manuale');
    avviso(r.ok ? 'Snapshot locale creato.' : 'Impossibile creare lo snapshot.', r.ok ? { ok: true } : 1);
    impostazioni('backup');
  },
  restoreSnap: async id => {
    const snaps = await listSnapshots();
    const sn = snaps.find(x => x.id === id);
    if (!sn) return;
    if (!await conferma('Ripristinare snapshot?', `Verrà ripristinato lo snapshot del ${fmtDataOra(sn.createdAt)} (${sn.counts.materie} materie, ${sn.counts.voti} voti). Lo stato attuale verrà prima salvato come backup automatico.`, { okLabel: 'Ripristina' })) return;
    await saveSnapshot(rawState, 'pre-ripristino');
    rawState = JSON.parse(JSON.stringify(sn.data));
    syncView(); ricalcola(false); applicaTema();
    await agg({ queueSettings: true });
    await sync.queueFullUpload();
    avviso('Snapshot ripristinato!', { ok: true });
    impostazioni('backup');
  },
  restoreItem: async spec => {
    const [col, id] = spec.split(':');
    const item = (rawState[col] || []).find(x => x.id === id);
    if (!item) return;
    Object.assign(item, restoreDeleted(item, meta.deviceId));
    await agg({ queueItems: [{ col, id, data: item }] });
    avviso('Elemento ripristinato dal cestino.', { ok: true });
    impostazioni('backup');
  },
  purgeItem: async spec => {
    const [col, id] = spec.split(':');
    if (!await conferma('Eliminare definitivamente?', 'Questo elemento verrà rimosso per sempre e non sarà più recuperabile.', { okLabel: 'Elimina per sempre', danger: true })) return;
    rawState[col] = (rawState[col] || []).filter(x => x.id !== id);
    await agg({ queueItems: [{ col, id, data: null }] });
    impostazioni('backup');
  },
  emptyTrash: async () => {
    if (!await conferma('Svuotare il cestino?', 'Tutti gli elementi nel cestino verranno eliminati in modo irreversibile.', { okLabel: 'Svuota cestino', danger: true })) return;
    const queue = [];
    for (const col of COLLECTIONS) {
      rawState[col] = rawState[col].filter(x => {
        if (x.deletedAt) { queue.push({ col, id: x.id, data: null }); return false; }
        return true;
      });
    }
    await agg({ queueItems: queue });
    avviso('Cestino svuotato.', { ok: true });
    impostazioni('backup');
  },
  openConflicts: openConflictsSheet,
  resConf: resolveConflict,
  installApp: async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (outcome === 'accepted') avviso('App installata! Troverai l\'icona sul desktop o nella schermata Home.', { ok: true });
      render();
      return;
    }
    apri(`<h2>Installa Registro Voti</h2>
<p class="step-note" style="font-size:14px;color:var(--tx)">Il browser non ha mostrato il popup automatico (di solito succede se è già stata installata, chiusa in precedenza o aperta in un riquadro integrato).</p>
<div class="sync-card">
  <h3>Windows (Chrome / Edge)</h3>
  <p class="step-note">1. Apri questa pagina in una normale finestra di <b>Chrome</b> o <b>Edge</b>.<br>2. Clicca l'icona di installazione nella barra degli indirizzi in alto a destra (oppure menu <b>⋮ → App → Installa Registro Voti</b>).</p>
</div>
<div class="sync-card">
  <h3>Android (Chrome)</h3>
  <p class="step-note">1. Apri il link <code>https://legolas-3.github.io/registro-voti/</code> su <b>Chrome</b>.<br>2. Tocca menu <b>⋮ → Installa app</b> (o <b>Aggiungi a schermata Home</b>).</p>
</div>
<div class="rw"><button class="btn pri" data-a="cl">Ho capito</button></div>`, null, { focus: false });
  },
  dismissInstall: () => { installDismissed = true; render(); },
  dlQuarantine: () => { if (quarantinedData) downloadJson(quarantinedData, `registro-voti-quarantena-${oggi()}.json`); },
  clearQuarantine: async () => {
    if (!await conferma('Chiudere avviso quarantena?', 'Confermi di aver scaricato o controllato il file in quarantena?', { okLabel: 'Chiudi avviso' })) return;
    await clearQuarantine(); quarantinedData = null; render();
  },
  applyLocalBackup: async () => {
    if (!localBackupCandidate) return;
    const o = localBackupCandidate;
    localBackupCandidate = null;
    try { localStorage.setItem('registroVoti.localBackupApplied', '1'); } catch (_) {}
    await executeImportReplace(o);
    avviso(`Caricate ${o.materie.length} materie e ${o.voti.length} voti dal tuo backup!`, { ok: true });
  },
  dismissLocalBackup: () => {
    localBackupCandidate = null;
    try { localStorage.setItem('registroVoti.localBackupApplied', '1'); } catch (_) {}
    render();
  },
  dismissDirty: () => { dirtySinceBackup = false; render(); }
};

document.addEventListener('input', e => {
  const el = e.target;
  if (!el.dataset) return;
  if (el.dataset.sv !== undefined) {
    const v = SIMS.ver[+el.dataset.sv], f = el.dataset.sf;
    if (f === 'valore') { v.valore = limitaCursore(parseFloat(el.value)); v.attiva = true; const o = $('#sl' + el.dataset.sv); o.innerHTML = simOut(v.valore); o.className = ''; }
    else if (f === 'peso') v.peso = parseFloat(el.value);
    else v.materiaId = el.value;
    cancelAnimationFrame(rafSim); rafSim = requestAnimationFrame(simRis);
    return;
  }
  if (el.dataset.ct) {
    I().customTheme = I().customTheme || {};
    I().customTheme[el.dataset.ct] = el.dataset.ct === 'glass' ? parseFloat(el.value) : el.value;
    applicaTema();
    salva({ queueSettings: true });
    return;
  }
  if (el.dataset.wi) { wrapCampo(el); return; }
  // Select in impostazioni applicati immediatamente; input numerici gestiti su change per non disturbare la digitazione
  if (el.dataset.i && el.tagName === 'SELECT') { impostaCampo(el); return; }
  if (el.dataset.u) {
    const [g, k] = el.dataset.u.split('.'), val = el.type === 'checkbox' ? el.checked : el.value;
    if (k) U[g][k] = val; else U[g] = val;
    if (el.dataset.f === 'r') render(); else if (FN[el.dataset.f]) FN[el.dataset.f]();
  }
});

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset && el.dataset.i && el.tagName !== 'SELECT') impostaCampo(el);
});

let drag = null;
document.addEventListener('pointerdown', e => { const hd = e.target.closest && e.target.closest('.wh'); if (!hd) return; drag = hd.closest('.wdg'); drag.classList.add('dragging'); hd.setPointerCapture(e.pointerId); e.preventDefault(); });
document.addEventListener('pointermove', e => {
  if (!drag) return;
  const o = document.elementFromPoint(e.clientX, e.clientY), t = o && o.closest('.wdg');
  if (t && t !== drag && t.parentNode === drag.parentNode) { if (drag.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) t.after(drag); else t.before(drag); }
});
const fineDragW = () => {
  if (!drag) return;
  drag.classList.remove('dragging');
  const ids = [...document.querySelectorAll('.dash .wdg')].map(x => x.dataset.wid);
  drag = null;
  salvaWidgets(editabili().sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)));
};
document.addEventListener('pointerup', fineDragW);
document.addEventListener('pointercancel', fineDragW);

document.addEventListener('keydown', e => {
  const t = e.target, hd = t.closest && t.closest('.wh');
  if (hd && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const l = editabili(), i = l.findIndex(x => x.id === hd.dataset.w), j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    salvaWidgets(l).then(() => { const n = document.querySelector(`[data-w="${hd.dataset.w}"]`); if (n) n.focus(); });
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && t.classList && t.classList.contains('bb')) { e.preventDefault(); AZ.det(t.dataset.id); return; }
  if ($('#wr').classList.contains('on') && !SH.classList.contains('on')) {
    if (e.key === 'ArrowRight') wrapVai(1);
    else if (e.key === 'ArrowLeft') wrapVai(-1);
    else if (e.key === 'Escape') AZ.wchiudi();
    return;
  }
  if (e.key === 'Escape') {
    if ($('#rv').classList.contains('on')) $('#rv').classList.remove('on');
    else chiudi();
  }
});

let swx = null;
$('#wsl').addEventListener('pointerdown', e => { swx = e.clientX; });
$('#wsl').addEventListener('pointerup', e => {
  if (swx === null) return;
  const dx = e.clientX - swx; swx = null;
  if (dx < -50) wrapVai(1); else if (dx > 50) wrapVai(-1);
});

let rsz = 0;
window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { if (vista === 'home') dnaDisegna(); }, 150); });

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (b && AZ[b.dataset.a]) return AZ[b.dataset.a](b.dataset.id);
  const n = e.target.closest('[data-v]');
  if (n) { vista = n.dataset.v; render(); window.scrollTo(0, 0); }
});

// Eventi rete & installazione PWA
window.addEventListener('online', () => {
  updateStatusPill();
  if (loadFirebaseConfig().config) {
    avviso('Connessione ripristinata: sincronizzazione automatica in corso...', { ok: true });
    sync.forceSync();
  }
});
window.addEventListener('offline', () => {
  sync.emitStatus('offline');
  avviso('Sei offline. Puoi continuare a lavorare: tutto viene salvato sul dispositivo.');
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && navigator.onLine && syncState.user) {
    sync.flushOutbox();
  }
});
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  render();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  render();
});
window.addEventListener('beforeunload', e => {
  if (memOnly || (dirtySinceBackup && (S.materie.length || S.voti.length || (S.assenze || []).length))) {
    e.preventDefault();
    e.returnValue = memOnly
      ? 'I dati sono solo in memoria e potrebbero andare persi.'
      : 'Hai nuove modifiche non ancora salvate nel file JSON di backup.';
  }
});

/* ============ REGISTRAZIONE SERVICE WORKER ============ */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          avviso('Aggiornamento disponibile: riavvia l\'app per applicarlo.', {
            undoLabel: 'Aggiorna',
            onUndo: () => { nw.postMessage({ type: 'SKIP_WAITING' }); location.reload(); }
          });
        }
      });
    });
  }).catch(() => {});
}

/* ============ AVVIO APPLICAZIONE ============ */
async function boot() {
  // Inietta CSS dinamico dei preset
  const sp = document.createElement('style');
  sp.textContent = cssPreset();
  document.head.append(sp);

  $('#file').onchange = importa;
  $('#nav').innerHTML = VISTE.map(([k, t]) => `<button data-v="${k}">${ico(k)}<span>${t}</span></button>`).join('');
  document.querySelector('[data-a=wopt]').innerHTML = ico('menu');
  document.querySelector('[data-a=wchiudi]').innerHTML = ico('x');
  document.querySelector('[data-a=tema]').innerHTML = ico('tema');
  document.querySelector('[data-a=imp]').innerHTML = ico('gear');
  $('#fab').innerHTML = ico('plus', 28);

  const loaded = await loadInitialData();
  rawState = loaded.state;
  meta = loaded.meta;
  backendMode = loaded.backend;
  memOnly = backendMode === 'memory';
  quarantinedData = loaded.quarantined || await getQuarantine();
  syncView();
  simReset();
  ricalcola(false);
  applicaTema();
  render();

  if (loaded.migrated) {
    avviso('Dati migrati automaticamente dal vecchio Registro Voti HTML!', { ok: true });
  }

  // Solo in locale (localhost/127.0.0.1): carica automaticamente il backup fornito dall'utente se presente
  if (isLocalHost()) {
    let applied = false;
    try { applied = localStorage.getItem('registroVoti.localBackupApplied') === '1'; } catch (_) {}
    if (!applied) {
      try {
        const res = await fetch('./backup/registro-voti.json', { cache: 'no-store' });
        if (res.ok) {
          const obj = await res.json();
          if (!validaDati(obj)) {
            if (!S.materie.length && !S.voti.length && !S.eventi.length) {
              try { localStorage.setItem('registroVoti.localBackupApplied', '1'); } catch (_) {}
              await executeImportReplace(obj);
              avviso(`Caricate ${obj.materie.length} materie e ${obj.voti.length} voti dal tuo backup JSON!`, { ok: true });
            } else {
              localBackupCandidate = obj;
              render();
            }
          }
        }
      } catch (_) {}
    }
  }

  // Gestione scorciatoie PWA da icona Windows/Android
  const hash = location.hash;
  if (hash === '#sim') { vista = 'sim'; render(); }
  else if (hash === '#cal') { vista = 'cal'; render(); }
  else if (hash === '#nuovo-voto') { formVoto(); }

  // Avvia Service Worker
  registerSW();

  // Inizializza sync cloud se configurato
  const fb = loadFirebaseConfig();
  if (fb.config) {
    await sync.init(fb.config);
  } else {
    sync.emitStatus('disabled');
  }
}

boot();
