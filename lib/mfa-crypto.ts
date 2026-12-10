import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Secret, TOTP } from 'otpauth';

export function mfaKey(): Buffer {
  const value = process.env.MFA_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error('MFA_ENCRYPTION_KEY must be 64 hexadecimal characters');
  return Buffer.from(value, 'hex');
}

export function encryptMfaSecret(secret: string, userId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', mfaKey(), iv);
  cipher.setAAD(Buffer.from(userId));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64')).join('.');
}

export function decryptMfaSecret(value: string, userId: string): string {
  const [iv, tag, encrypted] = value.split('.').map(part => Buffer.from(part, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', mfaKey(), iv);
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString('utf8');
}

export function authenticator(secret: string, email = '') {
  return new TOTP({ issuer: process.env.MFA_ISSUER || '9jacodekids Academy', label: email, algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secret) });
}

export function newMfaSecret() { return new Secret({ size: 20 }).base32; }

export function validTotpStep(secret: string, code: string, lastStep: number | null, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const delta = authenticator(secret).validate({ token: code, window: 1, timestamp: now });
  if (delta === null) return null;
  const step = Math.floor(now / 30000) + delta;
  return lastStep !== null && step <= lastStep ? null : step;
}

export function hashOpaqueToken(value: string) { return createHash('sha256').update(value).digest('hex'); }
export function recoveryHash(userId: string, code: string) {
  return hashOpaqueToken(`${userId}:${code.replace(/[-\s]/g, '').toLowerCase()}`);
}
export function newRecoveryCodes() {
  return Array.from({ length: 10 }, () => randomBytes(10).toString('hex').match(/.{5}/g)!.join('-'));
}

export function mfaDeadline(): string | null {
  const value = process.env.MFA_ENFORCE_AFTER;
  if (!value) return null;
  if (!Number.isFinite(Date.parse(value))) throw new Error('MFA_ENFORCE_AFTER must be an ISO date');
  return new Date(value).toISOString();
}
export function requiresMfaEnrollment(roles: string[], enabled: boolean, now = Date.now()) {
  const deadline = mfaDeadline();
  return !enabled && roles.some(role => ['admin', 'superadmin'].includes(role)) && !!deadline && now >= Date.parse(deadline);
}
