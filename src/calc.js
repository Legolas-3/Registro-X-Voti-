'use strict';
/* ============ COSTANTI CONDIVISE ============ */
export const KEY = 'registroVoti.v3';
export const PERIODI = ['Trimestre', 'Pentamestre'];
export const TIPI = [['', 'Tutti'], ['scritto', 'Scritto'], ['orale', 'Orale'], ['pratica', 'Pratica'], ['altro', 'Altro'], ['giustifica', 'Giustifica (G)']];
export const PALETTE = ['#e8b04f', '#7fb7a4', '#e07a6b', '#8fa8d8', '#c79bd1', '#6fc1c9', '#d99a7a', '#a3c76f', '#b0a3e0', '#d9c36a'];
export const STATI = { ok: 'Sufficiente', wa: 'Da recuperare', ba: 'Insufficiente', nv: 'Nessun voto' };
export const LIV = { anno: null, tri: 'Trimestre', pen: 'Pentamestre' };
export const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];

/* ============ LOGICA DI CALCOLO (funzioni pure, nessun accesso al DOM) ============ */
export const arr2 = x => Math.round(x * 100) / 100;
export const norm = s => String(s).trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Converte stringhe scolastiche e decimali in numero 0..10:
 * "7", "7+", "7-", "7,5", "7.5", "7½", "6,75", "8.25" -> { valore } oppure { errore }
 */
export function parseVoto(s, mod = 0.25) {
  const t = String(s ?? '').replace(/\s+/g, '').replace(',', '.');
  if (!t) return { errore: 'Inserisci un voto (es. 7, 7+, 6½, 7,25).' };
  if (/^-\d/.test(t)) return { errore: 'Il voto non può essere negativo.' };
  const m = /^(\d{1,2})(?:(\.5|½)([+-])?|([+-])|\.(\d{1,2}))?$/.exec(t);
  if (!m) return { errore: 'Formato non valido. Esempi: 7, 7+, 7-, 7,5, 7½, 7,25.' };
  let base = +m[1];
  let frac = 0;
  let segno = null;
  if (m[2]) { frac = 0.5; segno = m[3] || null; }
  else if (m[4]) { segno = m[4]; }
  else if (m[5] !== undefined) { frac = parseFloat('0.' + m[5]); }
  const r = Math.round((base + frac + (segno === '+' ? mod : segno === '-' ? -mod : 0)) * 1e4) / 1e4;
  if (r < 0 || r > 10) return { errore: 'Il voto deve essere compreso tra 0 e 10.' };
  return { valore: r };
}

export function periodoDaData(data, inizioPent) {
  const k = md => (md >= '09-01' ? '0' : '1') + md;
  return k(data.slice(5, 10)) < k(inizioPent) ? 'Trimestre' : 'Pentamestre';
}

export const periodoEffettivo = (v, ip) => v.periodoManuale ? v.periodo : periodoDaData(v.data, ip);

export const isVotoValido = v => v && v.tipo !== 'giustifica';

export const mediaRaw = v => {
  const list = v.filter(isVotoValido);
  if (!list.length) return null;
  let a = 0, b = 0;
  for (const x of list) { a += x.valore * x.peso; b += x.peso; }
  return b === 0 ? null : a / b;
};

export const mediaPonderata = v => {
  const m = mediaRaw(v);
  return m === null ? null : arr2(m);
};

export const filtra = (v, p) => p ? v.filter(x => x.periodo === p) : v;
export const medieMateria = v => ({
  anno: mediaRaw(v),
  tri: mediaRaw(filtra(v, 'Trimestre')),
  pen: mediaRaw(filtra(v, 'Pentamestre'))
});

export function mediaGenerale(gruppi, liv, criterio) {
  const g = gruppi.map(v => filtra(v, LIV[liv])).filter(v => v.length);
  if (!g.length) return null;
  if (criterio === 'tutti-voti') return mediaRaw(g.flat());
  const m = g.map(mediaRaw).filter(x => x !== null);
  return m.length ? m.reduce((a, b) => a + b, 0) / m.length : null;
}

export const stato = (m, suff = 6, rec = 5) => m === null ? 'nv' : m >= suff ? 'ok' : m >= rec ? 'wa' : 'ba';

// Confronto deterministico anche dopo sincronizzazioni multi-dispositivo
export const cmpData = (a, b) => {
  if (a.data < b.data) return -1;
  if (a.data > b.data) return 1;
  const ua = a.updatedAt || 0, ub = b.updatedAt || 0;
  if (ua !== ub) return ua < ub ? -1 : 1;
  const ia = a.id || '', ib = b.id || '';
  return ia < ib ? -1 : ia > ib ? 1 : 0;
};

export function trend(v) {
  const list = v.filter(isVotoValido);
  if (list.length < 4) return '—';
  const o = [...list].sort(cmpData);
  const d = mediaRaw(o.slice(-3)) - mediaRaw(o.slice(0, -3));
  return d > 0.25 ? '↑' : d < -0.25 ? '↓' : '→';
}

export function statistiche(v) {
  const list = v.filter(isVotoValido);
  if (!list.length) return { n: 0 };
  const o = [...list].sort(cmpData);
  return {
    n: list.length,
    max: list.reduce((a, b) => b.valore > a.valore ? b : a),
    min: list.reduce((a, b) => b.valore < a.valore ? b : a),
    ultimo: o[o.length - 1]
  };
}

