'use client';

import { useState } from 'react';
import { FiClock, FiMessageCircle, FiCheckCircle, FiCalendar, FiChevronDown, FiAlertCircle, FiPauseCircle } from 'react-icons/fi';
import { actionStyle, card, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import { nextAction, followUpLabel } from '@/lib/registration-guidance';
import { type StaffRegistration } from '@/lib/registration-types';
import {
  contactChannels, contactOutcomes, followUpPath, itemLabel, wat, watInput, type Outcome, type Reminder,
} from '@/lib/registration-follow-up-types';

const link = 'inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-blue-700 disabled:opacity-50';
const input = inputStyle + ' mt-1 block font-normal';
const tones = {
  due: ['bg-amber-50 text-amber-950', FiClock],
  scheduled: ['bg-blue-50 text-blue-950', FiCalendar],
  review: ['bg-violet-50 text-violet-950', FiAlertCircle],
  closed: ['bg-slate-100 text-slate-800', FiPauseCircle],
  paid: ['bg-emerald-50 text-emerald-950', FiCheckCircle],
} as const;
const draft = 'Hello, this is 9jacodekids Academy. We’re following up on your registration. Would you like any help with the next steps?';
const iso = (value: FormDataEntryValue) => value ? new Date(value + ':00+01:00').toISOString() : undefined;

function ContactHistory({ group, data }: { group: Reminder; data: StaffRegistration }) {
  return <section className="space-y-2 border-t pt-3">
    <h4 className="text-sm font-bold">Follow-up history · {group.history.length}</h4>
    {!group.history.length && <p className="text-slate-600">No follow-ups recorded yet.</p>}
    <ol className="max-h-72 space-y-3 overflow-y-auto">{group.history.map(entry => <li key={entry.id}
      className="space-y-1 break-words border-l-2 border-slate-200 pl-3">
      <p className="font-bold">{followUpLabel(entry.outcome)}{entry.channel && ' · ' + entry.channel}</p>
      <p className="text-xs text-slate-600">{entry.staffName} · {wat(entry.occurredAt)}</p>
      {['Transfer reported','Return to unpaid'].includes(entry.outcome) && <p className="text-xs">
        {data.items.filter(i => entry.selectionIds.includes(i.id)).map(itemLabel).join(' / ')}</p>}
      {entry.note && <p>{entry.note}</p>}
      {entry.closedReason && entry.closedReason !== entry.note && entry.closedReason !== entry.outcome && <p className="text-xs text-slate-600">{followUpLabel(entry.closedReason)}</p>}
      {entry.nextAt && <p className="text-xs text-slate-600">Scheduled for {wat(entry.nextAt)}</p>}
    </li>)}</ol>
  </section>;
}

export function RegistrationContact({ group, data, admin, refresh, invoiceTools, hasMatch }: {
  group: Reminder; data: StaffRegistration; admin: boolean; refresh: () => Promise<unknown>;
  invoiceTools?: React.ReactNode; hasMatch?: boolean;
}) {
  const [edit, setEdit] = useState<{ outcome: Outcome | ''; revision: number; version: number; time: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const { policy, nextAt, closedReason, stopped, attempts } = group;
  const open = !!nextAt && !data.revoked && !data.restricted && !closedReason;
  const action = nextAction(group, data.revoked, data.restricted);
  const [background, Icon] = tones[action.tone];
  const stale = edit && (edit.revision !== data.revision || edit.version !== policy.version);
  const outcome = edit?.outcome;
  const log = outcome === '' || (outcome !== 'Stop contact' && contactOutcomes.some(o => o === outcome));
  const report = outcome === 'Transfer reported';
  const release = outcome === 'Return to unpaid';
  const reopen = outcome === 'Reopened';
  const stop = outcome === 'Stop contact';
  const reason = reopen || release || outcome === 'Closed';
  const scheduled = outcome === 'Payment promised' || outcome === 'Call back';
  const failed = outcome === 'No response' || outcome === 'Unreachable';
  const ends = stop || outcome === 'Closed' || outcome === 'No longer interested' || (failed && attempts + 1 >= policy.maxAttempts);
  const choices = (ids: string[]) => data.items.filter(item => ids.includes(item.id));
  function start(action: Outcome | '') {
    setError('');
    setMessage('');
    setEdit({ outcome: action, revision: data.revision, version: policy.version, time: watInput(Date.now()) });
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || stale || !outcome) return;
    const form = new FormData(e.currentTarget);
    if ((release || report) && !form.getAll('selection').length) { setError('Choose the child and batch this payment covers.'); return; }
    setBusy(true);
    setError('');
    try {
      const result = await workspaceRequest(followUpPath, {
        action: 'contact', id: data.id, revision: edit.revision, programId: policy.programId, version: edit.version,
        outcome, channel: form.get('channel'), occurredAt: iso(form.get('occurredAt')), nextAt: iso(form.get('nextAt')),
        note: String(form.get('note') || '').trim(), permission: form.has('permission'), selectionIds: form.getAll('selection'),
      });
      setEdit(undefined);
      setMessage(report ? 'Payment flagged for Admin to verify.' : release ? 'Payment marked as unpaid.' :
        stop ? 'Registration reminders stopped for this email.' : result.closedReason ? 'Follow-up ended.' : reopen ? 'Follow-up reopened.' : 'Follow-up saved.');
      await refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className={card + ' min-w-0 space-y-3 text-sm'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-bold text-[#092952]">Next action</h3>
      <span className="min-w-0 break-words text-sm font-medium text-slate-600">{policy.name}</span>
    </div>
    {hasMatch && !edit && invoiceTools}
    {!(hasMatch && !edit && invoiceTools && action.tone === 'review' && group.reported.length && !group.review.length) &&
    <div className={'space-y-1.5 break-words rounded-xl px-4 py-3 ' + background}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 className="flex items-center gap-2 font-bold"><Icon className="h-4 w-4 shrink-0" aria-hidden/>{action.title}</h4>
        {open && <time dateTime={nextAt} className="text-xs font-semibold">{group.due ? 'Due' : 'Scheduled'} · {wat(nextAt)}</time>}
      </div>
      <p className="leading-relaxed">{hasMatch && open ? 'Check the possible invoice match before contacting the parent.' :
        action.tone === 'paid' && data.placements.length ? 'No more payment reminders are needed.' : action.instruction}</p>
      {data.isExample && !!group.reported.length && <p className="text-xs">Example families cannot use real invoices. To test enrolment, choose New registration and use an email you control.</p>}
    </div>}
    {!hasMatch && !edit && invoiceTools}
    {!data.revoked && !data.restricted && <>
      {!!group.reported.length && (!!group.unpaid.length || !!group.review.length || stopped) &&
        <p className="break-words text-slate-700"><strong>Awaiting payment verification</strong> · {choices(group.reported).map(itemLabel).join(' / ')}</p>}
      {!!group.review.length && <p className="break-words text-slate-700"><strong>Check with Admissions</strong> · {choices(group.review).map(itemLabel).join(' / ')}</p>}
      {open && (group.reported.length > 0 || group.review.length > 0 || data.reminders.length > 1 ||
        group.unpaid.length < data.items.length) &&
        <p className="break-words"><strong>Follow up only for</strong> · {choices(group.unpaid).map(itemLabel).join(' / ')}</p>}
      {open && attempts > 0 && <p className="text-xs text-slate-600">Unanswered follow-ups · {attempts} of {policy.maxAttempts}</p>}
    </>}
    {open && data.whatsappNumber && !edit && <details className="rounded-xl bg-emerald-50 px-3 text-emerald-950">
      <summary className="cursor-pointer py-3 font-bold">WhatsApp draft · {data.whatsappNumber}</summary>
      <p className="mb-2">Check the parent agreed to this follow-up. Review your team’s chat and use the official WhatsApp number.</p>
      <p className="rounded-lg bg-white p-3">{draft}</p>
      <button className={link} onClick={async () => {
        try { await navigator.clipboard.writeText(draft); setMessage('Draft copied. Record the follow-up after sending.'); }
        catch { setMessage('Select and copy the message above.'); }
      }}><FiMessageCircle/>Copy draft</button>
    </details>}
    {!edit && !data.revoked && <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-start">
      {open && <button className={actionStyle + ' min-h-11'} onClick={() => start('')}>Record follow-up</button>}
      {closedReason && !!group.unpaid.length && !data.restricted &&
        <button className={actionStyle + ' min-h-11'} onClick={() => start('Reopened')}>Reopen follow-up</button>}
      {!!group.unpaid.length && !data.restricted &&
        <button className="min-h-11 rounded-xl border border-blue-200 bg-white px-3 font-bold text-blue-700 hover:bg-blue-50"
          onClick={() => start('Transfer reported')}>Flag payment for verification</button>}
      {admin && !!group.reported.length && !data.restricted &&
        <button className={link + ' min-h-11 px-2'} onClick={() => start('Return to unpaid')}>Mark as unpaid</button>}
      {!stopped && <details className="group min-w-0">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-2 rounded-xl px-3 font-semibold text-slate-700 hover:bg-slate-50">
          More actions<FiChevronDown aria-hidden className="group-open:rotate-180"/>
        </summary>
        <div className="grid gap-1 rounded-xl border bg-white p-2 shadow-sm">
          {open && <button className="min-h-11 rounded-lg px-2 text-left font-semibold hover:bg-slate-50" onClick={() => start('Closed')}>End follow-up</button>}
          <button className="min-h-11 rounded-lg px-2 text-left font-semibold text-red-700 hover:bg-red-50" onClick={() => start('Stop contact')}>
            Parent requested no further contact</button>
        </div>
      </details>}
    </div>}
    {edit && <form className="space-y-3 rounded-xl bg-slate-50 p-3 sm:p-4" onSubmit={save}>
      <h4 className="font-bold">{log ? 'Record follow-up' : report ? 'Flag payment for verification' :
        release ? 'Mark as unpaid' : reopen ? 'Reopen follow-up' : stop ? 'Parent requested no further contact' : 'End follow-up'}</h4>
      {log && <p>Record a message, call or conversation that already happened. Saving here won’t send a message.</p>}
      {(report || release) && <fieldset className="space-y-2">
        <legend className="mb-2">{report ? 'Which classes did the parent say they paid for? Select only those classes. Reminders will pause for them while Admin verifies the bank payment.' :
          'Which payments could you not verify in the bank record? Reminders may resume for the classes you select.'}</legend>
        {choices(report ? group.unpaid : group.reported).map(item => <label className="flex items-center gap-2" key={item.id}>
          <input type="checkbox" name="selection" value={item.id}/>{itemLabel(item)}</label>)}
      </fieldset>}
      {(log || report || stop) && <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 font-semibold">{report ? 'How did the parent report payment?' : stop ? 'How did the parent ask?' : 'How did you contact the parent?'}<select name="channel" className={input}>{contactChannels.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="min-w-0 font-semibold">When did this happen? (WAT)<input className={input} type="datetime-local" name="occurredAt" required defaultValue={edit.time}/></label>
      </div>}
      {log && <label className="block font-semibold">What was the parent’s response?<select className={input} required value={outcome}
        onChange={e => setEdit({ ...edit, outcome: e.target.value as Outcome })}>
        <option disabled value="">Choose a response</option>
        {contactOutcomes.filter(o => o !== 'Stop contact').map(o => <option key={o} value={o}>{followUpLabel(o)}</option>)}</select></label>}
      {outcome === 'No longer interested' && <p>This ends follow-up for this programme only. Other programmes are unaffected.</p>}
      {stop && <p className="text-red-800">This stops registration reminders for every programme using this email, including future registrations. If the parent declined only this programme, use End follow-up instead.</p>}
      {outcome === 'Message sent' && <p>Choose No response only after waiting for a reply. Sending a message alone does not count as an unanswered follow-up.</p>}
      {failed && <p className="text-slate-700">{ends ? 'This reaches the limit of unanswered follow-ups and will end reminders for this programme.' :
        'Unanswered follow-ups after saving · ' + (attempts + 1) + ' of ' + policy.maxAttempts + '.'}</p>}
      {outcome === 'Closed' && <p>This ends reminders for this programme only. The family keeps registration access.</p>}
      {reopen && <label className="flex items-start gap-2"><input type="checkbox" required name="permission" className="mt-1"/>
        The parent returned and asked to resume contact for this registration and programme. Attempts will reset.</label>}
      {!ends && !report && !release && <label className="block font-semibold">
        {scheduled ? 'When should we follow up again? (WAT)' : 'When should we follow up again? (WAT, optional)'}
        <input type="datetime-local" className={input} name="nextAt" required={scheduled}/>
        {!scheduled && <span className="text-xs font-normal text-slate-600">
          {group.hasCustomDate && !group.due ? 'Leave blank to keep ' + wat(nextAt) + '.' :
            'Leave blank to use the ' + policy.intervalHours + '-hour interval.'}
        </span>}
      </label>}
      <label className="block font-semibold">{reason ? 'Reason' : 'Notes for the next officer (optional)'}
        <textarea name="note" rows={2} maxLength={500} required={reason} className={input} placeholder="Keep bank details out of notes"/></label>
      {stale && <p role="alert">Another change was saved. Cancel and review the latest details before recording a follow-up.</p>}
      <div className="flex flex-wrap gap-3">
        <button className={actionStyle} disabled={busy || !outcome || stale}>{report ? 'Flag for Admin review' : release ? 'Confirm unpaid status' :
          reopen ? 'Confirm reopening' : outcome === 'Closed' ? 'End follow-up' : stop ? 'Stop all registration reminders' : 'Save follow-up'}</button>
        <button type="button" className={link} disabled={busy} onClick={() => { setEdit(undefined); setError(''); }}>Cancel</button>
      </div>
    </form>}
    {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
    {message && <p role="status" className="font-semibold text-emerald-800">{message}</p>}
    <ContactHistory data={data} group={group}/>
  </section>;
}
