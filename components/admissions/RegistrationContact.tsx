'use client';

import { useState } from 'react';
import { FiClock, FiMessageCircle } from 'react-icons/fi';
import { actionStyle, card, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import { type StaffRegistration } from '@/lib/registration-types';
import {
  contactChannels, contactOutcomes, followUpPath, itemLabel, wat, watInput, type Outcome, type Reminder,
} from '@/lib/registration-follow-up-types';

const link = 'inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-blue-700 disabled:opacity-50';
const input = inputStyle + ' mt-1 block font-normal';
const draft = 'Hello, this is 9jacodekids Academy. We’re following up on your registration. Would you like any help with the next steps?';
const iso = (value: FormDataEntryValue) => value ? new Date(value + ':00+01:00').toISOString() : undefined;

function ContactHistory({ group, data }: { group: Reminder; data: StaffRegistration }) {
  return <section className="space-y-2 border-t pt-3">
    <h4 className="text-sm font-bold">Staff history · {group.history.length}</h4>
    {!group.history.length && <p className="text-slate-600">No staff follow-ups recorded yet.</p>}
    <ol className="max-h-72 space-y-3 overflow-y-auto">{group.history.map(entry => <li key={entry.id}
      className="space-y-1 break-words border-l-2 border-slate-200 pl-3">
      <p className="font-bold">{entry.outcome}{entry.channel && ' · ' + entry.channel}</p>
      <p className="text-xs text-slate-600">{entry.staffName} · {wat(entry.occurredAt)}</p>
      {['Transfer reported','Return to unpaid'].includes(entry.outcome) && <p className="text-xs">
        {data.items.filter(i => entry.selectionIds.includes(i.id)).map(itemLabel).join(' / ')}</p>}
      {entry.note && <p>{entry.note}</p>}
      {entry.closedReason && entry.closedReason !== entry.note && <p className="text-xs text-slate-600">{entry.closedReason}</p>}
      {entry.nextAt && <p className="text-xs text-slate-600">Scheduled for {wat(entry.nextAt)}</p>}
    </li>)}</ol>
  </section>;
}

export function RegistrationContact({ group, data, admin, refresh }: {
  group: Reminder; data: StaffRegistration; admin: boolean; refresh: () => Promise<unknown>;
}) {
  const [edit, setEdit] = useState<{ outcome: Outcome | ''; revision: number; version: number; time: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const { policy, nextAt, closedReason, stopped, attempts } = group;
  const open = !!nextAt && !data.revoked && !data.restricted;
  const stale = edit && (edit.revision !== data.revision || edit.version !== policy.version);
  const outcome = edit?.outcome;
  const log = outcome === '' || contactOutcomes.some(o => o === outcome);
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
    if ((release || report) && !form.getAll('selection').length) { setError('Select at least one learner and batch.'); return; }
    setBusy(true);
    setError('');
    try {
      const result = await workspaceRequest(followUpPath, {
        action: 'contact', id: data.id, revision: edit.revision, programId: policy.programId, version: edit.version,
        outcome, channel: form.get('channel'), occurredAt: iso(form.get('occurredAt')), nextAt: iso(form.get('nextAt')),
        note: String(form.get('note') || '').trim(), permission: form.has('permission'), selectionIds: form.getAll('selection'),
      });
      setEdit(undefined);
      setMessage(report ? 'Transfer sent for review.' : release ? 'Selection returned to unpaid.' :
        result.closedReason ? 'Follow-up closed.' : reopen ? 'Follow-up reopened.' : 'Contact saved.');
      await refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className={card + ' min-w-0 space-y-3 text-sm'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-slate-950">Follow-up · {policy.name}</h3>
      {nextAt && <p className={'flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold ' +
        (group.due ? 'bg-amber-100 text-amber-950' : 'bg-blue-50 text-blue-900')}><FiClock/>{group.due ? 'Due' : 'Next'} · {wat(nextAt)}</p>}
    </div>
    {data.restricted && <p className="font-semibold text-red-800">Check the guardian and learners in Families before contacting anyone.</p>}
    {closedReason && <p className="break-words rounded-lg bg-slate-100 p-3 font-semibold">Follow-up closed · {closedReason}</p>}
    {!!group.reported.length && <div className="space-y-1 rounded-xl bg-amber-50 p-3 text-amber-950">
      <p className="font-bold">Awaiting Admin review</p>
      {choices(group.reported).map(item => <p key={item.id}>{itemLabel(item)}</p>)}
      <p>{group.unpaid.length ? 'Skip reminders for the items above while Admin checks the bank record.' :
        'Payment reminders are paused while Admin checks the bank record.'}</p>
      {admin && !edit && !data.revoked && !data.restricted &&
        <button className={link} onClick={() => start('Return to unpaid')}>Return to unpaid</button>}
    </div>}
    {!!group.review.length && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Check the enrolment, course and fee before following up on {choices(group.review).map(itemLabel).join(' / ')}.</p>}
    {!group.unpaid.length && !group.reported.length && !group.review.length && <p className="font-semibold text-emerald-800">All selections paid. Reminders have stopped.</p>}
    {!!group.unpaid.length && !data.revoked && <div className="space-y-1">
      <p className="font-semibold">{open && group.reported.length ? 'Follow up only for' : 'Unpaid selections'}</p>
      {choices(group.unpaid).map(item => <p key={item.id}>{itemLabel(item)}</p>)}
      <p className="text-xs text-slate-600">Unsuccessful attempts · {attempts} of {policy.maxAttempts} · Every {policy.intervalHours}h</p>
    </div>}
    {open && data.whatsappNumber && !edit && <details className="rounded-xl bg-emerald-50 px-3 text-emerald-950">
      <summary className="cursor-pointer py-3 font-bold">WhatsApp draft · {data.whatsappNumber}</summary>
      <p className="mb-2">Check the parent agreed to this follow-up. Review your team’s chat and use the official WhatsApp number.</p>
      <p className="rounded-lg bg-white p-3">{draft}</p>
      <button className={link} onClick={async () => {
        try { await navigator.clipboard.writeText(draft); setMessage('Draft copied. Log the contact after sending.'); }
        catch { setMessage('Select and copy the message above.'); }
      }}><FiMessageCircle/>Copy draft</button>
    </details>}
    {!edit && !data.revoked && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {open && <button className={actionStyle} onClick={() => start('')}>Log contact</button>}
      {closedReason && !!group.unpaid.length && !data.restricted &&
        <button className={actionStyle} onClick={() => start('Reopened')}>Reopen follow-up</button>}
      {!!group.unpaid.length && !data.restricted && <button className={link} onClick={() => start('Transfer reported')}>Report transfer</button>}
      {open && <button className={link} onClick={() => start('Closed')}>Close follow-up</button>}
      {!open && !stopped && <button className={link} onClick={() => start('Stop contact')}>Record stop request</button>}
    </div>}
    {edit && <form className="space-y-3 rounded-xl bg-slate-50 p-3 sm:p-4" onSubmit={save}>
      <h4 className="font-bold">{log ? 'Log contact' : report ? 'Report a transfer for Admin review' : reopen ? 'Reopen follow-up' :
        release ? 'Return to unpaid' : 'Close follow-up'}</h4>
      {(report || release) && <fieldset className="space-y-2">
        <legend className="mb-2">{report ? 'Select only the choices covered by this transfer. This does not confirm payment.' :
          'Select only unconfirmed items after checking the bank record. Reminders may resume.'}</legend>
        {choices(report ? group.unpaid : group.reported).map(item => <label className="flex items-center gap-2" key={item.id}>
          <input type="checkbox" name="selection" value={item.id}/>{itemLabel(item)}</label>)}
      </fieldset>}
      {(log || report) && <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 font-semibold">Channel<select name="channel" className={input}>{contactChannels.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="min-w-0 font-semibold">Contact time (WAT)<input className={input} type="datetime-local" name="occurredAt" required defaultValue={edit.time}/></label>
      </div>}
      {log && <label className="block font-semibold">Outcome<select className={input} required value={outcome}
        onChange={e => setEdit({ ...edit, outcome: e.target.value as Outcome })}>
        <option disabled value="">Choose the outcome</option>
        {contactOutcomes.map(o => <option key={o}>{o}</option>)}</select></label>}
      {stop && <p className="text-red-800">This stops registration reminders for every programme using this guardian email, including future registrations.</p>}
      {outcome === 'Message sent' && <p>This records a message while you wait for a reply. Choose No response to count an unanswered attempt.</p>}
      {failed && <p className="text-slate-700">{ends ? 'This attempt will close the follow-up.' :
        'This counts as unsuccessful attempt ' + (attempts + 1) + ' of ' + policy.maxAttempts + '.'}</p>}
      {outcome === 'Closed' && <p>This ends reminders for this programme. The family keeps registration access.</p>}
      {reopen && <label className="flex items-start gap-2"><input type="checkbox" required name="permission" className="mt-1"/>
        The parent returned and asked to resume contact for this registration and programme. Attempts will reset.</label>}
      {!ends && !report && !release && <label className="block font-semibold">
        {scheduled ? 'Agreed follow-up (WAT)' : 'Next follow-up (WAT, optional)'}
        <input type="datetime-local" className={input} name="nextAt" required={scheduled}/>
        {!scheduled && <span className="text-xs font-normal text-slate-600">
          {group.hasCustomDate && !group.due ? 'Leave blank to keep ' + wat(nextAt) + '.' :
            'Leave blank to use the ' + policy.intervalHours + '-hour interval.'}
        </span>}
      </label>}
      <label className="block font-semibold">{reason ? 'Reason' : 'Staff note (optional)'}
        <textarea name="note" rows={2} maxLength={500} required={reason} className={input} placeholder="Keep bank details out of notes"/></label>
      {stale && <p role="alert">Another change was saved. Cancel and review the latest details before logging contact.</p>}
      <div className="flex flex-wrap gap-3">
        <button className={actionStyle} disabled={busy || !outcome || stale}>{report ? 'Send for review' : release ? 'Confirm return to unpaid' :
          reopen ? 'Confirm reopening' : outcome === 'Closed' ? 'Confirm closure' : 'Save contact'}</button>
        <button type="button" className={link} disabled={busy} onClick={() => { setEdit(undefined); setError(''); }}>Cancel</button>
      </div>
    </form>}
    {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
    {message && <p role="status" className="font-semibold text-emerald-800">{message}</p>}
    <ContactHistory data={data} group={group}/>
  </section>;
}