export const sommaPesata = v => ({
  somma: v.reduce((a, x) => a + x.valore * x.peso, 0),
  W: v.reduce((a, x) => a + x.peso, 0)
});

export function obiettivoInverso(somma, W, n, w, T) {
  const x = (T * (W + n * w) - somma) / (n * w);
  return x > 10 ? { x, esito: 'impossibile' } : x <= 0 ? { x, esito: 'raggiunto' } : { x: arr2(x), esito: 'ok' };
}

export function simula(dati, verifiche) {
  const nuovi = verifiche.map((v, i) => ({
    id: 'sim' + i,
    materiaId: v.materiaId,
    valore: v.valore,
    peso: v.peso,
    periodo: v.periodo || 'Trimestre',
    data: '9999-12-31'
  }));
  const calc = voti => {
    const gr = dati.materie.map(m => voti.filter(x => x.materiaId === m.id));
    const c = dati.impostazioni.criterioGenerale;
    return {
      mat: Object.fromEntries(dati.materie.map((m, i) => [m.id, medieMateria(gr[i])])),
      gen: {
        anno: mediaGenerale(gr, 'anno', c),
        tri: mediaGenerale(gr, 'tri', c),
        pen: mediaGenerale(gr, 'pen', c)
      }
    };
  };
  const a = calc(dati.voti), b = calc([...dati.voti, ...nuovi]);
  const dl = (x, y) => x === null || y === null ? null : y - x;
  const materie = {}, raggiungibili = [], obiettivi = {};
  for (const m of dati.materie) {
    const p = a.mat[m.id], d = b.mat[m.id];
    materie[m.id] = {
      prima: p,
      dopo: d,
      delta: { anno: dl(p.anno, d.anno), tri: dl(p.tri, d.tri), pen: dl(p.pen, d.pen) }
    };
    if (m.obiettivo !== null) {
      const ok = d.anno !== null && d.anno >= m.obiettivo;
      obiettivi[m.id] = {
        obiettivo: m.obiettivo,
        raggiunto: ok,
        mancano: d.anno === null ? null : ok ? 0 : arr2(m.obiettivo - d.anno)
      };
      if (ok) raggiungibili.push(m.id);
    }
  }
  return {
    materie,
    generale: {
      prima: a.gen,
      dopo: b.gen,
      delta: { anno: dl(a.gen.anno, b.gen.anno), tri: dl(a.gen.tri, b.gen.tri), pen: dl(a.gen.pen, b.gen.pen) }
    },
    raggiungibili,
    obiettivi,
    votoFinale: b.gen.anno
  };
}

// ----- Calendario, simulatore, macchina del tempo -----
export const mediaGiorno = (voti, data) => mediaRaw(voti.filter(v => v.data === data));

export function statoEvento(ev, voti, oggiISO) {
  if (ev.votoId && voti.some(v => v.id === ev.votoId && !v.deletedAt)) return 'con voto';
  return ev.tipo === 'verifica' ? (ev.data >= oggiISO ? 'programmata' : 'da valutare') : null;
}

export const scollegaVoto = (eventi, votoId) => eventi.map(e => e.votoId === votoId ? { ...e, votoId: null } : e);
export const annoScolasticoDi = d => +d.slice(0, 4) - (d.slice(5, 7) < '09' ? 1 : 0);

export const mesiScolastici = a0 => Array.from({ length: 12 }, (_, k) => {
  const m = (8 + k) % 12 + 1, a = m >= 9 ? a0 : a0 + 1;
  return { anno: a, mese: m, chiave: a + '-' + String(m).padStart(2, '0') };
});

export function dataTreMesiPrima(d) {
  let [y, m, g] = d.split('-').map(Number);
  m -= 3;
  if (m < 1) { m += 12; y--; }
  g = Math.min(g, new Date(y, m, 0).getDate());
  return `${y}-${String(m).padStart(2, '0')}-${String(g).padStart(2, '0')}`;
}

export const ricostruisciAData = (dati, D) => ({
  ...dati,
  voti: dati.voti.filter(v => v.data <= D),
  eventi: dati.eventi.filter(e => e.data <= D)
});

export function impattoVoti(dati, materiaId, da = '0000-00-00', a = '9999-99-99') {
  const tutti = dati.voti.filter(v => v.materiaId === materiaId && v.data <= a);
  const base = mediaRaw(tutti);
  return tutti.filter(v => v.data > da).map(v => {
    const senza = mediaRaw(tutti.filter(x => x !== v));
    return { voto: v, impatto: senza === null ? null : base - senza };
  }).sort((x, y) => Math.abs(y.impatto ?? 0) - Math.abs(x.impatto ?? 0));
}

export const limitaCursore = x => Math.min(10, Math.max(2, Math.round(x * 4) / 4));

export function etichettaVoto(x, mod = 0.25) {
  const b = Math.floor(x + 1e-9), fr = Math.round((x - b) * 1e4) / 1e4;
  if (!fr) return null;
  if (fr === 0.5) return b + '½';
  if (Math.abs(fr - mod) < 1e-4) return b + '+';
  return Math.abs(Math.round((1 - fr) * 1e4) / 1e4 - mod) < 1e-4 ? (b + 1) + '-' : null;
}

