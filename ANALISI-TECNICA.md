# Analisi Tecnica, Audit del Codice Originale e Architettura

## 1. Copia di sicurezza del progetto originale

Prima di qualsiasi modifica è stata creata una copia integrale e non alterata del file originale in:
- `backup/registro-voti.original.html`

## 2. Analisi delle funzionalità originali conservate

Tutte le funzionalità utili del `registro-voti.html` originale (schema v3) sono state integralmente mantenute:
- Gestione **materie** (creazione rapida in serie, modifica nome/colore/obiettivo, palette automatica, unicità case/space-insensitive).
- Gestione **voti** (notazioni `7`, `7+`, `7-`, `7,5`, `7½`, modificatore personalizzabile, peso `0,5–5`, tipo, data, descrizione, periodo automatico/manuale).
- Motore di calcolo completo: media ponderata, media annuale/trimestre/pentamestre, media generale (`media-materie` o `tutti-voti`), trend (ultimi 3 vs precedenti), statistiche, obiettivo inverso, simulatore non distruttivo, impatto leave-one-out nella Macchina del tempo, DNA scolastico (bubble chart + costellazioni), School Wrapped (privacy + PNG 1080×1350).
- Tutte e 5 le viste: **Home** (dashboard personalizzabile con 7 widget, drag & drop + tastiera), **Voti** (filtri periodo/tipo), **Calendario** (12 mesi scolastici, schede mese/giorno, eventi collegati a voti), **Simulatore** (3/5/10 verifiche), **Analisi** (Heatmap, Macchina del tempo, Obiettivi, Report A4/PDF).
- 4 preset estetici (`minimal`, `professionale`, `gaming`, `neon`) × tema scuro/chiaro/sistema × densità × effetti luce (con controllo contrasto WCAG ≥ 4,5:1).

## 3. Bug e criticità individuati nell'originale (e come sono stati risolti)

