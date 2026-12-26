'use client';

import PriceReview from './PriceReview';
import { pricePlan, type InvoiceAmount } from '@/lib/admission-pricing';

import { useState, type FormEvent } from 'react';
import { PhoneInput } from '@/components/ui';
import { WhatsAppFields } from '@/components/WhatsAppFields';
import { whatsappDraft, whatsappPayload } from '@/lib/whatsapp';
import { latestBirthday } from '@/lib/learner-birthday';
import { inputStyle, actionStyle } from '@/components/OperationalWorkspace';
import type { Intake, IntakeCommand, NewGuardian, PersonInput } from '@/lib/zoho-admissions';

const box = 'min-w-0 space-y-3 rounded-xl border border-slate-200 p-4';
const note = 'text-sm text-slate-600';
const link = 'min-h-10 text-sm font-semibold text-blue-700 hover:underline';
const field = inputStyle + ' mt-1';
const empty = { firstName: '', lastName: '', email: '' };
const key = (p: Intake['options'][number]) => p.programId + '/' + p.batch;

function NameFields({ label, value, update }: {
  label: string; value: PersonInput; update: (patch: Partial<PersonInput>) => void;
}) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <label>{label} first name<input className={field} value={value.firstName} required maxLength={100}
      onChange={e => update({ firstName: e.target.value })} /></label>
    <label>{label} last name<input className={field} value={value.lastName} required maxLength={100}
      onChange={e => update({ lastName: e.target.value })} /></label>
  </div>;
}

