import { Resend } from 'resend';
import {
  renderTemplateHtml,
  renderTemplateText,
  type PreparationTemplateContext,
} from '@/lib/email-template-rendering';

interface EmailRecipient {
  email: string;
  name?: string;
}

interface ClassAssignmentEmailParams {
  recipients: EmailRecipient[];
  className: string;
  courseName: string;
  programName: string;
  batch: number;
  slot: string;
  schedule: string;
  instructorName?: string;
  meetLink?: string;
  enrollmentDate: string;
  recipientType: 'teacher' | 'student' | 'parent';
  studentName?: string;
  template?: {
    subject: string;
    body: string;
    context: PreparationTemplateContext;
  };
}

interface TutorClassEmailParams {
  recipients: EmailRecipient[];
  className: string;
  courseName: string;
  programName: string;
  batch: number;
  slot: string;
  schedule: string;
  tutorName: string;
  meetLink?: string;
  assignedOn: string;
  studentNames: string[];
  emailType: 'assignment' | 'roster_update';
}

interface EmailResponse {
  success: boolean;
  messageId?: string;
  provider?: string;
  error?: string;
  fallbackError?: string;
  attemptedProviders?: string[];
}

interface UserInvitationEmailParams {
  recipient: EmailRecipient;
  inviterName: string;
  role: string;
  invitationUrl: string;
  expiresAt: string;
}

interface PasswordResetEmailParams {
  recipient: EmailRecipient;
  requestedByName?: string;
  resetUrl: string;
  expiresAt: string;
}

interface ParentPortalActivationEmailParams {
  recipient: EmailRecipient;
  activationUrl: string;
  expiresAt: string;
  accountExists: boolean;
}

interface CertificateEmailParams {
  recipient: EmailRecipient;
  studentName: string;
  courseName: string;
  certificateNumber: string;
  verificationUrl: string;
  subjectTemplate: string;
  messageTemplate: string;
  pdf: Uint8Array;
}

export interface PaidEnrollmentConfirmationEmailParams {
  recipient: EmailRecipient;
  programName: string;
  programYear: number;
  enrollments: Array<{
    studentName: string;
    batchNumber: number;
    priceLabel: string;
    amount: number;
  }>;
  totalAmount: number;
}

type EmailProvider = 'zeptomail' | 'resend' | 'disabled';

type BuiltEmail = {
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{
    filename: string;
    content: Uint8Array;
    mimeType: string;
  }>;
};

const EMAIL_PROVIDER = normalizeProvider(
  process.env.EMAIL_PROVIDER || (process.env.ZEPTOMAIL_SEND_MAIL_TOKEN ? 'zeptomail' : process.env.RESEND_API_KEY ? 'resend' : 'disabled')
);
const EMAIL_FALLBACK_PROVIDER = normalizeProvider(process.env.EMAIL_FALLBACK_PROVIDER || (EMAIL_PROVIDER === 'zeptomail' && process.env.RESEND_API_KEY ? 'resend' : undefined), undefined);
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL;
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO || process.env.RESEND_REPLY_TO_EMAIL;
const EMAIL_DELIVERY_ATTEMPTS = 3;
const ZEPTOMAIL_SEND_MAIL_TOKEN = normalizeZeptoMailToken(process.env.ZEPTOMAIL_SEND_MAIL_TOKEN);
const ZEPTOMAIL_API_URL = process.env.ZEPTOMAIL_API_URL || 'https://api.zeptomail.com/v1.1/email';
const ZEPTOMAIL_FROM = parseEmailIdentity(process.env.ZEPTOMAIL_FROM_EMAIL || EMAIL_FROM);
const ZEPTOMAIL_FROM_NAME = process.env.ZEPTOMAIL_FROM_NAME || ZEPTOMAIL_FROM.name || '9jacodekids Academy';
const ZEPTOMAIL_REPLY_TO = parseEmailIdentity(process.env.ZEPTOMAIL_REPLY_TO_EMAIL || EMAIL_REPLY_TO);

const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;

function normalizeProvider(value: string | undefined, defaultValue: EmailProvider = 'disabled'): EmailProvider {
  const normalized = (value || '').trim().toLowerCase();
  if (normalized === 'zeptomail' || normalized === 'resend' || normalized === 'disabled') {
    return normalized;
  }
  return defaultValue;
}

function parseEmailIdentity(value?: string | null): { email?: string; name?: string } {
  const raw = (value || '').trim();
  if (!raw) return {};

  const match = raw.match(/^(.+?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].trim().replace(/^["']|["']$/g, '') || undefined,
      email: match[2].trim(),
    };
  }

  return { email: raw };
}

function getProviderAttempts(): EmailProvider[] {
  if (EMAIL_PROVIDER === 'disabled') return ['disabled'];
  const providers: EmailProvider[] = [EMAIL_PROVIDER];

  if (EMAIL_FALLBACK_PROVIDER && EMAIL_FALLBACK_PROVIDER !== 'disabled' && EMAIL_FALLBACK_PROVIDER !== EMAIL_PROVIDER) {
    providers.push(EMAIL_FALLBACK_PROVIDER);
  }

  return providers;
}

function getDeliveryError(error: unknown, fallbackMessage: string): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return fallbackMessage;
}

