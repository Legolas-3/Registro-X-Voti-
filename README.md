# Registro Voti — Applicazione Multipiattaforma (PWA)

Trasformazione completa del file `registro-voti.html` in una **Progressive Web App (PWA)** installabile su **Windows 10/11** e **Android**, utilizzabile anche **offline** e predisposta per la **sincronizzazione automatica bidirezionale gratuita** tra PC e smartphone tramite **Firebase (Piano Spark senza carta di credito)**.

## Caratteristiche principali

- **Installabile come vera app** su Windows (icona desktop, finestra dedicata) e su Android (icona nella schermata Home, schermo intero).
- **100% gratuita**, nessun abbonamento, nessuna carta di credito richiesta.
- **Funziona anche offline**: consultazione, inserimento, modifica ed eliminazione vengono salvati immediatamente in **IndexedDB** (con fallback `localStorage`) e messi in coda per la sincronizzazione automatica al ritorno della connessione.
- **Sincronizzazione multi-dispositivo sicura**: merge a livello di singola entità (`materie`, `voti`, `eventi`) con tombstone per le eliminazioni e **rilevamento conflitti** (nessuna sovrascrittura silenziosa).
- **Protezione dei dati**:
  - Indicatore di stato salvataggio/sync reale nella barra superiore (`Salvato`, `Salvo...`, `Offline`, `Sync`, `Errore sync`, `Solo in memoria`).
  - **Cestino (soft-delete)** con pulsante **Annulla** immediato e recupero manuale.
  - **Snapshot automatici locali** (ultimi 12) in IndexedDB prima di import, ripristini ed eliminazioni di materie.
  - **Quarantena** automatica se un archivio dovesse risultare danneggiato.
  - **Migrazione automatica** dei dati eventualmente presenti nel vecchio `registro-voti.html` (`localStorage['registroVoti.v3']`).
  - **Backup JSON** pulito (compatibile al 100% con lo schema v3 originale) + **Backup completo** (cestino e metadati).
- **Tutte le funzionalità originali conservate e migliorate**: dashboard personalizzabile (7 widget drag & drop / tastiera), voti con tastierino rapido e supporto decimali (`6,75`, `7+`, `7½`), calendario annuale con eventi collegati, simulatore non distruttivo, heatmap, macchina del tempo con impatto leave-one-out, generatore di obiettivi, DNA scolastico, School Wrapped (PNG export corretto), stampa report A4/PDF, 4 preset di tema × scuro/chiaro/sistema.

## Struttura del progetto

```text
registro-voti-app/
├── backup/registro-voti.original.html   # Copia intatta del file originale
├── icons/                               # Icone PNG (192, 512, maskable, apple-touch) e SVG
├── src/
│   ├── calc.js                          # Logica pura, calcoli, validazione, migration, Wrapped
│   ├── merge.js                         # Engine di merge multi-dispositivo e gestione conflitti
│   ├── config.js                        # Gestione configurazione Firebase pubblica (no segreti)
│   ├── storage.js                       # IndexedDB + fallback localStorage + snapshot + quarantena
│   ├── sync.js                          # Sync real-time Firebase Auth + Firestore + outbox offline
│   ├── styles.css                       # Design system responsive (PC & Android)
│   ├── app.js                           # Controller principale dell'applicazione
│   └── tests/test-suite.html            # Suite test automatici eseguibile nel browser
├── index.html                           # App shell PWA
├── manifest.webmanifest                 # Manifesto installazione Windows / Android
├── sw.js                                # Service Worker offline-first
├── config.js                            # Configurazione Firebase opzionale (null di default)
├── config.example.js                    # Esempio di configurazione Firebase
├── firestore.rules                      # Regole di sicurezza Firestore per utente
├── firebase.json                        # Configurazione Hosting gratuita Firebase
├── test_logic.py                        # Verifiche statiche del progetto
├── GUIDA-INSTALLAZIONE.md               # Guida semplice passo-passo (PC, Android, Sync, Backup)
└── ANALISI-TECNICA.md                   # Audit, bug risolti, confronto tecnologie, limiti free tier
```

## Avvio rapido locale

Nella cartella del progetto:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Poi apri `http://127.0.0.1:8765` in Chrome o Edge.
Per i test automatici apri `http://127.0.0.1:8765/src/tests/test-suite.html`.

Per installare l'app anche su **Android** e sincronizzare davvero PC ↔ telefono, segui [GUIDA-INSTALLAZIONE.md](./GUIDA-INSTALLAZIONE.md).
