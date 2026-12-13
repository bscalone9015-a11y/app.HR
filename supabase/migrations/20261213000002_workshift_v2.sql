-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.
-- Versione 2

CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE VIEW registro_giornaliero WITH (security_invoker = true) AS
WITH oggi AS (SELECT (now() AT TIME ZONE 'Europe/Rome')::date AS d),
giorni AS (
  SELECT g::date AS giorno, oggi.d AS oggi
  FROM oggi, generate_series(oggi.d - 7, oggi.d + 60, interval '1 day') AS g
),
righe AS (
  SELECT e.id AS employee_id, e.code AS matricola, e.name AS nome, e.department AS reparto,
         to_char(g.giorno, 'YYYY-MM-DD') AS data, g.giorno, g.oggi,
         (ARRAY['Lun','Mar','Mer','Gio','Ven','Sab','Dom'])[extract(isodow FROM g.giorno)::int] AS giorno_settimana
  FROM employees e CROSS JOIN giorni g
)
SELECT r.employee_id, r.matricola, r.nome, r.reparto, r.data, r.giorno_settimana AS giorno,
       s.code AS turno,
       CASE s.code WHEN 'M' THEN '06:00-14:00' WHEN 'P' THEN '14:00-22:00' WHEN 'N' THEN '22:00-06:00' WHEN 'G' THEN '08:00-17:00' END AS orario,
       rq.descrizione AS richiesta,
       a.turnstile_in AS ingresso_tornello, a.totem_in AS ingresso_totem, a.turnstile_out AS uscita_tornello,
       CASE
         WHEN rq.status = 'Approvato' AND rq.partial_mode IS NULL THEN 'Assente: ' || rq.type
         WHEN s.code = 'F' THEN 'Ferie / Assenza'
         WHEN s.code IS NULL OR s.code = 'R' THEN 'Riposo'
         WHEN a.turnstile_in IS NOT NULL AND a.turnstile_out IS NOT NULL THEN 'Presente'
         WHEN a.turnstile_in IS NOT NULL THEN CASE WHEN r.giorno >= r.oggi - 1 THEN 'In servizio' ELSE 'Uscita mancante' END
         WHEN r.giorno > r.oggi THEN 'Programmato'
         WHEN r.giorno = r.oggi THEN 'Da timbrare'
         ELSE 'Assente'
       END AS stato
FROM righe r
LEFT JOIN shifts s ON s.employee_id = r.employee_id AND s.day = r.giorno_settimana
LEFT JOIN attendance a ON a.employee_id = r.employee_id AND a.date = r.data
LEFT JOIN LATERAL (
  SELECT lr.type, lr.status, lr.partial_mode,
         lr.type || ' (' || lr.status || CASE WHEN lr.partial_mode IS NOT NULL THEN ', ' || lr.partial_hours::int || 'h' ELSE '' END || ')' AS descrizione
  FROM leave_requests lr
  WHERE lr.employee_id = r.employee_id AND lr.status IN ('Approvato','In attesa') AND lr.start_date <= r.data AND lr.end_date >= r.data
  ORDER BY CASE WHEN lr.status = 'Approvato' THEN 0 ELSE 1 END, lr.seq
  LIMIT 1
) rq ON true;

CREATE SCHEMA IF NOT EXISTS workshift;
REVOKE ALL ON SCHEMA workshift FROM PUBLIC;

-- numero pseudo-casuale stabile in [0, 1) per una chiave (stesso ruolo di unit() in server/simulator.ts)
CREATE OR REPLACE FUNCTION workshift.unit(k TEXT, salt INTEGER DEFAULT 0) RETURNS DOUBLE PRECISION
LANGUAGE sql IMMUTABLE AS $ws_unit$
  SELECT ('x' || substr(md5(k || ':' || salt), 1, 8))::bit(32)::bigint / 4294967296.0
$ws_unit$;

-- Timbrature demo fino ad "adesso" (ora di Roma), come server/simulator.ts: tornello, totem e uscita
-- dei lavoratori in turno negli ultimi 7 giorni, con qualche ritardo, totem mancante e assenza.
-- Tocca solo le timbrature create dal simulatore (tabella simulated_attendance): quelle reali restano.
CREATE OR REPLACE FUNCTION workshift.simula_timbrature(adesso TIMESTAMP DEFAULT (now() AT TIME ZONE 'Europe/Rome'))
RETURNS INTEGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $ws_sim$
DECLARE
  oggi DATE := adesso::date;
  giorno DATE;
  data_txt TEXT;
  wd TEXT;
  s RECORD;
  e RECORD;
  k TEXT;
  r DOUBLE PRECISION;
  inizio TIMESTAMP;
  fine TIMESTAMP;
  t_in TIMESTAMP;
  t_totem TIMESTAMP;
  t_out TIMESTAMP;
  esiste BOOLEAN;
  o_in TEXT; o_out TEXT; o_totem TEXT; o_station TEXT;
  n_in TEXT; n_out TEXT; n_totem TEXT; n_station TEXT;
  cambiate INTEGER := 0;
