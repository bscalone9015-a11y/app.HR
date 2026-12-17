# WorkShift Pro

Web app (responsive, mobile-first) per la gestione del personale industriale: permessi, turni,
doppio controllo presenze QR (tornello + totem macchina), giustificative, straordinari, listone di reparto,
regola di assenteismo al 10% con rifiuto automatico e cruscotto HR/paghe con export CSV/JSON.

I dati sono in un **database sul server**: PostgreSQL su **Supabase** (con `DATABASE_URL`) oppure un file SQLite locale.
Tutti i dispositivi vedono lo stesso stato e le modifiche arrivano in tempo reale, ad esempio la richiesta del
dipendente sul telefono compare subito sul PC del caporeparto.

## Avvio

Requisiti: **Node.js ≥ 22.13**, che include il modulo SQLite nativo: nessun database da installare.

```bash
npm install
npm run dev        # API su :3001 + client su http://localhost:5173 (proxy /api)
npm test           # test regole di dominio + test di integrazione API
npm run build      # type-check client e server, build client (dist/) e server (dist-server/)
npm start          # produzione: un solo processo su http://localhost:3001 (API + client)
```

Al primo avvio, se il database è vuoto, vengono caricati i dati demo con i relativi account. Il file è
`data/workshift.db` (escluso da git). Per ripartire da zero: menu utente HR › **Reset dati demo** (solo in
modalità demo) oppure cancellare il file.

### Demo senza server (`npm run build:demo`)

Crea `dist-demo/workshift-demo.html`: un unico file con l'app, le stesse rotte, permessi e servizi del server
e SQLite compilato in JavaScript (sql.js), il tutto eseguito nel browser (`demo/`). I dati restano nel browser
e sono condivisi tra le schede aperte. Il login vale per la singola scheda, così si possono provare due ruoli
in due schede. Serve per mostrare l'app senza installare nulla, non per l'uso reale.


## Versioni e ritorno alle versioni precedenti

Ogni aggiornamento ha il suo branch, un commit con parole chiave per ogni risultato e una versione `vX.Y.Z`
a cui si può sempre tornare. Registro completo e istruzioni: **[VERSIONI.md](VERSIONI.md)**.

| Comando | Cosa fa |
|---|---|
| `npm run versioni` | Elenco delle versioni |
| `npm run aggiornamento -- <parola-chiave>` | Nuovo branch `feature/<parola-chiave>` dal main |
| `npm run rilascio -- "<titolo>" --chiavi a,b` | Verifiche, nuova versione, registro, main, tag e invio su GitHub |
| `npm run ripristina -- v1.12.0` | Apre una versione precedente in un branch a parte |
| `npm run ripristina -- v1.12.0 --main` | Riporta l'app a quella versione (nuovo commit, nessuna storia persa) |
| `npm run pubblica-tag` | Dal tuo computer: pubblica su GitHub i tag di tutte le versioni |

Su GitHub ogni versione ha il branch `versione/vX.Y.Z` (codice sfogliabile e scaricabile) e, quando il tag è pubblicato,
una *Release* con le note e la demo in un file HTML da scaricare.

## Accessi e ruoli

Ogni utente accede con nome utente e password. Il server decide cosa può vedere e fare:
lo stato inviato al client (`/api/state`) contiene **solo i dati del perimetro dell'utente** e ogni
operazione è verificata lato server (403 se non consentita).

| Funzione | Dipendente | Capoturno | Caporeparto | HR |
|---|:-:|:-:|:-:|:-:|
| Proprio badge QR, profilo, turni e storico richieste | ✅ | ✅ (solo tornello) | ✅ (solo tornello) | ✅ (di tutti) |
| Inviare richieste di assenza e giustificative (per sé) | ✅ | ✅ (reparto) | ✅ (reparto) | ✅ |
| Approvare / rifiutare permessi e congedi | — | — (sola lettura) | ✅ proprio reparto | ✅ |
| Giustificare ritardi e mancate timbrature | — | ✅ proprio reparto | ✅ proprio reparto | ✅ |
| Approvare / rifiutare straordinari | — | — | ✅ proprio reparto | ✅ |
| Gestire e modificare i turni | — | ✅ proprio reparto | ✅ proprio reparto | ✅ |
| Listone: aggiungere / modificare lavoratori | — | — (vede solo la squadra del suo turno) | ✅ senza dati paga | ✅ con dati paga |
| Calendario assenze, Macchine (postazioni e verifiche live), doppio check | — | ✅ proprio reparto | ✅ proprio reparto | ✅ tutti i reparti |
| Analytics | — | — | ✅ proprio reparto | ✅ tutti i reparti |
| Gestione timbrature QR (tornello + totem) | — | — | — | ✅ |
| HR & Paghe: KPI ed export CSV/JSON | — | — | — | ✅ |
| Gestione account (crea, disattiva, reimposta password) | — | — | — | ✅ |

