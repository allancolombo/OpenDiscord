import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export interface SealedSecret { ciphertext: string; iv: string; tag: string; keyId: string }
export function parseMasterKey(raw: string): Buffer {
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32 || key.toString('base64') !== raw) throw new Error('INTEGRATION_MASTER_KEY deve conter 32 bytes aleatórios em base64.');
  return key;
}
export const masterKeyId = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 24);
const aad = (provider: string) => Buffer.from(`concord:integration-secret:v1:${provider}`);

export function sealSecret(provider: string, value: string, key: Buffer): SealedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad(provider));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), keyId: masterKeyId(key) };
}

export function openSecret(provider: string, sealed: SealedSecret, keys: Buffer[]): string {
  try {
    const key = keys.find((k) => masterKeyId(k) === sealed.keyId);
    if (!key) throw new Error();
    const iv = Buffer.from(sealed.iv, 'base64');
    const tag = Buffer.from(sealed.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) throw new Error();
    const cipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    cipher.setAAD(aad(provider));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(Buffer.from(sealed.ciphertext, 'base64')), cipher.final()]).toString('utf8');
  } catch { throw new Error('Não foi possível abrir o segredo da integração. Confira a chave mestra e a integridade do banco.'); }
}
