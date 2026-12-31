import type { Outcome, Reminder } from './registration-follow-up-types';

// Keep the saved values stable for the API and for existing follow-up histories.
const labels: Record<Outcome, string> = {
  'Message sent': 'Message sent, awaiting reply',
  'No response': 'No response',
  Unreachable: 'Could not reach the parent',
  'Payment promised': 'Parent promised to pay',
  'Call back': 'Parent requested a call back',
  'Spoke with parent': 'Spoke with the parent',
  'No longer interested': 'Parent declined this programme',
  'Stop contact': 'Parent requested no further contact',
  'Transfer reported': 'Payment flagged for verification',
  'Return to unpaid': 'Payment marked as unpaid',
  Reopened: 'Follow-up reopened',
  Closed: 'Follow-up ended',
};

export function followUpLabel(value: string) {
  if (value === 'Unsuccessful attempt limit reached') return 'Unanswered follow-up limit reached';
  if (value === 'Payment reported') return 'Parent reported a payment';
  return Object.hasOwn(labels, value) ? labels[value] : value;
}

type Action = { title: string; instruction: string; tone: 'due' | 'scheduled' | 'review' | 'closed' | 'paid' };

export function nextAction(group: Reminder, revoked: boolean, restricted: boolean): Action {
  const { unpaid, reported, review, closedReason, stopped, due, nextAt, history, lastContact } = group;
  if (revoked) return { tone: 'closed', title: 'Registration access closed', instruction: 'No further follow-up is needed.' };
  if (restricted) return { tone: 'review', title: 'Check family details', instruction: 'Confirm the parent and children in Families before contacting anyone.' };
  if (stopped) return { tone: 'closed', title: 'Parent requested no further contact',
    instruction: 'Do not contact this parent about any programme unless they ask to resume.' };
  if (closedReason && unpaid.length) return { tone: 'closed', title: 'Follow-up ended',
    instruction: closedReason === 'No longer interested' ? 'The parent declined this programme. No further action is needed.' : followUpLabel(closedReason) };
  if (!unpaid.length) {
    if (review.length) return { tone: 'review', title: 'Check the registration', instruction: 'Review the course, batch and fee before following up.' };
    if (reported.length) return { tone: 'review', title: 'Awaiting payment verification',
      instruction: 'Payment reminders are paused while Admin checks the bank record.' };
    return { tone: 'paid', title: 'Payment confirmed', instruction: 'No payment reminders are needed. Check class placement in Enrollments.' };
  }
  if (!nextAt) return { tone: 'review', title: 'Check the registration', instruction: 'Review the family details before following up.' };

  const tone = due ? 'due' : 'scheduled';
  // An interim message or a payment for one sibling can leave an earlier appointment in force.
  const plan = group.hasCustomDate && (history.find(e =>
    e.nextAt === nextAt && (e.outcome === 'Payment promised' || e.outcome === 'Call back')) ||
    (lastContact?.nextAt === nextAt ? lastContact : undefined));
  if (plan && plan.outcome === 'Call back') return { tone, title: due ? 'Call back due' : 'Call back scheduled',
    instruction: due ? 'Call the parent as agreed and record their response.' : 'Call the parent at the agreed time. Check the notes below before calling.' };
  if (plan && plan.outcome === 'Payment promised') return { tone, title: 'Check for the promised payment',
    instruction: due ? 'The parent promised to pay. Follow up now if payment is still outstanding.' : 'The parent promised to pay. Wait until the agreed time before following up.' };
  if (reported.length || review.length) return { tone, title: due ? 'Follow up on unpaid classes' : 'Follow-up scheduled',
    instruction: 'Only ask about the unpaid classes listed below.' };
  if (!lastContact && !history.length && !group.attempts) return { tone, title: due ? 'First follow-up due' : 'First follow-up scheduled',
    instruction: due ? 'No follow-up recorded yet. Contact the parent about payment, then record their response.' :
      'If payment is still outstanding at the scheduled time, contact the parent.' };
  if (lastContact?.outcome === 'No response' || lastContact?.outcome === 'Unreachable') {
    const call = lastContact.channel === 'WhatsApp' && lastContact.outcome === 'No response';
    return { tone, title: due ? 'Follow up again' : 'Next follow-up scheduled',
      instruction: call ? 'No reply on WhatsApp. Try calling the parent' + (due ? '.' : ' at the scheduled time.') :
        'The last attempt was unanswered. Try again ' + (due ? 'now.' : 'at the scheduled time.') };
  }
  return { tone, title: due ? 'Follow-up due' : 'Follow-up scheduled',
    instruction: due ? 'Check the latest reply and payment status before contacting the parent again.' :
      'Check for a reply or payment at the scheduled time.' };
}