BEGIN
  -- una scrittura alla volta, come le transazioni del server
  PERFORM pg_advisory_xact_lock(727274001);
  IF NOT EXISTS (SELECT 1 FROM simulated_attendance WHERE key = '__init__') THEN
    INSERT INTO simulated_attendance (key)
      SELECT employee_id || '|' || date FROM attendance
      WHERE date = to_char(oggi, 'YYYY-MM-DD') AND turnstile_in IS NOT NULL AND turnstile_out IS NULL AND employee_id <> 'emp-89421'
    ON CONFLICT DO NOTHING;
    INSERT INTO simulated_attendance (key) VALUES ('__init__') ON CONFLICT DO NOTHING;
  END IF;
  FOR giorno IN SELECT g::date FROM generate_series(oggi - 6, oggi, interval '1 day') AS g LOOP
    data_txt := to_char(giorno, 'YYYY-MM-DD');
    wd := (ARRAY['Lun','Mar','Mer','Gio','Ven','Sab','Dom'])[extract(isodow FROM giorno)::int];
    FOR s IN SELECT * FROM (VALUES ('M','06:00','14:00'), ('P','14:00','22:00'), ('N','22:00','06:00'), ('G','08:00','17:00')) AS v(code, t0, t1) LOOP
      inizio := giorno + s.t0::time;
      fine := giorno + s.t1::time;
      IF fine <= inizio THEN fine := fine + interval '1 day'; END IF;
      CONTINUE WHEN inizio > adesso;
      FOR e IN
        SELECT em.id, em.indirect,
               COALESCE(NULLIF(em.station, ''), (SELECT d.stations::jsonb ->> 0 FROM departments d WHERE d.id = em.department)) AS st
        FROM employees em JOIN shifts sh ON sh.employee_id = em.id
        WHERE sh.day = wd AND sh.code = s.code AND em.id <> 'emp-89421'
          AND NOT (giorno = oggi AND em.status IN ('Assente / Permesso','Malattia'))
          AND NOT EXISTS (SELECT 1 FROM leave_requests lr WHERE lr.employee_id = em.id AND lr.status = 'Approvato' AND lr.start_date <= data_txt AND lr.end_date >= data_txt)
      LOOP
        k := e.id || '|' || data_txt;
        SELECT turnstile_in, turnstile_out, totem_in, totem_station INTO o_in, o_out, o_totem, o_station
          FROM attendance WHERE employee_id = e.id AND date = data_txt;
        esiste := FOUND;
        CONTINUE WHEN esiste AND NOT EXISTS (SELECT 1 FROM simulated_attendance WHERE key = k);
        r := workshift.unit(k);
        CONTINUE WHEN r < 0.04; -- assenza
        t_in := inizio + make_interval(mins => CASE WHEN r < 0.11 THEN 10 + floor(workshift.unit(k, 1) * 36)::int ELSE -2 - floor(workshift.unit(k, 2) * 10)::int END);
        t_totem := t_in + make_interval(mins => 5 + floor(workshift.unit(k, 3) * 6)::int);
        t_out := fine + make_interval(mins => floor(workshift.unit(k, 4) * 9)::int);
        n_in := o_in; n_out := o_out; n_totem := o_totem; n_station := o_station;
        IF n_in IS NULL AND t_in <= adesso THEN n_in := to_char(t_in, 'HH24:MI'); END IF;
        IF n_in IS NOT NULL AND e.indirect = 0 AND NOT (r >= 0.11 AND r < 0.15) AND n_totem IS NULL AND t_totem <= adesso THEN
          n_totem := to_char(t_totem, 'HH24:MI');
          n_station := e.st;
        END IF;
        IF n_in IS NOT NULL AND n_out IS NULL AND t_out <= adesso THEN n_out := to_char(t_out, 'HH24:MI'); END IF;
        CONTINUE WHEN n_in IS NULL AND NOT esiste;
        CONTINUE WHEN esiste AND (n_in, n_out, n_totem, n_station) IS NOT DISTINCT FROM (o_in, o_out, o_totem, o_station);
        INSERT INTO attendance (employee_id, date, turnstile_in, turnstile_out, totem_in, totem_station)
        VALUES (e.id, data_txt, n_in, n_out, n_totem, n_station)
        ON CONFLICT (employee_id, date) DO UPDATE SET turnstile_in = excluded.turnstile_in, turnstile_out = excluded.turnstile_out,
          totem_in = excluded.totem_in, totem_station = excluded.totem_station;
        INSERT INTO simulated_attendance (key) VALUES (k) ON CONFLICT DO NOTHING;
        cambiate := cambiate + 1;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN cambiate;
END
$ws_sim$;

-- Attiva o disattiva la registrazione automatica ogni 10 minuti (pg_cron, disponibile su Supabase).
CREATE OR REPLACE FUNCTION workshift.imposta_simulazione(attiva BOOLEAN) RETURNS TEXT
LANGUAGE plpgsql AS $ws_cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RETURN 'pg_cron non disponibile';
  END IF;
  IF attiva THEN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog';
    EXECUTE $q$SELECT cron.schedule('workshift-timbrature', '*/10 * * * *', 'SELECT workshift.simula_timbrature()')$q$;
    RETURN 'attiva (ogni 10 minuti)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    EXECUTE $q$SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'workshift-timbrature'$q$;
  END IF;
  RETURN 'disattivata';
END
$ws_cron$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA workshift FROM PUBLIC;

-- su Supabase i ruoli dell'API pubblica non vedono il registro
DO $ws_grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON registro_giornaliero FROM anon, authenticated';
  END IF;
END
$ws_grant$;

INSERT INTO schema_migrations (version, applied_at) VALUES (2, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;