function normalizeZeptoMailToken(value?: string | null): string | undefined {
  const token = (value || '').trim();
  if (!token) return undefined;

  return token.replace(/^zoho-enczapikey\s+/i, '').trim();
}

function escapeHtml(value: string | undefined): string {
  if (!value) return '';

  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function sendViaResend(recipient: EmailRecipient, email: BuiltEmail): Promise<EmailResponse> {
  if (!resend || !EMAIL_FROM) {
    return {
      success: false,
      provider: 'resend',
      error: `Resend is not configured. Message not sent to ${recipient.email}.`,
    };
  }

  const { data, error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: [recipient.email],
    subject: email.subject,
    html: email.html,
    text: email.text,
    ...(EMAIL_REPLY_TO ? { replyTo: EMAIL_REPLY_TO } : {}),
    ...(email.attachments?.length
      ? {
          attachments: email.attachments.map((attachment) => ({
            filename: attachment.filename,
            content: Buffer.from(attachment.content),
          })),
        }
      : {}),
  });

  if (error) {
    return {
      success: false,
      provider: 'resend',
      error: getDeliveryError(error, 'Resend delivery failed'),
    };
  }

  return {
    success: true,
    provider: 'resend',
    messageId: data?.id,
  };
}

function getZeptoMailMessageId(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const payload = data as Record<string, unknown>;

  if (typeof payload.request_id === 'string') return payload.request_id;
  if (typeof payload.requestId === 'string') return payload.requestId;
  if (typeof payload.messageId === 'string') return payload.messageId;
  if (typeof payload.message_id === 'string') return payload.message_id;

  return undefined;
}

function getZeptoMailError(data: unknown, fallback: string): string {
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (typeof data !== 'object') return fallback;

  const payload = data as Record<string, unknown>;
  if (typeof payload.message === 'string') return payload.message;

  const error = payload.error;
  if (error && typeof error === 'object') {
    const errorPayload = error as Record<string, unknown>;
    if (typeof errorPayload.message === 'string') return errorPayload.message;
    if (Array.isArray(errorPayload.details)) {
      const details = errorPayload.details
        .map((detail) => {
          if (!detail || typeof detail !== 'object') return null;
          const detailPayload = detail as Record<string, unknown>;
          return typeof detailPayload.message === 'string' ? detailPayload.message : null;
        })
        .filter(Boolean)
        .join('; ');

      if (details) return details;
    }
  }

  return fallback;
}

async function sendViaZeptoMail(recipient: EmailRecipient, email: BuiltEmail): Promise<EmailResponse> {
  if (!ZEPTOMAIL_SEND_MAIL_TOKEN || !ZEPTOMAIL_FROM.email) {
    return {
      success: false,
      provider: 'zeptomail',
      error: `ZeptoMail is not configured. Message not sent to ${recipient.email}.`,
    };
  }

  const response = await fetch(ZEPTOMAIL_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Zoho-enczapikey ${ZEPTOMAIL_SEND_MAIL_TOKEN}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      from: {
        address: ZEPTOMAIL_FROM.email,
        name: ZEPTOMAIL_FROM_NAME,
      },
      to: [
        {
          email_address: {
            address: recipient.email,
            name: recipient.name || recipient.email,
          },
        },
      ],
      subject: email.subject,
      htmlbody: email.html,
      textbody: email.text,
      ...(email.attachments?.length
        ? {
            attachments: email.attachments.map((attachment) => ({
              name: attachment.filename,
              mime_type: attachment.mimeType,
              content: Buffer.from(attachment.content).toString('base64'),
            })),
          }
        : {}),
      ...(ZEPTOMAIL_REPLY_TO.email
        ? {
            reply_to: [
              {
                address: ZEPTOMAIL_REPLY_TO.email,
                ...(ZEPTOMAIL_REPLY_TO.name ? { name: ZEPTOMAIL_REPLY_TO.name } : {}),
              },
            ],
          }
        : {}),
    }),
  });

  const text = await response.text();
  let data: unknown = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    return {
      success: false,
      provider: 'zeptomail',
      error: getZeptoMailError(data, text || `ZeptoMail delivery failed with status ${response.status}`),
    };
  }

  return {
    success: true,
    provider: 'zeptomail',
    messageId: getZeptoMailMessageId(data),
  };
}

async function sendViaProvider(provider: EmailProvider, recipient: EmailRecipient, email: BuiltEmail): Promise<EmailResponse> {
  if (provider === 'disabled') {
    return {
      success: false,
      provider: 'disabled',
      error: `Email delivery disabled. Message not sent to ${recipient.email}.`,
    };
  }

  if (provider === 'zeptomail') {
    return sendViaZeptoMail(recipient, email);
  }

  return sendViaResend(recipient, email);
}