Il **capoturno** lavora nel reparto del caporeparto ma non decide permessi, congedi e straordinari, non vede
analytics e non modifica il listone: al posto del listone ha **La mia squadra**, i lavoratori del reparto pianificati
nel suo stesso turno (di base Mattino lun–ven, modificabile dai Turni).
Nella home di caporeparto e capoturno la scheda del reparto mostra solo la soglia massima di assenti con la barra;
le postazioni sono nella pagina **Macchine**, insieme alle verifiche live dei lavoratori (tornello e totem).

Il dipendente vede il proprio badge QR ma non può simulare timbrature: le scansioni le registra la postazione HR.
Ognuno può cambiare la propria password dal menu utente.

**Caporeparto e capoturno sono indiretti produttivi**: anche loro timbrano ingresso e uscita, quindi hanno un
codice dipendente e il badge QR, ma **solo al tornello** (nessun check al totem macchina). Il collegamento è
automatico (avvio, creazione o modifica dell'account). Non contano nella soglia del 10% e non compaiono in
"Macchine"; nel Doppio Check il totem risulta "Non richiesto". Nessuno decide le proprie richieste: quelle
del capoturno le decide il caporeparto, quelle del caporeparto l'ufficio HR.

**Home a pulsanti**: dopo il login compare subito il badge QR, poi un pulsante per ogni funzione che apre la
sua pagina (indirizzo `#/p/<pagina>`, con "‹ Home" e il tasto Indietro del telefono). Area personale:
Richiesta ferie/permessi (calendario e modalità di richiesta), Turni e storico, Timbrature e giustificative,
Profilo, Assenteismo reparto. I capi vedono anche "Gestione reparto" con i pulsanti delle sezioni del loro ruolo.

### Account demo (password `demo1234`)

| Ruolo | Nome utente |
|---|---|
| HR | `hr.admin` |
| Caporeparto | `capo.presse`, `capo.laser`, `capo.qualita`, `capo.manutenzione`, `capo.welding`, `capo.office` |
| Capoturno | `capoturno.presse`, `capoturno.laser`, `capoturno.qualita`, `capoturno.manutenzione`, `capoturno.welding`, `capoturno.office` |
| Dipendente | matricola in minuscolo, es. `emp-89421` (Alessandro Rossi) |

Gli account demo esistono solo in modalità demo. In produzione (`NODE_ENV=production`) la modalità demo è
spenta: al primo avvio servono `ADMIN_USERNAME` e `ADMIN_PASSWORD` (almeno 12 caratteri) per creare
l'account HR iniziale, che poi crea gli altri da **Utenti & Accessi**.

### Sicurezza

- Password con hash **scrypt** e salt; confronto a tempo costante.
- Sessione in cookie `HttpOnly`, `SameSite=Lax` (`Secure` dietro HTTPS), durata 12 ore. Nel database si salva
  solo l'hash SHA-256 del token. Logout, disattivazione dell'account o reset della password chiudono le sessioni.
- Limite di 5 tentativi di login falliti ogni 15 minuti per IP + nome utente (429).
- Le mutazioni accettano solo `application/json` (415 altrimenti), come protezione CSRF.
- `audit_log` registra anche l'utente che ha eseguito l'operazione.

### Configurazione (variabili d'ambiente)

| Variabile | Default | Descrizione |
|---|---|---|
| `PORT` | `3001` | Porta del server HTTP |
| `DATABASE_URL` | — | Stringa di connessione PostgreSQL di Supabase: se presente il server usa Supabase al posto di SQLite |
| `DATABASE_CA_CERT` | — | Certificato SSL di Supabase: verifica anche l'identità del server (consigliato) |
| `DATABASE_PATH` | `data/workshift.db` | Percorso del file SQLite, usato senza `DATABASE_URL` (`:memory:` per un DB volatile) |
| `ALLOW_LOCAL_DB` | — | Versione ufficiale (`DEMO_MODE=false`): senza `DATABASE_URL` il server non parte, così ogni account finisce su Supabase. `1` = usa apposta il file SQLite |
| `TRUST_PROXY` | — | Numero di proxy davanti al server (Render: `1`): i limiti di tentativi contano l'IP vero di chi si collega |
| `COMPANY_NAME`, `COMPANY_EMAIL` | — | Titolare del trattamento mostrato nell'informativa privacy (`/privacy`, `/elimina-account` e menu dell'app) |
| `APP_TIMEZONE` | `Europe/Rome` | Fuso per orari di timbratura e "oggi" |
| `DEMO_MODE` | `true` in sviluppo, `false` in produzione | Dati e account demo, reset demo |
| `SIMULATE_SHIFTS` | — | Solo in demo. Con SQLite: `1` fa generare al server le timbrature del reparto turno per turno, come fa la demo nel browser. Con Supabase la registrazione automatica nel database (pg_cron) è attiva di default: `0` la spegne |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | — | Account HR iniziale se non esistono utenti (obbligatori fuori demo) |
| `NODE_ENV` | — | `production` fa servire anche il client compilato da `dist/` |

