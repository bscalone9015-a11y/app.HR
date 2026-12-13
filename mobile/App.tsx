// WorkShift Pro — app Android / iOS.
// Guscio nativo che carica in una WebView l'app web e le offre le funzioni del telefono tramite un piccolo
// ponte di messaggi (vedi src/lib/native.ts lato web). Due modalità:
// - con EXPO_PUBLIC_SERVER_URL (mobile/.env, scritto da "npm run server:telefono") carica l'app dal server
//   WorkShift Pro, che legge e scrive sul database (Supabase);
// - senza, la demo impacchettata (assets/web/workshift.html) con i dati salvati sul telefono.
import { Asset } from 'expo-asset';
import * as Brightness from 'expo-brightness';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewNavigation, type WebViewProps } from 'react-native-webview';

// le tipizzazioni della libreria (classe generica con P = undefined) non combaciano con TypeScript 6: alias tipizzato
type WebViewHandle = Pick<RNWebView, 'goBack' | 'injectJavaScript' | 'reload'>;
const WebView = RNWebView as unknown as React.ComponentType<WebViewProps & { ref?: React.Ref<WebViewHandle> }>;

void SplashScreen.preventAutoHideAsync();

/** Server WorkShift Pro (es. http://192.168.1.17:3001); vuoto = demo senza server */
const SERVER_URL = (process.env.EXPO_PUBLIC_SERVER_URL ?? '').trim().replace(/\/+$/, '');
const SERVER_ORIGIN = /^https?:\/\/[^/?#]+/i.exec(SERVER_URL)?.[0] ?? '';
const fromServer = (url: string) => !!SERVER_ORIGIN && (url === SERVER_ORIGIN || url.startsWith(`${SERVER_ORIGIN}/`));
/** Pagine a cui è permesso il ponte con il telefono: la demo impacchettata o il proprio server */
const trusted = (url: string) => url.startsWith('file://') || fromServer(url);

const BIO_KEY = 'wsp_bio_credentials';
const BIO_META = 'wsp_bio_meta';
const STORE = { keychainService: 'wsp-bio' } as const;

interface BioMeta { username: string; displayName: string; enabledAt: string }

async function biometricInfo() {
  const [hardware, enrolled, types] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
    LocalAuthentication.supportedAuthenticationTypesAsync(),
  ]);
  const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
  const label = Platform.OS === 'ios' ? (face ? 'Face ID' : 'Touch ID') : face ? 'Riconoscimento del volto' : 'Impronta digitale';
  return { available: hardware && enrolled, label };
}

async function readMeta(): Promise<BioMeta | null> {
  const raw = await SecureStore.getItemAsync(BIO_META, STORE).catch(() => null);
  return raw ? (JSON.parse(raw) as BioMeta) : null;
}

type Handler = (payload: any) => Promise<unknown>;

let savedBrightness: number | null = null;

const handlers: Record<string, Handler> = {
  'bio.status': async () => {
    const info = await biometricInfo();
    const meta = await readMeta();
    return { ...info, enrolled: !!meta, username: meta?.username, enabledAt: meta?.enabledAt };
  },
  'bio.enable': async ({ username, password, displayName }) => {
    const info = await biometricInfo();
    if (!info.available) throw new Error(`${info.label} non configurato su questo telefono`);
    const check = await LocalAuthentication.authenticateAsync({ promptMessage: `Attiva ${info.label} per WorkShift Pro`, disableDeviceFallback: true, cancelLabel: 'Annulla' });
    if (!check.success) throw new Error('Verifica annullata');
    await SecureStore.setItemAsync(BIO_KEY, JSON.stringify({ username, password }), {
      ...STORE,
      requireAuthentication: true,
      authenticationPrompt: `Conferma con ${info.label}`,
    });
    const meta: BioMeta = { username, displayName, enabledAt: new Date().toISOString() };
    await SecureStore.setItemAsync(BIO_META, JSON.stringify(meta), STORE);
    return true;
  },
  'bio.unlock': async () => {
    const info = await biometricInfo();
    // getItemAsync con requireAuthentication mostra da sé Face ID / impronta
    const raw = await SecureStore.getItemAsync(BIO_KEY, { ...STORE, requireAuthentication: true, authenticationPrompt: `Accedi con ${info.label}` });
    if (!raw) throw new Error('Accesso biometrico non attivo');
    return JSON.parse(raw);
  },
  'bio.disable': async () => {
    await SecureStore.deleteItemAsync(BIO_KEY, STORE).catch(() => null);
    await SecureStore.deleteItemAsync(BIO_META, STORE).catch(() => null);
    return true;
  },
  haptic: async ({ kind }) => {
    if (kind === 'light') return Haptics.selectionAsync();
    const map = { success: Haptics.NotificationFeedbackType.Success, warning: Haptics.NotificationFeedbackType.Warning, error: Haptics.NotificationFeedbackType.Error } as const;
    return Haptics.notificationAsync(map[kind as keyof typeof map] ?? Haptics.NotificationFeedbackType.Success);
  },
  'badge.brightness': async ({ on }) => {
    if (on) {
      if (savedBrightness === null) savedBrightness = await Brightness.getBrightnessAsync();
      await Brightness.setBrightnessAsync(1);
    } else if (savedBrightness !== null) {
      // Android: restituisce il controllo al sistema (luminosità automatica e regolazioni dell'utente);
      // iOS non ha una luminosità "di finestra": si rimette il valore di prima
      if (Platform.OS === 'android') await Brightness.restoreSystemBrightnessAsync();
      else await Brightness.setBrightnessAsync(savedBrightness);
      savedBrightness = null;
    }
    return true;
  },
};

