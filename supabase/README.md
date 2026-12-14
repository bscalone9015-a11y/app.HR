# Cartella `supabase`

Schema del database WorkShift Pro per Supabase, collegato al repository tramite l'integrazione GitHub
(Project Settings → Integrations → GitHub: *Supabase directory* `.` (la cartella che contiene `supabase`, cioè la radice del repository), branch di produzione `main`, *Deploy to production* attivo).
A ogni aggiornamento del `main` Supabase applica i file nuovi di `migrations/` e li registra in
`supabase_migrations.schema_migrations`.

| File | Contenuto |
| --- | --- |
| `migrations/20261213000001_workshift_v1.sql` | Tutte le tabelle (dipendenti, turni, timbrature, richieste, utenti…) con Row Level Security |
| `migrations/20261213000002_workshift_v2.sql` | Vista `registro_giornaliero` e funzioni `workshift.*` per le timbrature automatiche (pg_cron) |
| `config.toml` | Configurazione minima della CLI di Supabase |

- I file sono **generati** da `PG_MIGRATIONS` in `server/db.ts` con `npm run db:sql`: non si modificano a mano.
  Una modifica allo schema è sempre una nuova migrazione (in `MIGRATIONS` per SQLite e in `PG_MIGRATIONS`), poi `npm run db:sql`.
- Ogni file si può eseguire più volte, anche su un database già preparato dal server: crea solo ciò che manca e
  registra la versione in `schema_migrations`, la stessa tabella che legge il server all'avvio.
- Per applicarli a mano: Supabase → SQL Editor, incolla il contenuto del file e premi *Run*.
- `npm run db:verifica` mostra la versione dello schema e le righe di ogni tabella.

## Controllare che l'integrazione abbia applicato i file

- Su GitHub, nel commit del `main`, il controllo **Supabase Preview** deve risultare completato.
- Nel database, `select version, name from supabase_migrations.schema_migrations order by version;`
  (SQL Editor) deve elencare un file per ogni migrazione della cartella.
- Se la tabella non esiste, l'integrazione non sta pubblicando: controlla *Supabase directory* (`.`), *Deploy to production* e il branch di produzione; i log sono in Supabase → Branches → `main` → View logs.
