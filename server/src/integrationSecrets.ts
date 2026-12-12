import { randomUUID } from 'node:crypto';
import { ITAD_API_KEY } from './config.js';
import { q, tx, type Queries } from './db.js';
import { masterKeyId, openSecret, parseMasterKey, sealSecret, type SealedSecret } from './secretCrypto.js';

const currentKey = process.env.INTEGRATION_MASTER_KEY?.trim() ? parseMasterKey(process.env.INTEGRATION_MASTER_KEY.trim()) : null;
const previousKey = process.env.INTEGRATION_PREVIOUS_MASTER_KEY?.trim() ? parseMasterKey(process.env.INTEGRATION_PREVIOUS_MASTER_KEY.trim()) : null;
export const secretVaultReady = () => currentKey !== null;
export interface SecretRow {
  provider: string; ciphertext: string | null; iv: string | null; tag: string | null; key_id: string | null;
  revision: string; updated_at: number; updated_by: string | null; validated_at: number | null;
}
const sealed = (row: SecretRow): SealedSecret => ({ ciphertext: row.ciphertext!, iv: row.iv!, tag: row.tag!, keyId: row.key_id! });
export const readSecretRow = (t: Queries = q) => t.one<SecretRow>('SELECT * FROM integration_secrets WHERE provider = $1', 'itad');

export async function secretEvent(t: Queries, actor: string | null, action: string) {
  await t.run('INSERT INTO integration_secret_events (provider, actor_id, action, created_at) VALUES ($1,$2,$3,$4)', 'itad', actor, action, Date.now());
}

export async function storeIntegrationSecret(value: string | null, actor: string | null, action: 'save' | 'remove' | 'import', validated = false, executor?: Queries) {
  if (!currentKey) throw new Error('O cofre de integrações não está configurado.');
  const encrypted = value === null ? null : sealSecret('itad', value, currentKey);
  const write = async (t: Queries) => {
    await t.run(
      `INSERT INTO integration_secrets (provider, ciphertext, iv, tag, key_id, revision, updated_at, updated_by, validated_at)
       VALUES ('itad',$1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (provider) DO UPDATE SET ciphertext=$1, iv=$2, tag=$3, key_id=$4, revision=$5, updated_at=$6, updated_by=$7, validated_at=$8`,
      encrypted?.ciphertext ?? null, encrypted?.iv ?? null, encrypted?.tag ?? null, encrypted?.keyId ?? null,
      randomUUID(), Date.now(), actor, validated ? Date.now() : null,
    );
    await secretEvent(t, actor, action);
  };
  if (executor) await write(executor); else await tx(write);
}

/** Importa a configuração antiga uma única vez. A remoção pelo painel deixa uma marca sem segredo. */
export async function initializeIntegrationSecrets() {
  if (!currentKey || !ITAD_API_KEY) return;
  await tx(async (t) => {
    await t.one('SELECT pg_advisory_xact_lock(727076)');
    if (!(await readSecretRow(t))) await storeIntegrationSecret(ITAD_API_KEY, null, 'import', false, t);
  });
}

export async function integrationKeySnapshot(): Promise<{ key: string; revision: string } | null> {
  const row = await readSecretRow();
  if (row) {
    if (row.ciphertext === null) return null;
    if (!currentKey) throw new Error('O cofre de integrações não está configurado.');
    return { key: openSecret('itad', sealed(row), [currentKey, ...(previousKey ? [previousKey] : [])]), revision: row.revision };
  }
  // Compatibilidade para instalações que ainda não configuraram o cofre.
  return ITAD_API_KEY ? { key: ITAD_API_KEY, revision: 'environment' } : null;
}

export async function integrationAvailable() {
  const row = await readSecretRow();
  return row ? row.ciphertext !== null && secretVaultReady() : !!ITAD_API_KEY;
}

export async function integrationStatus() {
  const row = await readSecretRow();
  const events = await q.all<{ action: string; created_at: number }>(
    "SELECT action, created_at FROM integration_secret_events WHERE provider = 'itad' ORDER BY id DESC LIMIT 10",
  );
  return {
    vaultReady: secretVaultReady(), configured: row ? row.ciphertext !== null : !!ITAD_API_KEY,
    source: row ? (row.ciphertext === null ? 'none' : 'database') : ITAD_API_KEY ? 'environment' : 'none',
    updatedAt: row?.updated_at ?? null, validatedAt: row?.validated_at ?? null, events,
  };
}

/** Rotação operacional: mantém a revisão e troca somente o envelope, numa transação. */
export async function rotateIntegrationEncryption() {
  if (!currentKey) throw new Error('Configure INTEGRATION_MASTER_KEY antes de rotacionar.');
  return tx(async (t) => {
    const row = await t.one<SecretRow>("SELECT * FROM integration_secrets WHERE provider = 'itad' FOR UPDATE");
    if (!row?.ciphertext || row.key_id === masterKeyId(currentKey)) return false;
    const value = openSecret('itad', sealed(row), [currentKey, ...(previousKey ? [previousKey] : [])]);
    const next = sealSecret('itad', value, currentKey);
    await t.run("UPDATE integration_secrets SET ciphertext=$1, iv=$2, tag=$3, key_id=$4 WHERE provider = 'itad'", next.ciphertext, next.iv, next.tag, next.keyId);
    await secretEvent(t, null, 'rotate-encryption');
    return true;
  });
}
