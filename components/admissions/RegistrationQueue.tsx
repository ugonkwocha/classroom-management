'use client';

import { useState } from 'react';
import { FiChevronRight, FiClock, FiRefreshCw, FiSearch, FiSettings } from 'react-icons/fi';
import useSWR from 'swr';
import { followUpLabel } from '@/lib/registration-guidance';
import { actionStyle, card, inputStyle, workspaceRequest } from '@/components/OperationalWorkspace';
import {
  followUpPath, queueLabels, wat, type Policy, type QueueFilter, type RegistrationQueue, type QueueRow,
} from '@/lib/registration-follow-up-types';

const link = 'inline-flex min-h-10 items-center gap-2 text-sm font-bold text-blue-700 disabled:opacity-50';
export const initialFilters = { filter: 'all' as QueueFilter, offset: 0, query: '', programId: '' };
const filterHelp: Record<QueueFilter, string> = {
  all: 'Start with “Follow up now” to see who to contact first. A family can appear in more than one tab.',
  due: 'Check the latest reply and payment status, then contact the parent about any unpaid classes.',
  scheduled: 'Wait until the date and time shown. Follow up only if payment is still outstanding.',
  review: 'Open the registration to see what needs checking. Admin verifies reported payments.',
  closed: 'No more reminders are due. Open the registration to see why follow-up ended.',
  paid: 'Payment is confirmed. Check class placement in Enrollments.',
};
const colours = {
  due: 'bg-amber-100 text-amber-950', review: 'bg-violet-100 text-violet-900', scheduled: 'bg-blue-50 text-blue-800',
  closed: 'bg-slate-100 text-slate-700', paid: 'bg-emerald-50 text-emerald-800',
};

function ReminderSettings({ programmes, initial, refresh }: {
  programmes: Policy[]; initial: string; refresh: () => Promise<unknown>;
}) {
  const [id, setId] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const policy = programmes.find(p => p.programId === id);
  return <section className={card + ' space-y-3 text-sm'}>
    <h3 className="text-base font-bold">Programme follow-up settings</h3>
    <p>Admissions shows a reminder after this interval and again after each attempt. Agreed dates take priority. Nothing is sent automatically.</p>
    <label className="block max-w-lg font-semibold">Programme to configure
      <select className={inputStyle + ' mt-1'} disabled={busy} value={id} onChange={e => { setId(e.target.value); setMessage(''); }}>
        <option value="">Choose a programme</option>
        {programmes.map(p => <option key={p.programId} value={p.programId}>{p.name}</option>)}
      </select>
    </label>
    {policy && <form key={id + ':' + policy.version} className="flex flex-wrap items-end gap-3" onSubmit={async e => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      const intervalHours = Number(fields.get('hours'));
      const maxAttempts = Number(fields.get('limit'));
      if (maxAttempts < policy.maxAttempts && !window.confirm('This will close cases already at the new limit. Support can reopen them if a parent returns. Continue?')) return;
      setBusy(true);
      try {
        const result = await workspaceRequest(followUpPath, { action: 'policy', programId: id, version: policy.version, intervalHours, maxAttempts });
        await refresh();
        setMessage('Settings saved.' + (result.closed ? ' Follow-ups closed · ' + result.closed : ''));
      } catch (err) { setMessage(err.message); }
      finally { setBusy(false); }
    }}>
      <label className="font-semibold">Interval in hours<input required name="hours" type="number" min={1} max={720}
        defaultValue={policy.intervalHours} className={inputStyle + ' mt-1 block'}/></label>
      <label className="font-semibold">Maximum unanswered follow-ups<input required name="limit" type="number" min={1} max={30}
        defaultValue={policy.maxAttempts} className={inputStyle + ' mt-1 block'}/></label>
      <button className={actionStyle} disabled={busy}>Save settings</button>
    </form>}
    {message && <p role="status" className="font-semibold">{message}</p>}
  </section>;
}