async function sendWithRetries(
  provider: EmailProvider,
  recipient: EmailRecipient,
  email: BuiltEmail,
  attempts: number
): Promise<EmailResponse> {
  let lastError = 'Email delivery failed';

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await sendViaProvider(provider, recipient, email);
      if (result.success) return result;

      lastError = result.error || lastError;
      console.error('[Email] Provider delivery failed:', {
        provider,
        recipient: recipient.email,
        attempt,
        error: result.error,
      });
    } catch (error) {
      lastError = getDeliveryError(error, 'Unexpected email delivery error');
      console.error('[Email] Provider delivery error:', {
        provider,
        recipient: recipient.email,
        attempt,
        error,
      });
    }

    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 400));
    }
  }

  return {
    success: false,
    provider,
    error: lastError,
  };
}

async function sendTransactionalEmail(recipient: EmailRecipient, email: BuiltEmail): Promise<EmailResponse> {
  const providers = getProviderAttempts();
  const attemptedProviders: string[] = [];
  let primaryError: string | undefined;

  for (const provider of providers) {
    attemptedProviders.push(provider);
    const attempts = provider === EMAIL_PROVIDER ? EMAIL_DELIVERY_ATTEMPTS : 1;
    const result = await sendWithRetries(provider, recipient, email, attempts);

    if (result.success) {
      return {
        ...result,
        attemptedProviders,
        ...(primaryError ? { fallbackError: primaryError } : {}),
      };
    }

    if (!primaryError) {
      primaryError = result.error || `${provider} delivery failed`;
    }
  }

  return {
    success: false,
    provider: providers[providers.length - 1],
    attemptedProviders,
    error: primaryError || 'Email delivery failed after retries',
  };
}

function getSubject(params: ClassAssignmentEmailParams): string {
  if (params.recipientType === 'teacher') {
    return `Tutor assignment: ${params.className}`;
  }

  if (params.template) {
    const subject = renderTemplateText(params.template.subject, params.template.context).trim();
    if (subject) return subject;
  }

  return params.studentName
    ? `Class details for ${params.studentName}`
    : `Class details for ${params.className}`;
}

function getIntro(params: ClassAssignmentEmailParams, recipient: EmailRecipient): string {
  const recipientName = recipient.name ? ` ${recipient.name}` : '';

  if (params.recipientType === 'teacher') {
    return `Hello${recipientName}, you have been assigned as a tutor for a class at 9jacodekids Academy.`;
  }

  return params.studentName
    ? `Hello${recipientName}, ${params.studentName} has been assigned to a class at 9jacodekids Academy.`
    : `Hello${recipientName}, your child has been assigned to a class at 9jacodekids Academy.`;
}

