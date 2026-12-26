'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FiCheckCircle, FiMail, FiSearch } from 'react-icons/fi';
import { actionStyle, inputStyle } from '@/components/OperationalWorkspace';
import type { CmsCommand, CmsRequest, CmsResult, FamilyDetail, FamilyMatch, PrivatePayment } from '@/lib/zoho-admissions';

export type CmsAction = (data: CmsRequest) => Promise<CmsResult | undefined>;
type Option = FamilyDetail['options'][number];
const batchKey = (p: Option) => p.programId + '/' + p.batch;
const muted = 'text-sm leading-relaxed text-slate-600';
const link = 'min-h-10 font-semibold text-blue-700 hover:underline';
const box = 'min-w-0 space-y-3 rounded-xl border border-slate-200 p-4';
const alert = 'rounded-xl bg-amber-50 p-3 text-sm text-amber-950';
const title = 'text-base font-bold text-slate-950';

function Identity({ family }: { family: FamilyMatch }) {
  return <span className="block min-w-0 break-words">
    <span className="block font-bold">{family.name}</span>
    <span className={'block ' + muted}>{family.guardian || 'Check primary guardian'}
      {family.ending && ' · Phone ending ' + family.ending}</span>
  </span>;
}

export default function CmsEnrolment({ row, cms, remembered, busy }: {
  row: PrivatePayment; cms: CmsAction; remembered: boolean; busy: string;
}) {
  const draft = row.enrolment;
  const [matches, setMatches] = useState<FamilyMatch[]>();
  const [family, setFamily] = useState<FamilyDetail>();
  const [error, setError] = useState('');
  const [clearing, setClearing] = useState(false);
  const legacy = draft && !draft.seats[0]?.enrollmentId;
  const version = draft?.version ?? null;
  const key = row.caseKey;
  const act = useCallback(async (command: CmsCommand) => {
    setError('');
    const data = await cms({ caseKey: key, version, command });
    if (!data || data.error) {
      setError(data?.error || 'Could not confirm this action. Refresh and check the saved step.');
      return;
    }
    setClearing(false);
    setMatches(data.matches);
    setFamily(data.family);
  }, [key, version, cms]);
  const familyId = draft?.familyId;
  useEffect(() => {
    if (familyId && family?.id !== familyId) void act({ kind: 'open', familyId });
  }, [familyId, family?.id, act]);

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('query') ?? '').trim();
    setMatches(undefined);
    void act({ kind: 'search', query });
  }

  const linked = family && (!draft || draft.familyId === family.id);
  return <section className="min-w-0 space-y-4" aria-label="CMS enrolment test">
    <div className="rounded-xl bg-blue-50 p-4 text-sm leading-relaxed text-blue-950">
      <p className="flex items-center gap-2 font-bold"><FiMail /> Staging enrolment</p>
      <p>Enrol adds learners to the shared waitlist at the CMS price. Place and email reserves a seat and sends real class details to the addresses shown.</p>
      {!remembered && <p className="font-semibold">When this connection ends, continue in Enrollments.</p>}
    </div>
    {error && <p role="alert" className={alert}>{error}</p>}
    {legacy && <p className={alert}>Your previous simulation is saved. Review the learners and click Enrol to start a staging enrolment. You’ll choose classes again before any email is sent.</p>}
    {draft && !legacy && <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status" className="font-semibold text-blue-900">{busy === 'cms' ? 'Checking staging…' :
        'Enrolled on staging'} · {draft.seats.filter(s => s.classId).length} of {draft.seats.length} placed</span>
      <button className={link} onClick={() => act({ kind: 'open', familyId })}>Refresh status</button>
    </div>}
    {!linked && !draft && <>
      <div>
        <h3 className={title}>1. Find a CMS family</h3>
        <p className={muted}>Search by family, guardian or learner name, full guardian email, phone or WhatsApp number.</p>
      </div>
      <form onSubmit={find} className="flex flex-wrap gap-2" autoComplete="off">
        <input className={inputStyle + ' sm:flex-1'} type="search" name="query" required minLength={3} maxLength={100}
          aria-label="Search CMS families" placeholder="Name, email or phone" onChange={() => setMatches(undefined)} />
        <button className={actionStyle + ' flex items-center gap-2'}><FiSearch /> Find family</button>
      </form>
      {matches && <div className="grid gap-2 sm:grid-cols-2">
        {!matches.length && <p role="status" className={muted}>No active family matched. Try another name or contact.</p>}
        {matches.map(match => <button className={box + ' text-left hover:border-blue-500 hover:bg-blue-50'}
          key={match.id} onClick={() => act({ kind: 'open', familyId: match.id })}>
          <Identity family={match} /><span className="block font-semibold text-blue-700">View learners →</span>
        </button>)}
      </div>}
    </>}
    {linked && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <Identity family={family} />
        {!draft && <button className={link} onClick={() => { setFamily(undefined); setError(''); }}>Change family</button>}
      </div>
      {family.warning ? <p className={alert}>{family.warning}</p> :
        draft && !legacy ? <Placement key={version} family={family} draft={draft} act={act} /> :
          <Choice family={family} act={act} previous={draft} />}
    </>}
    {draft && !legacy && <div className="flex flex-wrap gap-x-5 text-sm">
      <Link className={link} href="/?tab=enrollments">View Enrollments →</Link>
      <Link className={link} href="/?tab=emails">View Email Logs →</Link>
    </div>}
    {legacy && (clearing ? <div className={alert}>
      <p>Clear the previous simulation? This leaves the CMS and Zoho unchanged.</p>
      <div className="mt-3 flex flex-wrap gap-3"><button className={link} onClick={() => setClearing(false)}>Keep simulation</button>
        <button className="rounded-lg bg-red-700 px-3 py-2 font-bold text-white" onClick={() => act({ kind: 'clear' })}>Clear simulation</button></div>
    </div> : <button className="min-h-10 text-sm font-semibold text-red-700 hover:underline" onClick={() => setClearing(true)}>Clear previous simulation</button>)}
  </section>;
}

