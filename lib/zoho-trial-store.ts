import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import prisma from './prisma';
import { ZohoIssue, type SavedTrial } from './zoho-invoice-trial';

// One trusted browser per CMS account. The database never receives the browser
// secret. The browser never receives a Zoho token or a copy of the saved grant.
type Owner = { userId: string; tokenVersion?: number };
const ttl = 30 * 24 * 60 * 60;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const cookieName = (owner: Owner) => '__Host-zoho-trial-' + digest(owner.userId).slice(0, 16);
export const browserSecret = () => randomBytes(32).toString('hex');
export function getBrowser(request: NextRequest, owner: Owner) {
  const value = request.cookies.get(cookieName(owner))?.value;
  return value && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}
export function setBrowser(response: NextResponse, owner: Owner, value?: string) {
  response.cookies.set(cookieName(owner), value || '', {
    httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: value ? ttl : 0,
  });
  return response;
}

function binding(owner: Owner, browser: string) {
  return { ownerId: owner.userId, deviceHash: digest(browser) };
}
function key(owner: Owner, browser: string) {
  const salt = process.env.JWT_SECRET;
  if (!salt) throw new Error('Missing staging secret');
  // Separate, browser-specific encryption key. A password reset changes the
  // owner's token version and invalidates any previously saved connection.
  const context = JSON.stringify(['staging-zoho-v1', owner.userId, owner.tokenVersion ?? 0]);
  return Buffer.from(hkdfSync('sha256', Buffer.from(browser, 'hex'), salt, context, 32));
}
function seal(owner: Owner, browser: string, data: SavedTrial) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(owner, browser), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

const expiry = () => new Date(Date.now() + ttl * 1000);
const unavailable = () => new ZohoIssue('The remembered connection ended. Sign in and connect again.', true);

export async function rememberTrial(owner: Owner, browser: string, data: SavedTrial) {
  const record = { ...binding(owner, browser), expiresAt: expiry(), sealed: seal(owner, browser, data) };
  await prisma.privateZohoConnection.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  await prisma.privateZohoConnection.upsert({
    where: { ownerId: owner.userId }, create: record, update: record,
  });
}

export async function hasTrial(owner: Owner, browser: string) {
  const record = await prisma.privateZohoConnection.findFirst({
    where: binding(owner, browser), select: { expiresAt: true },
  });
  if (record && record.expiresAt.getTime() <= Date.now()) {
    await prisma.privateZohoConnection.deleteMany({
      where: { ...binding(owner, browser), expiresAt: { lte: new Date() } },
    });
    return false;
  }
  return !!record;
}

export async function loadTrial(owner: Owner, browser: string): Promise<SavedTrial> {
  const record = await prisma.privateZohoConnection.findFirst({
    where: { ...binding(owner, browser), expiresAt: { gt: new Date() } }, select: { sealed: true },
  });
  if (!record) throw unavailable();
  const secret = key(owner, browser);
  try {
    const buffer = Buffer.from(record.sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', secret, buffer.subarray(0, 12));
    decipher.setAuthTag(buffer.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
  } catch {
    throw unavailable();
  }
}

// Only the initial, confirmed opt-in can insert a row. An in-flight refresh
// cannot recreate a deleted connection or overwrite a newer browser binding.
export async function updateTrial(owner: Owner, browser: string, data: SavedTrial) {
  const result = await prisma.privateZohoConnection.updateMany({
    where: { ...binding(owner, browser), expiresAt: { gt: new Date() } },
    data: { sealed: seal(owner, browser, data), expiresAt: expiry() },
  });
  if (!result.count) throw unavailable();
}

export async function forgetTrial(owner: Owner, browser: string) {
  await prisma.privateZohoConnection.deleteMany({ where: binding(owner, browser) });
}
