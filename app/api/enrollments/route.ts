import { placeWaitlisted, PlacementError } from '@/lib/admissions-placement';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { checkPermission, PERMISSIONS } from '@/lib/permissions';
import { normalizePaymentStatus } from '@/lib/student-payment-status';
import { sendEnrollmentAssignmentNotification } from '@/lib/enrollment-notifications';
import { ensureClassHasActivePreparationTemplate, MISSING_PREPARATION_TEMPLATE_ERROR } from '@/lib/course-email-template-requirements';
import { getBatchEnrollmentAvailability } from '@/lib/program-enrollment-availability';

export async function GET(request: NextRequest) {
  const sessionUser = await getActiveSessionUser(request);

  if (!sessionUser) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    checkPermission(sessionUser.role, PERMISSIONS.READ_ENROLLMENTS);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json(
        { error: 'Forbidden' },
        { status: 403 }
      );
    }
  }

  try {
    const { searchParams } = new URL(request.url);
    const studentId = searchParams.get('studentId');
    const programId = searchParams.get('programId');
    const status = searchParams.get('status');

    const where: any = {};
    if (studentId) where.studentId = studentId;
    if (programId) where.programId = programId;
    if (status) where.status = status;

    const enrollments = await prisma.programEnrollment.findMany({
      where,
      include: {
        student: true,
        program: true,
        class: true,
        claimedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            role: true,
          },
        },
      },
      orderBy: {
        enrollmentDate: 'desc',
      },
    });

    return NextResponse.json(enrollments);
  } catch (error) {
    console.error('Error fetching enrollments:', error);
    return NextResponse.json(
      { error: 'Failed to fetch enrollments' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const sessionUser = await getActiveSessionUser(request);

  if (!sessionUser) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    checkPermission(sessionUser.role, PERMISSIONS.CREATE_ENROLLMENT);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json(
        { error: 'Forbidden' },
        { status: 403 }
      );
    }
  }

  try {
    const data = await request.json();


    const batchNumber = Number(data.batchNumber || 1);

    // Fetch batch schedules with the legacy program date retained as a fallback.
    const program = await prisma.program.findUnique({
      where: { id: data.programId },
      include: {
        batchSchedules: true,
      },
    });

    if (!program) {
      return NextResponse.json(
        { error: 'Program not found' },
        { status: 404 }
      );
    }

    const availability = getBatchEnrollmentAvailability(program, batchNumber);
    if (!availability.allowed) {
      return NextResponse.json(
        { error: availability.reason || `Batch ${batchNumber} is not open for enrollment.` },
        { status: 400 }
      );
    }

    const existingEnrollment = await prisma.programEnrollment.findFirst({
      where: {
        studentId: data.studentId,
        programId: data.programId,
        batchNumber,
        status: { notIn: ['COMPLETED', 'DROPPED'] },
      },
    });

    if (existingEnrollment) {
      return NextResponse.json(
        {
          error: `This student already has an enrollment for ${program.name} ${program.year} Batch ${batchNumber}.`,
        },
        { status: 409 }
      );
    }

    const status = data.status;
    const classId = status === 'ASSIGNED' ? data.classId || null : data.classId;

    const unified = reviewEnabled();
    if (unified && Boolean(classId) !== (status === 'ASSIGNED')) {
      return NextResponse.json({ error: 'Check the class and enrolment status.' }, { status: 400 });
    }
    if (!unified && status === 'ASSIGNED' && classId) {
      await ensureClassHasActivePreparationTemplate(prisma, classId);
    }

    const include = {
        student: true,
        program: true,
        class: true,
        claimedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            role: true,
          },
        },
      } as const;
    const dataForEnrollment = {
        studentId: data.studentId,
        programId: data.programId,
        classId: unified ? null : classId,
        batchNumber,
        status: unified && classId ? 'WAITLIST' : status,
        paymentStatus: normalizePaymentStatus(data.paymentStatus || 'PENDING'),
        priceType: data.priceType || 'FULL_PRICE',
        priceAmount: data.priceAmount || 60000,
      };
    const { enrollment, placement } = await prisma.$transaction(async tx => {
      const created = await tx.programEnrollment.create({ data: dataForEnrollment, include });
      if (!unified || !classId) return { enrollment: created, placement: undefined };
      const placement = await placeWaitlisted(tx, created, classId, sessionUser.userId);
      return { enrollment: await tx.programEnrollment.findUniqueOrThrow({ where: { id: created.id }, include }), placement };
    }, { isolationLevel: 'Serializable' });
    let emailNotification = null;

    if (enrollment.status === 'ASSIGNED' && enrollment.classId) {
      try {
        emailNotification = await sendEnrollmentAssignmentNotification(enrollment.studentId, enrollment.classId, {
          enrollmentId: enrollment.id,
          triggeredById: sessionUser.userId,
          ...placement,
        });
      } catch (emailError) {
        console.error('[POST /api/enrollments] Enrollment created, but email notification failed:', emailError);
        emailNotification = {
          success: false,
          error: emailError instanceof Error ? emailError.message : 'Email notification failed',
        };
      }
    }

    return NextResponse.json({ ...enrollment, emailNotification }, { status: 201 });
  } catch (error) {
    if (error instanceof PlacementError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error('Error creating enrollment:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        error: errorMessage === MISSING_PREPARATION_TEMPLATE_ERROR ? errorMessage : 'Failed to create enrollment',
        details: errorMessage,
      },
      { status: errorMessage === MISSING_PREPARATION_TEMPLATE_ERROR ? 400 : 500 }
    );
  }
}
