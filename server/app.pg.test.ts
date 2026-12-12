// Stessa suite di app.test.ts eseguita sul motore PostgreSQL (PGlite in memoria, come Supabase)
process.env.TEST_DB = 'postgres';
await import('./app.test');
export {};
