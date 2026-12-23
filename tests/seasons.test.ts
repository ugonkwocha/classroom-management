import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { parseSeasonLabel, seasonCode, validateProgramSeason } from '@/lib/seasons';

const mocks = vi.hoisted(() => ({
  user: vi.fn(), create: vi.fn(), update: vi.fn(), findMany: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ getActiveSessionUser: mocks.user }));
vi.mock('@/lib/prisma', () => ({ default: { seasonOption: { create: mocks.create, update: mocks.update, findMany: mocks.findMany } } }));
import { GET, POST, PATCH } from '@/app/api/seasons/route';

const request = (method: string, body?: object) => new NextRequest('http://localhost/api/seasons', {
  method, ...(body ? { body: JSON.stringify(body) } : {}),
});

describe('configurable seasons', () => {
  beforeEach(() => vi.resetAllMocks());

  it('preserves an inactive season only for a program already using it', () => {
    const option = { code: 'SUMMER', isActive: false };
    expect(() => validateProgramSeason('SUMMER', option, 'SUMMER')).not.toThrow();
    expect(() => validateProgramSeason('SUMMER', option)).toThrow('inactive');
    expect(() => validateProgramSeason('SUMMER', option, 'EASTER')).toThrow('inactive');
    expect(() => validateProgramSeason('INVALID', null)).toThrow('configured');
  });

  it('normalizes names and rejects empty or excessive labels', () => {
    expect(parseSeasonLabel('  Christmas   Holiday ')).toEqual({ label: 'Christmas Holiday', labelNormalized: 'christmas holiday' });
    expect(seasonCode('Mid-year Camp')).toBe('MID_YEAR_CAMP');
    expect(() => parseSeasonLabel(' ')).toThrow();
    expect(() => parseSeasonLabel('a'.repeat(81))).toThrow();
  });

  it.each(['ADMIN', 'STAFF', 'CUSTOMER_SUPPORT', 'SUPERVISOR', 'PARENT', 'TUTOR', 'STUDENT'])('blocks %s from creating or changing seasons', async (role) => {
    mocks.user.mockResolvedValue({ role });
    expect((await POST(request('POST', { label: 'New season' }))).status).toBe(403);
    expect((await PATCH(request('PATCH', { code: 'SUMMER', label: 'Renamed', isActive: false }))).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    mocks.user.mockResolvedValue(null);
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await POST(request('POST', { label: 'Test' }))).status).toBe(401);
  });

  it('lets admins load seasons for program forms', async () => {
    mocks.user.mockResolvedValue({ role: 'ADMIN' });
    mocks.findMany.mockResolvedValue([{ code: 'CHRISTMAS', label: 'Christmas Holiday', isActive: true }]);
    expect((await GET(request('GET'))).status).toBe(200);
  });

  it('allows superadmin to rename without replacing the stored code', async () => {
    mocks.user.mockResolvedValue({ role: 'SUPERADMIN' });
    mocks.update.mockResolvedValue({ code: 'SUMMER', label: 'Summer Camp', isActive: true });
    expect((await PATCH(request('PATCH', { code: 'SUMMER', label: 'Summer Camp', isActive: true }))).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ where: { code: 'SUMMER' }, data: { label: 'Summer Camp', labelNormalized: 'summer camp', isActive: true } });
  });
});