export default function App() {
  const web = useRef<WebViewHandle>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [native, setNative] = useState<string | null>(null);
  const canGoBack = useRef(false);
  const pageUrl = useRef('');

  useEffect(() => {
    (async () => {
      try {
        const bio = await handlers['bio.status']({});
        const info = { platform: Platform.OS, appVersion: Constants.expoConfig?.version ?? '', biometric: bio };
        setNative(`window.__WSP_NATIVE__ = ${JSON.stringify(info)}; true;`);
        if (SERVER_URL) {
          setUri(`${SERVER_URL}/`);
        } else {
          const [asset] = await Asset.loadAsync(require('./assets/web/workshift.html'));
          setUri(asset.localUri ?? asset.uri);
        }
      } catch (err) {
        setFailure(err instanceof Error ? err.message : String(err));
        void SplashScreen.hideAsync();
      }
    })();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current) { web.current?.goBack(); return true; }
      return false;
    });
    return () => sub.remove();
  }, []);

  const onMessage = useCallback(async (e: WebViewMessageEvent) => {
    // solo la demo impacchettata (file://) o il proprio server possono usare il ponte. Su Android l'url del messaggio arriva vuoto
    // o "null" per le pagine file://: in quel caso vale l'url della pagina visto negli eventi di navigazione
    const from = /^[a-z][a-z0-9+.-]*:/i.test(e.nativeEvent.url ?? '') ? e.nativeEvent.url : pageUrl.current;
    if (!trusted(from)) return;
    let msg: { id?: string; type?: string; payload?: unknown };
    try { msg = JSON.parse(e.nativeEvent.data); } catch { return; }
    const handler = msg.type ? handlers[msg.type] : undefined;
    let reply: { id?: string; ok: boolean; result?: unknown; error?: string };
    try {
      if (!handler) throw new Error(`Funzione non disponibile: ${msg.type}`);
      reply = { id: msg.id, ok: true, result: await handler(msg.payload ?? {}) };
    } catch (err) {
      reply = { id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (msg.id) web.current?.injectJavaScript(`window.__wspNativeReply && window.__wspNativeReply(${JSON.stringify(reply)}); true;`);
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {failure ? (
          <View style={styles.center}><Text style={styles.error}>Impossibile avviare l'app: {failure}</Text></View>
        ) : uri && native ? (
          <WebView
            ref={web}
            source={{ uri }}
            originWhitelist={['file://*', 'about:*', 'blob:*', 'data:*', ...(SERVER_ORIGIN ? [SERVER_ORIGIN] : [])]}
            allowFileAccess
            allowFileAccessFromFileURLs
            allowingReadAccessToURL={uri.replace(/[^/]+$/, '')}
            domStorageEnabled
            javaScriptEnabled
            injectedJavaScriptBeforeContentLoaded={native}
            onMessage={onMessage}
            onNavigationStateChange={(s: WebViewNavigation) => { canGoBack.current = s.canGoBack; pageUrl.current = s.url; }}
            onShouldStartLoadWithRequest={(req: WebViewNavigation) => {
              if (/^(file|about|blob|data):/.test(req.url) || fromServer(req.url)) return true;
              void Linking.openURL(req.url); // tel:, mailto:, link esterni → app di sistema
              return false;
            }}
            onLoadEnd={() => void SplashScreen.hideAsync()}
            renderError={(_domain, _code, description) => (
              <View style={styles.center}>
                <Text style={styles.title}>Server non raggiungibile</Text>
                <Text style={styles.hint}>{SERVER_URL}{'\n'}{description}</Text>
                <Text style={styles.hint}>Sul PC avvia "npm run server:telefono" e usa lo stesso Wi-Fi del telefono.</Text>
                <Pressable style={styles.button} onPress={() => web.current?.reload()}>
                  <Text style={styles.buttonText}>Riprova</Text>
                </Pressable>
              </View>
            )}
            setSupportMultipleWindows={false}
            overScrollMode="never"
            bounces={false}
            pullToRefreshEnabled={false}
            // iOS (nuova architettura): senza un valore esplicito la decelerazione resta a 0 e lo
            // scorrimento si ferma appena si alza il dito; "normal" è l'inerzia di Safari
            decelerationRate="normal"
            textZoom={100}
            style={styles.root}
          />
        ) : (
          <View style={styles.center}><ActivityIndicator size="large" color="#0f766e" /></View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  error: { color: '#b91c1c', textAlign: 'center' },
  title: { fontSize: 18, fontWeight: '600', color: '#0f172a', marginBottom: 8 },
  hint: { color: '#475569', textAlign: 'center', marginBottom: 12 },
  button: { backgroundColor: '#0f766e', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10 },
  buttonText: { color: '#fff', fontWeight: '600' },
});
