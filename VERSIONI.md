# Versioni di WorkShift Pro

Ogni aggiornamento dell'app ha **un branch** (`feature/<parola-chiave>`), **un commit per ogni risultato** (con parole
chiave) e alla fine **una versione** (`vX.Y.Z`): un punto fisso a cui si può sempre tornare. Ogni versione è salvata
in due modi: il tag `vX.Y.Z` e il branch `versione/vX.Y.Z`. Le versioni non si cancellano e non si spostano.

## Tornare a una versione precedente

**Da GitHub, senza installare niente**
- Scegli il branch `versione/vX.Y.Z` dal menu dei branch: puoi sfogliare il codice di quella versione o scaricarlo
  (*Code* → *Download ZIP*).
- Pagina *Releases*: per le versioni con il tag su GitHub ci sono le note e la demo in un file HTML da scaricare.
  I tag creati nelle sessioni cloud di Claude non arrivano su GitHub (lì non è consentito inviarli): dal tuo
  computer `npm run pubblica-tag` li ricrea dai branch `versione/…` e li pubblica; per creare la Release di una versione già pubblicata usa
  *Actions* → *Rilascio* → *Run workflow* indicando la versione.

**Dal computer** (nella cartella del progetto)

```bash
npm run versioni
```
Elenco delle versioni (▶ indica quella attuale).

```bash
npm run ripristina -- v1.12.0
```
Apre la v1.12.0 in un branch a parte (`ripristino/v1.12.0`) per provarla: il main non cambia. Per tornare all'ultima: `git switch main`.

```bash
npm run ripristina -- v1.12.0 --main
```
Riporta davvero l'app alla v1.12.0: il codice torna com'era, con un nuovo commit e una nuova versione
(la storia resta tutta, quindi anche questo si può annullare ripristinando la versione precedente).

> Nella demo nel browser i dati salvati restano quelli della versione più recente: se una versione vecchia non li
> legge bene, usa *Reset dati demo* dal menu utente.

## Come nasce una versione (sempre uguale, a ogni aggiornamento)

1. **Nuovo branch** per l'aggiornamento: `npm run aggiornamento -- turni-notte` → `feature/turni-notte` dal main.
2. **Un commit per ogni risultato**, nel formato `tipo(parola-chiave): descrizione`
   (tipi: `nuovo`, `migliora`, `correggi`, `test`, `docs`, `manutenzione`), es. `nuovo(turni-notte): turno di notte nel calendario`.
   Il formato è controllato in automatico a ogni commit.
3. **Rilascio**: `npm run rilascio -- "Turni di notte nel calendario" --chiavi turni,notte`
   - verifica tipi, test e demo;
   - calcola la versione successiva (`--tipo patch` per una correzione, `--tipo major` per un cambio grande);
   - aggiorna questo registro e la versione in `package.json`;
   - porta il main avanti, crea il tag e il branch `versione/vX.Y.Z` e invia tutto su GitHub;
   - quando il tag arriva su GitHub, si crea da sola la Release con le note e la demo da scaricare.
4. A ogni push GitHub esegue in automatico typecheck e test (*Actions* → *Verifica*).

## Elenco delle versioni

