// Build EAS scaricabili (preview e production): l'app deve collegarsi al server ufficiale, che salva
// ogni account su Supabase. Senza EXPO_PUBLIC_SERVER_URL l'app aprirebbe la demo impacchettata e gli
// account resterebbero solo sul telefono: la build si ferma qui. Indirizzo https obbligatorio (fuori
// dalla rete di casa il telefono non raggiunge http://192.168.x.x e iOS blocca http).
// Le build "development" (prove con Expo) non sono controllate.
const profile = process.env.EAS_BUILD_PROFILE ?? '';
const url = (process.env.EXPO_PUBLIC_SERVER_URL ?? '').trim();

if (profile === 'preview' || profile === 'production') {
  if (!/^https:\/\/[^/\s]+/.test(url)) {
    console.error(`✖ Build "${profile}": manca EXPO_PUBLIC_SERVER_URL con un indirizzo https del server ufficiale.`);
    console.error('  Senza, l\'app scaricata userebbe la demo e gli account non verrebbero registrati su Supabase.');
    console.error('  Impostalo nelle variabili EAS: eas env:create --name EXPO_PUBLIC_SERVER_URL --value https://... --environment production');
    process.exit(1);
  }
  console.log(`✔ Build "${profile}": l'app si collega a ${url} (account su Supabase)`);
}
