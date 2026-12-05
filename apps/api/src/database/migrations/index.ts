import { EnablePostgis1796428800000 } from './1796428800000-EnablePostgis.js';

// Explicit list instead of a glob: globs differ between src (.ts, Vitest) and dist (.js + .d.ts).
// Every new migration file MUST be added here, in order.
export const migrations = [EnablePostgis1796428800000];