| # | Problema nell'originale | Soluzione implementata |
|---|-------------------------|------------------------|
| 1 | `salva()` falliva silenziosamente in `localStorage`; `memOnly` restava bloccato `true`; nessuna conferma oraria di salvataggio né avviso `beforeunload`. | **IndexedDB** come archivio primario + fallback `localStorage` + indicatore reale in header (`Salvo...`, `Salvato · HH:MM`, `Offline`, `Sync · HH:MM`, `Errore sync`, `Solo in memoria`) + ritentativo automatico + avviso chiusura scheda se solo in memoria. |
| 2 | `carica()` ignorava silenziosamente dati corrotti o JSON non validi, rischiando di sovrascriverli al primo salvataggio. | **Quarantena automatica** dell'archivio danneggiato con banner di recupero e download diretto della copia grezza. |
| 3 | `validaDati()` non controllava gli `id` duplicati degli eventi né il titolo vuoto/lungo degli eventi. | Validazione completa aggiunta in `src/calc.js` (testata nella suite automatica) con supporto ai metadati opzionali di sync. |
| 4 | `parseVoto()` rifiutava voti decimali comuni come `6,75`, `7.25`, `8.3` pur mostrandoli nei calcoli. | Esteso il parser in `src/calc.js` per accettare notazioni scolastiche (`7+`, `7-`, `7½`, `7½+`) **e** decimali fino a 2 cifre (`0–10`). |
| 5 | `cmpData()` non aveva tie-breaker deterministico per voti nella stessa data (l'ordine di `trend()` poteva cambiare dopo una sync). | Tie-breaker deterministico su `(data, updatedAt, id)`. |
| 6 | Lookup non difensivi (`S.materie.find(...).nome`) in `voti-recenti` e `giornoSheet` potevano causare `TypeError` su riferimenti orfani. | Helper `matById()` difensivo ovunque + `vistaAttiva()` che filtra elementi cestinati o orfani. |
| 7 | `wrapEsporta()` concatenava `col('--ac') + '55'`, rompendo il gradiente PNG se il browser restituiva colori `rgb(...)` o hex brevi. | Funzione pura `toRgba()` sicura per qualsiasi formato colore + controllo `blob !== null`. |
| 8 | Cancellazioni irreversibili con un solo click (`confirm`), nessun cestino né undo. | **Soft-delete (tombstone)** con **Undo toast** (7s), **Cestino recuperabile**, snapshot automatico prima dell'eliminazione di una materia. Necessario anche per sincronizzare correttamente le eliminazioni tra dispositivi! |
| 9 | Nessuna opzione di **Merge** in importazione (solo sostituzione totale); nessuna opzione per tornare a `periodo` automatico una volta modificato manualmente. | Import con scelta **Unisci (senza duplicati)** o **Sostituisci (con snapshot automatico)**; pulsante **Ripristina periodo automatico** nel form voto. |
| 10 | `simVoti(id)` in `vVoti()` richiamava `simulaAttiva()` per ogni singola card (ricalcolo O(N²)); input numerici in Impostazioni salvavano/fallivano ad ogni singolo tasto premuto. | Precalcolo singolo della simulazione in `vVoti()`; validazione su `change` per campi numerici in Impostazioni; tastierino rapido voti per mobile. |
| 11 | Nessun manifest PWA, nessun Service Worker, nessuna icona installabile, nessuna sincronizzazione cloud. | Architettura PWA completa (`manifest.webmanifest`, `sw.js`, icone PNG 192/512/maskable/apple-touch), motore sync Firebase Auth + Firestore con outbox offline e gestione conflitti. |

## 4. Confronto soluzioni cloud gratuite

| Criterio | **Firebase Spark (Scelta)** | Supabase Free |
|----------|-----------------------------|---------------|
| Carta di credito richiesta | **No** (hard stop alle quote) | No |
| Pausa per inattività | **Mai** | **Sì, dopo 7 giorni** (critico durante vacanze estive!) |
| Database gratuito | 1 GiB Firestore | 500 MB PostgreSQL |
| Operazioni gratuite | 50k letture, 20k scritture, 20k del/giorno | Bandwidth 5 GB/mese |
| Real-time PC ↔ Android | Nativo (`onSnapshot`) | Nativo (Realtime) |
| Autenticazione | Email/Password + Google incluse | Email/Password + OAuth incluse |
| Hosting statico gratuito | Incluso (5 GB, 10 GiB/mese, SSL) | Non incluso (serve servizio terzo) |
| Regole di sicurezza | `firestore.rules` dichiarative per `uid` | Row Level Security (SQL) |
| Backup server inclusi | No (coperti da Export JSON + snapshot locali) | No |

**Motivazione della scelta:** Supabase è ottimo ma la **pausa automatica dopo 7 giorni di inattività** è un serio problema per un registro voti scolastico (durante feste o vacanze si rischia di trovare il database fermo). **Firebase Spark** non va mai in pausa, non richiede carta di credito, ha limiti enormi rispetto alla dimensione del registro (< 100 KB) e integra Auth + Firestore + Hosting con regole per utente estremamente semplici da verificare.

## 5. Architettura della sincronizzazione e gestione conflitti

- **Modello dati:** ogni entità (`materie`, `voti`, `eventi`) è un documento separato in `users/{uid}/{collezione}/{id}` con metadati: `updatedAt` (ms epoch), `rev` (contatore intero), `deviceId`, `deletedAt` (null oppure timestamp tombstone).
- **Scrittura locale-first:** ogni modifica salva **prima** in IndexedDB, poi viene accodata nell'`outbox` persistente. L'indicatore UI riflette lo stato reale di entrambi i passaggi.
- **Invio batch:** quando online e autenticato, `CloudSyncEngine.flushOutbox()` invia le modifiche a Firestore in batch atomici e rimuove dall'outbox **solo** le operazioni confermate dal server.
- **Ricezione real-time:** `onSnapshot` ascolta tutte e 3 le collezioni e `meta/settings`. Attende il primo caricamento completo prima di eseguire `mergeCollection()`.
- **Gestione conflitti (zero sovrascritture silenziose):**
  - Elementi diversi modificati su PC e Android offline → uniti automaticamente.
  - Stesso elemento modificato su entrambi i dispositivi con contenuti diversi (`edit-vs-edit` o `delete-vs-edit`) → sceglie un vincitore provvisorio deterministico (`updatedAt`, tie-break `rev`, `deviceId`) e **salva entrambe le versioni in `conflicts[]`** mostrando il banner **Risolvi conflitti**.
- **Sicurezza:** nessuna API key segreta nel codice sorgente. `config.js` contiene solo placeholder `null`; le chiavi web Firebase sono identificatori pubblici di progetto, protetti da Firebase Auth e dalle regole `firestore.rules` (blocco predefinito + accesso solo a `request.auth.uid == userId` + validazione tipi e lunghezze campi).

## 6. Scelta dello stack: ES Modules nativi senza bundler

Su questo PC Windows non è installato Node.js; inoltre una PWA moderna in **ES Modules nativi + CSS custom properties + Service Worker** ha vantaggi concreti:
- Zero dipendenze `node_modules` da aggiornare o vulnerabilità supply-chain.
- Modificabile e pubblicabile direttamente su Firebase Hosting, GitHub Pages o Cloudflare Pages senza build step.
- L'SDK ufficiale Firebase JS (`v13.5.1`) viene importato **solo se** la sincronizzazione cloud è effettivamente configurata: in modalità locale offline non partono richieste di rete esterne.