export function notazione(x, mod = 0.25) {
  const b = Math.floor(x + 1e-9), fr = Math.round((x - b) * 1e4) / 1e4;
  if (!fr) return String(b);
  if (fr === 0.5) return b + ',5';
  if (Math.abs(fr - mod) < 1e-4) return b + '+';
  return Math.abs(Math.round((1 - fr) * 1e4) / 1e4 - mod) < 1e-4 ? (b + 1) + '-' : String(x).replace('.', ',');
}

// ----- Preset di tema, layout, dashboard, DNA, Wrapped -----
export const PRESET = {
  minimal: {
    r: '14px', blur: '6px', glow: '0 0 0 transparent', rg: '0px', nw: 700, gm: '100%',
    scuro: { bg1: '#0b0f14', bg2: '#141b26', s2: '#1f2835', tx: '#eaedf2', mu: '#a4aebc', ac: '#f2b35a', ac2: '#4fd1c5', on: '#1a1305', fc: '#f2b35a', grad: 'linear-gradient(135deg,#f2b35a,#e08f2c)', fx: 'rgba(242,179,90,.14)' },
    chiaro: { bg1: '#f6f3ec', bg2: '#e9e4d6', s2: '#efe9db', tx: '#1d2128', mu: '#586170', ac: '#e8a03c', ac2: '#2a9d94', on: '#1a1305', fc: '#8a4f00', grad: 'linear-gradient(135deg,#e8a03c,#d98a22)', fx: 'rgba(232,160,60,.16)' }
  },
  professionale: {
    r: '8px', blur: '3px', glow: '0 0 0 transparent', rg: '0px', nw: 700, gm: '0%',
    scuro: { bg1: '#0f1318', bg2: '#151b22', s2: '#1b222b', tx: '#e6eaef', mu: '#9fb0bf', ac: '#4aa8b8', ac2: '#4aa8b8', on: '#04161a', fc: '#6cc3d2', grad: '#4aa8b8', fx: 'transparent' },
    chiaro: { bg1: '#f3f5f7', bg2: '#e6eaee', s2: '#eceff2', tx: '#1a2530', mu: '#4d5b68', ac: '#1f7d8c', ac2: '#1f7d8c', on: '#ffffff', fc: '#14606c', grad: '#1f7d8c', fx: 'transparent' }
  },
  gaming: {
    r: '12px', blur: '12px', glow: '0 0 12px color-mix(in srgb,var(--ac) 28%,transparent)', rg: '5px', nw: 800, gm: '100%',
    scuro: { bg1: '#05070a', bg2: '#0a1016', s2: '#0f1820', tx: '#e8fff6', mu: '#8fb5aa', ac: '#19f0c8', ac2: '#2fd0ff', on: '#02140f', fc: '#19f0c8', grad: 'linear-gradient(135deg,#19f0c8,#2fd0ff)', fx: 'rgba(25,240,200,.14)' },
    chiaro: { bg1: '#eef7f4', bg2: '#dcebe6', s2: '#e4f1ed', tx: '#0d1f1b', mu: '#3f5f57', ac: '#0aa88a', ac2: '#1a9fcc', on: '#02140f', fc: '#067a64', grad: 'linear-gradient(135deg,#0aa88a,#1a9fcc)', fx: 'rgba(10,168,138,.14)' }
  },
  neon: {
    r: '16px', blur: '12px', glow: '0 0 0 transparent', rg: '9px', nw: 700, gm: '100%',
    scuro: { bg1: '#000000', bg2: '#07040f', s2: '#0d0a18', tx: '#f4eeff', mu: '#b9a8d9', ac: '#ff3dd8', ac2: '#2ee6ff', on: '#16001a', fc: '#ff7ae6', grad: 'linear-gradient(135deg,#ff3dd8,#2ee6ff)', fx: 'rgba(255,61,216,.16)' },
    chiaro: { bg1: '#f7f1fb', bg2: '#eadff4', s2: '#f0e8f7', tx: '#21102e', mu: '#5e4a73', ac: '#c21fa6', ac2: '#0891b2', on: '#ffffff', fc: '#9c1385', grad: 'linear-gradient(135deg,#c21fa6,#0891b2)', fx: 'rgba(194,31,166,.12)' }
  },
  gengar: {
    r: '18px', blur: '16px', glow: '0 0 18px rgba(168,85,247,.22)', rg: '8px', nw: 700, gm: '100%',
    scuro: { bg1: '#07050c', bg2: '#130a24', s2: '#171026', tx: '#f4efff', mu: '#b7a6d9', ac: '#a855f7', ac2: '#f43f5e', on: '#ffffff', fc: '#c084fc', grad: 'linear-gradient(135deg,#9333ea,#f43f5e)', fx: 'rgba(168,85,247,.20)' },
    chiaro: { bg1: '#f5f0ff', bg2: '#e7dcfa', s2: '#efe7fc', tx: '#1e1033', mu: '#5a4678', ac: '#7e22ce', ac2: '#e11d48', on: '#ffffff', fc: '#6b21a8', grad: 'linear-gradient(135deg,#7e22ce,#e11d48)', fx: 'rgba(126,34,206,.14)' }
  }
};

