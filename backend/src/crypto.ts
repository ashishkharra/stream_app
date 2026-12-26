import crypto from 'crypto';

function parseKey(hexKey: string): Buffer {
  const buf = Buffer.from(hexKey.trim(), 'hex');
  if (buf.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  return buf;
}

export function encryptSecret(plaintext: string, hexKey: string): string {
  const key = parseKey(hexKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string, hexKey: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted token payload.');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = parseKey(hexKey);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export interface OAuthStatePayload {
  userId: string;
  slotLabel: 'slot1' | 'slot2' | 'slot3';
  exp: number;
}

export function signOAuthState(payload: OAuthStatePayload, hexKey: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', parseKey(hexKey))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOAuthState(token: string, hexKey: string): OAuthStatePayload {
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) {
    throw new Error('Invalid OAuth state format.');
  }
  const expectedSig = crypto
    .createHmac('sha256', parseKey(hexKey))
    .update(encoded)
    .digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    throw new Error('Invalid OAuth state signature.');
  }
  const parsed = JSON.parse(
    Buffer.from(encoded, 'base64url').toString('utf8'),
  ) as OAuthStatePayload;
  if (Date.now() > parsed.exp) {
    throw new Error('OAuth state expired.');
  }
  return parsed;
}