<!-- tabella:inizio -->
| Versione | Data | Titolo | Parole chiave | Branch |
|---|---|---|---|---|
| [v1.26.1](#v1261) | 2026-12-17 | Codice aziendale anche per gli impianti già configurati | `codice-aziendale` | `feature/codice-aziendale` |
| [v1.26.0](#v1260) | 2026-12-17 | Pronta per gli store: codice aziendale con approvazione HR, eliminazione account, privacy, server su Render | `pubblicazione-store` | `feature/pubblicazione-store` |
| [v1.25.0](#v1250) | 2026-12-16 | Icona dell'app per App Store, Play Store e versione web | `icona-app` | `feature/icona-app` |
| [v1.24.1](#v1241) | 2026-12-16 | Ogni account registrato va su Supabase | `account-supabase` | `feature/account-supabase` |
| [v1.24.0](#v1240) | 2026-12-16 | Versione ufficiale vergine con account IT, codifica di macchine con totem e tornelli, demo separata | `versione-ufficiale` | `feature/versione-ufficiale` |
| [v1.23.0](#v1230) | 2026-12-16 | Manager in sola lettura, pagine dei reparti in Gestione reparto, riquadri per ritardi e straordinari | `manager-reparti` | `feature/manager-reparti` |
| [v1.22.0](#v1220) | 2026-12-14 | Home con il profilo, La mia area e Gestione reparto nella barra, richieste in riquadri, titoli in evidenza | `home-profilo` | `feature/home-profilo` |
| [v1.21.0](#v1210) | 2026-12-14 | Mansioni con gerarchia dei permessi, barra in basso con QR lavoratore e luminosità costante | `gerarchia-mansioni` | `feature/gerarchia-mansioni` |
| [v1.20.0](#v1200) | 2026-12-14 | Registrazione dei nuovi lavoratori, mansioni e ruoli affidati dall'HR | `registrazione-lavoratori` | `feature/registrazione-lavoratori` |
| [v1.19.3](#v1193) | 2026-12-14 | Supabase directory corretta per l'integrazione GitHub | `cartella-supabase` | `feature/cartella-supabase` |
| [v1.19.2](#v1192) | 2026-12-14 | Verifica dell'integrazione GitHub di Supabase | `verifica-github` | `feature/verifica-github` |
| [v1.19.1](#v1191) | 2026-12-13 | Guida alla cartella supabase e integrazione GitHub | `github-supabase` | `feature/github-supabase` |
| [v1.19.0](#v1190) | 2026-12-13 | Registro giornaliero e timbrature registrate ogni giorno su Supabase, tabelle in SQL | `registro-giornaliero` `app-supabase` | `feature/registro-giornaliero` |
| [v1.18.0](#v1180) | 2026-12-13 | App su iPhone collegata al database Supabase | `app-supabase` | `feature/app-supabase` |
| [v1.17.0](#v1170) | 2026-12-13 | Database Supabase (PostgreSQL) per il server | `supabase` | `feature/supabase` |
| [v1.16.0](#v1160) | 2026-12-12 | Correzioni app: scorrimento fluido, pulsante Indietro, permessi a ore, ricerca nelle timbrature | `correzioni-app` | `feature/correzioni-app` |
| [v1.15.3](#v1153) | 2026-12-12 | Aggiornati expo ed expo-dev-client | `aggiorna-expo` | `feature/aggiorna-expo` |
| [v1.15.2](#v1152) | 2026-12-12 | Testi della biometria corretti nell'app mobile | `testi-biometria` | `feature/testi-biometria` |
| [v1.15.1](#v1151) | 2026-12-12 | App mobile corretta: pagina a grandezza naturale, ponte Android e numero di versione | `numero-versione` `viewport-mobile` `app-mobile` | `feature/numero-versione` |
| [v1.14.2](#v1142) | 2026-12-12 | App mobile: pagina a grandezza naturale e ponte nativo Android | `viewport-mobile` `app-mobile` | `feature/viewport-mobile` |
| [v1.15.0](#v1150) | 2026-12-10 | App Android e iOS | `app-mobile` | `feature/app-mobile` |
| [v1.14.1](#v1141) | 2026-12-08 | Pubblicazione dei tag dal computer | `tag` `pubblica-tag` | `feature/pubblica-tag` |
| [v1.14.0](#v1140) | 2026-12-08 | Versioni automatiche e ritorno alle versioni precedenti | `versioni` `ripristino` `branch` `commit` `versioni-automatiche` | `feature/versioni-automatiche` |
| [v1.13.0](#v1130) | 2026-12-07 | Tempo reale turno per turno | `tempo-reale` `turni` `verifiche-live` `attesa-giustificativa` `simulatore` | `feature/tempo-reale` |
| [v1.12.0](#v1120) | 2026-12-07 | Squadra del capoturno e pagina Macchine | `capoturno` `squadra` `macchine` `soglia-assenti` | `feature/home-pulsanti` |
| [v1.11.0](#v1110) | 2026-12-07 | Capi indiretti produttivi e home a pulsanti | `indiretti` `badge-tornello` `home-pulsanti` `pagine` | `feature/capi-indiretti` |
| [v1.10.0](#v1100) | 2026-12-04 | Account completi, gestione HR e Face ID | `account` `gestione-hr` `face-id` `impronta` `biometria` | `feature/account-biometria` |
| [v1.9.0](#v190) | 2026-12-04 | Capoturno e calendario per turni | `capoturno` `reparto` `calendario-turni` | `feature/capoturno` |
| [v1.8.0](#v180) | 2026-12-03 | Postazioni dal QR del totem e macchine live | `postazioni` `totem` `macchine-live` `mansioni` | `feature/postazioni-live` |
| [v1.7.0](#v170) | 2026-12-03 | Domande guidate e scheda lavoratore | `domande-guidate` `questionario` `scheda-lavoratore` | `feature/domande-guidate` |
| [v1.6.0](#v160) | 2026-12-03 | Calendario assenze e questionario iniziale | `calendario-assenze` `onboarding` `contatti` | `feature/onboarding` |
| [v1.5.0](#v150) | 2026-12-03 | Preavviso 48 ore e notifiche | `preavviso` `reparti-piccoli` `notifiche` | `feature/notifiche` |
| [v1.4.0](#v140) | 2026-12-03 | Calendario ferie e soglia 10% | `calendario-ferie` `soglia-10` `preavviso` | `feature/calendario-ferie` |
| [v1.3.0](#v130) | 2026-12-03 | Demo nel browser in un unico file | `demo-browser` `sqlite` `file-unico` | `feature/login-ruoli` |
| [v1.2.0](#v120) | 2026-12-03 | Login con ruoli | `login` `ruoli` `dipendente` `caporeparto` `hr` | `feature/ruoli-accesso` |
| [v1.1.0](#v110) | 2026-12-03 | Backend e database | `backend` `express` `sqlite` `tempo-reale` | `feature/backend-database` |
| [v1.0.0](#v100) | 2026-12-03 | Prima versione di WorkShift Pro | `app-base` `presenze-qr` `assenteismo` | `feature/app-base` |
<!-- tabella:fine -->

## Dettagli

<!-- dettagli -->

### v1.26.1

**Codice aziendale anche per gli impianti già configurati** · 2026-12-17

- Parole chiave: `codice-aziendale`
- Branch: `feature/codice-aziendale`
- Modifiche:
  - correggi(codice-aziendale): un impianto configurato prima della v1.26.0 riceve il codice aziendale all'avvio del server
- Tornare a questa versione: `npm run ripristina -- v1.26.1`

### v1.26.0

**Pronta per gli store: codice aziendale con approvazione HR, eliminazione account, privacy, server su Render** · 2026-12-17

- Parole chiave: `pubblicazione-store`
- Branch: `feature/pubblicazione-store`
- Modifiche:
  - nuovo(pubblicazione-store): registrazione con codice aziendale e approvazione HR, eliminazione del proprio account, informativa privacy nell'app e pagine /privacy e /elimina-account
  - nuovo(pubblicazione-store): server su Render (render.yaml), build EAS verso il server https, solo iPhone, avviso HR delle registrazioni in attesa e guida PUBBLICAZIONE.md
- Tornare a questa versione: `npm run ripristina -- v1.26.0`

### v1.25.0

**Icona dell'app per App Store, Play Store e versione web** · 2026-12-16

- Parole chiave: `icona-app`
- Branch: `feature/icona-app`
- Modifiche:
  - nuovo(icona-app): icona di WorkShift Pro (orologio con turno e spunta) per iOS, Android, avvio e versione web, generata da npm run icona
- Tornare a questa versione: `npm run ripristina -- v1.25.0`

### v1.24.1

**Ogni account registrato va su Supabase** · 2026-12-16

- Parole chiave: `account-supabase`
- Branch: `feature/account-supabase`
- Modifiche:
  - migliora(account-supabase): ogni account registrato va su Supabase: il server ufficiale non parte senza database e le build scaricabili devono avere il server
- Tornare a questa versione: `npm run ripristina -- v1.24.1`

### v1.24.0

**Versione ufficiale vergine con account IT, codifica di macchine con totem e tornelli, demo separata** · 2026-12-16

- Parole chiave: `versione-ufficiale`
- Branch: `feature/versione-ufficiale`
- Modifiche:
  - nuovo(versione-ufficiale): versione ufficiale vergine con account IT, codifica di macchine con totem e tornelli, demo separata
- Tornare a questa versione: `npm run ripristina -- v1.24.0`

### v1.23.0

**Manager in sola lettura, pagine dei reparti in Gestione reparto, riquadri per ritardi e straordinari** · 2026-12-16

- Parole chiave: `manager-reparti`
- Branch: `feature/manager-reparti`
- Modifiche:
  - nuovo(manager-reparti): ruolo Manager in sola lettura con decisioni solo sugli impiegati d'ufficio e account dei cinque manager
  - migliora(manager-reparti): riquadri per ritardi e straordinari, Gestione reparto con le pagine dei reparti, sola visione per i manager
- Tornare a questa versione: `npm run ripristina -- v1.23.0`

### v1.22.0

**Home con il profilo, La mia area e Gestione reparto nella barra, richieste in riquadri, titoli in evidenza** · 2026-12-14

- Parole chiave: `home-profilo`
- Branch: `feature/home-profilo`
- Modifiche:
  - migliora(home-profilo): home con il profilo, barra con La mia area e Gestione reparto, richieste in riquadri per lavoratore, titoli centrati
- Tornare a questa versione: `npm run ripristina -- v1.22.0`

### v1.21.0

**Mansioni con gerarchia dei permessi, barra in basso con QR lavoratore e luminosità costante** · 2026-12-14

- Parole chiave: `gerarchia-mansioni`
- Branch: `feature/gerarchia-mansioni`
- Modifiche:
  - nuovo(gerarchia-mansioni): catalogo delle mansioni con gerarchia dei permessi, barra in basso con QR lavoratore e luminosità costante
- Tornare a questa versione: `npm run ripristina -- v1.21.0`

### v1.20.0

**Registrazione dei nuovi lavoratori, mansioni e ruoli affidati dall'HR** · 2026-12-14

- Parole chiave: `registrazione-lavoratori`
- Branch: `feature/registrazione-lavoratori`
- Modifiche:
  - nuovo(registrazione-lavoratori): registrazione dei nuovi lavoratori con account univoci e mansioni e ruoli affidati solo dall'HR
- Tornare a questa versione: `npm run ripristina -- v1.20.0`

### v1.19.3

**Supabase directory corretta per l'integrazione GitHub** · 2026-12-14

- Parole chiave: `cartella-supabase`
- Branch: `feature/cartella-supabase`
- Modifiche:
  - correggi(cartella-supabase): nell'integrazione GitHub la Supabase directory è la radice del repository (.)
- Tornare a questa versione: `npm run ripristina -- v1.19.3`

### v1.19.2

**Verifica dell'integrazione GitHub di Supabase** · 2026-12-14

- Parole chiave: `verifica-github`
- Branch: `feature/verifica-github`
- Modifiche:
  - docs(verifica-github): come controllare che Supabase abbia applicato le migrazioni da GitHub
- Tornare a questa versione: `npm run ripristina -- v1.19.2`

### v1.19.1

**Guida alla cartella supabase e integrazione GitHub** · 2026-12-13

- Parole chiave: `github-supabase`
- Branch: `feature/github-supabase`
- Modifiche:
  - docs(github-supabase): guida alla cartella supabase e all'integrazione GitHub di Supabase
- Tornare a questa versione: `npm run ripristina -- v1.19.1`

### v1.19.0

**Registro giornaliero e timbrature registrate ogni giorno su Supabase, tabelle in SQL** · 2026-12-13

- Parole chiave: `registro-giornaliero`, `app-supabase`
- Branch: `feature/registro-giornaliero`
- Modifiche:
  - nuovo(app-supabase): registro giornaliero per dipendente e giorno, timbrature registrate dal database ogni 10 minuti (pg_cron) e schema in file SQL per Supabase/GitHub
- Tornare a questa versione: `npm run ripristina -- v1.19.0`

### v1.18.0

**App su iPhone collegata al database Supabase** · 2026-12-13

- Parole chiave: `app-supabase`
- Branch: `feature/app-supabase`
- Modifiche:
  - nuovo(app-supabase): l'app mobile si collega al server WorkShift Pro su Supabase con EXPO_PUBLIC_SERVER_URL e npm run server:telefono
- Tornare a questa versione: `npm run ripristina -- v1.18.0`

### v1.17.0

**Database Supabase (PostgreSQL) per il server** · 2026-12-13

- Parole chiave: `supabase`
- Branch: `feature/supabase`
- Modifiche:
  - nuovo(supabase): database PostgreSQL su Supabase accanto a SQLite, strato dati asincrono
  - correggi(supabase): DATABASE_URL accetta password con simboli come ? ! @ # senza codificarle a mano
- Tornare a questa versione: `npm run ripristina -- v1.17.0`

### v1.16.0

**Correzioni app: scorrimento fluido, pulsante Indietro, permessi a ore, ricerca nelle timbrature** · 2026-12-12

- Parole chiave: `correzioni-app`
- Branch: `feature/correzioni-app`
- Modifiche:
  - correggi(correzioni-app): scorrimento fluido su iPhone (inerzia della WebView) e niente sfocatura dietro intestazione e finestre
  - migliora(correzioni-app): pulsante "Indietro" blu con scritta bianca al posto di "Home" nelle pagine
  - nuovo(correzioni-app): permessi a ore (uscita anticipata o entrata posticipata) con orario calcolato dal turno
  - migliora(correzioni-app): timbrature HR, elenco con i soli nomi e ricerca scrivendo il nome
  - manutenzione(correzioni-app): il rilascio aggiorna anche la versione dell'app mobile (app.json e package.json)
- Tornare a questa versione: `npm run ripristina -- v1.16.0`

### v1.15.3

**Aggiornati expo ed expo-dev-client** · 2026-12-12

- Parole chiave: `aggiorna-expo`
- Branch: `feature/aggiorna-expo`
- Modifiche:
  - manutenzione(aggiorna-expo): expo 58.1.3 ed expo-dev-client 58.0.23
- Tornare a questa versione: `npm run ripristina -- v1.15.3`

### v1.15.2

**Testi della biometria corretti nell'app mobile** · 2026-12-12

- Parole chiave: `testi-biometria`
- Branch: `feature/testi-biometria`
- Modifiche:
  - correggi(testi-biometria): nell'app il menu e la finestra usano il nome reale dello sblocco e il login legge l'attivazione dal telefono
- Tornare a questa versione: `npm run ripristina -- v1.15.2`

### v1.15.1

**App mobile corretta: pagina a grandezza naturale, ponte Android e numero di versione** · 2026-12-12

- Parole chiave: `numero-versione`, `viewport-mobile`, `app-mobile`
- Branch: `feature/numero-versione`
- Modifiche:
  - manutenzione(app-mobile): collega il progetto EAS e allinea il nome nel lockfile
  - correggi(viewport-mobile): demo a grandezza naturale sul telefono (meta viewport e charset)
  - correggi(viewport-mobile): ponte nativo Android (impronta, luminosità badge, vibrazione)
  - correggi(numero-versione): il rilascio parte dalla versione più alta, anche senza tag
  - docs(numero-versione): nota sulla v1.14.2 numerata dopo la v1.15.0
- Tornare a questa versione: `npm run ripristina -- v1.15.1`

### v1.14.2

**App mobile: pagina a grandezza naturale e ponte nativo Android** · 2026-12-12

> Numero sbagliato: è uscita **dopo** la v1.15.0 (che non aveva il tag, solo il branch `versione/v1.15.0`) e contiene
> già tutto della v1.15.0 più queste correzioni. Il tag non si sposta: la stessa versione con il numero giusto è la v1.15.1.

- Parole chiave: `viewport-mobile`, `app-mobile`
- Branch: `feature/viewport-mobile`
- Modifiche:
  - nuovo(app-mobile): ponte web verso l'app nativa (Face ID, vibrazione, luminosità badge)
  - nuovo(app-mobile): app Android e iOS con Expo e librerie native
  - docs(app-mobile): istruzioni Android Studio, iOS ed EAS
  - manutenzione(app-mobile): collega il progetto EAS e allinea il nome nel lockfile
  - correggi(viewport-mobile): demo a grandezza naturale sul telefono (meta viewport e charset)
  - correggi(viewport-mobile): ponte nativo Android (impronta, luminosità badge, vibrazione)
- Tornare a questa versione: `npm run ripristina -- v1.14.2`

### v1.15.0

**App Android e iOS** · 2026-12-10

- Parole chiave: `app-mobile`
- Branch: `feature/app-mobile`
- Modifiche:
  - nuovo(app-mobile): ponte web verso l'app nativa (Face ID, vibrazione, luminosità badge)
  - nuovo(app-mobile): app Android e iOS con Expo e librerie native
  - docs(app-mobile): istruzioni Android Studio, iOS ed EAS
- Tornare a questa versione: `npm run ripristina -- v1.15.0`

### v1.14.1

**Pubblicazione dei tag dal computer** · 2026-12-08

- Parole chiave: `tag`, `pubblica-tag`
- Branch: `feature/pubblica-tag`
- Modifiche:
  - nuovo(pubblica-tag): comando per pubblicare i tag di tutte le versioni dal computer
- Tornare a questa versione: `npm run ripristina -- v1.14.1`

### v1.14.0

**Versioni automatiche e ritorno alle versioni precedenti** · 2026-12-08

- Parole chiave: `versioni`, `ripristino`, `branch`, `commit`, `versioni-automatiche`
- Branch: `feature/versioni-automatiche`
- Modifiche:
  - nuovo(versioni-automatiche): branch, commit con parole chiave, versioni e ripristino
  - correggi(versioni-automatiche): segna la versione attuale nell'elenco
  - correggi(versioni-automatiche): niente messaggi tecnici e registro senza righe vuote doppie
  - migliora(versioni-automatiche): branch versione/vX.Y.Z per ogni versione, tag inviato quando consentito
  - correggi(versioni-automatiche): confronto con l'ultima versione anche senza tag
  - docs(versioni-automatiche): branch versione/ e come tornare indietro da GitHub
- Tornare a questa versione: `npm run ripristina -- v1.14.0`

### v1.13.0

**Tempo reale turno per turno** · 2026-12-07

- Parole chiave: `tempo-reale`, `turni`, `verifiche-live`, `attesa-giustificativa`, `simulatore`
- Branch: `feature/tempo-reale`
- Modifiche:
  - Macchine: verifiche live solo con ritardi e timbrature non giustificate del turno in corso, azzerate a ogni cambio turno
  - Pagina Attesa giustificativa: non timbrato, assenze, ritardi, totem e ingresso/uscita mancanti, giorno per giorno e turno per turno
  - Ricalcolo ogni 30 secondi e simulatore turni nella demo
- Tornare a questa versione: `npm run ripristina -- v1.13.0`

### v1.12.0

**Squadra del capoturno e pagina Macchine** · 2026-12-07

- Parole chiave: `capoturno`, `squadra`, `macchine`, `soglia-assenti`
- Branch: `feature/home-pulsanti`
- Modifiche:
  - Capoturno senza analytics, straordinari e listone; pagina La mia squadra con i lavoratori del suo turno
  - Scheda reparto dei capi ridotta alla soglia di assenti con la barra
  - Pulsante Macchine con postazioni e verifiche live
- Tornare a questa versione: `npm run ripristina -- v1.12.0`

### v1.11.0

**Capi indiretti produttivi e home a pulsanti** · 2026-12-07

- Parole chiave: `indiretti`, `badge-tornello`, `home-pulsanti`, `pagine`
- Branch: `feature/capi-indiretti`
- Modifiche:
  - Caporeparto e capoturno con codice dipendente e badge QR solo tornello
  - Fuori dalla soglia del 10% e dal doppio check del totem; nessuno decide le proprie richieste
  - Home con badge QR in alto e un pulsante per ogni pagina
- Tornare a questa versione: `npm run ripristina -- v1.11.0`

### v1.10.0

**Account completi, gestione HR e Face ID** · 2026-12-04

- Parole chiave: `account`, `gestione-hr`, `face-id`, `impronta`, `biometria`
- Branch: `feature/account-biometria`
- Modifiche:
  - Account creati da HR già completi, senza ripetere il questionario
  - HR modifica ed elimina qualsiasi account (dimissionario fuori dal listone)
  - Accesso con Face ID / impronta (passkey) e badge QR subito dopo il login
- Tornare a questa versione: `npm run ripristina -- v1.10.0`

### v1.9.0

**Capoturno e calendario per turni** · 2026-12-04

- Parole chiave: `capoturno`, `reparto`, `calendario-turni`
- Branch: `feature/capoturno`
- Modifiche:
  - Ruolo capoturno
  - Domanda sul reparto nel questionario dei capi
  - Calendario assenze diviso per turni
- Tornare a questa versione: `npm run ripristina -- v1.9.0`

### v1.8.0

**Postazioni dal QR del totem e macchine live** · 2026-12-03

- Parole chiave: `postazioni`, `totem`, `macchine-live`, `mansioni`
- Branch: `feature/postazioni-live`
- Modifiche:
  - Mansione Operatore Pressa Taglio
  - Postazione assegnata dalla scansione al totem
  - Macchine live
- Tornare a questa versione: `npm run ripristina -- v1.8.0`

### v1.7.0

**Domande guidate e scheda lavoratore** · 2026-12-03

- Parole chiave: `domande-guidate`, `questionario`, `scheda-lavoratore`
- Branch: `feature/domande-guidate`
- Modifiche:
  - Questionario e nuovi accessi a domande guidate
  - Scheda lavoratore aperta dal listone
- Tornare a questa versione: `npm run ripristina -- v1.7.0`

### v1.6.0

**Calendario assenze e questionario iniziale** · 2026-12-03

- Parole chiave: `calendario-assenze`, `onboarding`, `contatti`
- Branch: `feature/onboarding`
- Modifiche:
  - Calendario assenze per il caporeparto
  - Questionario iniziale con contatti obbligatori
- Tornare a questa versione: `npm run ripristina -- v1.6.0`

### v1.5.0

**Preavviso 48 ore e notifiche** · 2026-12-03

- Parole chiave: `preavviso`, `reparti-piccoli`, `notifiche`
- Branch: `feature/notifiche`
- Modifiche:
  - Preavviso di 48 ore
  - Minimo 1 assente nei reparti piccoli
  - Notifiche al lavoratore
- Tornare a questa versione: `npm run ripristina -- v1.5.0`

### v1.4.0

**Calendario ferie e soglia 10%** · 2026-12-03

- Parole chiave: `calendario-ferie`, `soglia-10`, `preavviso`
- Branch: `feature/calendario-ferie`
- Modifiche:
  - Calendario ferie
  - Soglia del 10% sugli operatori
  - Preavviso di 2 giorni
- Tornare a questa versione: `npm run ripristina -- v1.4.0`

### v1.3.0

**Demo nel browser in un unico file** · 2026-12-03

- Parole chiave: `demo-browser`, `sqlite`, `file-unico`
- Branch: `feature/login-ruoli`
- Modifiche:
  - App, server e SQLite in un unico file HTML
- Tornare a questa versione: `npm run ripristina -- v1.3.0`

### v1.2.0

**Login con ruoli** · 2026-12-03

- Parole chiave: `login`, `ruoli`, `dipendente`, `caporeparto`, `hr`
- Branch: `feature/ruoli-accesso`
- Modifiche:
  - Login con ruoli: dipendente, caporeparto, HR
- Tornare a questa versione: `npm run ripristina -- v1.2.0`

### v1.1.0

**Backend e database** · 2026-12-03

- Parole chiave: `backend`, `express`, `sqlite`, `tempo-reale`
- Branch: `feature/backend-database`
- Modifiche:
  - Backend Express con database SQLite e aggiornamenti in tempo reale
- Tornare a questa versione: `npm run ripristina -- v1.1.0`

### v1.0.0

**Prima versione di WorkShift Pro** · 2026-12-03

- Parole chiave: `app-base`, `presenze-qr`, `assenteismo`
- Branch: `feature/app-base`
- Modifiche:
  - Gestione personale, presenze QR e regola assenteismo 10%
- Tornare a questa versione: `npm run ripristina -- v1.0.0`