## Architettura

```
┌──────────── Browser (React) ────────────┐        ┌──────────── Server (Express) ────────────┐
│ features/*  →  store/appStore (Zustand) │  HTTP  │ app.ts      rotte + validazione (zod)     │
│                 api/client.ts  ─────────┼───────▶│ services.ts logica, 1 transazione/azione  │
│                 ▲ EventSource /api/events│◀──SSE──│ db.ts       SQLite, schema versionato    │
└─────────────────┼───────────────────────┘        └──────────────────┬───────────────────────┘
                  └──────── src/domain (regole pure, condivise) ───────┘
```

- **`src/domain/`**: regole di business pure (soglia del 10%, anomalie, straordinari, KPI, export), tipi e
  contratto API (`api.ts`). Sono usate **sia dal server**, che decide, **sia dal client**, che mostra le anteprime.
- **`server/`**
  - `db.ts`: connessione `node:sqlite`, migrazioni (`PRAGMA user_version`), repository con query parametrizzate, WAL, foreign key.
  - `services.ts`: ogni operazione in una transazione `BEGIN IMMEDIATE`; la soglia del 10% è verificata sui dati committati.
  - `schemas.ts`: validazione zod di ogni input (date, orari, enum delle causali, matricole, token QR).
  - `app.ts`: rotte REST, Server-Sent Events, export paghe, gestione errori uniforme.
  - `app.test.ts`: test di integrazione su server HTTP reale e DB in memoria.
- **`src/store/appStore.ts`**: copia locale dello stato del server. Ogni azione chiama l'API e applica lo
  snapshot restituito; gli eventi SSE riallineano il client quando un altro dispositivo modifica i dati.

Ogni mutazione scrive anche una riga in `audit_log` (azione, dettaglio, timestamp).

## API

