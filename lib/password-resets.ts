import crypto from 'crypto';
import type { UserRole } from '@/types';

export const RESET_WINDOW_MS = 15 * 60_000;

export function createPasswordResetToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashPasswordResetToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getPasswordResetExpiry(): Date {
  return new Date(Date.now() + RESET_WINDOW_MS);
}

export function buildPasswordResetUrl(token: string): string {
  const configured = process.env.APP_URL || process.env.COOLIFY_URL?.split(',')[0] || process.env.NEXT_PUBLIC_APP_URL;
  const url = new URL(configured || 'http://localhost:3000');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (local ? process.env.NODE_ENV === 'production' : url.protocol !== 'https:') {
    throw new Error('Configure APP_URL with the public HTTPS address before sending reset links');
  }
  // Fragments stay out of HTTP access logs and referrers.
  return `${url.origin}/reset-password#token=${encodeURIComponent(token)}`;
}

export function canResetUserPassword(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'SUPERADMIN') {
    return targetRole === 'ADMIN' || targetRole === 'STAFF';
  }

  if (actorRole === 'ADMIN') {
    return targetRole === 'STAFF';
  }

  return false;
}
