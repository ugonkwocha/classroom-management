'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FiArrowRight, FiCheckCircle, FiMail, FiRefreshCw, FiX } from 'react-icons/fi';
import { actionStyle, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import type { PlacementPreview } from '@/app/api/portal/admissions/placements/route';

const endpoint = '/api/portal/admissions/placements';
const secondary = 'rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const warning = 'rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-950';
const detail = 'text-sm text-slate-600';
const delivery: Record<string, string> = { SENT: 'Sent', DELIVERED: 'Delivered', QUEUED: 'Queued', FAILED: 'Failed', BOUNCED: 'Bounced' };

type Item = { id: string; familyId?: string; name: string; status: string; program: string; busy: boolean };
type Props = { id: string; familyId?: string; label: string; style?: string; disabled?: boolean; onSave: (message: string) => void };

export function PlacementAction(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={props.style || actionStyle} disabled={props.disabled} onClick={() => setOpen(true)}>{props.label}</button>
    {open && <PlacementDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function PlacementDialog({ id, familyId, onSave, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<PlacementPreview>();
  const [classId, choose] = useState('');
  const [reason, setReason] = useState('');
  const [agreement, setAgreement] = useState(false);
  const [sameFee, setSameFee] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    let active = true;
    workspaceRequest(endpoint, { action: 'inspect', enrollmentId: id, familyId }).then(({preview}) => {
      if (!active) return;
      setData(preview);
      choose(preview.review?.classId || '');
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; element.close(); };
  }, [id, familyId]);
  const target = data?.choices.find(g => g.id === classId);
  const moving = !!data?.current;
  const approval = target?.restricted;
  const requiresAgreement = moving || !!target?.changed;
  const needsReason = requiresAgreement || approval || data?.review;
  const validReason = reason.trim().length >= 3;
  const blocked = !data?.paid || !data.recipients.length || !target || !!target.block ||
    ((approval || !!data.review) && !data.admin) || (requiresAgreement && !agreement) ||
    (needsReason && !validReason) || (!!target.fee && !sameFee);
  const submit = async (action: string, logId?: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await workspaceRequest(endpoint, { action, enrollmentId: id, familyId, version: data.version,
        classId: target?.id, targetVersion: target?.targetVersion, reason, parentAgreed: agreement,
        recipients: data.recipients, confirmRate: sameFee ? target?.fee : undefined, logId });
      close();
      onSave(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this action. Check the current placement.');
      setBusy(false);
    }
  };
  return <dialog aria-label="Group placement" ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-auto rounded-2xl border border-slate-200 bg-white p-0 text-left text-sm text-slate-950 shadow-2xl backdrop:bg-slate-950/50">
    <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-100 bg-white px-5 py-4">
      <div><h2 className="text-lg font-bold">{data?.name || 'Group placement'}</h2>
        {data && <p className={detail}>{data.program} · Batch {data.batch}</p>}</div>
      <button type="button" className={secondary} aria-label="Close placement" disabled={busy} onClick={close}><FiX /></button>
    </div>
    <fieldset disabled={busy} className="min-w-0 space-y-4 px-5 py-4">
      {!data && !error && <p role="status">Checking classes and contacts…</p>}
      {data && <>
        {!data.current && <p className="rounded-xl bg-slate-50 p-3">
          {data.requestedCourse ? <>Requested course · <strong>{data.requestedCourse}</strong></> :
            'No course recorded. Check the family’s choice before placing.'}
        </p>}
        {data.current && <div className="rounded-xl bg-slate-50 p-4"><div className="mb-1 flex items-center gap-2 font-semibold text-emerald-800"><FiCheckCircle />Current class</div>
          <p className="font-bold">{data.current.name}</p><p className={detail}>{data.current.course} · {data.current.schedule}</p>
          <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
            <h3 className="flex items-center gap-2 font-semibold"><FiMail />Class email</h3>
            {!data.mail.length && <p className={detail}>No email recorded for this placement. Check Email Logs before resending.</p>}
            {data.mail.map(m => <div key={m.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="break-all">{m.address}</span>
              <span className={m.retry || m.status === 'BOUNCED' ? 'font-semibold text-red-700' : detail}>{delivery[m.status]}</span>
              {m.retry && <button className={secondary} type="button" onClick={() => submit('retry', m.id)}>Retry failed email</button>}
              {m.status === 'BOUNCED' && <p className={warning}>Check the address with the guardian before sending again.</p>}
            </div>)}
          </div>
        </div>}
        {data.review && <div className={warning}><strong>Awaiting Admin review</strong>
          <p className="break-words">{data.review.reason}</p>
          {data.review.parentAgreed && <p>Parent agreement was recorded on referral.</p>}</div>}
        {!data.paid && <p className={warning}>Payment confirmation is pending. This workspace cannot change payment status.</p>}
        <label className="block space-y-1"><span className="font-semibold">{moving ? 'Transfer to' : 'Choose a class'}</span>
          <select className={inputStyle + ' w-full min-w-0'} value={classId} aria-label="Destination class"
            onChange={e => { choose(e.target.value); setAgreement(false); setSameFee(false); }}>
            <option value="">Choose a class</option>
            {data.choices.map(g => <option key={g.id} value={g.id}>{g.name} · Batch {g.batch} · {g.seats} left{g.restricted ? ' · Admin review' : ''}</option>)}
          </select></label>
        {!data.choices.length && <p className={warning}>No other class is available in this programme. You can refer the case to Admin.</p>}
        {target && <div className="space-y-1 rounded-xl bg-blue-50 p-3 text-blue-950">
          <p className="font-bold">{target.name}</p><p>{target.course} · Batch {target.batch}</p>
          <p>{target.schedule} · {target.seats} {target.seats === 1 ? 'seat' : 'seats'} left</p>
          {target.block && <p className="font-semibold text-red-800">{target.block}. The current enrolment stays in place.</p>}
          {approval && !data.admin && <p>Admin must approve this class. Record the request below.</p>}
        </div>}
        <label className="block space-y-1"><span className="font-semibold">{needsReason ? 'Reason for decision' : 'Reason for referral (if needed)'}</span>
          <textarea aria-label="Placement reason" className={inputStyle + ' w-full'} rows={2} maxLength={500}
            value={reason} onChange={e => setReason(e.target.value)} placeholder="What changed or needs attention?" /></label>
        {requiresAgreement && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={agreement}
          onChange={e => setAgreement(e.target.checked)} />The parent agreed to this class change.</label>}
        {!!target?.fee && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={sameFee}
          onChange={e => setSameFee(e.target.checked)} />I verified that the fee remains ₦{target.fee.toLocaleString('en-NG')}.</label>}
        {data.recipients.length ? <div className={warning}>
          <strong>{moving ? 'Transfer sends updated details replacing the previous assignment.' : 'Placement sends class details.'}</strong>
          <p>Staging sends real email to</p>{data.recipients.map(address => <p key={address} className="break-all">{address}</p>)}
        </div> : <p className={warning}>Admin must check the primary guardian and email before placement.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionStyle} disabled={!!blocked} onClick={() => submit(moving ? 'transfer' : 'place')}>
            {moving ? 'Transfer and email' : 'Place and email'} <FiArrowRight /></button>
          {!data.review && <button type="button" className={secondary} disabled={!validReason} onClick={() => submit('refer')}>Refer to Admin</button>}
          {data.review && data.admin && <button type="button" className={secondary} disabled={!validReason}
            onClick={() => submit('resolve')}>Close review without changes</button>}
        </div>
      </>}
      {error && <p role="alert" className={warning}>{error}</p>}
      {busy && <p role="status">Saving…</p>}
    </fieldset>
  </dialog>;
}

type QueueMode = 'waiting' | 'review' | 'email';
export function PlacementTasks({ mode, onSave }: { mode: QueueMode; onSave?: (message: string) => void }) {
  const [data, setData] = useState<{rows: Item[]; more: boolean}>();
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    let active = true;
    setError('');
    const controller = new AbortController();
    workspaceRequest(endpoint + '?queue=' + mode + '&offset=' + offset, undefined, controller.signal)
      .then(result => { if (active) setData(result); })
      .catch(e => { if (active) { setError(e.message); setData(undefined); } });
    return () => { active = false; controller.abort(); };
  }, [offset, mode, revision]);
  function page(start: number) { setOffset(start); setData(undefined); }
  const saved = (text: string) => {
    setMessage(text); reload(); onSave?.(text);
  };
  return <section className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">{mode === 'waiting' ? 'Paid learners awaiting placement' : mode === 'email' ? 'Class emails needing attention' : 'Placement referrals'}</h3>
      <button type="button" className={secondary} onClick={reload}><FiRefreshCw className="mr-1 inline" /> Refresh</button>
    </div>
    {!onSave && message && <p role="status" className="rounded-xl bg-blue-50 p-3 text-blue-950">{message}</p>}
    {error ? <p role="alert" className={warning}>{error}</p> : !data ? <p role="status">Loading…</p> :
      !data.rows.length ? <p className={detail}>No cases in this list.</p> :
      data.rows.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
        <div><p className="font-bold">{row.name}</p><p className={detail}>{row.program}</p></div>
        {row.busy ? <p className={detail}>Another officer is working on this case.</p> :
          <PlacementAction id={row.id} familyId={row.familyId} label={mode === 'waiting' ? 'Review placement' : mode === 'email' ? 'Check email' : 'Review case'} onSave={saved} />}
      </div>)}
    <div className="flex gap-2">
      {offset > 0 && <button className={secondary} type="button" onClick={() => page(offset - 25)}>Previous</button>}
      {data?.more && <button className={secondary} type="button" onClick={() => page(offset + 25)}>Next</button>}
    </div>
  </section>;
}