export default function InvoiceIntake({ data, invoice, submit, cancel, canEnrol = true }: {
  canEnrol?: boolean;
  data: Intake; invoice: InvoiceAmount; submit: (command: IntakeCommand) => void; cancel: () => void;
}) {
  const { registration: source, options } = data;
  const [batch, setBatch] = useState(options.length === 1 ? key(options[0]) : '');
  const option = options.find(p => key(p) === batch);
  const courses = new Map(option?.groups.map(g => [g.courseId, g.course]));
  const [guardian, setGuardian] = useState<NewGuardian>(source?.guardian || { ...empty, phone: '', phoneCountryCode: 'NG' });
  const [whatsapp, setWhatsapp] = useState(() => whatsappDraft());
  const [familyId, setFamily] = useState('');
  const family = source?.existing.find(f => f.id === familyId);
  const [confirmed, setConfirmed] = useState(false);
  type Draft = Omit<IntakeCommand['children'][number], 'priceType' | 'priceAmount'> & { priceType?: string };
  const newChild = { ...empty, dateOfBirth: '', courseId: '', existingStudentId: '' };
  const [children, setChildren] = useState<Draft[]>(() => source?.children.map(c => ({
    ...c, courseId: courses.has(c.courseId) ? c.courseId : [...courses].find(([, n]) =>
      n.toLowerCase() === c.courseName?.toLowerCase())?.[0] || '',
  })) || [newChild]);
  const change = (index: number, patch: Partial<Draft>) =>
    setChildren(children.map((c, i) => i === index ? { ...c, ...patch } : c));
  const plan = pricePlan(invoice, data.prices, children.map(c => c.priceType));
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEnrol || !option || !confirmed || !plan.matches) return;
    submit({ kind: 'intake', confirmed: true, staging: true, programId: option.programId, batch: option.batch,
      guardian: { ...guardian, whatsapp: whatsappPayload(whatsapp, guardian) },
      children: children.map((c, i) => ({
        ...c, priceType: plan.picks[i].priceType, priceAmount: plan.picks[i].amount,
        existingStudentId: c.existingStudentId === 'new' ? undefined : c.existingStudentId,
        dateOfBirth: source?.children[i].dateOfBirth || (family && c.existingStudentId !== 'new') ? undefined : c.dateOfBirth,
      })),
      ...(source && { source: { formId: source.formId, submissionId: source.submissionId,
        revision: source.revision, familyId: family?.id } }) });
  }
  return <form className="space-y-4" onSubmit={save} autoComplete="off">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-bold">{source ? 'Review WordPress registration #' + source.submissionId : 'Create a family'}</h3>
      <button type="button" className={link} onClick={cancel}>Back to matches</button>
    </div>
    {!options.length ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
      {source ? 'No open classes match the registration’s programme and batch. Check the form mapping and class schedule.' :
        'No open programme with active classes. Check the staging schedule.'}</p> : <>
      <div className="space-y-4" onChange={() => setConfirmed(false)}>
        {source?.existing.length ? <div className={box}>
          <h4 className="font-bold">Review existing family</h4>
          <p>{guardian.firstName} {guardian.lastName} · {guardian.email || guardian.phone}</p>
          <p className={note}>This contact matches a family. Confirm the household and check each learner. Existing contact details will stay unchanged.</p>
          {source.existing.map(f => <label key={f.id} className="flex items-start gap-2 rounded-lg bg-slate-50 p-3">
            <input type="radio" name="household" className="mt-1" required disabled={!f.guardian} checked={familyId === f.id}
              onChange={() => { setFamily(f.id); setChildren(children.map(c => ({ ...c, existingStudentId: '' }))); }}/>
            <span>{f.name} · {f.guardian || 'Review primary guardian in Families'} {f.ending && ' · Phone ending ' + f.ending}</span>
          </label>)}
        </div> : <div className={box}>
          <h4 className="font-bold">Primary guardian</h4>
          <p className={note}>Use the guardian’s confirmed details. The bank account holder may be someone else.</p>
          <NameFields label="Guardian" value={guardian} update={patch => setGuardian({ ...guardian, ...patch })} />
          <label className="block">Guardian email<input value={guardian.email || ''} type="email" className={field}
            onChange={e => setGuardian({ ...guardian, email: e.target.value })} /></label>
          {!guardian.email && <p className={note}>Add a guardian email before class placement.</p>}
          <PhoneInput label="Guardian Phone" required value={guardian.phone} countryCode={guardian.phoneCountryCode}
            onChange={phone => setGuardian(g => ({ ...g, phone }))}
            onCountryCodeChange={phoneCountryCode => setGuardian(g => ({ ...g, phoneCountryCode }))} />
          <WhatsAppFields contact={guardian} value={whatsapp} onChange={setWhatsapp} />
        </div>}
        <label className="block font-semibold">Programme and batch
          <select value={batch} required className={field} onChange={e => {
            setBatch(e.target.value); setChildren(children.map(c => ({ ...c, courseId: '' })));
          }}>
            <option value="">Choose an open batch</option>
            {options.map(p => <option key={key(p)} value={key(p)}>{p.program} · Batch {p.batch}</option>)}
          </select>
        </label>
        {children.map((child, i) => {
          const label = 'Learner ' + (i + 1);
          return <div className={box} key={i}>
            <div className="flex items-center justify-between"><h4 className="font-bold">{label}</h4>
              {!source && children.length > 1 && <button type="button" className={link} onClick={() => {
                setChildren(children.filter((_, j) => j !== i)); setConfirmed(false);
              }}>Remove</button>}
            </div>
            <NameFields label={label} value={child} update={patch => change(i, patch)} />
            {family && <label className="block">CMS learner
              <select required className={field} value={child.existingStudentId || ''} onChange={e => change(i, { existingStudentId: e.target.value })}>
                <option value="">Check for an existing learner</option>
                {family.students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                <option value="new">Add as a new learner</option>
              </select>
            </label>}
            {(!family || child.existingStudentId === 'new') && <div className="grid gap-3 sm:grid-cols-2">
              <label className="min-w-0">{label} date of birth {source?.children[i].dateOfBirth ? '(from WordPress)' : '(optional)'}
                <input type="date" className={field + ' min-h-10 read-only:bg-slate-50'} max={latestBirthday()}
                  value={child.dateOfBirth || ''} readOnly={!!source?.children[i].dateOfBirth}
                  onChange={e => change(i, { dateOfBirth: e.target.value })} /></label>
              <label className="min-w-0">{label} email (optional)
                <input type="email" className={field} value={child.email || ''} onChange={e => change(i, { email: e.target.value })} /></label>
            </div>}
            {source?.children[i].courseName && <p className={note}>Requested course · {source.children[i].courseName}</p>}
            <label className="block">{label} course
              <select className={field} required disabled={!option} value={child.courseId} onChange={e => change(i, { courseId: e.target.value })}>
                <option value="">Choose a course</option>
                {[...courses].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
              </select>
            </label>
          </div>;
        })}
        {!source && <button type="button" className={link} onClick={() => {
          setChildren([...children, newChild]); setConfirmed(false);
        }}>+ Add another learner</button>}
      </div>
      <PriceReview invoice={invoice} prices={data.prices} plan={plan}
        learners={children.map(c => {
          const existing = family?.students.find(s => s.id === c.existingStudentId);
          return existing?.name || [c.firstName, c.lastName].filter(Boolean).join(' ');
        })}
        change={(i, priceType) => { change(i, { priceType }); setConfirmed(false); }} />
      <p className={note}>One payment covers all selected learners. Class email is sent only when you place each learner.</p>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={confirmed}
        onChange={e => setConfirmed(e.target.checked)} />I verified the guardian, learners and courses against this payment.</label>
      <button className={actionStyle} disabled={!canEnrol || !confirmed || !plan.matches || !option || (!!source?.existing.length && !family)}>
        {source ? 'Import and enrol' : 'Create family and enrol'}</button>
    </>}
  </form>;
}
