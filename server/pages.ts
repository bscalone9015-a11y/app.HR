/**
 * Pagine web pubbliche chieste da App Store e Play Store: informativa privacy (/privacy) e
 * istruzioni per eliminare l'account (/elimina-account). Stesso testo della finestra nell'app.
 */
import { deleteAccountSteps, privacySections, PRIVACY_UPDATED, type Company } from '../src/domain/privacy';

/** Titolare del trattamento: COMPANY_NAME e COMPANY_EMAIL (es. su Render, tra le variabili d'ambiente) */
export function companyFromEnv(env: NodeJS.ProcessEnv = process.env): Company | undefined {
  const name = env.COMPANY_NAME?.trim();
  const email = env.COMPANY_EMAIL?.trim();
  return name && email ? { name, email } : undefined;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} · WorkShift Pro</title>
<link rel="icon" href="/favicon.png" />
<style>
  body { margin: 0; font: 16px/1.6 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; background: #f8fafc; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px 64px; }
  header { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; }
  header img { width: 44px; height: 44px; border-radius: 10px; }
  h1 { font-size: 1.6rem; margin: 0; line-height: 1.2; }
  h2 { font-size: 1.1rem; margin: 28px 0 6px; }
  p, li { color: #334155; }
  small { color: #64748b; }
  a { color: #1d66bb; }
</style>
</head>
<body><main>
<header><img src="/apple-touch-icon.png" alt="" /><div><h1>${esc(title)}</h1><small>WorkShift Pro · aggiornata il ${PRIVACY_UPDATED}</small></div></header>
${body}
</main></body>
</html>`;
}

export function privacyPage(company?: Company): string {
  const body = privacySections(company)
    .map((s) => `<h2>${esc(s.title)}</h2>\n${s.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}`)
    .join('\n');
  return page('Informativa privacy', `${body}\n<p><a href="/elimina-account">Come eliminare il tuo account</a></p>`);
}

export function deleteAccountPage(company?: Company): string {
  const steps = deleteAccountSteps(company).map((p) => `<li>${esc(p)}</li>`).join('\n');
  return page('Eliminare l’account', `<p>Puoi eliminare il tuo account WorkShift Pro in qualsiasi momento.</p>\n<ol>\n${steps}\n</ol>\n<p><a href="/privacy">Informativa privacy completa</a></p>`);
}
