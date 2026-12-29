# Guida Semplice: Installazione, Sincronizzazione e Backup

Questa guida è scritta per essere seguita anche senza competenze informatiche. Tutti i servizi usati sono **gratuiti** e **non richiedono carta di credito**.

---

## Parte 1 — Pubblicare l'app online (serve una sola volta, gratis)

Per installarla comodamente su **Windows e Android** e farla aprire come vera app tramite icona, serve un indirizzo HTTPS gratuito. Hai due opzioni semplicissime:

### Opzione A: Firebase Hosting (consigliata — usa lo stesso account della sincronizzazione!)
1. Vai su [console.firebase.google.com](https://console.firebase.google.com) e accedi con un account Google.
2. Clicca **Aggiungi progetto** → scegli un nome (es. `mio-registro-voti`) → disattiva Google Analytics se non ti serve → **Crea progetto**.
3. Rimani sul piano **Spark (Gratuito)** — *non inserire mai la carta di credito*.
4. Da terminale (una volta installato Node.js) dentro la cartella `registro-voti-app`:
   ```powershell
   npm install -g firebase-tools
   firebase login
   firebase init   # scegli solo Hosting e Firestore, seleziona il tuo progetto, usa i file esistenti!
   firebase deploy
   ```
5. Alla fine otterrai un indirizzo personale del tipo: `https://mio-registro-voti.web.app`.

### Opzione B: GitHub Pages (zero comandi di Firebase CLI)
1. Crea un repository pubblico su GitHub (es. `registro-voti`).
2. Carica tutti i file della cartella `registro-voti-app` (escludi `backup/` se vuoi).
3. Vai in **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `(root)` → Save**.
4. Dopo 1 minuto avrai il tuo indirizzo HTTPS: `https://TUO_UTENTE.github.io/registro-voti/`.

> **Nota sulla privacy:** il codice dell'app è uguale per tutti e non contiene nessun dato personale. I tuoi voti sono salvati **solo** sul tuo dispositivo e (se attivi il cloud) nel tuo spazio privato Firestore protetto da login e da `firestore.rules`.

---

## Parte 2 — Attivare la sincronizzazione automatica PC ↔ Android (gratis)

1. Apri il tuo progetto su [console.firebase.google.com](https://console.firebase.google.com).
2. **Attiva Authentication (Login)**:
   - Nel menu a sinistra: **Build → Authentication → Inizia**.
   - Abilita **Email/Password** (e se vuoi anche **Google**).
3. **Crea il database Cloud Firestore**:
   - Nel menu a sinistra: **Build → Firestore Database → Crea database**.
   - Scegli una regione vicina (es. `eur3 (europe-west)`).
   - Avvia in **modalità produzione** (più sicura).
4. **Pubblica le regole di sicurezza**:
   - Nella scheda **Regole (Rules)** di Firestore, cancella il testo presente e incolla tutto il contenuto del file `firestore.rules` di questo progetto.
   - Clicca **Pubblica**.
   - *Cosa fanno queste regole?* Impediscono a chiunque altro di leggere o modificare i tuoi dati: ogni account può accedere solo a `users/<il-proprio-id>/...`.
5. **Copia la configurazione web**:
   - Clicca l'icona ingranaggio **Impostazioni progetto → Generali**.
   - Scorri fino a **Le tue app** → clicca l'icona **`</>` (Web)** → dai un nome (es. `Registro Voti Web`) → **Registra app**.
   - Copia l'oggetto `firebaseConfig = { apiKey: ..., authDomain: ..., projectId: ..., appId: ... }`.
   - *(Opzionale)* Se pubblichi il sito, puoi incollare questi valori in `config.js` così tutti i tuoi dispositivi sono già collegati al progetto. Oppure li incolli direttamente dentro l'app (passaggio seguente).
6. **Collega PC e Android**:
   - Apri l'app → tocca **Impostazioni (ingranaggio in alto a destra) → Sync Cloud**.
   - Incolla lo snippet `firebaseConfig` nel campo e premi **Salva configurazione**.
   - Registrati con **Email e password** (oppure accedi con **Google**).
   - **Sul secondo dispositivo** (es. Android): apri lo stesso indirizzo HTTPS, incolla la stessa configurazione (non serve se hai usato `config.js`) ed entra con **lo stesso account email/Google**.
   - Da quel momento ogni voto, materia o evento aggiunto/modificato/eliminato si sincronizza automaticamente in entrambe le direzioni!

---

## Parte 3 — Installare l'app su Windows 10/11

1. Apri l'indirizzo dell'app (es. `https://mio-registro-voti.web.app`) con **Google Chrome** o **Microsoft Edge**.
2. Nella barra degli indirizzi in alto a destra comparirà l'icona di installazione (**computer con freccia** o **+**), oppure dentro l'app vedrai il banner **Installa Registro Voti**.
3. Clicca **Installa**.
4. Spunta **Crea collegamento sul desktop** (o su Edge: menu `...` → **App → Installa questo sito come app** → poi trascina dal menu Start sul desktop o clicca destro → **Aggiungi alla barra delle applicazioni**).
5. L'app si aprirà in una sua finestra pulita, senza schede del browser, con la sua icona!

---

## Parte 4 — Installare l'app su Android

1. Apri l'indirizzo HTTPS dell'app in **Google Chrome** sul telefono.
2. Tocca il banner in alto **Installa** (oppure menu `⋮` in alto a destra → **Installa app** / **Aggiungi a schermata Home**).
3. Conferma **Installa**.
4. Comparirà la vera icona **Registro Voti** nella schermata Home e nel drawer delle app, e si aprirà a schermo intero come un'app nativa!

---

## Parte 5 — Come funziona l'uso offline e i conflitti

- Quando sei **senza Internet**, l'indicatore in alto mostra **Offline** (o `Offline · N` se ci sono modifiche in attesa).
- Puoi continuare a consultare tutto e a inserire/modificare/eliminare voti: tutto viene salvato subito sul dispositivo in **IndexedDB**.
- Appena torna la connessione, l'app invia e scarica automaticamente tutte le modifiche e l'indicatore torna verde (**Sync · HH:MM**).
- Se modifichi **lo stesso voto** su PC e su Android mentre entrambi sono offline, **nessun dato viene cancellato**: l'app salva entrambe le versioni e mostra in alto un avviso **Conflitto di sincronizzazione → Risolvi**, dove scegli quale versione tenere.

---

## Parte 6 — Dove vengono conservati i dati

1. **Sul dispositivo (primario offline):** database **IndexedDB** del browser (`registroVotiDB`), più una copia di sicurezza leggera in `localStorage` per compatibilità.
2. **Nel cloud (se attivato):** **Cloud Firestore** (Google Firebase) nel percorso privato `users/{tuo_UID}/`.
3. **Snapshot automatici locali:** fino a 12 copie cronologiche conservate dentro IndexedDB sul dispositivo.

---

## Parte 7 — Backup e Ripristino

### Fare un backup manuale
1. Apri **Impostazioni → Backup**.
2. Premi **Esporta JSON** (file pulito compatibile anche con il vecchio `registro-voti.html`) oppure **Backup completo (+cestino)**.
3. Conserva il file in un posto sicuro (es. Google Drive, OneDrive, email a te stesso).

### Ripristinare un backup
- **Da file JSON:** **Impostazioni → Backup → Importa JSON**. Se hai già dei dati, potrai scegliere:
  - **Unisci dati (consigliato):** aggiunge solo ciò che manca evitando doppioni.
  - **Sostituisci dati:** crea prima uno snapshot automatico di sicurezza, poi ripristina il file.
- **Da snapshot automatico locale:** in **Impostazioni → Backup**, sotto **Snapshot automatici locali**, clicca **Ripristina** sulla data desiderata.
- **Dal Cestino:** gli elementi eliminati per errore restano recuperabili in **Impostazioni → Backup → Cestino** finché non lo svuoti definitivamente.

---

## Parte 8 — Migrare i dati dal vecchio `registro-voti.html`

- Se apri la nuova app **sullo stesso browser e stesso indirizzo locale**, importa automaticamente i dati presenti in `localStorage['registroVoti.v3']` **senza cancellare la chiave originale**.
- Se invece la pubblichi su un nuovo indirizzo HTTPS (es. `.web.app` o `.github.io`):
  1. Apri il vecchio `registro-voti.html` → **Impostazioni → Esporta JSON**.
  2. Apri la nuova app → **Impostazioni → Backup → Importa JSON** e scegli il file scaricato!
  3. Zero perdite, compatibilità 100% schema v3.

---

## Limiti precisi del piano gratuito (Firebase Spark)

- **Costo obbligatorio:** €0 (non richiede carta di credito).
- **Inattività:** **non va mai in pausa** (a differenza di Supabase Free che si mette in pausa dopo 7 giorni senza uso).
- **Firestore:** 1 GiB spazio, 50.000 letture/giorno, 20.000 scritture/giorno, 20.000 cancellazioni/giorno, 10 GiB/mese trasferimento dati.
  - *Per un registro voti personale (< 100 KB di dati totali e ~20–100 operazioni al giorno), questi limiti sono enormemente superiori al fabbisogno.*
- **Authentication:** Email/Password e Google Sign-In gratuiti (limiti di sicurezza: max 150 email reset password/giorno). Accesso via SMS non disponibile su piano gratuito (non necessario per questa app).
- **Firebase Hosting:** 5 GB storage, 10 GiB/mese traffico dati, SSL HTTPS automatico incluso.
- **Comportamento al raggiungimento di un limite:** richieste bloccate fino al reset giornaliero/mensile, **mai addebiti automatici**; l'app continua a funzionare offline localmente.
- **Nota backup cloud:** i backup automatici lato server (PITR) non sono inclusi nel piano gratuito → usa periodicamente **Esporta JSON** dentro l'app!
