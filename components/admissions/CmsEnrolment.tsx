'use client';

import type { InvoiceAccess } from '@/lib/admissions-connection';

import { PlacementAction } from './GroupPlacement';
import PriceReview from './PriceReview';
import { pricePlan, supportedInvoice, type InvoiceAmount } from '@/lib/admission-pricing';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FiCheckCircle, FiMail, FiSearch } from 'react-icons/fi';
import { actionStyle, inputStyle } from '@/components/OperationalWorkspace';
import InvoiceIntake from './InvoiceIntake';
import type { Intake, RegistrationMatch, SuggestionSet, CmsCommand, CmsRequest, CmsResult, FamilyDetail, FamilyMatch, PrivatePayment } from '@/lib/zoho-admissions';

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

export default function CmsEnrolment({ access, row, cms, remembered, busy, suggestions, refresh }: {
  access?: InvoiceAccess; refresh: () => void; suggestions?: SuggestionSet; row: PrivatePayment; cms: CmsAction; remembered: boolean; busy: string;
}) {
  const draft = row.enrolment;
  const [intake, setIntake] = useState<Intake>();
  const [mode, setMode] = useState<'cms' | 'wordpress'>('cms');
  const [registrations, setRegistrations] = useState<RegistrationMatch[]>();
  const [submission, setSubmission] = useState(false);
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
    setIntake(data.intake);
    setRegistrations(data.registrations);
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
    setRegistrations(undefined);
    void act(mode === 'cms' ? { kind: 'search', query } : { kind: 'wordpress', query, submission });
  }

  const cards = (families: FamilyMatch[] = [], forms: RegistrationMatch[] = []) => <div className="grid gap-2 sm:grid-cols-2">
    {families.map(match => <button className={box + ' text-left hover:border-blue-500 hover:bg-blue-50'}
      key={match.id} onClick={() => act({ kind: 'open', familyId: match.id })}>
      <span className="block text-xs font-bold text-blue-800">CMS family{match.reason && ' · ' + match.reason}</span>
      <Identity family={match} /><span className="block font-semibold text-blue-700">View learners →</span>
    </button>)}
    {forms.map(item => <button key={item.formId + '/' + item.submissionId} disabled={!!item.blocked}
      className={box + ' text-left enabled:hover:border-blue-500 enabled:hover:bg-blue-50'}
      onClick={() => act({ kind: 'prepare', source: { formId: item.formId, submissionId: item.submissionId } })}>
      <span className="block text-xs font-bold text-teal-800">WordPress #{item.submissionId}{item.reason && ' · ' + item.reason}</span>
      <span className="block break-words font-bold">{item.name} {item.ending && ' · Phone ending ' + item.ending}</span>
      <span className={'block break-words ' + muted}>{item.form} {item.date} · {item.learners.join(', ')}</span>
      <span className={'block font-semibold ' + (item.blocked ? 'text-amber-900' : 'text-blue-700')}>{item.blocked || 'Review registration →'}</span>
    </button>)}
  </div>;
  if (!draft && !supportedInvoice(row)) return <p role="alert" className={alert}>
    This invoice needs review. Enrolment requires a payment in whole Nigerian naira. Check the currency and amount in Zoho.
  </p>;
  const linked = family && (!draft || draft.familyId === family.id);
  return <section className="min-w-0 space-y-4" aria-label="CMS enrolment test">
    <div className="rounded-xl bg-blue-50 p-4 text-sm leading-relaxed text-blue-950">
      <p className="flex items-center gap-2 font-bold"><FiMail /> Staging enrolment</p>
      <p>Enrol saves one payment and adds each learner to the shared waitlist. {access?.shared ? 'Your team can continue after you enrol.' : 'The Zoho reference stays private.'} Place and email reserves a seat and sends real class details to the addresses shown.</p>
      {!remembered && <p className="font-semibold">When this connection ends, continue in Enrollments.</p>}
    </div>
    {error && <p role="alert" className={alert}>{error}</p>}
    {legacy && <p className={alert}>Your previous simulation is saved. Review the learners and click Enrol to start a staging enrolment. You’ll choose classes again before any email is sent.</p>}
    {row.placement?.purchaseId && <p className="break-words font-semibold text-slate-700">Purchase · {row.placement.purchaseId}</p>}
    {draft && !legacy && <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status" className="font-semibold text-blue-900">{busy === 'cms' ? 'Checking staging…' :
        'Enrolled on staging'} · {draft.seats.filter(s => s.classId).length} of {draft.seats.length} placed</span>
      <button className={link} onClick={() => act({ kind: 'open', familyId })}>Refresh status</button>
    </div>}
    {!linked && !draft && (intake ? <InvoiceIntake canEnrol={access?.canEnrol} data={intake} invoice={row} submit={act}
      cancel={() => { setError(''); setIntake(undefined); }} /> : <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={title}>1. Match this payment</h3>
        <div className="flex flex-wrap gap-x-4">
          <button className={link} onClick={() => {
            setMatches(undefined); setRegistrations(undefined); setError(''); refresh();
          }}>{busy === 'cms' && !suggestions ? 'Checking matches…' : 'Refresh matches'}</button>
          <button className={link} onClick={() => act({ kind: 'prepare' })}>+ Create family</button>
        </div>
      </div>
      {!matches && !registrations && suggestions && (suggestions.families.length || suggestions.registrations.length ?
        <div className="space-y-2"><p className={muted}>Suggested matches · Check the guardian and learners before you enrol.</p>
          {cards(suggestions.families, suggestions.registrations)}</div> :
        <p className={muted}>No automatic match found. Search before creating a family.</p>)}
      {suggestions?.notice && <p className={alert}>{suggestions.notice}</p>}
      <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {(['cms', 'wordpress'] as const).map(tab => <button key={tab} aria-pressed={tab === mode}
          className={'min-h-10 flex-1 rounded-md px-3 font-semibold ' + (mode === tab ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-700')}
          onClick={() => { setMode(tab); setError(''); setMatches(undefined); setRegistrations(undefined); }}>
          {tab === 'cms' ? 'Find existing family' : 'Import from WordPress'}</button>)}
      </div>
      {mode === 'cms' ? <p className={muted}>Search by family, guardian or learner name, full guardian email, phone or WhatsApp number.</p> :
        <div className="space-y-2">
          <p className={muted}>Automatic checks cover up to 10 recent registrations. Search by name, email, phone or submission ID. Only the search you enter goes to WordPress.</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={submission}
            onChange={e => { setSubmission(e.target.checked); setRegistrations(undefined); }} />Search by submission ID</label>
        </div>}
      <form key={mode + submission} onSubmit={find} className="flex flex-wrap gap-2" autoComplete="off">
        <input className={inputStyle + ' sm:flex-1'} type="search" name="query" required minLength={mode === 'wordpress' && submission ? 1 : 3}
          maxLength={100} aria-label={mode === 'cms' ? 'Search CMS families' : 'Search WordPress registrations'}
          placeholder={mode === 'wordpress' && submission ? 'Submission ID' : 'Name, email or phone'}
          onChange={() => { setMatches(undefined); setRegistrations(undefined); }} />
        <button className={actionStyle + ' flex items-center gap-2'}><FiSearch /> {mode === 'cms' ? 'Find family' : 'Find registration'}</button>
      </form>
      {matches?.length === 0 && <p role="status" className={muted}>No active family matched. Try another contact or create a family above.</p>}
      {registrations?.length === 0 && <p role="status" className={muted}>No registrations found. Check the contact or try the submission ID.</p>}
      {(matches || registrations) && cards(matches, registrations)}
    </>)}
    {linked && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <Identity family={family} />
        {!draft && <button className={link} onClick={() => { setFamily(undefined); setError(''); }}>Change family</button>}
      </div>
      {family.warning ? <p className={alert}>{family.warning}</p> :
        draft && !legacy ? <Placement key={version} family={family} draft={draft} act={act} /> :
          <Choice canEnrol={access?.canEnrol} family={family} invoice={row} act={act} previous={draft} />}
    </>}
    {draft && !legacy && <div className="flex flex-wrap gap-x-5 text-sm">
      <Link className={link} href="/admissions?view=enrollments">View Enrollments →</Link>
      {!access?.support && <Link className={link} href="/?tab=emails">View Email Logs →</Link>}
    </div>}
    {legacy && (!access || access.owner) && (clearing ? <div className={alert}>
      <p>Clear the previous simulation? This leaves the CMS and Zoho unchanged.</p>
      <div className="mt-3 flex flex-wrap gap-3"><button className={link} onClick={() => setClearing(false)}>Keep simulation</button>
        <button className="rounded-lg bg-red-700 px-3 py-2 font-bold text-white" onClick={() => act({ kind: 'clear' })}>Clear simulation</button></div>
    </div> : <button className="min-h-10 text-sm font-semibold text-red-700 hover:underline" onClick={() => setClearing(true)}>Clear previous simulation</button>)}
  </section>;
}

type Act = (command: CmsCommand) => void;

function Choice({ family, invoice, act, previous, canEnrol = true }: { canEnrol?: boolean; invoice: InvoiceAmount; family: FamilyDetail; act: Act; previous?: PrivatePayment['enrolment'] }) {
  const saved = family.options.find(o => o.programId === previous?.programId && o.batch === previous.batch);
  const [batch, setBatch] = useState(saved ? batchKey(saved) : family.options.length === 1 ? batchKey(family.options[0]) : '');
  const [picks, setPicks] = useState<Record<string, string>>(() => saved ? Object.fromEntries(
    previous.seats.filter(s => !saved.assigned.includes(s.studentId) && saved.groups.some(g => g.courseId === s.courseId))
      .map(s => [s.studentId, s.courseId])) : {});
  const [confirmed, setConfirmed] = useState(false);
  const option = family.options.find(p => batchKey(p) === batch);
  const courses = new Map(option?.groups.map(g => [g.courseId, g.course]));
  const [rates, setRates] = useState<Record<string, string>>({});
  const selected = family.students.filter(s => Object.hasOwn(picks, s.id));
  const plan = pricePlan(invoice, family.prices, selected.map(s => rates[s.id]));
  const seats = selected.map(({ id }, i) => ({ studentId: id, courseId: picks[id],
    priceType: plan.picks[i]?.priceType, priceAmount: plan.picks[i]?.amount }));
  if (!family.options.length) return <p className={alert}>No open Weekend Club or Holiday Camp batch has an active class on staging.</p>;
  return <div className="min-w-0 space-y-4">
    <h3 className={title}>2. Select learners and courses</h3>
    <label className="block font-semibold">Programme and batch
      <select value={batch} className={inputStyle + ' mt-1'} onChange={e => { setBatch(e.target.value); setPicks({}); setRates({}); setConfirmed(false); }}>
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
            option.waitlisted.includes(student.id) && <p className={muted}>Already waitlisted. Enrol applies the selected price to the pending entry.</p>}
          {selected && <select className={inputStyle} aria-label={'Course for ' + student.name} value={picks[student.id]}
            onChange={e => { setPicks({ ...picks, [student.id]: e.target.value }); setConfirmed(false); }}>
            <option value="">Choose a course</option>
            {[...courses].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>}
        </div>;
      })}</div>
      <PriceReview invoice={invoice} prices={family.prices} plan={plan} learners={selected.map(s => s.name)}
        change={(i, rate) => { setRates({ ...rates, [selected[i].id]: rate }); setConfirmed(false); }} />
      <label className="flex items-start gap-2 leading-relaxed"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={confirmed}
        onChange={e => setConfirmed(e.target.checked)} />I checked the family, learners and courses for this test invoice.</label>
      <button className={actionStyle} disabled={!canEnrol || !confirmed || !plan.matches || !seats.length || seats.some(s => !s.courseId)}
        onClick={() => act({ kind: 'enrol', staging: true, confirmed, familyId: family.id, guardianId: family.guardianId,
          programId: option.programId, batch: option.batch, seats })}>Enrol</button>
    </>}
  </div>;
}