function buildClassAssignmentEmail(params: ClassAssignmentEmailParams, recipient: EmailRecipient) {
  if (params.template) {
    const recipientRole: PreparationTemplateContext['recipientRole'] =
      params.recipientType === 'student' ? 'student' : 'parent';
    const recipientName =
      recipientRole === 'student'
        ? recipient.name || params.studentName || 'Student'
        : recipient.name || params.template.context.parentName || 'Parent/Guardian';
    const context = {
      ...params.template.context,
      recipientName,
      recipientRole,
      parentName:
        params.recipientType === 'parent'
          ? recipient.name || params.template.context.parentName || 'Parent/Guardian'
          : params.template.context.parentName || 'Parent/Guardian',
    };
    const subject = renderTemplateText(params.template.subject, context).trim() || getSubject(params);
    const safeSubject = escapeHtml(subject);
    const htmlBody = renderTemplateHtml(params.template.body, context);
    const textBody = renderTemplateText(params.template.body, context);

    const html = `
      <div style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
        <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
          <div style="background:#06244a;border-radius:18px;padding:24px;color:#ffffff;">
            <div style="font-size:22px;font-weight:800;letter-spacing:.2px;">9jacodekids Academy</div>
            <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Class Management System</div>
          </div>

          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;margin-top:18px;padding:28px;">
            <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#0f172a;">${safeSubject}</h1>
            ${htmlBody}
          </div>

          <p style="margin:18px 0 0;text-align:center;color:#94a3b8;font-size:12px;">
            Sent by 9jacodekids Academy.
          </p>
        </div>
      </div>
    `;

    const text = ['9jacodekids Academy', '', subject, '', textBody].join('\n');

    return { subject, html, text };
  }

  const safeClassName = escapeHtml(params.className);
  const safeCourseName = escapeHtml(params.courseName);
  const safeProgramName = escapeHtml(params.programName);
  const safeSlot = escapeHtml(params.slot);
  const safeSchedule = escapeHtml(params.schedule);
  const safeInstructorName = escapeHtml(params.instructorName || 'To be assigned');
  const safeMeetLink = escapeHtml(params.meetLink);
  const safeIntro = escapeHtml(getIntro(params, recipient));
  const safeEnrollmentDate = escapeHtml(params.enrollmentDate);
  const safeStudentName = escapeHtml(params.studentName);

  const meetLinkHtml = params.meetLink
    ? `<a href="${safeMeetLink}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">Join Google Meet</a>`
    : '<span style="color:#64748b;">Meet link will be shared by the academy team.</span>';

  const html = `
    <div style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
        <div style="background:#06244a;border-radius:18px;padding:24px;color:#ffffff;">
          <div style="font-size:22px;font-weight:800;letter-spacing:.2px;">9jacodekids Academy</div>
          <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Class Management System</div>
        </div>

        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;margin-top:18px;padding:28px;">
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#0f172a;">${safeClassName}</h1>
          <p style="margin:0 0 22px;color:#475569;font-size:15px;line-height:1.65;">${safeIntro}</p>

          <div style="border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Student</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeStudentName || 'Not provided'}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Course</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeCourseName}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Program</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeProgramName}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Batch / Slot</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">Batch ${params.batch} · ${safeSlot}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Schedule</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeSchedule}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Tutor</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeInstructorName}</div>
            </div>
            <div style="display:flex;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Assigned On</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeEnrollmentDate}</div>
            </div>
          </div>

          <div style="margin-top:24px;">${meetLinkHtml}</div>

          ${
            params.meetLink
              ? `<p style="margin:18px 0 0;color:#475569;font-size:13px;line-height:1.6;">Meet link: <a href="${safeMeetLink}" style="color:#2563eb;">${safeMeetLink}</a></p>`
              : ''
          }

        </div>

        <p style="margin:18px 0 0;text-align:center;color:#94a3b8;font-size:12px;">
          Sent by 9jacodekids Academy.
        </p>
      </div>
    </div>
  `;

  const text = [
    '9jacodekids Academy',
    '',
    getIntro(params, recipient),
    '',
    params.studentName ? `Student: ${params.studentName}` : '',
    `Class: ${params.className}`,
    `Course: ${params.courseName}`,
    `Program: ${params.programName}`,
    `Batch / Slot: Batch ${params.batch} - ${params.slot}`,
    `Schedule: ${params.schedule}`,
    `Tutor: ${params.instructorName || 'To be assigned'}`,
    `Assigned On: ${params.enrollmentDate}`,
    params.meetLink ? `Google Meet: ${params.meetLink}` : 'Google Meet: Link will be shared by the academy team.',
  ].join('\n');

  return { subject: getSubject(params), html, text };
}

export async function sendClassAssignmentEmail(
  params: ClassAssignmentEmailParams
): Promise<EmailResponse[]> {
  if (!params.recipients || params.recipients.length === 0) {
    console.warn('[Email] No recipients provided');
    return [{ success: false, error: 'No recipients provided' }];
  }

  const responses = await Promise.all(
    params.recipients.map(async (recipient) => {
      const email = buildClassAssignmentEmail(params, recipient);
      return sendTransactionalEmail(recipient, email);
    })
  );

  return responses;
}