export function cssPreset() {
  return Object.entries(PRESET).map(([n, p]) => ['scuro', 'chiaro'].map(v => {
    const c = p[v];
    return `[data-preset="${n}"][data-theme="${v === 'scuro' ? 'dark' : 'light'}"]{--bg1:${c.bg1};--bg2:${c.bg2};--s2:${c.s2};--gl:color-mix(in srgb,${c.s2} 78%,transparent);--tx:${c.tx};--mu:${c.mu};--ac:${c.ac};--ac2:${c.ac2};--on:${c.on};--fc:${c.fc};--grad:${c.grad};--bgfx:radial-gradient(600px 320px at 85% -5%,${c.fx},transparent);--r:${p.r};--blur:${p.blur};--glow:${p.glow};--rg:${p.rg};--nw:${p.nw};--gm:${p.gm}}`;
  }).join('\n')).join('\n') + '\nhtml[data-luce="ridotti"][data-preset]{--glow:0 0 0 transparent;--rg:0px}';
}

export function contrasto(a, b) {
  const lum = c => {
    let x = c.replace('#', '');
    if (x.length === 3) x = x.split('').map(k => k + k).join('');
    const v = [0, 2, 4].map(k => parseInt(x.slice(k, k + 2), 16) / 255)
      .map(k => k <= 0.03928 ? k / 12.92 : Math.pow((k + 0.055) / 1.055, 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const p = lum(a), q = lum(b);
  return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
}

export function contrastiPreset() {
  const bad = [];
  for (const [n, p] of Object.entries(PRESET)) {
    for (const v of ['scuro', 'chiaro']) {
      for (const f of ['bg1', 'bg2', 's2']) {
        for (const t of ['tx', 'mu']) {
          if (contrasto(p[v][t], p[v][f]) < 4.5) bad.push(`${n}/${v}/${t}/${f}`);
        }
      }
    }
  }
  return bad;
}

export const PRESETS = ['minimal', 'professionale', 'gaming', 'neon', 'gengar', 'custom'];
export const LAYOUTS = ['standard', 'essenziale', 'immersivo', 'gaming', 'personalizzato'];
export const DENSITA = ['compatta', 'comoda', 'ampia'];
export const LUCI = ['attivi', 'ridotti'];
export const WIDGET_IDS = ['media-generale', 'materie', 'voti-recenti', 'grafico-andamento', 'obiettivi', 'calendario-prossimi', 'dna'];
export const LAYOUT_DEF = {
  standard: [['media-generale', 2], ['materie', 1], ['voti-recenti', 1]],
  essenziale: [['media-generale', 2], ['materie', 2]],
  immersivo: [['dna', 2], ['media-generale', 1], ['grafico-andamento', 2], ['materie', 1]],
  gaming: [['media-generale', 1], ['obiettivi', 1], ['dna', 1], ['voti-recenti', 1], ['materie', 2]]
};
export const DENSITA_LAYOUT = { standard: 'comoda', essenziale: 'comoda', immersivo: 'ampia', gaming: 'comoda' };
export const WRAP_DEF = () => ({
  periodo: 'Anno',
  nascondiNomi: false,
  includi: { media: true, miglioramento: true, stabile: true, migliore: true, obiettivi: true, riepilogo: true }
});

export function sanitizzaWidgets(l) {
  const visti = new Set(), out = [];
  for (const w of Array.isArray(l) ? l : []) {
    if (!w || !WIDGET_IDS.includes(w.id) || visti.has(w.id)) continue;
    visti.add(w.id);
    out.push({ id: w.id, visibile: w.visibile !== false, colonne: w.colonne === 2 ? 2 : 1 });
  }
  for (const id of WIDGET_IDS) if (!visti.has(id)) out.push({ id, visibile: false, colonne: 1 });
  return out;
}

export const daLayout = n => sanitizzaWidgets(LAYOUT_DEF[n].map(([id, colonne]) => ({ id, visibile: true, colonne })));

export function widgetsCompleti(imp) {
  const lay = LAYOUTS.includes(imp.layout) ? imp.layout : 'standard';
  return lay === 'personalizzato' && Array.isArray(imp.widgets)
    ? sanitizzaWidgets(imp.widgets)
    : daLayout(lay === 'personalizzato' ? 'standard' : lay);
}

export const widgetVisibili = imp => widgetsCompleti(imp).filter(w => w.visibile);

export function applicaLayout(nome) {
  const n = LAYOUT_DEF[nome] ? nome : 'standard';
  return { layout: n, widgets: daLayout(n), densita: DENSITA_LAYOUT[n] };
}

export function normalizzaImpostazioni(i = {}) {
  const o = { ...i };
  const w = i.wrapped && typeof i.wrapped === 'object' ? i.wrapped : {};
  const d = WRAP_DEF();
  const inc = w.includi && typeof w.includi === 'object' ? w.includi : {};
  if (!PRESETS.includes(o.preset)) o.preset = 'minimal';
  if (i.densita === undefined && i.layout === 'essenziale') o.layout = 'standard';
  if (!LAYOUTS.includes(o.layout)) o.layout = 'standard';
  if (!DENSITA.includes(o.densita)) o.densita = 'comoda';
  if (!LUCI.includes(o.effettiLuce)) o.effettiLuce = 'attivi';
  if (Array.isArray(i.widgets)) o.widgets = sanitizzaWidgets(i.widgets); else delete o.widgets;
  const ct = i.customTheme && typeof i.customTheme === 'object' ? i.customTheme : {};
  o.customTheme = {
    bg1: /^#[0-9a-f]{6}$/i.test(ct.bg1) ? ct.bg1 : '#07050c',
    bg2: /^#[0-9a-f]{6}$/i.test(ct.bg2) ? ct.bg2 : '#130a24',
    s2: /^#[0-9a-f]{6}$/i.test(ct.s2) ? ct.s2 : '#171026',
    ac: /^#[0-9a-f]{6}$/i.test(ct.ac) ? ct.ac : '#a855f7',
    ac2: /^#[0-9a-f]{6}$/i.test(ct.ac2) ? ct.ac2 : '#f43f5e',
    tx: /^#[0-9a-f]{6}$/i.test(ct.tx) ? ct.tx : '#f4efff',
    glass: typeof ct.glass === 'number' && ct.glass >= 0.3 && ct.glass <= 0.95 ? ct.glass : 0.72
  };
  o.wallpaper = ['none', 'gengar', 'custom'].includes(i.wallpaper) ? i.wallpaper : (o.preset === 'gengar' ? 'gengar' : 'none');
  o.wrapped = {
    periodo: ['Anno', 'Trimestre', 'Pentamestre'].includes(w.periodo) ? w.periodo : d.periodo,
    nascondiNomi: w.nascondiNomi === true,
    includi: Object.fromEntries(Object.keys(d.includi).map(k => [k, typeof inc[k] === 'boolean' ? inc[k] : true]))
  };
  return o;
}

export const RMIN = 16;
export const raggioBolla = (media, Rmax = 100) => media === null ? RMIN : Rmax * Math.sqrt(media / 10);

export function impacchetta(bolle, margine = 4) {
  const o = [...bolle].sort((a, b) => b.r - a.r || (a.id < b.id ? -1 : 1)), out = [];
  o.forEach((b, i) => {
    if (!out.length) { out.push({ ...b, x: 0, y: 0 }); return; }
    const fase = i * 2.399963;
    for (let rho = 0; ; rho += 2) {
      const n = Math.max(12, Math.ceil(2 * Math.PI * rho / 6));
      for (let k = 0; k < n; k++) {
        const a = fase + k * 2 * Math.PI / n, x = rho * Math.cos(a), y = rho * Math.sin(a);
        if (out.every(p => Math.hypot(p.x - x, p.y - y) >= p.r + b.r + margine)) {
          out.push({ ...b, x, y });
          return;
        }
      }
    }
  });
  return out;
}

export function configurazioniSbloccate(bolle) {
  const r = bolle.filter(b => b.raggiunto).sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : 1));
  return r.length < 2 ? [] : r.slice(1).map((b, i) => ({ da: r[i].id, a: b.id }));
}

export const interpolaBolla = (da, a, k, ridotto) => ridotto ? { ...a } : {
  x: da.x + (a.x - da.x) * k,
  y: da.y + (a.y - da.y) * k,
  r: da.r + (a.r - da.r) * k
};

export const aggiungiGiorni = (d, n) => {
  const [y, m, g] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, g + n)).toISOString().slice(0, 10);
};

