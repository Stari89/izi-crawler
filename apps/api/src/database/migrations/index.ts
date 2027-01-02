import { EnablePostgis1796428800000 } from './1796428800000-EnablePostgis.js';
import { Identity1797811200000 } from './1797811200000-Identity.js';
import { Crawls1797811260000 } from './1797811260000-Crawls.js';
import { FeedsAndSync1797811320000 } from './1797811320000-FeedsAndSync.js';
import { InvitesAndSettings1798761600000 } from './1798761600000-InvitesAndSettings.js';
import { JoinRequests1798765200000 } from './1798765200000-JoinRequests.js';
import { PastMembers1798768800000 } from './1798768800000-PastMembers.js';
import { JoinPrivacy1798772400000 } from './1798772400000-JoinPrivacy.js';
import { CheckIns1798776000000 } from './1798776000000-CheckIns.js';
import { UndoAndVenue1798779600000 } from './1798779600000-UndoAndVenue.js';

// Explicit list instead of a glob: globs differ between src (.ts, Vitest) and dist (.js + .d.ts).
// Every new migration file MUST be added here, in order.
export const migrations = [
  EnablePostgis1796428800000,
  Identity1797811200000,
  Crawls1797811260000,
  FeedsAndSync1797811320000,
  InvitesAndSettings1798761600000,
  JoinRequests1798765200000,
  PastMembers1798768800000,
  JoinPrivacy1798772400000,
  CheckIns1798776000000,
  UndoAndVenue1798779600000,
];