function buildTutorClassEmail(params: TutorClassEmailParams, recipient: EmailRecipient): BuiltEmail {
  const subject =
    params.emailType === 'roster_update'
      ? `Updated class roster: ${params.className}`
      : `Tutor assignment: ${params.className}`;
  const safeClassName = escapeHtml(params.className);
  const safeCourseName = escapeHtml(params.courseName);
  const safeProgramName = escapeHtml(params.programName);
  const safeSlot = escapeHtml(params.slot);
  const safeSchedule = escapeHtml(params.schedule);
  const safeTutorName = escapeHtml(recipient.name || params.tutorName);
  const safeMeetLink = escapeHtml(params.meetLink);
  const safeAssignedOn = escapeHtml(params.assignedOn);
  const safeStudentNames = params.studentNames.map((name) => escapeHtml(name));
  const rosterCount = safeStudentNames.length;
  const intro =
    params.emailType === 'roster_update'
      ? `Hello ${safeTutorName}, here is the current student roster for your class at 9jacodekids Academy.`
      : `Hello ${safeTutorName}, you have been assigned as a tutor for a class at 9jacodekids Academy.`;
  const rosterHtml = rosterCount
    ? `
      <ol style="margin:12px 0 0;padding-left:24px;color:#0f172a;font-size:14px;line-height:1.8;">
        ${safeStudentNames.map((name) => `<li style="padding-left:4px;">${name}</li>`).join('')}
      </ol>
    `
    : '<p style="margin:12px 0 0;color:#64748b;font-size:14px;line-height:1.6;">No students are currently assigned to this class.</p>';
  const meetLinkHtml = params.meetLink
    ? `<a href="${safeMeetLink}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">Join Google Meet</a>`
    : '<span style="color:#64748b;">Meet link will be shared by the academy team.</span>';

  const html = `
    <div style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
        <div style="background:#06244a;border-radius:18px;padding:24px;color:#ffffff;">
          <div style="font-size:22px;font-weight:800;letter-spacing:.2px;">9jacodekids Academy</div>
          <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Class Management System</div>
        </div>

        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;margin-top:18px;padding:28px;">
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#0f172a;">${safeClassName}</h1>
          <p style="margin:0 0 22px;color:#475569;font-size:15px;line-height:1.65;">${intro}</p>

          <div style="border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Course</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeCourseName}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Program</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeProgramName}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Batch / Slot</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">Batch ${params.batch} · ${safeSlot}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Schedule</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeSchedule}</div>
            </div>
            <div style="display:flex;border-bottom:1px solid #e2e8f0;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">Tutor</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeTutorName}</div>
            </div>
            <div style="display:flex;">
              <div style="width:42%;background:#f8fafc;padding:12px 14px;color:#64748b;font-size:13px;font-weight:700;">${params.emailType === 'roster_update' ? 'Roster Sent On' : 'Assigned On'}</div>
              <div style="padding:12px 14px;font-size:14px;font-weight:700;">${safeAssignedOn}</div>
            </div>
          </div>

          <div style="margin-top:24px;border:1px solid #dbeafe;border-radius:14px;background:#eff6ff;padding:18px;">
            <h2 style="margin:0;color:#1e3a8a;font-size:17px;line-height:1.4;">Current students (${rosterCount})</h2>
            ${rosterHtml}
            <p style="margin:14px 0 0;color:#64748b;font-size:12px;line-height:1.6;">
              This roster reflects the students assigned to the class at the time this email was sent.
            </p>
          </div>

          <div style="margin-top:24px;">${meetLinkHtml}</div>
          ${
            params.meetLink
              ? `<p style="margin:18px 0 0;color:#475569;font-size:13px;line-height:1.6;">Meet link: <a href="${safeMeetLink}" style="color:#2563eb;">${safeMeetLink}</a></p>`
              : ''
          }
        </div>

        <p style="margin:18px 0 0;text-align:center;color:#94a3b8;font-size:12px;">
          Sent by 9jacodekids Academy.
        </p>
      </div>
    </div>
  `;

  const rosterText = params.studentNames.length
    ? params.studentNames.map((name, index) => `${index + 1}. ${name}`).join('\n')
    : 'No students are currently assigned to this class.';
  const text = [
    '9jacodekids Academy',
    '',
    params.emailType === 'roster_update'
      ? `Hello ${recipient.name || params.tutorName}, here is the current student roster for your class at 9jacodekids Academy.`
      : `Hello ${recipient.name || params.tutorName}, you have been assigned as a tutor for a class at 9jacodekids Academy.`,
    '',
    `Class: ${params.className}`,
    `Course: ${params.courseName}`,
    `Program: ${params.programName}`,
    `Batch / Slot: Batch ${params.batch} - ${params.slot}`,
    `Schedule: ${params.schedule}`,
    `Tutor: ${recipient.name || params.tutorName}`,
    `${params.emailType === 'roster_update' ? 'Roster Sent On' : 'Assigned On'}: ${params.assignedOn}`,
    '',
    `Current students (${params.studentNames.length})`,
    rosterText,
    '',
    'This roster reflects the students assigned to the class at the time this email was sent.',
    params.meetLink ? `Google Meet: ${params.meetLink}` : 'Google Meet: Link will be shared by the academy team.',
  ].join('\n');

  return { subject, html, text };
}

export async function sendTutorClassEmail(
  params: TutorClassEmailParams
): Promise<EmailResponse[]> {
  if (!params.recipients || params.recipients.length === 0) {
    console.warn('[Email] No tutor recipients provided');
    return [{ success: false, error: 'No tutor recipients provided' }];
  }

  return Promise.all(
    params.recipients.map(async (recipient) => {
      const email = buildTutorClassEmail(params, recipient);
      return sendTransactionalEmail(recipient, email);
    })
  );
}

