import prisma from '@/lib/prisma';
import { sendClassAssignmentEmail } from '@/lib/email';
import { formatGuardianName } from '@/lib/family-utils';
import { renderTemplateText, templateContainsHtml } from '@/lib/email-template-rendering';
import { MISSING_PREPARATION_TEMPLATE_ERROR } from '@/lib/course-email-template-requirements';

type NotificationRecipient = {
  email: string;
  name?: string;
  source: 'guardian' | 'legacy-parent' | 'student';
};

type NotificationOptions = {
  transfer?: boolean;
  placementChangedAt?: Date;
  enrollmentId?: string | null;
  triggeredById?: string | null;
  resendOfLogId?: string | null;
  recipientEmail?: string | null;
  manualResend?: boolean;
  expectedRecipients?: string[];
};

function normalizeEmail(value: string | null | undefined) {
  return (value || '').trim().toLowerCase();
}

function dedupeRecipients(recipients: NotificationRecipient[]) {
  const seen = new Set<string>();

  return recipients.filter((recipient) => {
    const email = normalizeEmail(recipient.email);
    if (!email || seen.has(email)) return false;
    seen.add(email);
    return true;
  });
}

type AssignmentStudent = {
  firstName: string; lastName: string; email?: string | null; parentEmail?: string | null;
  family: { isArchived: boolean; guardians: {
    isActive: boolean; needsReview: boolean; email: string | null; firstName: string; lastName: string;
  }[] } | null;
};

export function assignmentRecipients(student: AssignmentStudent) {
  const guardianRecipients: NotificationRecipient[] = (student.family?.isArchived ? [] : student.family?.guardians || [])
    .filter((guardian) => guardian.isActive && !guardian.needsReview && guardian.email?.trim())
    .map((guardian) => ({
      email: guardian.email as string,
      name: formatGuardianName(guardian.firstName, guardian.lastName) || 'Parent/Guardian',
      source: 'guardian' as const,
    }));

  const legacyParentRecipient: NotificationRecipient[] = !student.family && student.parentEmail?.trim()
    ? [{ email: student.parentEmail, name: 'Parent/Guardian', source: 'legacy-parent' as const }]
    : [];

  const parentRecipients = dedupeRecipients([...guardianRecipients, ...legacyParentRecipient]);
  const studentRecipients = dedupeRecipients(
    student.email?.trim()
      ? [{ email: student.email, name: `${student.firstName} ${student.lastName}`.trim(), source: 'student' as const }]
      : []
  );

  return { parentRecipients, studentRecipients: studentRecipients.filter(s =>
    !parentRecipients.some(p => normalizeEmail(p.email) === normalizeEmail(s.email))) };
}

// Compare roles as well as addresses. A changed contact should trigger another
// review, even if the change occurred between placement and dispatch.
export function assignmentAddresses(recipients: ReturnType<typeof assignmentRecipients>) {
  return [...recipients.parentRecipients.map(r => 'Guardian · ' + normalizeEmail(r.email)),
    ...recipients.studentRecipients.map(r => 'Student · ' + normalizeEmail(r.email))].sort();
}

function getAssignmentSubject(studentName: string) {
  return studentName ? `Class details for ${studentName}` : 'Class assignment details';
}

async function createEmailLogs({
  recipients,
  recipientRole,
  subject,
  studentId,
  classId,
  options,
  payload,
}: {
  recipients: NotificationRecipient[];
  recipientRole: 'parent' | 'student';
  subject: string;
  studentId: string;
  classId: string;
  options?: NotificationOptions;
  payload: Record<string, unknown>;
}) {
  return Promise.all(
    recipients.map((recipient) =>
      prisma.emailLog.create({
        data: {
          eventType: 'CLASS_ASSIGNMENT',
          status: 'QUEUED',
          ...(options?.placementChangedAt && { createdAt: new Date() }),
          recipientEmail: recipient.email,
          recipientName: recipient.name,
          recipientRole,
          subject,
          studentId,
          classId,
          enrollmentId: options?.enrollmentId || null,
          triggeredById: options?.triggeredById || null,
          payload: {
            ...payload,
            recipientSource: recipient.source,
            resendOfLogId: options?.resendOfLogId || null,
            manualResend: Boolean(options?.manualResend),
          },
        },
      })
    )
  );
}

async function updateEmailLogsWithResults(
  logs: { id: string; payload?: unknown }[],
  results: { success: boolean; messageId?: string; provider?: string; error?: string; fallbackError?: string; attemptedProviders?: string[] }[]
) {
  await Promise.all(
    logs.map((log, index) => {
      const result = results[index];
      const existingPayload = log.payload && typeof log.payload === 'object' && !Array.isArray(log.payload) ? log.payload : {};
      const providerPayload =
        result?.fallbackError || result?.attemptedProviders
          ? {
              ...existingPayload,
              providerFallbackError: result?.fallbackError || null,
              attemptedProviders: result?.attemptedProviders || [],
            }
          : undefined;

      return prisma.emailLog.update({
        where: { id: log.id },
        data: {
          status: result?.success ? 'SENT' : 'FAILED',
          provider: result?.provider || 'resend',
          providerMessageId: result?.messageId || null,
          error: result?.success ? null : result?.error || 'Email delivery failed',
          payload: providerPayload,
          sentAt: result?.success ? new Date() : null,
        },
      });
    })
  );
}

