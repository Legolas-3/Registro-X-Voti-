'use strict';
/* ============ GESTIONE CONFIGURAZIONE FIREBASE (NESSUNA CHIAVE SEGRETA NEL CODICE) ============ */
const CFG_KEY = 'registroVoti.firebaseConfig.v1';
const REQUIRED_KEYS = ['apiKey', 'authDomain', 'projectId', 'appId'];

export function validateFirebaseConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return { ok: false, error: 'Configurazione non valida: serve un oggetto JSON.' };
  }
  const missing = REQUIRED_KEYS.filter(k => typeof cfg[k] !== 'string' || !cfg[k].trim());
  if (missing.length) {
    return { ok: false, error: `Campi obbligatori mancanti: ${missing.join(', ')}.` };
  }
  const placeholders = REQUIRED_KEYS.filter(k => /SOSTITUISCI|TUO_PROGETTO|YOUR_/i.test(cfg[k]));
  if (placeholders.length) {
    return { ok: false, error: `Sostituisci i valori di esempio in: ${placeholders.join(', ')}.` };
  }
  return {
    ok: true,
    config: {
      apiKey: cfg.apiKey.trim(),
      authDomain: cfg.authDomain.trim(),
      projectId: cfg.projectId.trim(),
      appId: cfg.appId.trim(),
      ...(cfg.storageBucket ? { storageBucket: String(cfg.storageBucket).trim() } : {}),
      ...(cfg.messagingSenderId ? { messagingSenderId: String(cfg.messagingSenderId).trim() } : {})
    }
  };
}

/**
 * Permette all'utente di incollare direttamente o JSON puro oppure lo snippet JS
 * copiato dalla console Firebase (`const firebaseConfig = { apiKey: "...", ... };`).
 */
export function parseFirebaseConfigInput(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return { ok: false, error: 'Incolla la configurazione del tuo progetto Firebase.' };

  // 1. Prova JSON diretto
  try {
    return validateFirebaseConfig(JSON.parse(txt));
  } catch (_) {}

  // 2. Estrai blocco { ... } e converti chiavi JS non quotate in JSON sicuro (senza eval!)
  const match = txt.match(/\{[\s\S]*\}/);
  if (!match) return { ok: false, error: 'Non trovo un oggetto di configurazione { ... } valido.' };
  let objText = match[0];
  // Rimuove commenti di riga
  objText = objText.replace(/\/\/[^\n]*/g, '');
  // Converte apici singoli in doppi (valori Firebase non contengono apostrofi)
  objText = objText.replace(/'/g, '"');
  // Quota chiavi non quotate (es. apiKey: -> "apiKey":)
  objText = objText.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');
  // Rimuove virgola finale prima di }
  objText = objText.replace(/,\s*}/g, '}');

  try {
    return validateFirebaseConfig(JSON.parse(objText));
  } catch (_) {
    return { ok: false, error: 'Formato non riconosciuto. Controlla parentesi e virgolette.' };
  }
}

export function loadFirebaseConfig() {
  // Precedenza a configurazione inserita dall'utente nelle impostazioni locali
  try {
    const saved = localStorage.getItem(CFG_KEY);
    if (saved) {
      const parsed = validateFirebaseConfig(JSON.parse(saved));
      if (parsed.ok) return { config: parsed.config, source: 'settings' };
    }
  } catch (_) {}

  // Altrimenti usa config.js opzionale se caricato
  if (typeof window !== 'undefined' && window.REGISTRO_FIREBASE_CONFIG) {
    const parsed = validateFirebaseConfig(window.REGISTRO_FIREBASE_CONFIG);
    if (parsed.ok) return { config: parsed.config, source: 'file' };
  }

  return { config: null, source: null };
}

export function saveFirebaseConfig(cfg) {
  const res = validateFirebaseConfig(cfg);
  if (!res.ok) return res;
  try {
    localStorage.setItem(CFG_KEY, JSON.stringify(res.config));
    return { ok: true, config: res.config };
  } catch (e) {
    return { ok: false, error: 'Impossibile salvare la configurazione nel browser.' };
  }
}

export function clearFirebaseConfig() {
  try { localStorage.removeItem(CFG_KEY); } catch (_) {}
}
