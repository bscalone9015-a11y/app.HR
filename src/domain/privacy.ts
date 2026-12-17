/**
 * Informativa privacy e istruzioni per eliminare l'account: un solo testo per l'app (finestra dal menu
 * e dalla registrazione) e per le pagine web /privacy e /elimina-account che App Store e Play Store
 * chiedono di indicare. Il titolare (l'azienda) viene da COMPANY_NAME e COMPANY_EMAIL sul server.
 */
export interface Company {
  name: string;
  email: string;
}

export interface PrivacySection {
  title: string;
  paragraphs: string[];
}

export const PRIVACY_UPDATED = '17 dicembre 2026';

const fallback: Company = { name: 'l’azienda che ti ha dato accesso a WorkShift Pro', email: 'l’ufficio HR' };

export function privacySections(company?: Company): PrivacySection[] {
  const c = company ?? fallback;
  const contact = company ? `${c.name} (${c.email})` : c.name;
  return [
    {
      title: 'Chi tratta i tuoi dati',
      paragraphs: [
        `Titolare del trattamento è ${contact}, cioè il tuo datore di lavoro. WorkShift Pro è lo strumento con cui l’azienda gestisce turni, presenze, ferie e permessi del personale.`,
      ],
    },
    {
      title: 'Quali dati raccogliamo',
      paragraphs: [
        'Dati dell’account: nome e cognome, numero di cellulare, email, password (salvata solo in forma cifrata) e ruolo in azienda.',
        'Dati di lavoro: matricola, reparto, mansione, ruoli di sicurezza, turni, timbrature di ingresso e uscita da tornelli e totem delle macchine, ferie, permessi, giustificative e straordinari.',
        'Accesso con Face ID o impronta: il riconoscimento avviene solo sul telefono. All’azienda non arriva nessun dato biometrico, solo una chiave che conferma l’accesso.',
        'Non raccogliamo la posizione, i contatti, le foto né dati per la pubblicità. Non usiamo sistemi di tracciamento e non vendiamo dati a nessuno.',
      ],
    },
    {
      title: 'Perché li usiamo',
      paragraphs: [
        'Per gestire il rapporto di lavoro: pianificare i turni, registrare le presenze, decidere ferie, permessi e straordinari, preparare i dati per le buste paga e rispettare gli obblighi di sicurezza sul lavoro.',
        'La base giuridica è l’esecuzione del contratto di lavoro e gli obblighi di legge del datore di lavoro (art. 6, par. 1, lett. b e c del GDPR).',
      ],
    },
    {
      title: 'Chi li vede',
      paragraphs: [
        'Ognuno vede i propri dati. Caporeparto e capoturno vedono il personale che coordinano, l’ufficio HR e la direzione tutto il personale. L’ufficio IT vede solo la configurazione di reparti, macchine e tornelli.',
        'I dati sono conservati su server in Europa (Supabase, Unione Europea) e il collegamento con l’app è sempre cifrato (https).',
      ],
    },
    {
      title: 'Per quanto tempo',
      paragraphs: [
        'L’account resta attivo finché lavori in azienda o finché non lo elimini. I dati del rapporto di lavoro (presenze, turni, buste paga) restano all’ufficio HR per il tempo previsto dalla legge, anche dopo l’eliminazione dell’account.',
      ],
    },
    {
      title: 'I tuoi diritti',
      paragraphs: [
        `Puoi chiedere di vedere, correggere o cancellare i tuoi dati, limitarne l’uso od opporti, scrivendo a ${c.email}. Puoi anche presentare reclamo al Garante per la protezione dei dati personali (garanteprivacy.it).`,
      ],
    },
    {
      title: 'Eliminare l’account',
      paragraphs: deleteAccountSteps(company),
    },
  ];
}

export function deleteAccountSteps(company?: Company): string[] {
  const c = company ?? fallback;
  return [
    'Dall’app: apri il menu con il tuo nome in alto a destra, scegli «Elimina account», scrivi la tua password e conferma. L’eliminazione è immediata.',
    `Se non riesci ad accedere: scrivi a ${c.email} dall’indirizzo email del tuo account chiedendo l’eliminazione; l’ufficio HR la completa entro 30 giorni.`,
    'Cosa viene cancellato: l’account, la password, le sessioni aperte e l’accesso con Face ID o impronta. Cosa resta: la scheda di lavoro (matricola, presenze, turni, buste paga) che l’azienda deve conservare per legge.',
  ];
}
