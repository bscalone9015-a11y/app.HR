# WorkShift Pro

Web app (responsive, mobile-first) per la gestione del personale industriale: permessi, turni,
doppio controllo presenze QR (tornello + totem macchina), giustificative, straordinari, listone di reparto,
regola di assenteismo al 10% con rifiuto automatico e cruscotto HR/paghe con export CSV/JSON.

## Avvio

Requisiti: Node.js ≥ 18.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit test regole di dominio (Vitest)
npm run build      # type-check + build di produzione in dist/
npm run preview    # serve la build
```

I dati sono demo, generati rispetto alla data odierna e salvati in `localStorage`
(chiave `workshift-pro-v1`). Il pulsante **Reset demo** ripristina lo stato iniziale.

## Stack

React 18 + TypeScript (strict) + Vite + Tailwind CSS · Zustand (store + persistenza) · qrcode.react · Vitest.

## Struttura

```
src/
├─ domain/                 # logica pura, senza React → testabile
│  ├─ types.ts             # modello: reparti, lavoratori, richieste, giustificative, presenze, turni
│  ├─ constants.ts         # soglia 10%, turni, abilitazioni, causali speciali
│  ├─ rules.ts             # assenteismo/auto-rifiuto, anomalie timbrature, straordinari, KPI HR
│  ├─ export.ts            # CSV (;, BOM UTF-8) e JSON per le paghe
│  ├─ seed.ts              # dati demo dei 6 reparti
│  └─ rules.test.ts
├─ store/
│  ├─ appStore.ts          # unico punto di mutazione dello stato (azioni)
│  └─ toastStore.ts        # notifiche non bloccanti
├─ lib/                    # date, media query
├─ components/             # UI riusabile (Card, Badge, Modal, Toaster, AbsenteeismMeter…)
└─ features/
   ├─ employee/            # profilo, QR dinamico, anomalie, richieste, turni & storico
   └─ manager/             # approvazioni, listone, straordinari, doppio check, turni, HR & paghe, analytics
```

Per passare a un backend reale basta sostituire le azioni di `appStore.ts` con chiamate API:
la logica in `domain/` è indipendente dalla UI e dallo storage.

## Regole principali

- **Assenteismo reparto** = assenti / forza lavoro totale × 100. Sono assenti i lavoratori con una richiesta
  `Approvato` o `In attesa` non ancora conclusa, oppure con stato `Malattia` / `Assente / Permesso`.
  Il denominatore è `totalEmployees` del reparto (mai inferiore ai lavoratori censiti nel listone).
- **Rifiuto automatico**: se la nuova richiesta porta il reparto **oltre** il 10%, viene salvata come
  `Rifiutato (Auto 10%)` con la motivazione. Non aggiunge ore in busta paga. Chi è già conteggiato
  come assente non fa salire la percentuale.
- **Ore in busta paga**: sono registrate solo all'approvazione (giorni lavorativi × 8h). `Malattia` va in
  ore malattia, le altre causali in altre assenze. Ferie, ROL e 104 scalano il relativo saldo.
- **Straordinari**: uscita al tornello oltre 15 minuti dalla fine del turno pianificato (M/P/G).
  L'approvazione aggiunge le ore pagabili; un rifiuto successivo le storna.
- **Anomalie**: ingresso senza uscita nei giorni passati (`Mancata Uscita`), oppure check al totem senza
  ingresso al tornello (`Mancato Ingresso`). Se il manager approva la giustificativa, la timbratura nel log
  viene sanata con l'orario dichiarato.

## Scenari demo

| Scenario | Come provarlo |
|---|---|
| Richiesta accettata al limite | Alessandro Rossi (PRESSE, 1/20 assenti) → invia Ferie → 10%, In attesa |
| Rifiuto automatico 10% | "Accedi come" Valentina Barbieri (QUALITA', 1/10 già in malattia) → invia → Rifiutato (Auto 10%) |
| Doppio check QR | Vista dipendente → Simula scansione tornello / totem → log aggiornato anche in Manager › Doppio Check |
| Giustificativa | Alessandro Rossi ha una Mancata Uscita → Invia giustificativa → Manager › Permessi & Giustificative |
| Straordinari | Manager › reparto LASER (o altri) › Straordinari → Approva → KPI HR aggiornati |
| Export paghe | Manager › HR & Paghe → CSV `buste_paga_kpi_hr.csv` / JSON `estrazione_dati_hr_paghe.json` |
