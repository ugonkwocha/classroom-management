import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticator, decryptMfaSecret, encryptMfaSecret, mfaKey, newMfaSecret, newRecoveryCodes, recoveryHash, requiresMfaEnrollment, validTotpStep } from '@/lib/mfa-crypto';

describe('MFA cryptography and policy', () => {
  beforeEach(() => { vi.stubEnv('MFA_ENCRYPTION_KEY', 'a'.repeat(64)); vi.stubEnv('MFA_ENFORCE_AFTER', ''); });
  afterEach(() => vi.unstubAllEnvs());
  it('encrypts with random IVs and binds secrets to the owning user', () => {
    const secret = newMfaSecret();
    const encrypted = encryptMfaSecret(secret, 'user1');
    expect(encrypted).not.toContain(secret);
    expect(encrypted).not.toBe(encryptMfaSecret(secret, 'user1'));
    expect(decryptMfaSecret(encrypted, 'user1')).toBe(secret);
    expect(() => decryptMfaSecret(encrypted, 'user2')).toThrow();
    vi.stubEnv('MFA_ENCRYPTION_KEY', 'b'.repeat(64));
    expect(() => decryptMfaSecret(encrypted, 'user1')).toThrow();
  });
  it('fails closed for a missing or invalid encryption key', () => {
    vi.stubEnv('MFA_ENCRYPTION_KEY', ''); expect(() => mfaKey()).toThrow();
    vi.stubEnv('MFA_ENCRYPTION_KEY', 'bad'); expect(() => mfaKey()).toThrow();
  });
  it('accepts a current code once and rejects expired, malformed, or replayed codes', () => {
    const secret = newMfaSecret(); const now = 1800000000000;
    const code = authenticator(secret).generate({ timestamp: now });
    const step = validTotpStep(secret, code, null, now);
    expect(step).toBe(now / 30000);
    expect(validTotpStep(secret, code, step, now)).toBeNull();
    expect(validTotpStep(secret, code, null, now + 90000)).toBeNull();
    expect(validTotpStep(secret, 'abcdef', null, now)).toBeNull();
    const future = authenticator(secret).generate({ timestamp: now + 30000 });
    expect(validTotpStep(secret, future, null, now)).toBe(now / 30000 + 1);
    expect(validTotpStep(secret, code, now / 30000 + 1, now)).toBeNull();
  });
  it('creates distinct high-entropy recovery codes with user-bound hashes', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(codes.every(code => /^[a-f0-9]{5}(-[a-f0-9]{5}){3}$/.test(code))).toBe(true);
    expect(recoveryHash('u1', codes[0])).toBe(recoveryHash('u1', codes[0].toUpperCase().replace(/-/g, ' ')));
    expect(recoveryHash('u1', codes[0])).not.toBe(recoveryHash('u2', codes[0]));
  });
  it('leaves enforcement off by default and applies the deadline only to admin roles', () => {
    expect(requiresMfaEnrollment(['admin'], false)).toBe(false);
    vi.stubEnv('MFA_ENFORCE_AFTER', '2027-01-01T00:00:00Z');
    const deadline = Date.parse('2027-01-01T00:00:00Z');
    expect(requiresMfaEnrollment(['superadmin'], false, deadline - 1)).toBe(false);
    expect(requiresMfaEnrollment(['parent', 'admin'], false, deadline)).toBe(true);
    expect(requiresMfaEnrollment(['admin'], true, deadline)).toBe(false);
    for (const role of ['staff', 'tutor', 'parent', 'student']) expect(requiresMfaEnrollment([role], false, deadline)).toBe(false);
  });
});
