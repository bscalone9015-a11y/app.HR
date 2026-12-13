# WorkShift Pro — app Android e iOS

App nativa (React Native + Expo SDK 58) che contiene la demo di WorkShift Pro e le aggiunge le funzioni del telefono:

| Funzione | Libreria nativa |
| --- | --- |
| Accesso con **Face ID / Touch ID / impronta** (password nel portachiavi del telefono) | `expo-local-authentication`, `expo-secure-store` |
| Schermo alla massima luminosità mentre mostri il **badge QR** | `expo-brightness` |
| Vibrazione su conferme ed errori | `expo-haptics` |
| Tasto "indietro" Android, link `tel:` / `mailto:` | React Native |

La demo web viene costruita dalla cartella principale e impacchettata nell'app (`assets/web/workshift.html`,
generato da `npm run sync`): l'app funziona **senza server e senza Internet**, con i dati salvati sul telefono.

**Con il database (Supabase):** se `mobile/.env` contiene `EXPO_PUBLIC_SERVER_URL` (es. `http://192.168.1.17:3001`)
l'app carica l'interfaccia dal server WorkShift Pro, che legge e scrive sul database; Face ID, luminosità del badge
e vibrazioni restano attive. Dalla cartella principale `npm run server:telefono` avvia il server e scrive il file;
poi riavvia Expo con `npx expo start --go --clear`. Senza quella riga l'app torna alla demo impacchettata.
Se il server non risponde l'app mostra "Server non raggiungibile" con il pulsante Riprova.

## Android con Android Studio (Windows)

Una volta sola: in Android Studio apri **More Actions → Virtual Device Manager** e crea un emulatore (es. Pixel 8),
oppure collega un telefono Android con il *Debug USB* attivo.

```bash
cd %USERPROFILE%\app.HR
```

```bash
git pull
```

```bash
npm install
```

```bash
cd mobile
```

```bash
npm install
```

```bash
npm run android
```

`npm run android` costruisce la demo, genera il progetto Android (cartella `mobile/android`, da non modificare a mano)
e installa l'app sull'emulatore o sul telefono. La prima volta richiede alcuni minuti.
Per aprire il progetto in Android Studio: **File → Open → `app.HR\mobile\android`**.

## iPhone (iOS)

Da Windows le build iOS si fanno nel cloud con **EAS** (account Expo gratuito; per installare su iPhone serve
un account Apple Developer):

```bash
npm install -g eas-cli
```

```bash
eas login
```

```bash
eas build --profile preview --platform ios
```

Con un Mac: `npm run ios` (serve Xcode).

## Build per installare / pubblicare

| Comando | Risultato |
| --- | --- |
| `eas build --profile preview --platform android` | file **APK** da installare su qualsiasi Android |
| `eas build --profile preview --platform ios` | app iOS per i dispositivi registrati |
| `eas build --profile production --platform all` | build per Google Play e App Store |

Identificativo app: `it.workshift.pro` (Android e iOS).

## Come funziona

- `App.tsx` carica la demo in una WebView e risponde ai messaggi della pagina (`bio.status`, `bio.enable`, `bio.unlock`,
  `bio.disable`, `haptic`, `badge.brightness`). Solo la demo impacchettata (`file://`) può usare il ponte.
- Lato web il ponte è in `src/lib/native.ts`: nel browser non fa nulla e restano le passkey WebAuthn.
- Le credenziali per Face ID stanno solo nel portachiavi del telefono (Keychain / Android Keystore) e si leggono solo dopo
  la verifica biometrica; cambiando password l'accesso biometrico si disattiva e va riattivato.
