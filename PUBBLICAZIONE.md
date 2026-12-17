# Pubblicazione su App Store e Play Store

Guida passo passo per mettere WorkShift Pro sugli store. L'app sul telefono è un guscio nativo
(Face ID / impronta, password salvata nel portachiavi, vibrazione) che apre l'interfaccia dal server
ufficiale: **le modifiche alle schermate arrivano a tutti appena aggiorni il server**, senza nuova
revisione degli store. Serve una nuova versione sugli store solo se cambia la parte nativa (`mobile/`).

## 1. Cosa ti serve (a nome dell'azienda)

| Cosa | Costo | Dove | Note |
|---|---|---|---|
| Numero D-U-N-S | gratuito | dnb.com (o dal modulo Apple) | arriva in 5–14 giorni: chiedilo per primo |
| Apple Developer Program (Organization) | 99 $/anno | developer.apple.com/programs | serve il D-U-N-S e il sito web dell'azienda |
| Google Play Console (Organization) | 25 $ una tantum | play.google.com/console | con account aziendale si pubblica senza il test chiuso di 14 giorni |
| Render (piano Starter) | ~7 $/mese | render.com | server sempre acceso con https |
| Account Expo | gratuito | expo.dev | progetto già collegato (`extra.eas.projectId`) |

## 2. Server ufficiale su Render

1. Render → **New → Blueprint** → collega il repository GitHub: Render legge `render.yaml`.
2. Inserisci i valori richiesti (restano solo su Render, mai nel repository):
   - `DATABASE_URL`: Supabase → **Connect → Session pooler** (porta 5432), con la password del database;
   - `COMPANY_NAME` e `COMPANY_EMAIL`: ragione sociale e indirizzo per la privacy (es. `privacy@azienda.it`).
3. Al primo avvio il server applica le migrazioni su Supabase. Controlla:
   - `https://workshift-pro.onrender.com/api/health` → `{"ok":true,…}`
   - `https://workshift-pro.onrender.com/privacy` → informativa con il nome dell'azienda.
4. Apri l'indirizzo dal browser: se il database è vergine chiede di creare l'**account IT**.
   Poi l'IT crea il primo account **HR**, che trova in *Utenti* il **codice aziendale** da dare ai lavoratori.
5. Se Render assegna un nome diverso da `workshift-pro.onrender.com` (o colleghi un tuo dominio),
   aggiorna `EXPO_PUBLIC_SERVER_URL` in `mobile/eas.json` (profili `preview` e `production`).

A ogni rilascio (`npm run rilascio`) il main avanza e Render si aggiorna da solo.
Il server del PC (`npm run server:telefono`) resta per le prove con Expo Go.

## 3. Build delle app con EAS

Dalla cartella `mobile/` (una volta sola: `npm i -g eas-cli` e `eas login`):

```powershell
eas build --platform ios --profile production
eas build --platform android --profile production
```

- La build si ferma se manca l'indirizzo https del server (controllo `eas-build-pre-install`).
- iPhone: EAS chiede di accedere con l'Apple ID dell'account sviluppatore e crea da solo certificati e profili.
- Android: EAS crea e custodisce la chiave di firma (non perderla: serve per tutti gli aggiornamenti).
- Prova prima con `--profile preview` (installazione diretta sul telefono, senza store).

## 4. App Store (iPhone)

1. App Store Connect → **App → +** → nome *WorkShift Pro*, bundle ID `it.workshift.pro`, lingua italiano.
2. `eas submit --platform ios` carica la build su **TestFlight**: provala dall'iPhone.
3. Scheda dell'app:
   - categoria **Business**, età 4+, URL privacy `https://…/privacy`, URL supporto (sito aziendale);
   - **Privacy dell'app** (dati collegati all'utente, non usati per tracciamento): *Informazioni di contatto*
     (nome, email, telefono), *Identificativi* (ID utente), *Altri dati* (turni e presenze) → scopo *Funzionalità dell'app*;
   - solo iPhone (iPad disattivato), screenshot 6,9" e 6,5".
4. **Informazioni per la revisione** (obbligatorie, l'app richiede l'accesso): crea un account di prova approvato
   (vedi §6) e scrivi nelle note: *“App aziendale per il personale. Account lavoratore: … / …;
   account HR: … / …. Nuove registrazioni: codice aziendale …, approvate dall'HR.”*
5. Invia alla revisione. Dopo l'approvazione puoi chiedere la **distribuzione non in elenco**
   (Unlisted App Distribution): l'app non compare nelle ricerche e si scarica solo dal link che dai ai dipendenti.

## 5. Play Store (Android)

1. Play Console → **Crea app** → *WorkShift Pro*, app gratuita.
2. La **prima** build va caricata a mano: scarica l'`.aab` dalla pagina della build su expo.dev e caricalo in
   **Test → Test interno**. Dalle successive basta `eas submit --platform android` (serve una chiave di
   service account di Google Cloud: segui la guida di Expo *“Creating a Google Service Account”*).
3. **Contenuti dell'app**:
   - Norme sulla privacy: `https://…/privacy`;
   - **Accesso all'app**: “Tutte le funzionalità richiedono l'accesso” + le stesse credenziali di prova;
   - **Sicurezza dei dati**: raccolti nome, email, telefono, ID utente e *Altre attività dell'app* (presenze, turni);
     non condivisi; cifrati in transito; l'utente può chiedere l'eliminazione;
   - **Eliminazione dell'account**: URL `https://…/elimina-account`;
   - pubblico: adulti (18+), nessuna pubblicità.
4. Scheda dello store: descrizione, icona 512×512 (`mobile/assets/icon.png` ridotta), grafica 1024×500, screenshot.
5. Promuovi da *Test interno* a **Produzione** (o lascia la distribuzione privata tramite Google Workspace
   gestito, se l'azienda lo usa).

## 6. Account per i revisori

Sul server ufficiale, dall'app:
1. l'HR crea un lavoratore di prova da *Utenti → Nuovo accesso* (ruolo Dipendente, reparto qualsiasi),
   con una password solo per la revisione;
2. dai ai revisori anche un account HR di prova se vuoi che vedano la gestione;
3. dopo l'approvazione degli store puoi disattivarli da *Utenti* (si riattivano per le revisioni successive).

## 7. Aggiornare l'app nel tempo

- **Schermate, regole, testi** (cartelle `src/`, `server/`): `npm run rilascio` → Render si aggiorna, tutti
  vedono la novità alla prossima apertura dell'app. Nessuna revisione degli store.
- **Parte nativa** (`mobile/`: icona, permessi, Face ID, librerie Expo): nuova build EAS e invio agli store.
  Il numero di build sale da solo (`autoIncrement`); la versione visibile segue quella di `package.json`.
- Le recensioni degli utenti si leggono in App Store Connect → *Valutazioni e recensioni* e in Play Console →
  *Valutazioni e recensioni*: ogni miglioramento segue la solita procedura (`npm run aggiornamento`).