Tutte le mutazioni rispondono con `{ ok, notice, result, state }`: `notice` è il messaggio per l'utente,
`state` lo snapshot aggiornato. Gli errori rispondono con `{ ok: false, notice }` e lo stato HTTP adatto
(400 dati non validi, 401 non autenticato, 403 non consentito, 404 non trovato, 409 conflitto,
422 saldo insufficiente, 429 troppi tentativi). Tutte le rotte, tranne `health`, `auth/config|login` e `auth/biometric/login-options|login`,
richiedono la sessione.

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/api/auth/config` | Modalità demo ed elenco account demo |
| POST | `/api/auth/login` | `{ username, password }` → cookie di sessione |
| POST | `/api/auth/logout` | Chiude la sessione |
| GET | `/api/auth/me` | Utente corrente |
| POST | `/api/auth/biometric/login-options` | Sfida monouso per l'accesso con Face ID / impronta |
| POST | `/api/auth/biometric/login` | Firma della passkey `{ id, clientDataJSON, authenticatorData, signature }` → cookie di sessione |
| GET | `/api/auth/biometric` | Dispositivi biometrici attivi dell'utente |
| POST | `/api/auth/biometric/register-options` · `/register` | Attiva la passkey del dispositivo |
| DELETE | `/api/auth/biometric` | Disattiva l'accesso biometrico |
| POST | `/api/onboarding` | Questionario iniziale (solo account senza dati) `{ firstName, lastName, phone, email, profile?, department? }` |
| GET | `/api/departments` | Organigramma (reparti, mansioni, postazioni) per il questionario |
| POST | `/api/auth/password` | `{ currentPassword, newPassword }` |
| GET | `/api/state` | Snapshot filtrato sul perimetro dell'utente |
| GET | `/api/events` | Stream SSE: evento `change` con la nuova versione dello stato |
| GET | `/api/health` | Stato del server |
| POST | `/api/leave-requests` | Nuova richiesta di assenza (soglia del 10% e preavviso di 48 ore) |
| POST | `/api/leave-requests/:id/decision` | `{ decision: "Approvato" \| "Rifiutato", reason? }` |
| POST | `/api/justifications` | Giustificativa di mancata timbratura |
| POST | `/api/justifications/:id/decision` | Approva (sana la timbratura) o rifiuta |
| POST | `/api/scans` | Scansione QR `{ employeeId, target: "TORNELLO" \| "TOTEM", token, station? }` |
| POST | `/api/employees` | Nuovo lavoratore |
| PUT | `/api/employees/:id` | Modifica lavoratore (anche cambio reparto) |
| PUT | `/api/shifts` | `{ employeeId, day: "Lun".."Dom", code: "M" \| "P" \| "N" \| "G" \| "R" \| "F" }` |
| POST | `/api/overtime/:key/decision` | Approva / rifiuta straordinario (`key` = `employeeId\|data`) |
| GET | `/api/hr/kpis?department=` | KPI HR (`ALL` o id reparto) |
| GET | `/api/hr/export.csv?department=` | `buste_paga_kpi_hr.csv` |
| GET | `/api/hr/export.json?department=` | `estrazione_dati_hr_paghe.json` |
| GET / POST | `/api/users` | Elenco / creazione account (HR): `{ role, firstName, lastName, phone, email, department?, employeeId?, jobRole?, station?, username?, password }`; per il dipendente aggiorna il listone |
| PATCH | `/api/users/:id` | (HR) `{ active?, password?, firstName?, lastName?, phone?, email?, role?, department?, jobRole? }` |
| DELETE | `/api/users/:id` | (HR) `{ removeFromRoster? }`: elimina l'account, per un dimissionario anche dal listone |
| POST | `/api/notifications/read` | Segna come lette le notifiche del lavoratore |
| POST | `/api/notifications/test-reminder` | Promemoria turno di prova (solo `DEMO_MODE`) |
| POST | `/api/admin/reset` | Ricarica i dati demo (HR, solo `DEMO_MODE`) |

## Regole principali

- **Soglia del 10% sugli operatori**: gli operatori sono i lavoratori produttivi censiti nel listone del reparto
  (esclusi caporeparto e capoturno).
  Ogni giorno possono essere assenti al massimo il 10% degli operatori, **arrotondato per difetto**
  (20 operatori → 2, 15 → 1, 10 → 1). Nei **reparti con meno di 10 operatori è sempre ammesso 1 assente**. In un giorno sono assenti i lavoratori con una
  richiesta `Approvato` o `In attesa` che copre quel giorno; per la sola giornata di oggi contano anche gli stati
  `Malattia` / `Assente / Permesso`.
- **Rifiuto automatico 10%**: la soglia è verificata **per ogni giorno lavorativo** del periodo richiesto. Se in
  almeno un giorno gli assenti superano il massimo, il server salva la richiesta come `Rifiutato (Auto 10%)`
  indicando il giorno. Chi è già assente in quel giorno non fa salire il conteggio. Quando il manager rifiuta
  una richiesta in attesa, il posto si libera.
- **Preavviso di 48 ore**: ferie e permessi vanno chiesti almeno 48 ore prima dell'**inizio del turno** del primo
  giorno di assenza (es. turno Mattino di venerdì alle 06:00 → entro mercoledì alle 06:00; nei giorni di riposo
  conta la mezzanotte). La malattia è esclusa. Altrimenti la richiesta è salvata come `Rifiutato (Auto preavviso)`
  con le ore mancanti e il termine. Nel calendario i giorni non più richiedibili sono tratteggiati.
  Le richieste devono iniziare e finire tra lunedì e venerdì.
- I rifiuti automatici non aggiungono ore in busta paga e non occupano posti nella soglia.
- **Calendario**: il dipendente vede i giorni da lunedì a venerdì con gli assenti del reparto (solo numeri,
  mai i nomi dei colleghi) e il massimo consentito; selezionando un giorno vede turno e disponibilità e
  solo allora può inviare la richiesta, con un avviso se verrà rifiutata in automatico.
- **Domande guidate**: questionario e creazione degli accessi mostrano una domanda alla volta (nome, cognome,
  cellulare con prefisso +39 già impostato, e-mail, reparto, mansione, abilitazioni); le risposte a scelta
  passano da sole alla domanda successiva e alla fine c'è il riepilogo.
- **Account salvati**: un accesso creato dall'HR contiene già nome, contatti, reparto e mansione (per il dipendente il
  **codice dipendente** viene generato in automatico): al primo login **non** si ripropone il questionario e il
  lavoratore non può ricompilarlo. Le modifiche passano dall'HR, che può gestire tutti gli account da Utenti & Accessi:
  **Modifica** (nome, cellulare, e-mail, ruolo tra caporeparto/capoturno/HR, reparto; per il dipendente il cambio di
  reparto sposta anche il listone), reimposta password, disattiva/riattiva ed **Elimina** (per un dimissionario anche
  l'uscita dal listone con turni, richieste e timbrature). Gli account demo sono già completi.
- **Accesso con Face ID / impronta digitale**: dopo il primo accesso con password l'app propone di attivare lo sblocco
  biometrico (anche dal menu utente › Face ID / impronta). Usa le passkey del dispositivo (WebAuthn, chiavi ES256):
  il volto o l'impronta restano sul telefono, al server arriva solo una firma sulla sfida monouso, verificata con la
  chiave pubblica registrata (sito, sfida, verifica utente e contatore anti-clonazione). Dalla schermata di accesso il
  pulsante "Accedi con Face ID" apre direttamente l'app. Serve HTTPS (o localhost) sul dominio dell'app.
- **Badge subito dopo il login**: il dipendente entra e vede per prima cosa il badge con il **codice dipendente** e il
  **QR dinamico che si rinnova ogni 30 secondi** (tornello + totem macchina).
- **Questionario iniziale** (solo account senza dati, es. creati con versioni precedenti):
  - a tutti: **telefono ed e-mail**, validati e salvati sull'account e nel listone;
  - al dipendente: conferma o correzione dei propri dati nel listone (nome, reparto, mansione, postazione,
    abilitazioni). Un cambio di reparto sposta anche le richieste aperte;
  - a caporeparto e capoturno: **"A quale reparto sei assegnato?"** con l'elenco dei reparti. La scelta imposta il
    reparto gestito (perimetro, listone, turni, macchine) e, per il caporeparto, il nome del responsabile mostrato
    sul listone di quel reparto.
  Nel listone e in Utenti & Accessi si vede chi ha ancora il questionario da compilare.
- **Account**: alla creazione di un accesso nome, cognome, telefono ed e-mail sono obbligatori (il telefono viene
  normalizzato, es. `0039 333 123.4567` → `+393331234567`). Per un dipendente il reparto scelto aggiorna subito il
  listone: nuovo lavoratore con la prima matricola libera (che diventa anche il nome utente), oppure lavoratore già
  censito senza accesso, spostato nel reparto scelto.
- **Postazioni dal QR del totem**: la postazione non si dichiara né nel questionario né alla creazione dell'accesso.
  La assegna la scansione del QR al totem macchina (2° check): l'ultima scansione aggiorna la postazione del listone.
- **Macchine** (caporeparto, capoturno e HR): per ogni macchina del reparto gli operatori che ci lavorano adesso (check al
  totem di oggi e nessuna uscita dal tornello), da quanto tempo, chi è entrato dal tornello ma non è ancora in
  macchina e gli ultimi cambi macchina. Si aggiorna in tempo reale a ogni scansione; nel listone, sotto ogni nome,
  compare la macchina su cui l'operatore lavora in quel momento.
  Sotto le postazioni, **Verifiche live · turno in corso**: solo i ritardi e le timbrature non giustificate del turno
  in corso (Mattino 06–14, Pomeriggio 14–22, Notte 22–06, più il Giornaliero 08–17). L'elenco si azzera da solo a
  ogni cambio turno.
- **Attesa giustificativa** (caporeparto, capoturno e HR): tutte le anomalie del reparto, giorno per giorno (ultimi 14
  giorni) e turno per turno: non timbrato (turno iniziato senza ingresso al tornello), assenza non giustificata (turno
  finito senza timbrature), ritardo, totem mancante (solo operatori, dopo 15 minuti dall'ingresso), ingresso o uscita
  mancanti. Ognuna è "Attende giustificativa" oppure "Giustificativa da decidere" (giustificativa o richiesta di
  permesso inviata); quelle approvate spariscono. La pagina segue da sola il turno in corso finché non si sceglie
  un altro giorno o turno; il pulsante nella home mostra quante anomalie di oggi sono ancora da giustificare.
  Da qui capoturno e caporeparto giustificano i ritardi.
- **Tempo reale**: le pagine ricalcolano turni e anomalie ogni 30 secondi oltre che a ogni timbratura. Nella demo un
  simulatore genera le timbrature turno per turno (ingressi, totem, uscite, con qualche ritardo, totem mancante e
  assenza) e non tocca mai le timbrature reali o quelle di prova.
- **Scheda lavoratore**: nel listone caporeparto e HR toccano il nome di un lavoratore per aprirne la scheda: dati
  personali (nome, cognome, cellulare, e-mail, con pulsanti Chiama / WhatsApp / Scrivi) e dati di lavoro. Nome e
  contatti modificati si riflettono anche sull'account del lavoratore.
- **Calendario assenze (caporeparto, capoturno e HR)**: calendario lun–ven del reparto, consultabile da 6 mesi prima
  a 6 mesi dopo. Per ogni giorno mostra assenti/massimo. Il dettaglio del giorno è **diviso per turno** (Mattino,
  Pomeriggio, Notte, Giornaliero, Fuori turno): per ciascuno in servizio/pianificati e i nomi degli assenti con
  causale, periodo e stato. All'apertura mostra subito oggi; sul telefono toccando un giorno si apre direttamente
  il foglio con la divisione per turni. Si scorre giorno per giorno con le frecce, la tastiera o lo swipe.
- **Ritardi**: un ingresso al tornello oltre 5 minuti dall'inizio del turno pianificato è un ritardo. Il lavoratore
  può inviare la giustificativa; capoturno e caporeparto la approvano oppure giustificano il ritardo direttamente da
  Permessi & Giustificative › Ritardi da giustificare.
- **Notifiche al lavoratore** (campanella in alto, avviso a comparsa e, se autorizzato, notifica di sistema):
  - **rifiuti**: rifiuto automatico (10% o preavviso), richiesta rifiutata dal caporeparto, giustificativa o
    straordinario rifiutati, sempre con il motivo;
  - **promemoria turno**: 10 minuti prima dell'inizio del turno, **solo da lunedì a venerdì**, mai nei giorni di
    assenza approvata o se oggi il lavoratore risulta in malattia/assente. Il server controlla ogni 30 secondi e
    invia un solo promemoria per turno. Il pannello mostra quando arriverà il prossimo.
- **Ore in busta paga**: sono registrate solo all'approvazione (giorni lavorativi × 8h). `Malattia` va in
  ore malattia, le altre causali in altre assenze. Ferie, ROL e 104 scalano il relativo saldo; il saldo
  è ricontrollato anche al momento dell'approvazione.
- **Straordinari**: uscita al tornello oltre 15 minuti dalla fine del turno pianificato (M/P/G).
  L'approvazione aggiunge le ore pagabili; un rifiuto successivo storna le stesse ore approvate.
- **Anomalie**: ingresso senza uscita nei giorni passati (`Mancata Uscita`), oppure check al totem senza
  ingresso al tornello (`Mancato Ingresso`). Se il manager approva la giustificativa, la timbratura nel log
  viene sanata con l'orario dichiarato. Non si può inviare due volte la stessa giustificativa.

## Scenari demo

| Scenario | Come provarlo |
|---|---|
| Calendario | `emp-89421` Alessandro Rossi (PRESSE, 20 operatori, max 2 assenti) → tocca un giorno libero tra 2 settimane → Ferie → In attesa |
| Rifiuto automatico 10% | Stesso utente → tocca uno dei giorni arancioni 2/2 (tra 5 e 7 giorni lavorativi) → Rifiutato (Auto 10%) |
| Rifiuto per preavviso | Stesso utente → tocca il giorno lavorativo successivo → Permesso ROL → Rifiutato (Auto preavviso) |
| Reparto piccolo | `emp-89441` Valentina Barbieri (QUALITA', 10 operatori, max 1) → collega in malattia fino a 3 giorni lavorativi da oggi → giorni pieni. MANUTENZIONE ha 8 operatori: ammesso comunque 1 assente |
| Badge dopo il login | `emp-89421` → in cima il badge con codice `EMP-89421` e QR che si rinnova ogni 30 s |
| Face ID / impronta | Su un telefono (HTTPS): accedi con password → "Attiva" nel riquadro Face ID → esci → "Accedi con Face ID" |
| Gestione account | `hr.admin` › Utenti & Accessi → Modifica (ruolo, reparto, contatti) o Elimina → "Dimissionario" toglie anche dal listone |
| Capoturno | `capoturno.presse` › Permessi & Giustificative: permessi in sola lettura, Ritardi da giustificare → Giustifica ritardo (Matteo Marino) |
| Nuovo dipendente | `hr.admin` › Utenti & Accessi › Nuovo accesso → Dipendente → domande → compare nel listone del reparto scelto |
| Scheda lavoratore | `capo.presse` › Listone Reparto → tocca un nome → modifica cellulare o e-mail |
| Macchine | `capo.presse` › Macchine; in un'altra finestra `hr.admin` › Timbrature QR → Totem Macchina → Simula scansione: l'operatore passa sotto la nuova macchina |
| Calendario assenze | `capo.presse` › Calendario assenze → divisione per turni di oggi; tocca un giorno (sul telefono si apre il foglio) e scorri con ‹ › o swipe; tra 5 e 7 giorni lavorativi ci sono 2 assenti su 2 |
| Notifiche | Dopo un rifiuto la campanella mostra il contatore; aprendola si vede il prossimo promemoria turno e il pulsante «Prova promemoria turno» |
| Rifiuto live | Due finestre: `emp-89421` invia Ferie, `capo.presse` › Permessi → Rifiuta → al dipendente arriva subito la notifica |
| Aggiornamento live | Due finestre (una in incognito): `emp-89473` (Riccardo Serra) e `capo.office`. La richiesta inviata dal dipendente compare subito al caporeparto |
| Doppio check QR | `hr.admin` › Timbrature QR → scansione tornello / totem → log aggiornato anche in Doppio Check |
| Giustificativa | Alessandro Rossi ha una Mancata Uscita → Invia giustificativa → `capo.presse` › Permessi & Giustificative |
| Straordinari | `capo.laser` (o `hr.admin`) › Straordinari → Approva → KPI HR aggiornati |
| Export paghe | `hr.admin` › HR & Paghe → CSV / JSON generati dal server |

## Limiti attuali

- Le notifiche arrivano mentre l'app è aperta (anche in un'altra scheda). Con l'app chiusa servirebbe una PWA
  con Web Push (service worker + chiavi VAPID), non ancora inclusa.

- Un caporeparto o capoturno gestisce un solo reparto; il limitatore dei login è in memoria (si azzera al riavvio).
- SQLite è adatto a un singolo stabilimento con un solo processo server; per più istanze si usa PostgreSQL (Supabase).

### Database Supabase (PostgreSQL)

1. Copia `.env.example` in `.env` e incolla in `DATABASE_URL` la stringa di Supabase
   (Project Settings → Database → Connection string → URI, "Session pooler") con la password del database.
   Il file `.env` è escluso da git: le credenziali non finiscono su GitHub.
2. `npm run db:verifica` controlla la connessione, crea le tabelle se mancano e mostra le righe per tabella.
3. `npm run dev` (o `npm start`): al primo avvio il server crea lo schema e, se il database è vuoto, i dati iniziali.

Lo schema PostgreSQL è in `PG_MIGRATIONS` (`server/db.ts`), registrato nella tabella `schema_migrations`;
ogni modifica allo schema è una nuova migrazione sia in `MIGRATIONS` (SQLite) sia in `PG_MIGRATIONS`
(il test `server/schema.test.ts` verifica che i due schemi coincidano). Le tabelle hanno la Row Level Security
attiva senza policy: l'API pubblica di Supabase non vi accede, solo il server. Le transazioni sono una alla volta
(advisory lock), come in SQLite. I test girano su entrambi i motori: `app.pg.test.ts` usa PGlite, PostgreSQL in memoria.

**Tabelle in SQL per Supabase e GitHub:** la cartella `supabase/migrations` contiene lo schema completo in file SQL
(uno per versione, generati da `PG_MIGRATIONS` con `npm run db:sql`; il test controlla che siano aggiornati).
Si possono eseguire più volte, anche su un database già preparato dal server, e registrano la versione in
`schema_migrations`: li usa l'integrazione GitHub di Supabase (Project Settings → Integrations → GitHub,
*Supabase directory* `.`, cioè la radice del repository che contiene `supabase`) oppure si incollano nello SQL Editor.

**Registro giornaliero:** la vista `registro_giornaliero` (in Supabase: Table Editor → Views) mostra per ogni
dipendente e ogni giorno, da 7 giorni fa a 60 giorni avanti, turno previsto e orario, richiesta (approvata o in attesa),
timbrature di tornello e totem e lo stato (Presente, In servizio, Assente, Assente: Ferie…, Riposo, Programmato…).
I turni sono settimanali (tabella `shifts`), quindi valgono per tutti i giorni futuri; le richieste future restano
in `leave_requests` con le loro date.

**Timbrature registrate ogni giorno (demo):** con Supabase in modalità demo il server, all'avvio, attiva un job
pg_cron (`workshift-timbrature`) che ogni 10 minuti esegue `workshift.simula_timbrature()` nel database: tornello,
totem e uscita di ogni lavoratore in turno, con qualche ritardo e assenza, saltando chi ha ferie o malattia approvate
e senza toccare le timbrature vere (il lavoratore demo `emp-89421` timbra solo dall'app). Funziona anche a server spento.
`SIMULATE_SHIFTS=0` in `.env` lo disattiva al successivo avvio. Le funzioni stanno nello schema privato `workshift`,
non raggiungibile dall'API pubblica.

**App sul telefono collegata a Supabase:** `npm run server:telefono` costruisce l'app web e avvia il server
(porta 3001) raggiungibile dal Wi-Fi di casa, e scrive in `mobile/.env` l'indirizzo `EXPO_PUBLIC_SERVER_URL`.
Poi in `mobile/` riavvia Expo (`npx expo start --go --clear`): l'app su Expo Go apre il server invece della demo.
Il PC deve restare acceso e sullo stesso Wi-Fi del telefono; per usarla ovunque il server va pubblicato online (HTTPS).

## App Android e iOS

La cartella [`mobile/`](mobile/README.md) contiene l'app nativa (React Native + Expo) con accesso Face ID / impronta,
badge QR a luminosità piena e vibrazioni. Avvio su Android Studio: `cd mobile`, `npm install`, `npm run android`.
