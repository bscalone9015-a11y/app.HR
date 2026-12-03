# WorkShift Pro

Web app (responsive, mobile-first) per la gestione del personale industriale: permessi, turni,
doppio controllo presenze QR (tornello + totem macchina), giustificative, straordinari, listone di reparto,
regola di assenteismo al 10% con rifiuto automatico e cruscotto HR/paghe con export CSV/JSON.

I dati sono in un **database SQLite sul server**: tutti i dispositivi vedono lo stesso stato e le modifiche
arrivano in tempo reale, ad esempio la richiesta del dipendente sul telefono compare subito sul PC del caporeparto.

## Avvio

Requisiti: **Node.js ≥ 22.13**, che include il modulo SQLite nativo: nessun database da installare.

```bash
npm install
npm run dev        # API su :3001 + client su http://localhost:5173 (proxy /api)
npm test           # test regole di dominio + test di integrazione API
npm run build      # type-check client e server, build client (dist/) e server (dist-server/)
npm start          # produzione: un solo processo su http://localhost:3001 (API + client)
```

Al primo avvio, se il database è vuoto, vengono caricati i dati demo. Il file è `data/workshift.db`
(escluso da git). Per ripartire da zero: pulsante **Reset demo** (solo in sviluppo) oppure cancellare il file.

### Configurazione (variabili d'ambiente)

| Variabile | Default | Descrizione |
|---|---|---|
| `PORT` | `3001` | Porta del server HTTP |
| `DATABASE_PATH` | `data/workshift.db` | Percorso del file SQLite (`:memory:` per un DB volatile) |
| `APP_TIMEZONE` | `Europe/Rome` | Fuso per orari di timbratura e "oggi" |
| `ALLOW_DEMO_RESET` | `true` in sviluppo, `false` in produzione | Abilita `POST /api/admin/reset` |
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
(400 dati non validi, 404 non trovato, 409 conflitto, 422 saldo insufficiente).

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/api/state` | Snapshot completo (reparti, lavoratori, richieste, presenze, turni…) |
| GET | `/api/events` | Stream SSE: evento `change` con la nuova versione dello stato |
| GET | `/api/health` | Stato del server |
| POST | `/api/leave-requests` | Nuova richiesta di assenza (applica la regola del 10%) |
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
| POST | `/api/admin/reset` | Ricarica i dati demo (se `ALLOW_DEMO_RESET`) |

## Regole principali

- **Assenteismo reparto** = assenti / forza lavoro totale × 100. Sono assenti i lavoratori con una richiesta
  `Approvato` o `In attesa` non ancora conclusa, oppure con stato `Malattia` / `Assente / Permesso`.
  Il denominatore è `totalEmployees` del reparto (mai inferiore ai lavoratori censiti nel listone).
- **Rifiuto automatico**: se la nuova richiesta porta il reparto **oltre** il 10%, il server la salva come
  `Rifiutato (Auto 10%)` con la motivazione. Non aggiunge ore in busta paga. Chi è già conteggiato
  come assente non fa salire la percentuale. Quando il manager rifiuta una richiesta in attesa, il posto si libera.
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
| Richiesta accettata al limite | Alessandro Rossi (PRESSE, 1/20 assenti) → invia Ferie → 10%, In attesa |
| Rifiuto automatico 10% | "Accedi come" Valentina Barbieri (QUALITA', 1/10 già in malattia) → invia → Rifiutato (Auto 10%) |
| Aggiornamento live | Apri l'app in due finestre: dipendente in una, Manager › OFFICE nell'altra. Invia una richiesta come Riccardo Serra: compare subito al manager |
| Doppio check QR | Vista dipendente → Simula scansione tornello / totem → log aggiornato anche in Manager › Doppio Check |
| Giustificativa | Alessandro Rossi ha una Mancata Uscita → Invia giustificativa → Manager › Permessi & Giustificative |
| Straordinari | Manager › reparto LASER (o altri) › Straordinari → Approva → KPI HR aggiornati |
| Export paghe | Manager › HR & Paghe → CSV / JSON generati dal server |

## Limiti attuali

- Nessuna autenticazione: chiunque raggiunga il server può agire come qualsiasi utente. Prima di esporlo
  fuori dalla rete di test servono login e ruoli (dipendente / caporeparto / HR).
- SQLite è adatto a un singolo stabilimento con un solo processo server; per più istanze conviene PostgreSQL.
  Il livello `server/db.ts` è l'unico da sostituire.
