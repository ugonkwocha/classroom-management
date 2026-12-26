import { placeWaitlisted } from '@/lib/admissions-placement';
import { reviewEnabled } from '@/lib/admissions-review-environment';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getActiveSessionUser } from '@/lib/auth';
import { checkPermission, PERMISSIONS } from '@/lib/permissions';
import { normalizePaymentStatus } from '@/lib/student-payment-status';
import { sendEnrollmentAssignmentNotification } from '@/lib/enrollment-notifications';
import { ensureClassHasActivePreparationTemplate } from '@/lib/course-email-template-requirements';

function getActiveClaimConflict(
  enrollment: { claimedById: string | null; claimExpiresAt: Date | null },
  userId: string
) {
  return Boolean(
    enrollment.claimedById &&
    enrollment.claimedById !== userId &&
    (!enrollment.claimExpiresAt || enrollment.claimExpiresAt > new Date())
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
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
    const enrollment = await prisma.programEnrollment.findUnique({
      where: { id: id },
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
    });

    if (!enrollment) {
      return NextResponse.json(
        { error: 'Enrollment not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(enrollment);
  } catch (error) {
    console.error('Error fetching enrollment:', error);
    return NextResponse.json(
      { error: 'Failed to fetch enrollment' },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);

  if (!sessionUser) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    checkPermission(sessionUser.role, PERMISSIONS.UPDATE_ENROLLMENT);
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
    if (
      Object.prototype.hasOwnProperty.call(data, 'priceType') ||
      Object.prototype.hasOwnProperty.call(data, 'priceAmount')
    ) {
      try {
        checkPermission(sessionUser.role, PERMISSIONS.EDIT_PRICE);
      } catch {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }
    console.log('[PUT /api/enrollments/:id] Updating enrollment:', id, 'with data:', { classId: data.classId, batchNumber: data.batchNumber, status: data.status });

    let placement: Awaited<ReturnType<typeof placeWaitlisted>> | undefined;
    let shouldSendAssignmentNotification = false;
    let notificationStudentId = '';
    let notificationClassId = '';

    const enrollment = await prisma.$transaction(async (tx) => {
      const currentEnrollment = await tx.programEnrollment.findUnique({
        where: { id: id },
        include: {
          paymentRecords: { where: { admissionPaymentId: { not: null } }, select: { admissionPayment: true } },
          student: {
            select: {
              firstName: true,
              lastName: true,
            },
          },
          claimedBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
      });

      if (!currentEnrollment) {
        throw new Error('Enrollment not found');
      }

      const linkedPayment = currentEnrollment.paymentRecords[0]?.admissionPayment;
      if (linkedPayment && 'paymentStatus' in data &&
        normalizePaymentStatus(data.paymentStatus) !== normalizePaymentStatus(currentEnrollment.paymentStatus)) {
        throw new Error('This enrollment is linked to a confirmed purchase. Review the payment before changing its status.');
      }
      if (linkedPayment?.amountLocked && ('priceAmount' in data || 'priceType' in data)) {
        throw new Error('This payment was matched to an invoice. Its learner prices are locked.');
      }

      const nextClassId = Object.prototype.hasOwnProperty.call(data, 'classId')
        ? data.classId || null
        : currentEnrollment.classId;
      const nextBatchNumber = Object.prototype.hasOwnProperty.call(data, 'batchNumber')
        ? data.batchNumber
        : currentEnrollment.batchNumber;
      const nextStatus = Object.prototype.hasOwnProperty.call(data, 'status')
        ? data.status
        : currentEnrollment.status;
      const effectiveClassId = nextStatus === 'ASSIGNED' ? nextClassId : null;
      const hasPriceAmountUpdate = Object.prototype.hasOwnProperty.call(data, 'priceAmount');
      const nextPriceAmount = hasPriceAmountUpdate ? Math.round(Number(data.priceAmount)) : null;

      if (hasPriceAmountUpdate && (!Number.isFinite(nextPriceAmount) || Number(nextPriceAmount) <= 0)) {
        throw new Error('Price amount must be greater than zero');
      }

      if (effectiveClassId && getActiveClaimConflict(currentEnrollment, sessionUser.userId)) {
        const claimantName = currentEnrollment.claimedBy
          ? `${currentEnrollment.claimedBy.firstName} ${currentEnrollment.claimedBy.lastName}`
          : 'another user';
        throw new Error(`This waitlist item is currently claimed by ${claimantName}.`);
      }

      if (
        currentEnrollment.classId &&
        currentEnrollment.status === 'ASSIGNED' &&
        effectiveClassId &&
        nextBatchNumber !== currentEnrollment.batchNumber
      ) {
        throw new Error('Unassign this enrollment before changing its batch.');
      }

      shouldSendAssignmentNotification = Boolean(
        effectiveClassId &&
        nextStatus === 'ASSIGNED' &&
        (currentEnrollment.classId !== effectiveClassId || currentEnrollment.status !== 'ASSIGNED')
      );
      notificationStudentId = currentEnrollment.studentId;
      notificationClassId = effectiveClassId || '';

      if (reviewEnabled()) {
        if (nextStatus === 'ASSIGNED' && !effectiveClassId) throw new Error('Choose a class before placing the learner.');
        if (nextBatchNumber !== currentEnrollment.batchNumber) throw new Error('Use Admissions to review a batch change.');
        if (shouldSendAssignmentNotification) {
          if (currentEnrollment.classId) throw new Error('Use Transfer in Admissions to record parent agreement and a reason.');
          if (hasPriceAmountUpdate || 'priceType' in data ||
            ('paymentStatus' in data && normalizePaymentStatus(data.paymentStatus) !== normalizePaymentStatus(currentEnrollment.paymentStatus))) {
            throw new Error('Review payment separately before placement.');
          }
          placement = await placeWaitlisted(tx, currentEnrollment, effectiveClassId, sessionUser.userId);
          return tx.programEnrollment.findUniqueOrThrow({ where: { id }, include: {
            student: true, class: true, program: true, claimedBy: { select: { id: true, firstName: true, lastName: true, role: true, email: true } },
          } });
        }
        if (currentEnrollment.status !== nextStatus && await tx.placementReview.count({ where: { enrollmentId: id } })) {
          throw new Error('Resolve the open placement review first.');
        }
      }

      if (effectiveClassId) {
        const targetClass = await tx.class.findUnique({
          where: { id: effectiveClassId },
        });

        if (!targetClass) {
          throw new Error('Target class not found');
        }

        if (targetClass.isArchived) {
          throw new Error('Cannot assign students to an archived class');
        }

        if (targetClass.programId !== currentEnrollment.programId) {
          throw new Error('Selected class does not belong to this enrollment program');
        }

        if (targetClass.batch !== nextBatchNumber) {
          throw new Error('Selected class does not match this enrollment batch');
        }

        await ensureClassHasActivePreparationTemplate(tx, effectiveClassId);

        const duplicateBatchAssignment = await tx.programEnrollment.findFirst({
          where: {
            id: { not: id },
            studentId: currentEnrollment.studentId,
            programId: currentEnrollment.programId,
            batchNumber: nextBatchNumber,
            status: 'ASSIGNED',
            classId: { not: null },
          },
        });

        if (duplicateBatchAssignment) {
          throw new Error('This student already has an active class assignment for this program and batch. Unassign that batch first.');
        }

        const assignedCount = await tx.programEnrollment.count({
          where: {
            id: { not: id },
            classId: effectiveClassId,
            status: 'ASSIGNED',
          },
        });

        if (assignedCount >= targetClass.capacity) {
          throw new Error('Selected class is already full');
        }
      }

      const updateData: any = {};
      if (Object.prototype.hasOwnProperty.call(data, 'batchNumber')) updateData.batchNumber = data.batchNumber;
      if (Object.prototype.hasOwnProperty.call(data, 'status')) updateData.status = data.status;
      if (Object.prototype.hasOwnProperty.call(data, 'paymentStatus')) updateData.paymentStatus = normalizePaymentStatus(data.paymentStatus);
      if (Object.prototype.hasOwnProperty.call(data, 'priceType')) updateData.priceType = data.priceType;
      if (hasPriceAmountUpdate) updateData.priceAmount = nextPriceAmount;
      if (
        Object.prototype.hasOwnProperty.call(data, 'classId') ||
        (Object.prototype.hasOwnProperty.call(data, 'status') && data.status !== 'ASSIGNED')
      ) {
        updateData.classId = effectiveClassId;
      }
      if (
        effectiveClassId ||
        nextStatus === 'COMPLETED' ||
        nextStatus === 'DROPPED'
      ) {
        updateData.claimedById = null;
        updateData.claimExpiresAt = null;
      }

      const updatedEnrollment = await tx.programEnrollment.update({
        where: { id: id },
        data: updateData,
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
      });

      const linkedPaymentRecord = (
        hasPriceAmountUpdate || Object.prototype.hasOwnProperty.call(data, 'priceType')
      )
        ? await tx.enrollmentPaymentRecord.findFirst({
            where: { enrollmentId: id },
            select: { importId: true },
          })
        : null;

      if (hasPriceAmountUpdate && nextPriceAmount !== null) {
        await tx.enrollmentPaymentRecord.updateMany({
          where: { enrollmentId: id },
          data: { amountConfirmed: nextPriceAmount },
        });
      }

      if (
        hasPriceAmountUpdate ||
        Object.prototype.hasOwnProperty.call(data, 'priceType')
      ) {
        await tx.confirmedRegistrationImportChild.updateMany({
          where: { enrollmentId: id },
          data: {
            ...(hasPriceAmountUpdate && nextPriceAmount !== null
              ? { priceAmount: nextPriceAmount }
              : {}),
            ...(Object.prototype.hasOwnProperty.call(data, 'priceType')
              ? { priceType: data.priceType }
              : {}),
          },
        });
      }

      if (linkedPayment && hasPriceAmountUpdate) {
        const totals = await tx.enrollmentPaymentRecord.aggregate({
          where: { admissionPaymentId: linkedPayment.id }, _sum: { amountConfirmed: true },
        });
        await tx.admissionPayment.update({ where: { id: linkedPayment.id }, data: { amountConfirmed: totals._sum.amountConfirmed } });
      }

      if (linkedPaymentRecord?.importId) {
        const paymentTotal = await tx.enrollmentPaymentRecord.aggregate({
          where: { importId: linkedPaymentRecord.importId },
          _sum: { amountConfirmed: true },
        });
        const correctedTotal = paymentTotal._sum.amountConfirmed || 0;

        await tx.confirmedRegistrationImport.update({
          where: { id: linkedPaymentRecord.importId },
          data: { confirmedAmount: correctedTotal },
        });
        await tx.importActivityLog.create({
          data: {
            importId: linkedPaymentRecord.importId,
            action: 'PAYMENT_CORRECTED',
            message: `Updated payment details for ${currentEnrollment.student.firstName} ${currentEnrollment.student.lastName}`,
            metadata: {
              enrollmentId: id,
              priceType: Object.prototype.hasOwnProperty.call(data, 'priceType')
                ? data.priceType
                : currentEnrollment.priceType,
              amountConfirmed: hasPriceAmountUpdate
                ? nextPriceAmount
                : currentEnrollment.priceAmount,
              correctedImportTotal: correctedTotal,
            },
            actorId: sessionUser.userId,
          },
        });
      }

      if (currentEnrollment.classId && currentEnrollment.classId !== updatedEnrollment.classId) {
        const oldClass = await tx.class.findUnique({
          where: { id: currentEnrollment.classId },
          select: { students: true },
        });

        if (oldClass) {
          await tx.class.update({
            where: { id: currentEnrollment.classId },
            data: {
              students: oldClass.students.filter((studentId) => studentId !== currentEnrollment.studentId),
            },
          });
        }
      }

      if (updatedEnrollment.classId) {
        const newClass = await tx.class.findUnique({
          where: { id: updatedEnrollment.classId },
          select: { students: true },
        });

        if (newClass && !newClass.students.includes(updatedEnrollment.studentId)) {
          await tx.class.update({
            where: { id: updatedEnrollment.classId },
            data: {
              students: [...newClass.students, updatedEnrollment.studentId],
            },
          });
        }
      }

      // Record the same placement time as Admissions, even if the email later fails.
      if (shouldSendAssignmentNotification) {
        await tx.accessEvent.create({ data: {
          actorId: sessionUser.userId, targetId: updatedEnrollment.id, action: 'place',
          reason: 'Class assignment in Enrollments', before: { status: currentEnrollment.status },
          after: { action: 'place', classId: updatedEnrollment.classId },
        } });
      }
      return updatedEnrollment;
    }, { isolationLevel: 'Serializable' });

    console.log('[PUT /api/enrollments/:id] Updated enrollment. New classId:', enrollment.classId);
    let emailNotification = null;

    if (shouldSendAssignmentNotification && notificationStudentId && notificationClassId) {
      try {
        emailNotification = await sendEnrollmentAssignmentNotification(notificationStudentId, notificationClassId, {
          enrollmentId: enrollment.id,
          triggeredById: sessionUser.userId,
          ...placement,
        });
      } catch (emailError) {
        console.error('[PUT /api/enrollments/:id] Assignment saved, but email notification failed:', emailError);
        emailNotification = {
          success: false,
          error: emailError instanceof Error ? emailError.message : 'Email notification failed',
        };
      }
    }

    return NextResponse.json({
      ...enrollment,
      emailNotification,
    });
  } catch (error) {
    console.error('Error updating enrollment:', error);
    const message = error instanceof Error ? error.message : 'Failed to update enrollment';
    const status = message === 'Enrollment not found' ? 404 : 400;
    return NextResponse.json(
      { error: message },
      { status }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionUser = await getActiveSessionUser(request);

  if (!sessionUser) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    checkPermission(sessionUser.role, PERMISSIONS.DELETE_ENROLLMENT);
  } catch (error: any) {
    if (error.message.includes('does not have permission')) {
      return NextResponse.json(
        { error: 'Forbidden' },
        { status: 403 }
      );
    }
  }

  try {
    const removed = await prisma.programEnrollment.deleteMany({
      where: { id, NOT: { paymentRecords: { some: { admissionPaymentId: { not: null } } } } },
    });
    if (!removed.count) return NextResponse.json(
      { error: 'Record missing or linked to a confirmed purchase. Check Admissions before deleting.' }, { status: 409 }
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting enrollment:', error);
    return NextResponse.json(
      { error: 'Failed to delete enrollment' },
      { status: 500 }
    );
  }
}