export function serieMensili(dati, a0) {
  const mesi = mesiScolastici(a0), crit = dati.impostazioni.criterioGenerale;
  const dm = (v, ch) => v.filter(x => x.data.startsWith(ch));
  const gr = dati.materie.map(m => dati.voti.filter(v => v.materiaId === m.id));
  return {
    mesi,
    mat: Object.fromEntries(dati.materie.map((m, i) => [m.id, mesi.map(x => mediaRaw(dm(gr[i], x.chiave)))])),
    gen: mesi.map(x => mediaGenerale(gr.map(g => dm(g, x.chiave)), 'anno', crit))
  };
}

export function calcolaWrapped(dati, periodo, a0) {
  const ds = dati.voti.map(v => v.data).sort();
  if (a0 === undefined) a0 = ds.length ? annoScolasticoDi(ds[ds.length - 1]) : new Date().getFullYear();
  const vp = (a, p) => dati.voti.filter(v => v.tipo !== 'giustifica' && v.data >= `${a}-09-01` && v.data <= `${a + 1}-08-31` && (!p || v.periodo === p));
  const voti = vp(a0, periodo === 'Anno' ? null : periodo);
  const crit = dati.impostazioni.criterioGenerale;
  const gr = dati.materie.map(m => voti.filter(v => v.materiaId === m.id));
  const media = { anno: mediaGenerale(gr, 'anno', crit), tri: mediaGenerale(gr, 'tri', crit), pen: mediaGenerale(gr, 'pen', crit) };
  const att = periodo === 'Trimestre' ? vp(a0, 'Trimestre') : vp(a0, 'Pentamestre');
  const prec = periodo === 'Trimestre' ? vp(a0 - 1, 'Pentamestre') : vp(a0, 'Trimestre');
  let miglioramento = null, stabile = null;
  dati.materie.forEach((m, i) => {
    const x = mediaRaw(prec.filter(v => v.materiaId === m.id));
    const y = mediaRaw(att.filter(v => v.materiaId === m.id));
    if (x !== null && y !== null && (!miglioramento || y - x > miglioramento.delta)) {
      miglioramento = { materiaId: m.id, prima: x, dopo: y, delta: y - x };
    }
    const val = gr[i].map(v => v.valore);
    if (val.length >= 3) {
      const mu = val.reduce((s, k) => s + k, 0) / val.length;
      const sd = Math.sqrt(val.reduce((s, k) => s + (k - mu) ** 2, 0) / val.length);
      if (!stabile || sd < stabile.sd) stabile = { materiaId: m.id, sd };
    }
  });
  const migliore = voti.reduce((b, v) => !b || v.valore > b.valore || (v.valore === b.valore && v.data < b.data) ? v : b, null);
  const conO = dati.materie.filter(m => m.obiettivo !== null), annuali = vp(a0, null);
  const raggiunti = conO.filter(m => {
    const me = mediaRaw(annuali.filter(v => v.materiaId === m.id));
    return me !== null && me >= m.obiettivo;
  }).length;
  return {
    periodo, a0, media, miglioramento, stabile, migliore,
    obiettivi: { raggiunti, totale: conO.length },
    riepilogo: {
      voti: voti.length,
      verifiche: dati.eventi.filter(e => e.tipo === 'verifica' && e.votoId && voti.some(v => v.id === e.votoId)).length,
      materie: gr.filter(g => g.length).length
    },
    saltate: {
      miglioramento: miglioramento ? null : 'Servono voti in entrambi i periodi',
      stabile: stabile ? null : 'Servono almeno 3 voti in una materia'
    }
  };
}