function buildUserInvitationEmail(params: UserInvitationEmailParams) {
  const safeName = escapeHtml(params.recipient.name || 'there');
  const safeInviterName = escapeHtml(params.inviterName);
  const safeRole = escapeHtml(params.role.charAt(0) + params.role.slice(1).toLowerCase());
  const safeInvitationUrl = escapeHtml(params.invitationUrl);
  const safeExpiresAt = escapeHtml(params.expiresAt);

  const subject = 'Your 9jacodekids Academy invitation';
  const html = `
    <div style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
        <div style="background:#06244a;border-radius:18px;padding:24px;color:#ffffff;">
          <div style="font-size:22px;font-weight:800;letter-spacing:.2px;">9jacodekids Academy</div>
          <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Class Management System</div>
        </div>

        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;margin-top:18px;padding:28px;">
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#0f172a;">You're invited</h1>
          <p style="margin:0 0 18px;color:#475569;font-size:15px;line-height:1.65;">
            Hello ${safeName}, ${safeInviterName} invited you to join the 9jacodekids Academy Class Management System as ${safeRole}.
          </p>
          <p style="margin:0 0 22px;color:#475569;font-size:15px;line-height:1.65;">
            Use the button below to create your account password. This invite expires on ${safeExpiresAt}.
          </p>
          <a href="${safeInvitationUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">Accept Invitation</a>
          <p style="margin:18px 0 0;color:#475569;font-size:13px;line-height:1.6;">
            Invite link: <a href="${safeInvitationUrl}" style="color:#2563eb;">${safeInvitationUrl}</a>
          </p>
        </div>

        <p style="margin:18px 0 0;text-align:center;color:#94a3b8;font-size:12px;">
          Sent by 9jacodekids Academy.
        </p>
      </div>
    </div>
  `;

  const text = [
    '9jacodekids Academy',
    '',
    `Hello ${params.recipient.name || 'there'},`,
    `${params.inviterName} invited you to join the 9jacodekids Academy Class Management System as ${params.role}.`,
    '',
    `Accept invitation: ${params.invitationUrl}`,
    `Expires: ${params.expiresAt}`,
  ].join('\n');

  return { subject, html, text };
}

export async function sendUserInvitationEmail(params: UserInvitationEmailParams): Promise<EmailResponse> {
  const email = buildUserInvitationEmail(params);
  return sendTransactionalEmail(params.recipient, email);
}

function buildParentPortalActivationEmail(params: ParentPortalActivationEmailParams) {
  const safeName = escapeHtml(params.recipient.name || 'there');
  const safeActivationUrl = escapeHtml(params.activationUrl);
  const safeExpiresAt = escapeHtml(params.expiresAt);
  const actionLabel = params.accountExists ? 'Connect Parent Access' : 'Set Up Parent Portal';
  const subject = 'Set up your 9jacodekids parent portal';
  const accountCopy = params.accountExists
    ? 'You already have a 9jacodekids Academy login. Use this secure link to connect your parent access, then sign in with your existing password.'
    : 'Use this secure link to confirm your email and create your parent portal password.';

  const html = `
    <div style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
        <div style="background:#06244a;border-radius:18px;padding:24px;color:#ffffff;">
          <div style="font-size:22px;font-weight:800;letter-spacing:.2px;">9jacodekids Academy</div>
          <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Parent Portal</div>
        </div>
        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;margin-top:18px;padding:28px;">
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#0f172a;">Your child’s learning, in one place</h1>
          <p style="margin:0 0 18px;color:#475569;font-size:15px;line-height:1.65;">Hello ${safeName},</p>
          <p style="margin:0 0 22px;color:#475569;font-size:15px;line-height:1.65;">${accountCopy}</p>
          <a href="${safeActivationUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">${actionLabel}</a>
          <p style="margin:18px 0 0;color:#475569;font-size:13px;line-height:1.6;">
            This link expires on ${safeExpiresAt}. If you did not request it, you can ignore this email.
          </p>
          <p style="margin:14px 0 0;color:#475569;font-size:13px;line-height:1.6;">
            Link: <a href="${safeActivationUrl}" style="color:#2563eb;">${safeActivationUrl}</a>
          </p>
        </div>
        <p style="margin:18px 0 0;text-align:center;color:#94a3b8;font-size:12px;">Sent by 9jacodekids Academy.</p>
      </div>
    </div>
  `;

  const text = [
    '9jacodekids Academy Parent Portal',
    '',
    `Hello ${params.recipient.name || 'there'},`,
    accountCopy,
    '',
    `${actionLabel}: ${params.activationUrl}`,
    `Expires: ${params.expiresAt}`,
    '',
    'If you did not request this link, you can ignore this email.',
  ].join('\n');

  return { subject, html, text };
}

export async function sendParentPortalActivationEmail(
  params: ParentPortalActivationEmailParams
): Promise<EmailResponse> {
  return sendTransactionalEmail(params.recipient, buildParentPortalActivationEmail(params));
}

export function sendRegistrationAccessEmail(email: string, link: string) {
  const subject = 'Review your registration · 9jacodekids';
  const intro = 'Use this private link to review your registration on the 9jacodekids staging site.';
  const expiry = 'This link works once and expires in 30 minutes. If you did not request it, you can ignore this email.';
  return sendTransactionalEmail({ email }, {
    subject, text: [intro, link, expiry].join('\n\n'),
    html: '<div style="font:16px/1.6 Arial,sans-serif;color:#102447"><strong>9jacodekids Academy</strong><p>' +
      intro + '</p><p><a style="color:#194bc7" href="' + escapeHtml(link) + '">Review registration</a></p><p>' + expiry + '</p></div>',
  });
}