export async function sendEnrollmentAssignmentNotification(
  studentId: string,
  classId: string,
  options: NotificationOptions = {}
) {
  const [student, classData] = await Promise.all([
    prisma.student.findUnique({
      where: { id: studentId },
      include: {
        family: {
          include: {
            guardians: {
              orderBy: [
                { isPrimary: 'desc' },
                { createdAt: 'asc' },
              ],
            },
          },
        },
      },
    }),
    prisma.class.findUnique({
      where: { id: classId },
      include: {
        course: {
          include: {
            emailTemplate: true,
          },
        },
        program: true,
        teacher: true,
      },
    }),
  ]);

  if (!student) {
    return {
      success: false,
      error: 'Student not found for assignment notification',
      recipients: [],
      emailsSent: { parents: 0, students: 0 },
      emailsFailed: { parents: 0, students: 0 },
    };
  }

  if (!classData) {
    return {
      success: false,
      error: 'Class not found for assignment notification',
      recipients: [],
      emailsSent: { parents: 0, students: 0 },
      emailsFailed: { parents: 0, students: 0 },
    };
  }

  // Avoid sending an obsolete class link if another officer moved the learner.
  if (options.placementChangedAt && !await prisma.programEnrollment.count({ where: {
    id: options.enrollmentId, studentId, classId, status: 'ASSIGNED', placementChangedAt: options.placementChangedAt,
  } })) {
    return { success: false, error: 'Placement changed', recipients: [],
      emailsSent: { parents: 0, students: 0 }, emailsFailed: { parents: 0, students: 0 } };
  }
  const recipients = assignmentRecipients(student);
  if (options.expectedRecipients && JSON.stringify(options.expectedRecipients) !== JSON.stringify(assignmentAddresses(recipients))) {
    return { success: false, error: 'Assignment recipients changed', recipients: [],
      emailsSent: { parents: 0, students: 0 }, emailsFailed: { parents: 0, students: 0 } };
  }
  let { parentRecipients, studentRecipients } = recipients;

  const recipientEmail = normalizeEmail(options.recipientEmail);
  if (recipientEmail) {
    parentRecipients = parentRecipients.filter((recipient) => normalizeEmail(recipient.email) === recipientEmail);
    studentRecipients = studentRecipients.filter((recipient) => normalizeEmail(recipient.email) === recipientEmail);
  }

  const studentName = `${student.firstName} ${student.lastName}`.trim();
  const enrollmentDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const sharedEmailParams = {
    className: classData.name,
    courseName: classData.course.name,
    programName: classData.program.name,
    batch: classData.batch,
    slot: classData.slot,
    schedule: classData.schedule,
    instructorName: classData.teacher?.firstName || undefined,
    meetLink: classData.meetLink || undefined,
    enrollmentDate,
    studentName,
  };
  const preparationTemplate = classData.course.emailTemplate;

  if (!preparationTemplate?.isActive) {
    return {
      success: false,
      error: MISSING_PREPARATION_TEMPLATE_ERROR,
      recipients: [],
      emailsSent: { parents: 0, students: 0 },
      emailsFailed: { parents: 0, students: 0 },
    };
  }

  const templateContext = {
    recipientName: parentRecipients[0]?.name || 'Parent/Guardian',
    recipientRole: 'parent' as const,
    parentName: parentRecipients[0]?.name || 'Parent/Guardian',
    studentName,
    courseName: classData.course.name,
    className: classData.name,
    programName: classData.program.name,
    schedule: classData.schedule,
    tutorFirstName: classData.teacher?.firstName || 'your tutor',
    meetLink: classData.meetLink || 'Meet link will be shared by the academy team.',
    meetButton: classData.meetLink || 'Meet link will be shared by the academy team.',
  };
  const parentSubjectContext = {
    ...templateContext,
    recipientName: parentRecipients[0]?.name || templateContext.parentName,
    recipientRole: 'parent' as const,
  };
  const studentSubjectContext = {
    ...templateContext,
    recipientName: studentName || 'Student',
    recipientRole: 'student' as const,
  };
  const notice = 'These details replace the previous class assignment for {{studentName}}. Please use the new class information below.';
  const schedule = '{{className}} · {{schedule}}';
  const template = options.transfer ? {
    subject: 'Updated class details for {{studentName}}',
    body: (templateContainsHtml(preparationTemplate.body)
      ? '<p><strong>' + notice + '</strong></p><p>' + schedule + '</p>'
      : notice + '\n' + schedule + '\n\n') + preparationTemplate.body,
  } : preparationTemplate;
  const parentSubject = renderTemplateText(template.subject, parentSubjectContext) || getAssignmentSubject(studentName);
  const studentSubject = renderTemplateText(template.subject, studentSubjectContext) || getAssignmentSubject(studentName);
  const logPayload = {
    className: classData.name,
    courseName: classData.course.name,
    programName: classData.program.name,
    batch: classData.batch,
    slot: classData.slot,
    schedule: classData.schedule,
    meetLink: classData.meetLink || null,
    templateId: preparationTemplate.id,
    transfer: !!options.transfer,
  };

  const parentLogs = await createEmailLogs({
    recipients: parentRecipients,
    recipientRole: 'parent',
    subject: parentSubject,
    studentId,
    classId,
    options,
    payload: logPayload,
  });

  const studentLogs = await createEmailLogs({
    recipients: studentRecipients,
    recipientRole: 'student',
    subject: studentSubject,
    studentId,
    classId,
    options,
    payload: logPayload,
  });

  const parentEmailResults =
    parentRecipients.length > 0
      ? await sendClassAssignmentEmail({
          recipients: parentRecipients,
          ...sharedEmailParams,
          recipientType: 'parent',
          template: {
            subject: template.subject,
            body: template.body,
            context: templateContext,
          },
        })
      : [];

  const studentEmailResults =
    studentRecipients.length > 0
      ? await sendClassAssignmentEmail({
          recipients: studentRecipients,
          ...sharedEmailParams,
          recipientType: 'student',
          template: {
            subject: template.subject,
            body: template.body,
            context: templateContext,
          },
        })
      : [];

  await Promise.all([
    updateEmailLogsWithResults(parentLogs, parentEmailResults),
    updateEmailLogsWithResults(studentLogs, studentEmailResults),
  ]);

  const successfulParentEmails = parentEmailResults.filter((result) => result.success).length;
  const failedParentEmails = parentEmailResults.filter((result) => !result.success).length;
  const successfulStudentEmails = studentEmailResults.filter((result) => result.success).length;
  const failedStudentEmails = studentEmailResults.filter((result) => !result.success).length;
  const hasParentRecipient = parentRecipients.length > 0;
  const hasAnyFailure = failedParentEmails > 0 || failedStudentEmails > 0;

  if (!hasParentRecipient) {
    console.warn('[EnrollmentNotification] No parent/guardian recipient found.', {
      studentId,
      studentName,
      classId,
      className: classData.name,
    });
  }

  if (hasAnyFailure) {
    console.warn('[EnrollmentNotification] Some assignment emails failed.', {
      studentId,
      classId,
      parentEmailResults,
      studentEmailResults,
    });
  }

  const targetedRecipientSuccess = recipientEmail
    ? successfulParentEmails + successfulStudentEmails > 0
    : null;
  const parentRequirementMet = hasParentRecipient && successfulParentEmails > 0;
  const deliveryRequirementMet = targetedRecipientSuccess ?? parentRequirementMet;

  return {
    success: deliveryRequirementMet && !hasAnyFailure,
    error: !recipientEmail && !hasParentRecipient ? 'No parent/guardian email is available for this student' : undefined,
    recipients: [...parentRecipients, ...studentRecipients].map((recipient) => ({
      email: recipient.email,
      source: recipient.source,
    })),
    emailsSent: {
      parents: successfulParentEmails,
      students: successfulStudentEmails,
    },
    emailsFailed: {
      parents: failedParentEmails,
      students: failedStudentEmails,
    },
    providerResults: {
      parents: parentEmailResults,
      students: studentEmailResults,
    },
  };
}

// Call only after the transaction commits. A provider problem must never
// roll back a placement or cause a second placement on retry.
export async function notifyAdmissionsPlacement(placement: {
  studentId: string; classId: string; enrollmentId: string; triggeredById: string;
  expectedRecipients?: string[]; transfer?: boolean; placementChangedAt?: Date;
}) {
  const { studentId, classId, ...options } = placement;
  try {
    const result = await sendEnrollmentAssignmentNotification(studentId, classId, options);
    if (result.success) return 'Class email sent.';
    if (result.error === 'Assignment recipients changed') return 'Contacts changed. Email withheld. Check the family before sending.';
    if (!result.recipients.length) return 'Email not sent. Check the guardian email and course template.';
    if (result.emailsSent.parents || result.emailsSent.students) return 'Some emails need attention. Ask Admin to check Email Logs and guardian details.';
  } catch {
    return 'Email status unknown. Check Email Logs before resending.';
  }
  return 'Email failed. Ask Admin to check Email Logs.';
}
