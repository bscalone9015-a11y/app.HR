// createRequire('node:sqlite') → adattatore sql.js
import { DatabaseSync } from '../sqlite';
export const createRequire = () => (id: string) => {
  if (id === 'node:sqlite') return { DatabaseSync };
  throw new Error(`modulo non disponibile nella demo: ${id}`);
};