function buildPasswordResetEmail(params: PasswordResetEmailParams) {
  const safeName = escapeHtml(params.recipient.name || 'there');
  const requestText = params.requestedByName
    ? params.requestedByName + ' requested a password reset for your 9jacodekids Academy account.'
    : 'We received a request to reset your 9jacodekids Academy password.';
  const safeResetUrl = escapeHtml(params.resetUrl);
  const safeExpiresAt = escapeHtml(params.expiresAt);

  const subject = 'Reset your 9jacodekids Academy password';
  const html = `
    <div style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
        <div style="background:#06244a;border-radius:18px;padding:24px;color:#ffffff;">
          <div style="font-size:22px;font-weight:800;letter-spacing:.2px;">9jacodekids Academy</div>
          <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Class Management System</div>
        </div>

        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;margin-top:18px;padding:28px;">
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#0f172a;">Reset your password</h1>
          <p style="margin:0 0 18px;color:#475569;font-size:15px;line-height:1.65;">
            Hello ${safeName}, ${escapeHtml(requestText)}
          </p>
          <p style="margin:0 0 22px;color:#475569;font-size:15px;line-height:1.65;">
            This one-time link is valid for 15 minutes, until ${safeExpiresAt}.
          </p>
          <a href="${safeResetUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">Reset Password</a>
          <p style="margin:18px 0 0;color:#475569;font-size:13px;line-height:1.6;">
            Reset link: <a href="${safeResetUrl}" style="color:#2563eb;word-break:break-all;">${safeResetUrl}</a>
          </p>
          <p style="margin:18px 0 0;color:#64748b;font-size:13px;line-height:1.6;">
            If you did not request this, ignore this email. Your password will not change.
          </p>
        </div>

        <p style="margin:18px 0 0;text-align:center;color:#94a3b8;font-size:12px;">
          Sent by 9jacodekids Academy.
        </p>
      </div>
    </div>
  `;

  const text = [
    '9jacodekids Academy',
    '',
    `Hello ${params.recipient.name || 'there'},`,
    requestText,
    '',
    `Reset password: ${params.resetUrl}`,
    `Expires: ${params.expiresAt}`,
    '',
    'If you did not request this, ignore this email. Your password will not change.',
  ].join('\n');

  return { subject, html, text };
}

export function sendPasswordChangedEmail(recipient: EmailRecipient) {
  const subject = 'Your 9jacodekids Academy password was changed';
  const text = 'Your password was reset and all devices were signed out. Your two-factor authentication settings have not changed. If this was not you, contact your academy administrator immediately.';
  return sendTransactionalEmail(recipient, { subject, text, html: `<h2>${subject}</h2><p>${text}</p>` });
}

export async function sendPasswordResetEmail(params: PasswordResetEmailParams): Promise<EmailResponse> {
  const email = buildPasswordResetEmail(params);
  return sendTransactionalEmail(params.recipient, email);
}

function renderCertificateText(template: string, params: CertificateEmailParams) {
  return template
    .replace(/{{studentName}}/g, params.studentName)
    .replace(/{{courseName}}/g, params.courseName)
    .replace(/{{certificateNumber}}/g, params.certificateNumber)
    .replace(/{{verificationUrl}}/g, params.verificationUrl);
}

export async function sendCertificateEmail(params: CertificateEmailParams): Promise<EmailResponse> {
  const subject = renderCertificateText(params.subjectTemplate, params).trim() || `Your certificate - ${params.courseName}`;
  const message = renderCertificateText(params.messageTemplate, params);
  const safeName = escapeHtml(params.recipient.name || 'there');
  const safeMessage = escapeHtml(message).replace(/\n/g, '<br>');
  const safeVerificationUrl = escapeHtml(params.verificationUrl);
  const html = `
    <div style="margin:0;padding:0;background:#f8fafc;font-family:Arial,sans-serif;color:#0f172a;">
      <div style="max-width:640px;margin:0 auto;padding:32px 20px;">
        <div style="background:#06244a;border-radius:16px;padding:24px;color:#fff;">
          <div style="font-size:22px;font-weight:800;">9jacodekids Academy</div>
          <div style="margin-top:6px;color:#bfdbfe;font-size:14px;">Certificate of completion</div>
        </div>
        <div style="background:#fff;border:1px solid #e2e8f0;border-radius:16px;margin-top:18px;padding:28px;">
          <h1 style="margin:0 0 14px;font-size:24px;">Congratulations, ${safeName}</h1>
          <p style="margin:0;color:#475569;font-size:15px;line-height:1.7;">${safeMessage}</p>
          <p style="margin:22px 0 0;color:#475569;font-size:14px;">Certificate number: <strong>${escapeHtml(params.certificateNumber)}</strong></p>
          <a href="${safeVerificationUrl}" style="display:inline-block;margin-top:18px;background:#2563eb;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">Verify certificate</a>
          <p style="margin:18px 0 0;color:#64748b;font-size:13px;">The certificate PDF is attached to this email.</p>
        </div>
      </div>
    </div>`;
  const text = [`Hello ${params.recipient.name || 'there'},`, '', message, '', `Certificate: ${params.certificateNumber}`, `Verify: ${params.verificationUrl}`].join('\n');

  return sendTransactionalEmail(params.recipient, {
    subject,
    html,
    text,
    attachments: [{
      filename: `${params.certificateNumber}.pdf`,
      content: params.pdf,
      mimeType: 'application/pdf',
    }],
  });
}