export function nomiWrapped(materie, nascondi) {
  const o = {};
  if (!nascondi) { materie.forEach(m => { o[m.id] = m.nome; }); return o; }
  [...materie].sort((a, b) => a.nome.localeCompare(b.nome, 'it')).forEach((m, i) => { o[m.id] = 'Materia ' + (i + 1); });
  return o;
}

export function testiWrapped(dati, w, opz) {
  const inc = opz.includi, nome = nomiWrapped(dati.materie, opz.nascondiNomi);
  const fm = x => x === null ? '—' : (Math.round(x * 100) / 100).toFixed(2).replace('.', ',');
  const sg = x => (x >= 0 ? '+' : '−') + fm(Math.abs(x)), dt = d => d.split('-').reverse().join('/');
  if (!w.riepilogo.voti) {
    return {
      vuoto: true,
      note: [],
      slide: [{ k: 'vuoto', titolo: 'School Wrapped', grande: 'Nessun voto', righe: ['Aggiungi dei voti in questo periodo per creare il tuo Wrapped.'] }]
    };
  }
  const s = [{ k: 'intro', titolo: 'School Wrapped', grande: opz.periodo === 'Anno' ? 'Il tuo anno scolastico' : 'Il tuo ' + opz.periodo.toLowerCase(), righe: [] }];
  const note = [];
  if (inc.media) s.push({ k: 'media', titolo: 'La tua media', grande: fm(w.media.anno), righe: ['Trimestre ' + fm(w.media.tri), 'Pentamestre ' + fm(w.media.pen)] });
  if (inc.miglioramento) {
    const g = w.miglioramento;
    if (g) s.push({ k: 'miglioramento', titolo: 'Il miglioramento maggiore', grande: nome[g.materiaId] || 'Materia', righe: [sg(g.delta) + ' rispetto al periodo precedente', 'da ' + fm(g.prima) + ' a ' + fm(g.dopo)] });
    else note.push(w.saltate.miglioramento);
  }
  if (inc.stabile) {
    const g = w.stabile;
    if (g) s.push({ k: 'stabile', titolo: 'La materia più stabile', grande: nome[g.materiaId] || 'Materia', righe: ['Deviazione standard ' + fm(g.sd)] });
    else note.push(w.saltate.stabile);
  }
  if (inc.migliore && w.migliore) {
    s.push({ k: 'migliore', titolo: 'Il tuo voto più alto', grande: String(w.migliore.valore).replace('.', ','), righe: [nome[w.migliore.materiaId] || 'Materia', dt(w.migliore.data)] });
  }
  if (inc.obiettivi) {
    if (w.obiettivi.totale) s.push({ k: 'obiettivi', titolo: 'Obiettivi raggiunti', grande: `${w.obiettivi.raggiunti} su ${w.obiettivi.totale}`, righe: ['Materie con media annua pari o superiore all\'obiettivo'] });
    else note.push('Nessun obiettivo impostato');
  }
  if (inc.riepilogo) {
    s.push({ k: 'riepilogo', titolo: 'In sintesi', grande: `${w.riepilogo.voti} voti`, righe: [`${w.riepilogo.verifiche} verifiche`, `${w.riepilogo.materie} materie con voti`] });
  }
  return { note, slide: s };
}

export function dataValida(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number), t = new Date(y, m - 1, d);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
}

export const dataMDvalida = s => typeof s === 'string' && /^\d\d-\d\d$/.test(s) && dataValida('2000-' + s);

export function statoVuoto() {
  return {
    version: 3,
    impostazioni: {
      modificatore: 0.25,
      inizioPentamestre: '01-01',
      criterioGenerale: 'media-materie',
      sogliaSufficiente: 6,
      sogliaRecupero: 5,
      tema: 'scuro',
      preset: 'minimal',
      layout: 'standard',
      densita: 'comoda',
      effettiLuce: 'attivi',
      wrapped: WRAP_DEF()
    },
    materie: [],
    voti: [],
    eventi: [],
    assenze: []
  };
}