type Act = (command: CmsCommand) => void;

function Choice({ family, act, previous }: { family: FamilyDetail; act: Act; previous?: PrivatePayment['enrolment'] }) {
  const saved = family.options.find(o => o.programId === previous?.programId && o.batch === previous.batch);
  const [batch, setBatch] = useState(saved ? batchKey(saved) : family.options.length === 1 ? batchKey(family.options[0]) : '');
  const [picks, setPicks] = useState<Record<string, string>>(() => saved ? Object.fromEntries(
    previous.seats.filter(s => !saved.assigned.includes(s.studentId) && saved.groups.some(g => g.courseId === s.courseId))
      .map(s => [s.studentId, s.courseId])) : {});
  const [confirmed, setConfirmed] = useState(false);
  const option = family.options.find(p => batchKey(p) === batch);
  const courses = new Map(option?.groups.map(g => [g.courseId, g.course]));
  const seats = Object.entries(picks).map(([studentId, courseId]) => ({ studentId, courseId }));
  if (!family.options.length) return <p className={alert}>No open Weekend Club or Holiday Camp batch has an active class on staging.</p>;
  return <div className="min-w-0 space-y-4">
    <h3 className={title}>2. Select learners and courses</h3>
    <label className="block font-semibold">Programme and batch
      <select value={batch} className={inputStyle + ' mt-1'} onChange={e => { setBatch(e.target.value); setPicks({}); setConfirmed(false); }}>
        <option value="">Choose an open batch</option>
        {family.options.map(p => <option value={batchKey(p)} key={batchKey(p)}>{p.program} · Batch {p.batch}</option>)}
      </select>
    </label>
    {option && <>
      <div className="space-y-2">{family.students.map(student => {
        const selected = Object.hasOwn(picks, student.id);
        const assigned = option.assigned.includes(student.id);
        return <div className={box} key={student.id}>
          <label className="flex items-center gap-3 break-words font-semibold">
            <input className="h-4 w-4" type="checkbox" disabled={assigned} checked={selected} onChange={e => {
              const next = { ...picks };
              if (e.target.checked) next[student.id] = '';
              else delete next[student.id];
              setPicks(next); setConfirmed(false);
            }} />{student.name}
          </label>
          {assigned ? <p className={muted}>Already assigned in this batch.</p> :
            option.waitlisted.includes(student.id) && <p className={muted}>Already waitlisted. Enrol confirms the existing pending entry at its current price.</p>}
          {selected && <select className={inputStyle} aria-label={'Course for ' + student.name} value={picks[student.id]}
            onChange={e => { setPicks({ ...picks, [student.id]: e.target.value }); setConfirmed(false); }}>
            <option value="">Choose a course</option>
            {[...courses].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>}
        </div>;
      })}</div>
      <label className="flex items-start gap-2 leading-relaxed"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={confirmed}
        onChange={e => setConfirmed(e.target.checked)} />I checked the family, learners and courses for this test invoice.</label>
      <button className={actionStyle} disabled={!confirmed || !seats.length || seats.some(s => !s.courseId)}
        onClick={() => act({ kind: 'enrol', staging: true, confirmed, familyId: family.id, guardianId: family.guardianId,
          programId: option.programId, batch: option.batch, seats })}>Enrol</button>
    </>}
  </div>;
}

function Placement({ family, draft, act }: { family: FamilyDetail; draft: PrivatePayment['enrolment']; act: Act }) {
  const [groups, setGroups] = useState<Record<string, string>>({});
  const option = family.options.find(p => p.programId === draft.programId && p.batch === draft.batch);
  if (!option) return <p className={alert}>This batch is closed or has no active classes. Check Enrollments for the current placement.</p>;
  return <div className="min-w-0 space-y-3">
    <div><h3 className={title}>3. Place learners</h3>
      <p className={muted}>{option.program} · Batch {option.batch}</p></div>
    {draft.seats.map(seat => {
      const student = family.students.find(s => s.id === seat.studentId);
      if (!student) return <p key={seat.studentId} className={alert}>Learner unavailable. Check the family again.</p>;
      const choices = option.groups.filter(g => g.courseId === seat.courseId);
      const current = option.groups.find(g => g.id === seat.classId);
      const groupId = groups[student.id] || '';
      const selected = choices.find(g => g.id === groupId);
      const recipients = student.recipients ?? [];
      const canEmail = recipients.some(address => address.startsWith('Guardian · '));
      const sent = student.emailStatus === 'Class email sent.' || student.emailStatus === 'Class email delivered.';
      return <article key={seat.studentId} className={box}>
        <div><h4 className="font-bold">{student.name}</h4><p className={muted}>{current?.course ?? choices[0]?.course ?? 'Course unavailable'}</p></div>
        {seat.classId ? <>
          <p className="flex items-center gap-2 font-semibold text-emerald-800"><FiCheckCircle />Placed</p>
          <p>{current ? current.name + ' · ' + current.schedule : 'Check the current class in Enrollments.'}</p>
          <p role="status" className={sent ? 'text-emerald-800' : alert}>{student.emailStatus}</p>
        </> : option.assigned.includes(student.id) ?
          <p className={alert}>Already assigned in this batch. Review the enrolment.</p> : <>
          <select aria-label={'Class for ' + student.name} className={inputStyle} value={groupId}
            onChange={e => setGroups({ ...groups, [student.id]: e.target.value })}>
            <option value="">Choose a class</option>
            {choices.map(g => <option value={g.id} key={g.id} disabled={!g.available}>
              {g.name} · {g.schedule} · {g.available ? g.available + ' left' : 'Full'}
            </option>)}
          </select>
          {selected && !selected.template && <p className={alert}>Activate the course’s class assignment template in Email Templates first.</p>}
          {canEmail ? <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-bold">Staging will send real email to</p>
            {recipients.map(address => <p className="break-all" key={address}>{address}</p>)}
          </div> : <p className={alert}>Add an eligible guardian email in Families, then refresh status.</p>}
          <button className={actionStyle} disabled={!selected?.available || !selected.template || !canEmail}
            onClick={() => act({ kind: 'place', studentId: student.id, classId: groupId, recipients })}>Place and email</button>
        </>}
      </article>;
    })}
  </div>;
}
