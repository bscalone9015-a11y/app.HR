# WorkShift Pro — istruzioni di lavoro

App HR per personale industriale (React + TypeScript + Vite, server Express + PostgreSQL su Supabase o SQLite, demo in un unico HTML).
Il proprietario scrive in italiano: rispondi e scrivi i report in italiano.

## Versioni: procedura obbligatoria a ogni aggiornamento

Ogni richiesta di modifica dell'app è un aggiornamento e segue sempre questi passi (dettagli in `VERSIONI.md`):

1. **Branch**: parti dal main aggiornato con `npm run aggiornamento -- <parola-chiave>` (crea `feature/<parola-chiave>`).
   La parola chiave descrive l'aggiornamento in 1–3 parole in minuscolo con trattini (es. `turni-notte`).
2. **Commit per ogni risultato ottenuto e verificato** (non a fine lavoro tutto insieme), nel formato
   `tipo(parola-chiave): descrizione` con tipo tra `nuovo`, `migliora`, `correggi`, `test`, `docs`, `manutenzione`.
   L'hook `.githooks/commit-msg` rifiuta i messaggi in un altro formato. Invia il branch su GitHub dopo i commit.
3. **Rilascio** a lavoro finito e verificato: `npm run rilascio -- "<titolo>" --chiavi <a,b>`
   (`--tipo patch` per sole correzioni). Lo script esegue typecheck, test e build della demo, aggiorna
   `VERSIONI.md` e `package.json`, porta avanti il main, crea il tag `vX.Y.Z` e il branch `versione/vX.Y.Z` e invia tutto.
   Nei commit fatti da Claude imposta `VERSIONI_TRAILER` con le righe di attribuzione richieste dalla sessione.
   Nelle sessioni cloud il push dei tag non è consentito: usa `VERSIONI_NO_TAG_PUSH=1` (resta il branch `versione/…`;
   il proprietario pubblica i tag dal suo computer con `npm run pubblica-tag`).
4. **Report** all'utente con la versione creata e il comando per tornarci (`npm run ripristina -- vX.Y.Z`).

Se il proprietario chiede di non unire nel main, fermati dopo il punto 2 e chiedi prima del rilascio.

## Regole

- Mai `git push --force`, mai spostare o cancellare tag di versione, mai riscrivere la storia del main.
- Tornare indietro: `npm run ripristina -- vX.Y.Z` (prova in un branch) o `... --main` (nuovo commit + nuova versione).
- Prima di ogni commit: `npm run typecheck` e `npm test` devono passare; per le modifiche all'interfaccia prova la
  demo (`npm run build:demo`) anche da telefono.
- Le modifiche al database passano da una nuova migrazione in `MIGRATIONS` (SQLite) e in `PG_MIGRATIONS` (PostgreSQL/Supabase),
  entrambe in `server/db.ts`, mai cambiando quelle esistenti. Credenziali solo in `.env` (escluso da git).