// ----- Agenda: calcolo ore/minuti per assenze, ritardi, uscite, assemblee -----
export function parseOrarioMin(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,2})[:;.](\d{2})$/.exec(s.trim());
  if (!m) return null;
  const hh = +m[1], mm = +m[2];
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function fmtMinOre(minTotali) {
  const m = Math.max(0, Math.round(minTotali || 0));
  const h = Math.floor(m / 60), rest = m % 60;
  if (!h) return `${rest}m`;
  if (!rest) return `${h}h`;
  return `${h}h ${String(rest).padStart(2, '0')}m`;
}

export function fmtOreDec(minTotali) {
  const h = (Math.max(0, minTotali || 0) / 60);
  return (Math.round(h * 100) / 100).toFixed(2).replace('.', ',');
}

export function calcolaRiepilogoAgenda(assenze = []) {
  const active = assenze.filter(a => !a.deletedAt);
  let nAssenze = 0, nRB = 0, nR = 0, nUscite = 0, nAssemblee = 0;
  let minAssenze = 0, minRB = 0, minR = 0, minUscite = 0;
  let senzaMotivazione = 0;
  for (const a of active) {
    const min = Math.round(a.minuti || 0);
    if (a.tipo === 'assenza') { nAssenze++; minAssenze += min; }
    else if (a.tipo === 'ritardo_breve') { nRB++; minRB += min; }
    else if (a.tipo === 'ritardo') { nR++; minR += min; }
    else if (a.tipo === 'uscita') { nUscite++; minUscite += min; }
    else if (a.tipo === 'assemblea') { nAssemblee++; }
    if (a.tipo !== 'assemblea' && !(a.motivazione && a.motivazione.trim())) senzaMotivazione++;
  }
  return {
    nAssenze, nRB, nR, nUscite, nAssemblee,
    nRitardiTotali: nRB + nR,
    minAssenze, minRB, minR, minUscite,
    minRitardiTotali: minRB + minR,
    minTotali: minAssenze + minRB + minR + minUscite,
    senzaMotivazione
  };
}

/**
 * Validazione rigorosa dello schema v3 (include fix per duplicati ID eventi e titolo evento).
 * Tollera metadati opzionali di sincronizzazione (updatedAt, rev, deviceId, deletedAt).
 */