function Placement({ family, draft, act }: { family: FamilyDetail; draft: PrivatePayment['enrolment']; act: Act }) {
  const [message, setMessage] = useState('');
  const [groups, setGroups] = useState<Record<string, string>>({});
  const option = family.options.find(p => p.programId === draft.programId && p.batch === draft.batch);
  if (!option) return <p className={alert}>This batch is closed or has no active classes. Check Enrollments for the current placement.</p>;
  return <div className="min-w-0 space-y-3">
    <div><h3 className={title}>3. Place learners</h3>
      <p className={muted}>{option.program} · Batch {option.batch}</p></div>
    {message && <p role="status">{message}</p>}
    {draft.seats.map(seat => {
      const student = family.students.find(s => s.id === seat.studentId);
      if (!student) return <p key={seat.studentId} className={alert}>Learner unavailable. Check the family again.</p>;
      const choices = option.groups.filter(g => g.courseId === seat.courseId);
      const current = student.placement;
      const groupId = groups[student.id] || '';
      const selected = choices.find(g => g.id === groupId);
      const recipients = student.recipients ?? [];
      const canEmail = recipients.some(address => address.startsWith('Guardian · '));
      const sent = student.emailStatus === 'Class email sent.' || student.emailStatus === 'Class email delivered.';
      return <article key={seat.studentId} className={box}>
        <div><h4 className="font-bold">{student.name}</h4><p className={muted}>{current?.course ?? choices[0]?.course ?? 'Course unavailable'}</p></div>
        {seat.classId ? <>
          <p className="flex items-center gap-2 font-semibold text-emerald-800"><FiCheckCircle />Placed</p>
          <p>{current ? current.name + ' · Batch ' + current.batch + ' · ' + current.schedule : 'Check the current class in Enrollments.'}</p>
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
        {(!seat.classId || current?.active) && <PlacementAction id={seat.enrollmentId} familyId={family.id}
          label={seat.classId ? 'Transfer or check email' : 'Review placement options'}
          onSave={value => { setMessage(value); act({ kind: 'open', familyId: family.id }); }} />}
      </article>;
    })}
  </div>;
}
