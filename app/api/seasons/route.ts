import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { parseSeasonLabel, seasonCode, SeasonValidationError } from '@/lib/seasons';

export async function GET(request: NextRequest) {
  const user = await getActiveSessionUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasPermission(user.role, PERMISSIONS.READ_PROGRAMS)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    return NextResponse.json(await prisma.seasonOption.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] }));
  } catch {
    return NextResponse.json({ error: 'Failed to load seasons' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return saveSeason(request, false);
}

export async function PATCH(request: NextRequest) {
  return saveSeason(request, true);
}

async function saveSeason(request: NextRequest, updating: boolean) {
  const user = await getActiveSessionUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (user.role !== 'SUPERADMIN') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const data = await request.json();
    const names = parseSeasonLabel(data.label);
    if (updating && (typeof data.code !== 'string' || typeof data.isActive !== 'boolean')) {
      throw new SeasonValidationError('Season code and active status are required');
    }
    const result = updating
      ? await prisma.seasonOption.update({ where: { code: data.code }, data: { ...names, isActive: data.isActive } })
      : await prisma.seasonOption.create({ data: { ...names, code: seasonCode(names.label), sortOrder: 100 } });
    return NextResponse.json(result, { status: updating ? 200 : 201 });
  } catch (error) {
    if (error instanceof SeasonValidationError || error instanceof SyntaxError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') return NextResponse.json({ error: 'A season with this name or code already exists' }, { status: 409 });
      if (error.code === 'P2025') return NextResponse.json({ error: 'Season not found' }, { status: 404 });
    }
    return NextResponse.json({ error: 'Failed to save season' }, { status: 500 });
  }
}