export function validaDati(o) {
  const num = (x, a, b) => typeof x === 'number' && isFinite(x) && x >= a && x <= b;
  const optMeta = x => {
    if (x.updatedAt !== undefined && (!Number.isInteger(x.updatedAt) || x.updatedAt < 0)) return 'timestamp updatedAt non valido.';
    if (x.rev !== undefined && (!Number.isInteger(x.rev) || x.rev < 1)) return 'revisione rev non valida.';
    if (x.deletedAt !== undefined && x.deletedAt !== null && (!Number.isInteger(x.deletedAt) || x.deletedAt < 0)) return 'timestamp deletedAt non valido.';
    if (x.deviceId !== undefined && typeof x.deviceId !== 'string') return 'deviceId non valido.';
    return null;
  };
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'il file non contiene un oggetto valido.';
  if (o.version !== 3) return 'versione ' + (o.version === undefined ? 'mancante' : o.version) + ' non supportata: serve la version 3.';
  const i = o.impostazioni;
  if (!i || typeof i !== 'object') return 'impostazioni mancanti.';
  if (!num(i.modificatore, 0.01, 1)) return 'modificatore non valido.';
  if (!dataMDvalida(i.inizioPentamestre)) return 'inizio pentamestre non valido.';
  if (!['media-materie', 'tutti-voti'].includes(i.criterioGenerale)) return 'criterio della media generale non valido.';
  if (!num(i.sogliaSufficiente, 0, 10) || !num(i.sogliaRecupero, 0, 10) || i.sogliaRecupero > i.sogliaSufficiente) return 'soglie non valide.';
  if (!['scuro', 'chiaro', 'sistema'].includes(i.tema)) return 'tema non valido.';
  if (!Array.isArray(o.materie) || !Array.isArray(o.voti) || !Array.isArray(o.eventi)) return 'mancano gli elenchi di materie, voti o eventi.';
  const ids = new Set(), nomiAttivi = new Set(), vid = new Set(), eid = new Set();
  for (const m of o.materie) {
    if (!m || typeof m.id !== 'string' || !m.id || ids.has(m.id)) return 'materia con id non valido o duplicato.';
    ids.add(m.id);
    if (typeof m.nome !== 'string' || !norm(m.nome) || norm(m.nome).length > 40) return 'nome di una materia non valido.';
    if (!m.deletedAt) {
      if (nomiAttivi.has(norm(m.nome))) return 'materia duplicata (' + m.nome + ').';
      nomiAttivi.add(norm(m.nome));
    }
    if (typeof m.colore !== 'string' || !/^#[0-9a-f]{6}$/i.test(m.colore)) return 'colore di una materia non valido.';
    if (m.obiettivo !== null && !num(m.obiettivo, 0, 10)) return 'obiettivo di una materia non valido.';
    const me = optMeta(m); if (me) return me;
  }
  for (const v of o.voti) {
    if (!v || typeof v.id !== 'string' || !v.id || vid.has(v.id)) return 'voto con id non valido o duplicato.';
    vid.add(v.id);
    if (!ids.has(v.materiaId)) return 'un voto riferisce una materia inesistente.';
    if (!num(v.valore, 0, 10)) return 'valore di un voto non valido.';
    if (!num(v.peso, 0.5, 5) || Math.abs((v.peso * 2) % 1) > 1e-9) return 'peso di un voto non valido.';
    if (!['scritto', 'orale', 'pratica', 'altro', 'giustifica'].includes(v.tipo)) return 'tipo di un voto non valido.';
    if (typeof v.descrizione !== 'string' || v.descrizione.length > 80) return 'descrizione di un voto non valida.';
    if (!dataValida(v.data)) return 'data di un voto non valida.';
    if (!PERIODI.includes(v.periodo) || typeof v.periodoManuale !== 'boolean') return 'periodo di un voto non valido.';
    const me = optMeta(v); if (me) return me;
  }
  for (const e of o.eventi) {
    if (!e || typeof e.id !== 'string' || !e.id || eid.has(e.id)) return 'evento con id non valido o duplicato.';
    eid.add(e.id);
    if (!['verifica', 'compito', 'obiettivo', 'altro'].includes(e.tipo)) return 'tipo evento non valido.';
    if (e.materiaId !== null && !ids.has(e.materiaId)) return 'un evento riferisce una materia inesistente.';
    if (typeof e.titolo !== 'string' || !e.titolo.trim() || e.titolo.trim().length > 60) return 'titolo di un evento non valido.';
    if (!dataValida(e.data) || (e.votoId !== null && typeof e.votoId !== 'string')) return 'evento non valido.';
    const me = optMeta(e); if (me) return me;
  }
  if (o.assenze !== undefined) {
    if (!Array.isArray(o.assenze)) return 'elenco assenze non valido.';
    const aid = new Set();
    for (const a of o.assenze) {
      if (!a || typeof a.id !== 'string' || !a.id || aid.has(a.id)) return 'voce agenda con id non valido o duplicato.';
      aid.add(a.id);
      if (!['assenza', 'ritardo_breve', 'ritardo', 'uscita', 'assemblea'].includes(a.tipo)) return 'tipo voce agenda non valido.';
      if (!dataValida(a.data)) return 'data voce agenda non valida.';
      const me = optMeta(a); if (me) return me;
    }
  }
  return null;
}

/**
 * Esporta solo record attivi e puliti compatibili al 100% con lo schema v3 originale.
 * Se includeSyncMeta = true, include anche i cestinati e i metadati per backup completo.
 */
export function preparaExport(S, includeSyncMeta = false) {
  if (includeSyncMeta) {
    return JSON.parse(JSON.stringify(S));
  }
  const activeMats = S.materie.filter(m => !m.deletedAt);
  const activeMatIds = new Set(activeMats.map(m => m.id));
  const activeVoti = S.voti.filter(v => !v.deletedAt && activeMatIds.has(v.materiaId));
  const activeVotiIds = new Set(activeVoti.map(v => v.id));
  const activeEventi = S.eventi.filter(e => !e.deletedAt);
  const activeAssenze = (S.assenze || []).filter(a => !a.deletedAt);
  return {
    version: 3,
    impostazioni: JSON.parse(JSON.stringify(S.impostazioni)),
    materie: activeMats.map(({ id, nome, colore, obiettivo }) => ({ id, nome, colore, obiettivo })),
    voti: activeVoti.map(({ id, materiaId, valore, peso, tipo, descrizione, data, periodo, periodoManuale }) => (
      { id, materiaId, valore, peso, tipo, descrizione, data, periodo, periodoManuale }
    )),
    eventi: activeEventi.map(({ id, tipo, titolo, data, materiaId, votoId }) => ({
      id,
      tipo,
      titolo,
      data,
      materiaId: materiaId && activeMatIds.has(materiaId) ? materiaId : null,
      votoId: votoId && activeVotiIds.has(votoId) ? votoId : null
    })),
    assenze: activeAssenze.map(({ id, tipo, data, ore, minuti, oraEntrata, oraUscita, oraFineGiorno, oreGiorno, motivazione }) => ({
      id, tipo, data, ore, minuti, oraEntrata: oraEntrata || null, oraUscita: oraUscita || null, oraFineGiorno: oraFineGiorno || null, oreGiorno: oreGiorno || 6, motivazione: motivazione || ''
    }))
  };
}

/** Filtra la vista attiva escludendo elementi nel cestino (soft-deleted) o con materia mancante */
export function vistaAttiva(S) {
  const materie = S.materie.filter(m => !m.deletedAt);
  const matIds = new Set(materie.map(m => m.id));
  const voti = S.voti.filter(v => !v.deletedAt && matIds.has(v.materiaId));
  const eventi = S.eventi.filter(e => !e.deletedAt);
  const assenze = (S.assenze || []).filter(a => !a.deletedAt);
  return { ...S, materie, voti, eventi, assenze };
}

/** Conversione colore qualsiasi (hex breve, hex lungo, rgb/rgba) -> rgba() sicuro per Canvas */
export function toRgba(col, alpha = 1) {
  const s = String(col || '').trim();
  const rgbMatch = /^rgba?\(([\d.\s]+),([\d.\s]+),([\d.\s]+)/i.exec(s);
  if (rgbMatch) return `rgba(${Math.round(+rgbMatch[1])},${Math.round(+rgbMatch[2])},${Math.round(+rgbMatch[3])},${alpha})`;
  let hex = s.replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split('').map(c => c + c).join('');
  if (/^[0-9a-f]{6,8}$/i.test(hex)) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return `rgba(242,179,90,${alpha})`;
}