function RegistrationLine({ row, open }: { row: QueueRow; open: (id: string) => void }) {
  const last = row.lastContact;
  return <button onClick={() => open(row.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-4 text-left text-sm hover:bg-blue-50 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:px-5">
    <div className="space-y-1 break-words">
      <p className="text-xs font-semibold text-slate-600 md:sr-only">Parent / Guardian</p>
      <p className="text-base font-bold text-[#092952]">{row.name}</p>
      <p>{row.programmes.join(' / ')}</p>
      <p className="text-xs text-slate-600">{row.learners} {row.learners === 1 ? 'child' : 'children'}{row.state !== 'Saved' && ' · ' + row.state}</p>
    </div>
    <div className="col-start-1 space-y-1 break-words text-slate-600 md:col-auto">
      <p className="text-xs font-semibold uppercase tracking-wide md:hidden">Last follow-up</p>
      {last ? <><p className="font-semibold text-slate-900">{followUpLabel(last.outcome)} · {last.channel}</p>
        <p>{last.staffName}</p><p className="text-xs">{wat(last.occurredAt)}</p></> :
        <><p>No follow-up recorded</p><p className="text-xs">Registered {wat(row.createdAt)}</p></>}
    </div>
    <div className="col-start-1 space-y-1 break-words md:col-auto">
      <p className="text-xs font-semibold text-slate-600 md:hidden">Next action</p>
      <div className="flex flex-wrap gap-1">{row.flags.filter(f => f !== 'all').map(f =>
        <span key={f} className={'rounded-lg px-2 py-1 text-xs font-bold ' + colours[f]}>{queueLabels[f]}</span>)}</div>
      {!row.flags.some(f => queueLabels[f] === row.nextAction) &&
        <p className="font-semibold text-[#092952]">{row.nextAction}</p>}
      {row.nextAt && <p className="flex items-center gap-1 text-xs text-slate-600"><FiClock className="shrink-0"/>{wat(row.nextAt)}</p>}
      {!!row.reported && !!row.unpaid && <p className="text-xs text-slate-600">{row.unpaid} unpaid · {row.reported} awaiting verification</p>}
    </div>
    <FiChevronRight className="col-start-2 row-start-1 h-5 w-5 text-blue-700 md:col-start-4" />
  </button>;
}

export default function FollowUpQueue({ admin, userId, filters, change, open }: {
  admin: boolean; userId: string; filters: typeof initialFilters; change: (value: typeof initialFilters) => void; open: (id: string) => void;
}) {
  const [query, setQuery] = useState(filters.query);
  const [settings, setSettings] = useState(false);
  const { data, error, mutate, isValidating } = useSWR<RegistrationQueue>(['registration-queue', userId, filters],
    () => workspaceRequest(followUpPath, { action: 'search', ...filters }),
    { keepPreviousData: true, refreshInterval: 60000, shouldRetryOnError: false, dedupingInterval: 0 });
  const apply = (value: Partial<typeof filters>) => change({ ...filters, offset: 0, ...value });
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <form className="flex min-w-0 flex-grow gap-2 md:max-w-md" onSubmit={e => { e.preventDefault(); apply({ query: query.trim() }); }}>
        <input type="search" aria-label="Search registrations" placeholder="Parent, child, phone or email" maxLength={100}
          className={inputStyle} value={query} onChange={e => setQuery(e.target.value)}/>
        <button aria-label="Search" className="rounded-xl border bg-white px-3 text-blue-700"><FiSearch/></button>
      </form>
      <select aria-label="Filter by programme" className={inputStyle + ' md:max-w-64'} value={filters.programId}
        onChange={e => apply({ programId: e.target.value })}>
        <option value="">All programmes</option>
        {data?.programmes.map(p => <option key={p.programId} value={p.programId}>{p.name}</option>)}
      </select>
      <div className="flex flex-wrap items-center gap-4">
        {(filters.query || query || filters.programId) && <button className={link} onClick={() => { setQuery(''); change(initialFilters); }}>Reset</button>}
        {admin && <button aria-expanded={settings} className={link} onClick={() => setSettings(!settings)}><FiSettings/>Follow-up settings</button>}
        <button className={link} disabled={isValidating} onClick={() => mutate()}><FiRefreshCw/>Refresh</button>
      </div>
    </div>
    {error ? <p role="alert" className={card}>{error.message}</p> : !data ? <p className={card} role="status">Opening registrations…</p> :
      <>
        {admin && settings && <ReminderSettings programmes={data.programmes} initial={filters.programId} refresh={mutate}/>}
        <section aria-label="Shared follow-ups" aria-busy={isValidating} className="divide-y overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="grid grid-cols-2 gap-1 p-2 sm:flex sm:flex-wrap">
            {(Object.keys(queueLabels) as QueueFilter[]).map(key => <button key={key} aria-pressed={filters.filter === key}
              onClick={() => apply({ filter: key })} className={'flex min-h-11 items-center justify-between gap-1 rounded-xl px-2 py-1 text-left text-sm font-bold sm:gap-2 sm:px-3 ' +
                (filters.filter === key ? 'bg-[#092952] text-white' : 'text-slate-700 hover:bg-blue-50')}>
              {queueLabels[key]}<span className="shrink-0 rounded-md bg-slate-100 px-1.5 text-xs leading-5 text-slate-800">{data.counts[key]}</span>
            </button>)}
          </div>
          <p role="status" className="px-4 py-3 text-sm text-slate-700 md:px-5">{filterHelp[filters.filter]}</p>
          {data.rows.length ? <div className="hidden grid-cols-[1fr_1fr_1fr_1.25rem] gap-3 bg-slate-50 px-5 py-3 text-xs font-bold uppercase tracking-wide text-slate-600 md:grid">
            <span>Parent / Guardian</span><span>Last follow-up</span><span>Next action</span>
          </div> : <div className="p-8 text-center"><h3 className="font-bold">{data.counts.all || filters.query || filters.programId ?
            'No registrations in this view' : 'No registrations yet'}</h3>
            <p className="mt-1 text-sm text-slate-600">Choose another filter or start a new registration.</p></div>}
          {data.rows.map(r => <RegistrationLine key={r.id} row={r} open={open}/>)}
          {(!!filters.offset || data.more) && <div className="flex justify-between px-4">
            <button className={link} disabled={!filters.offset} onClick={() => apply({ offset: filters.offset - 20 })}>Previous</button>
            <button className={link} disabled={!data.more} onClick={() => apply({ offset: filters.offset + 20 })}>Next</button></div>}
        </section>
        <p className="text-xs text-slate-600">Times are in West Africa Time. A family may have both unpaid classes and a payment awaiting verification.</p>
      </>}
  </div>;
}