export async function sendPaidEnrollmentConfirmationEmail(
  params: PaidEnrollmentConfirmationEmailParams
): Promise<EmailResponse> {
  return sendTransactionalEmail(params.recipient, buildPaidEnrollmentConfirmationEmail(params));
}

export function buildPaidEnrollmentConfirmationEmail(
  params: PaidEnrollmentConfirmationEmailParams
): BuiltEmail {
  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  });
  const subject = `Enrollment confirmed: ${params.programName}`;
  const enrollmentCards = params.enrollments.map((enrollment) => `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border:1px solid #dbe3ef;border-collapse:collapse;margin:0 0 12px;">
      <tr>
        <td colspan="2" style="padding:12px 14px;background:#eff6ff;font-size:15px;font-weight:700;color:#0f172a;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(enrollment.studentName)}</td>
      </tr>
      <tr>
        <td style="width:38%;padding:10px 14px;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Batch</td>
        <td style="width:62%;padding:10px 14px;border-top:1px solid #e2e8f0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;">Batch ${enrollment.batchNumber}</td>
      </tr>
      <tr>
        <td style="padding:10px 14px;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Price</td>
        <td style="padding:10px 14px;border-top:1px solid #e2e8f0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(enrollment.priceLabel)}</td>
      </tr>
      <tr>
        <td style="padding:10px 14px;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Amount</td>
        <td style="padding:10px 14px;border-top:1px solid #e2e8f0;color:#0f172a;font-size:14px;font-weight:700;text-align:right;white-space:nowrap;">${money.format(enrollment.amount)}</td>
      </tr>
    </table>
  `).join('');
  const textRows = params.enrollments
    .map((enrollment) => `${enrollment.studentName} - Batch ${enrollment.batchNumber} - ${enrollment.priceLabel} - ${money.format(enrollment.amount)}`)
    .join('\n');
  const greeting = params.recipient.name ? `Hello ${escapeHtml(params.recipient.name)},` : 'Hello,';

  return {
    subject,
    html: `
      <div style="width:100%;box-sizing:border-box;margin:0;background:#f8fafc;padding:16px 8px;font-family:Arial,sans-serif;color:#0f172a;">
        <div style="width:100%;max-width:640px;box-sizing:border-box;margin:0 auto;border:1px solid #dbe3ef;background:#ffffff;">
          <div style="background:#092b57;padding:20px;color:#ffffff;">
            <div style="font-size:22px;font-weight:700;">9jacodekids Academy</div>
            <div style="margin-top:6px;font-size:14px;color:#dbeafe;">Confirmed paid enrollment</div>
          </div>
          <div style="padding:20px;">
            <p style="margin:0 0 16px;font-size:16px;">${greeting}</p>
            <p style="margin:0 0 20px;line-height:1.6;color:#334155;">We have confirmed the following enrollment${params.enrollments.length === 1 ? '' : 's'} for ${escapeHtml(params.programName)} ${params.programYear}.</p>
            ${enrollmentCards}
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:collapse;background:#f8fafc;">
              <tr>
                <td style="padding:14px;font-size:15px;font-weight:700;color:#0f172a;">Total confirmed</td>
                <td style="padding:14px;font-size:15px;font-weight:700;color:#0f172a;text-align:right;white-space:nowrap;">${money.format(params.totalAmount)}</td>
              </tr>
            </table>
            <p style="margin:22px 0 0;line-height:1.6;color:#475569;">Class assignment and meeting details will be sent separately when placement is complete.</p>
          </div>
        </div>
      </div>
    `,
    text: `${params.recipient.name ? `Hello ${params.recipient.name},` : 'Hello,'}\n\nWe have confirmed the following enrollment${params.enrollments.length === 1 ? '' : 's'} for ${params.programName} ${params.programYear}.\n\n${textRows}\n\nTotal confirmed: ${money.format(params.totalAmount)}\n\nClass assignment and meeting details will be sent separately when placement is complete.`,
  };
}

/**
 * Prepare recipients for class assignment notification.
 */
export function prepareClassAssignmentRecipients(
  teacherName: string | null | undefined,
  teacherEmail: string | null | undefined,
  studentName: string,
  studentEmail: string | null | undefined,
  parentEmail: string | null | undefined
): {
  teachers: EmailRecipient[];
  students: EmailRecipient[];
  parents: EmailRecipient[];
} {
  return {
    teachers:
      teacherName && teacherEmail
        ? [{ email: teacherEmail, name: teacherName }]
        : [],
    students:
      studentEmail && studentEmail.trim()
        ? [{ email: studentEmail, name: studentName }]
        : [],
    parents:
      parentEmail && parentEmail.trim()
        ? [{ email: parentEmail, name: 'Parent/Guardian' }]
        : [],
  };
}
