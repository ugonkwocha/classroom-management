'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FiCheckCircle, FiLock, FiSearch } from 'react-icons/fi';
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
      <p className="flex items-center gap-2 font-bold"><FiLock /> Private enrolment test</p>
      <p>Staging families and classes are read-only. Nothing books a seat, changes a waitlist or sends a message.</p>
      {!remembered && <p className="font-semibold">This temporary connection clears your work when the session ends.</p>}
    </div>
    {error && <p role="alert" className={alert}>{error}</p>}
    {draft && <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status" className="font-semibold text-blue-900">{busy === 'cms' ? 'Checking staging…' :
        remembered ? 'Saved privately' : 'Saved for this session'} · {draft.seats.filter(s => s.classId).length} of {draft.seats.length} placed</span>
      <button className={link} onClick={() => act({ kind: 'open', familyId })}>Refresh classes</button>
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
        draft ? <Placement key={version} family={family} draft={draft} act={act} /> :
          <Choice family={family} act={act} />}
    </>}
    {draft && (clearing ? <div className={alert}>
      <p>Remove this invoice’s test enrolment and all its private placements? The CMS family and Zoho invoice will stay unchanged.</p>
      <div className="mt-3 flex flex-wrap gap-3"><button className={link} onClick={() => setClearing(false)}>Keep enrolment</button>
        <button className="rounded-lg bg-red-700 px-3 py-2 font-bold text-white" onClick={() => act({ kind: 'clear' })}>Clear this test</button></div>
    </div> : <button className="min-h-10 text-sm font-semibold text-red-700 hover:underline" onClick={() => setClearing(true)}>Clear private enrolment</button>)}
  </section>;
}

type Act = (command: CmsCommand) => void;

function Choice({ family, act }: { family: FamilyDetail; act: Act }) {
  const [batch, setBatch] = useState(family.options.length === 1 ? batchKey(family.options[0]) : '');
  const [picks, setPicks] = useState<Record<string, string>>({});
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
          {assigned ? <p className={muted}>Already assigned in the CMS or enrolled under another test invoice for this batch.</p> :
            option.waitlisted.includes(student.id) && <p className={muted}>Already waitlisted. This test leaves that entry unchanged.</p>}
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
        onClick={() => act({ kind: 'enrol', confirmed, familyId: family.id, guardianId: family.guardianId,
          programId: option.programId, batch: option.batch, seats })}>Enrol privately</button>
    </>}
  </div>;
}

function Placement({ family, draft, act }: { family: FamilyDetail; draft: PrivatePayment['enrolment']; act: Act }) {
  const [groups, setGroups] = useState<Record<string, string>>({});
  const option = family.options.find(p => p.programId === draft.programId && p.batch === draft.batch);
  if (!option) return <p className={alert}>This batch is closed or has no active classes. Clear this test to choose an open batch.</p>;
  return <div className="min-w-0 space-y-3">
    <div><h3 className={title}>3. Place learners</h3>
      <p className={muted}>{option.program} · Batch {option.batch}</p></div>
    {draft.seats.map(seat => {
      const student = family.students.find(s => s.id === seat.studentId);
      if (!student) return <p key={seat.studentId} className={alert}>Learner unavailable. Check the family again.</p>;
      const choices = option.groups.filter(g => g.courseId === seat.courseId);
      const current = choices.find(g => g.id === seat.classId);
      const available = (id: string) => Math.max(0, choices.find(g => g.id === id).available -
        draft.seats.filter(s => s !== seat && s.classId === id).length);
      const conflict = option.assigned.includes(student.id);
      const groupId = groups[student.id] || '';
      const preview = current || choices.find(g => g.id === groupId);
      return <article key={seat.studentId} className={box}>
        <div><h4 className="font-bold">{student.name}</h4><p className={muted}>{choices[0]?.course ?? 'Course unavailable'}</p></div>
        {conflict ? <p className={alert}>A placement in this batch now conflicts with this test. Check the enrolment.</p> :
          seat.classId ? current && available(current.id) > 0 ? <>
            <p className="flex items-center gap-2 font-semibold text-emerald-800"><FiCheckCircle />Placed privately</p>
            <p>{current.name} · {current.schedule}</p>
            <details><summary className={link + ' cursor-pointer'}>Preview placement email</summary>
              <p className={muted}>Preview only · No email sent</p>
              <p className="mt-2">Dear {family.guardian}, {student.name} has a place in {current.course} with {current.name}. Class time is {current.schedule}.</p>
            </details>
          </> : <p className={alert}>This saved class is no longer available. Undo the placement to choose another.</p> :
          <div className="flex flex-wrap gap-2">
            <select aria-label={'Class for ' + student.name} className={inputStyle + ' sm:flex-1'} value={groupId}
              onChange={e => setGroups({ ...groups, [student.id]: e.target.value })}>
              <option value="">Choose a class</option>
              {choices.map(g => <option value={g.id} key={g.id} disabled={!available(g.id)}>
                {g.name} · {g.schedule} · {available(g.id) ? available(g.id) + ' left' : 'Full'}
              </option>)}
            </select>
            <button className={actionStyle} disabled={!groupId || !preview || !available(groupId)}
              onClick={() => act({ kind: 'place', studentId: student.id, classId: groupId })}>Place privately</button>
          </div>}
        {preview && !preview.template && <p className={muted}>This course would need an active email template for a shared placement.</p>}
        {seat.classId && <button className={link} onClick={() => act({ kind: 'place', studentId: student.id, classId: null })}>Undo private placement</button>}
      </article>;
    })}
  </div>;
}
