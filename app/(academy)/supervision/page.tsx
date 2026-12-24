'use client';

import { useEffect, useState } from 'react';
import { OperationalWorkspace, workspaceRequest, card, inputStyle, actionStyle } from '@/components/OperationalWorkspace';

type Group = {
  id: string; name: string; schedule: string; slot: string; program: string; tutor: string | null;
  link: string | null; last: { status: string; heldAt: string } | null;
  roster: { name: string; attendance: string | null }[];
};
type Report = { id: string; group: string; createdAt: string; note: string; resolution: string | null };
type View = { classes: Group[]; reports: Report[]; review: boolean };
const endpoint = '/api/portal/supervision';

function Groups() {
  const [data, setData] = useState<View>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest(endpoint, undefined, controller.signal).then(setData).catch(e => {
      if (!controller.signal.aborted) setMessage(e.message);
    });
    return () => controller.abort();
  }, []);
  function form(key: 'reportId' | 'classId', id: string) {
    const label = key === 'reportId' ? 'Outcome visible to the reporter' : 'What happened and when?';
    return <form className="mt-3 space-y-2" onSubmit={async event => {
      event.preventDefault();
      const target = event.currentTarget;
      setBusy(true);
      try {
        await workspaceRequest(endpoint, { [key]: id, note: new FormData(target).get('note') });
        target.reset();
        setMessage(key === 'reportId' ? 'Outcome recorded.' : 'Flagged for Admin review.');
        setData(await workspaceRequest(endpoint));
      } catch (e: any) { setMessage(e.message); } finally { setBusy(false); }
    }}>
      <label className="text-sm">{label}<textarea name="note" required maxLength={1000} className={inputStyle} /></label>
      <button disabled={busy} className={actionStyle}>{key === 'reportId' ? 'Record outcome' : 'Flag for Admin review'}</button>
    </form>;
  }

  return <>
    {message && <p className="rounded-xl bg-blue-50 p-4" role="status">{message}</p>}
    {!data && !message && <p>Loading current groups…</p>}
    {data && <>
      <section className="space-y-3">
        <h2 className="text-xl font-bold">Current group classes · {data.classes.length}</h2>
        <p className="text-sm text-slate-600">Report exceptions only. Routine visits need no entry. Only batches with current start and end dates appear.</p>
        {!data.classes.length && <p className={card}>No current batches. Ask Admin to check the batch dates.</p>}
        <div className="grid gap-4 md:grid-cols-2">{data.classes.map(group =>
          <article className={card} key={group.id}>
            <p className="text-sm text-blue-700">{group.program}</p>
            <h3 className="text-lg font-semibold">{group.name}</h3>
            <p className="my-2">{group.schedule} · {group.slot}</p>
            <p className="text-sm">Tutor · {group.tutor || 'Unassigned'}</p>
            <p className="mb-4 text-sm text-slate-600">{group.last ? 'Last session · ' + new Date(group.last.heldAt).toLocaleDateString() + ' · ' + group.last.status : 'No session recorded'}</p>
            {group.link && <a className={actionStyle} target="_blank" rel="noopener noreferrer" href={group.link}>Join as observer</a>}
            <details className="mt-4"><summary className="cursor-pointer font-semibold">Attendance · {group.roster.length} learners</summary>
              {group.roster.map((person, i) => <p className="flex justify-between border-b py-2 text-sm" key={i}>{person.name}<span>{person.attendance || 'Unrecorded'}</span></p>)}
            </details>
            <details className="mt-3"><summary className="cursor-pointer font-semibold text-amber-800">Report an exception</summary>{form('classId', group.id)}</details>
          </article>)}</div>
      </section>
      <h2 className="text-xl font-bold">{data.review ? 'Exception reviews' : 'My reports'}</h2>
      {!data.reports.length && <p className={card}>No exceptions reported.</p>}
      {data.reports.map(r => <article key={r.id} className={card}>
        <h3 className="font-bold">{r.group} · {new Date(r.createdAt).toLocaleDateString()}</h3>
        <p className="my-2 break-words">{r.note}</p>
        {r.resolution ? <p className="text-emerald-800">Reviewed · {r.resolution}</p> :
          data.review ? form('reportId', r.id) : <p className="text-amber-800">Awaiting Admin review</p>}
      </article>)}
    </>}
  </>;
}

export default function Supervision() {
  return <OperationalWorkspace title="Group supervision" access="SUPERVISOR"><Groups /></OperationalWorkspace>;
}
