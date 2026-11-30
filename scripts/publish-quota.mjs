/** Publishes the local AI quota dashboard to the private household RTDB node.
 * Reads: %LOCALAPPDATA%\CodexRunner\quota\dashboard.json (JSON) or the path in argv[2]
 * Writes: households/<householdId>/opsQuota (RTDB, whole-node overwrite)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';

const credentials = process.env.FAMILYHUB_SYNC_CREDENTIALS ?? 'C:/Users/Chi/secrets/familyhub-sync.json';
const databaseURL = process.env.PUBLIC_FIREBASE_DATABASE_URL ?? 'https://family-hub-a9ade-default-rtdb.firebaseio.com';
const household = process.env.PUBLIC_FAMILY_HOUSEHOLD_ID ?? 'family-household';
const source = process.argv[2] ?? path.join(process.env.LOCALAPPDATA ?? '', 'CodexRunner', 'quota', 'dashboard.json');

try {
  const dashboard = JSON.parse(readFileSync(source, 'utf8'));
  const app = initializeApp({ credential: cert(JSON.parse(readFileSync(credentials, 'utf8'))), databaseURL });
  await getDatabase(app).ref(`households/${household}/opsQuota`).set(dashboard);
  console.log(`opsQuota published: ${dashboard.accounts?.length ?? 0} accounts, generated_at ${dashboard.generated_at}`);
  process.exit(0);
} catch (error) {
  console.error(`publish-quota failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
