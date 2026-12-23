import { GuardianPhoneError } from '@/lib/guardian-phone';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { checkPermission, PERMISSIONS } from '@/lib/permissions';
import { editFamily, FamilyEditError } from '@/lib/family-edit';
import { emptyFamilyFilter, familyInclude } from '@/lib/family-server';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);
  if (!sessionUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    checkPermission(sessionUser.role, PERMISSIONS.READ_FAMILIES);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  try {
    const family = await prisma.family.findUnique({
      where: { id: id },
      include: familyInclude,
    });

    if (!family) return NextResponse.json({ error: 'Family not found' }, { status: 404 });
    return NextResponse.json(family);
  } catch (error) {
    console.error('Error fetching family:', error);
    return NextResponse.json({ error: 'Failed to fetch family' }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);
  if (!sessionUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    checkPermission(sessionUser.role, PERMISSIONS.UPDATE_FAMILY);
  } catch {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const canReview = sessionUser.role === 'ADMIN' || sessionUser.role === 'SUPERADMIN';
    const family = await prisma.$transaction(
      tx => editFamily(tx, id, body, canReview, sessionUser.userId),
      { isolationLevel: 'Serializable' }
    );
    return NextResponse.json(family);
  } catch (error) {
    if (error instanceof GuardianPhoneError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof FamilyEditError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    if (error instanceof Error && 'code' in error && ['P2034', 'P2025'].includes(String(error.code))) {
      return NextResponse.json({ error: 'Family changed. Reload before saving.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to update family' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);
  if (!sessionUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    checkPermission(sessionUser.role, PERMISSIONS.DELETE_FAMILY);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  try {
    const removed = await prisma.family.deleteMany({ where: { id, ...emptyFamilyFilter } });
    if (!removed.count) {
      return NextResponse.json({ error: 'Only active, empty families without linked accounts, pending reviews or financial history can be deleted.' }, { status: 409 });
    }

    return NextResponse.json({ success: true, deletedFamilyId: id });
  } catch (error) {
    console.error('Error deleting family:', error);
    return NextResponse.json({ error: 'Failed to delete family' }, { status: 500 });
  }
}
