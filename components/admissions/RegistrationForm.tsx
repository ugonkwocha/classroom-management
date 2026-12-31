'use client';

import { useState } from 'react';
import { FiPlus } from 'react-icons/fi';
import { actionStyle, inputStyle, card, workspaceRequest } from '@/components/OperationalWorkspace';
import { WhatsAppFields } from '@/components/WhatsAppFields';
import { PhoneInput } from '@/components/ui/PhoneInput';
import { whatsappDraft, whatsappPayload } from '@/lib/whatsapp';
import { latestBirthday } from '@/lib/learner-birthday';
import { naira } from '@/lib/admission-pricing';
import { registrationDesk, registrationTimeLabel, type RegistrationContact, type RegistrationOptions, type RegistrationOffer } from '@/lib/registration-types';

const blankChoice = () => ({ batch: '', offerId: '', alternatives: [] as string[], priceType: '', reported: false });
const blankLearner = () => ({ studentId: '', firstName: '', lastName: '', dob: '', selections: [blankChoice()] });
type Choice = ReturnType<typeof blankChoice>;
type Learner = ReturnType<typeof blankLearner>;
const batchKey = (o: RegistrationOffer) => o.programId + '/' + o.batch;
const label = 'block min-w-0 space-y-1.5 text-sm font-semibold text-slate-800';
const field = inputStyle + ' block min-h-11 font-normal';
const add = 'inline-flex min-h-10 items-center gap-1 text-sm font-bold text-blue-700';
const remove = 'py-1 text-sm font-semibold text-red-700';
const box = 'mt-0.5 h-4 w-4 shrink-0 accent-blue-700';

function Selection({ choice, options, update, used }: {
  choice: Choice; options: RegistrationOptions; update: (c: Choice) => void; used: string[];
}) {
  const batches = [...new Map(options.offers.map(o => [batchKey(o), o])).values()];
  const available = options.offers.filter(o => batchKey(o) === choice.batch);
  const alternatives = available.filter(o => o.id !== choice.offerId);
  return <div className="min-w-0 space-y-3">
    <div className="grid min-w-0 gap-3 lg:grid-cols-3">
      <label className={label}>Programme and batch
        <select required className={field} value={choice.batch} onChange={e => update({ ...blankChoice(), batch: e.target.value })}>
          <option value="">Select a batch</option>
          {batches.map(o => <option key={batchKey(o)} value={batchKey(o)} disabled={used.includes(batchKey(o))}>
            {o.programName} · Batch {o.batch}</option>)}
        </select></label>
      <label className={label}>Course and time
        <select required disabled={!choice.batch} className={field} value={choice.offerId}
          onChange={e => update({ ...choice, offerId: e.target.value, alternatives: [] })}>
          <option value="">Select a course</option>
          {available.map(o => <option key={o.id} value={o.id}>{o.courseName} · {registrationTimeLabel(o.time)}</option>)}
        </select></label>
      <label className={label}>Estimated fee
        <select required className={field} value={choice.priceType}
          onChange={e => update({ ...choice, priceType: e.target.value, alternatives: [] })}>
          <option value="">Choose a rate</option>
          {options.prices.map(p => <option key={p.priceType} value={p.priceType}>{p.label} · {naira(p.amount)}</option>)}
        </select></label>
    </div>
    <label className="flex gap-2 text-sm"><input type="checkbox" className={box} checked={choice.reported}
      onChange={e => update({ ...choice, reported: e.target.checked, alternatives: [] })} />
      Parent says they have already paid for this class. Admin still needs to verify payment.</label>
    {choice.offerId && choice.priceType && !choice.reported && alternatives.length > 0 && <details className="text-sm">
      <summary className="cursor-pointer py-1 font-semibold text-blue-700">Allow changes at the same fee ({choice.alternatives.length})</summary>
      <p className="my-2 text-slate-600">Select only options this child qualifies for. The verified parent can switch while unpaid.</p>
      {alternatives.map(o => <label key={o.id} className="flex gap-2 py-1.5"><input className={box} type="checkbox"
        checked={choice.alternatives.includes(o.id)} onChange={e => update({ ...choice, alternatives: e.target.checked ?
          [...choice.alternatives, o.id] : choice.alternatives.filter(id => id !== o.id) })} />{o.courseName} · {registrationTimeLabel(o.time)}</label>)}
    </details>}
  </div>;
}

export default function RegistrationForm({ options, saved }: { options: RegistrationOptions; saved: (id: string) => void }) {
  const [email, setEmail] = useState('');
  const [guardian, setGuardian] = useState<RegistrationContact | null>();
  const [contact, setContact] = useState({ name: '', phone: '', phoneCountryCode: 'NG' });
  const [whatsapp, setWhatsapp] = useState(() => whatsappDraft());
  const [learners, setLearners] = useState([blankLearner()]);
  const [requestId] = useState(() => crypto.randomUUID());
  const [approved, approve] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const batchLimit = Math.min(24, new Set(options.offers.map(batchKey)).size);
  const price = (c: Choice) => options.prices.find(p => p.priceType === c.priceType)?.amount ?? 0;
  const total = learners.flatMap(l => l.selections).reduce((sum, c) => sum + (c.reported ? 0 : price(c)), 0);
  const update = (index: number, data: Partial<Learner>) => setLearners(learners.map((l, i) => i === index ? { ...l, ...data } : l));
  async function submit() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (guardian === undefined) {
        setGuardian((await workspaceRequest(registrationDesk, { action: 'lookup', email })).guardian);
      } else {
        const { id } = await workspaceRequest(registrationDesk, {
          action: 'create', requestId, approved, email, guardianId: guardian?.id, name: contact.name,
          country: contact.phoneCountryCode, phone: contact.phone, whatsapp: guardian ? undefined : whatsappPayload(whatsapp, contact),
          learners: learners.map(l => ({ ...l, studentId: l.studentId === 'new' ? undefined : l.studentId, selections: l.selections.map(c => ({ ...c, amount: price(c) })) })),
        });
        saved(id);
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); }
    finally { setBusy(false); }
  }
  if (!options.offers.length || !options.prices.length) return <p className={card}>Set up an open group class and an active rate before adding a registration.</p>;
  return <form onSubmit={e => { e.preventDefault(); submit(); }} className="mx-auto max-w-5xl">
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <section className={card + ' space-y-4'}>
        <h2 className="text-lg font-bold">New registration</h2>
        {guardian === undefined ? <>
          <p className="text-sm text-slate-600">Check the primary guardian’s email first so returning families can use their existing details.</p>
          <label className={label}>Parent / Guardian email<input type="email" required className={field} value={email}
            onChange={e => setEmail(e.target.value)} /></label>
          <button className={actionStyle}>{busy ? 'Checking…' : 'Check email'}</button>
        </> : <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50 p-3 text-sm">
            <div className="min-w-0 break-words"><b>{guardian ? 'Returning family · ' + guardian.name : 'New guardian'}</b><p>{email}</p></div>
            <button type="button" className={add} onClick={() => {
              setLearners([blankLearner()]); setGuardian(undefined); setWhatsapp(whatsappDraft()); setError('');
              setContact({ name: '', phone: '', phoneCountryCode: 'NG' }); approve(false);
            }}>Start over</button>
          </div>
          {!guardian && <div className="space-y-4" onChange={() => approve(false)}>
            <label className={label}>Parent / Guardian name<input className={field} required maxLength={100} value={contact.name}
              onChange={e => setContact({ ...contact, name: e.target.value })} /></label>
            <PhoneInput label="Parent / Guardian phone" required value={contact.phone} countryCode={contact.phoneCountryCode}
              onChange={phone => setContact(old => ({ ...old, phone }))}
              onCountryCodeChange={phoneCountryCode => setContact(old => ({ ...old, phoneCountryCode }))} />
            <WhatsAppFields contact={contact} value={whatsapp} onChange={setWhatsapp} />
          </div>}
        </>}
      </section>
      {guardian !== undefined && <>
        <div className="space-y-3" onChange={() => approve(false)}>
          {learners.map((learner, index) => <section key={index} className={card + ' min-w-0 space-y-4'}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold">Child {index + 1}</h3>
              {learners.length > 1 && <button className={remove} type="button" onClick={() => {
                setLearners(learners.filter((_, i) => index !== i)); approve(false);
              }}>Remove child</button>}
            </div>
            {guardian && <label className={label}>Child in this family
              <select className={field} required value={learner.studentId}
                onChange={e => update(index, { ...blankLearner(), studentId: e.target.value })}>
                <option disabled value="">Choose a child</option>
                {guardian.learners.map(l => <option key={l.id} value={l.id} disabled={learners.some((x,i) => i !== index && x.studentId === l.id)}>
                  {l.firstName} {l.lastName}</option>)}
                <option value="new">Add a new child</option>
              </select></label>}
            {(!guardian || learner.studentId === 'new') && <div className="grid gap-3 sm:grid-cols-3">
              <label className={label}>First name<input required maxLength={100} className={field} value={learner.firstName}
                onChange={e => update(index, { firstName: e.target.value })} /></label>
              <label className={label}>Last name<input required maxLength={100} className={field} value={learner.lastName}
                onChange={e => update(index, { lastName: e.target.value })} /></label>
              <label className={label}>Birthday (optional)<input type="date" max={latestBirthday()} className={field} value={learner.dob}
                onChange={e => update(index, { dob: e.target.value })} /></label>
            </div>}
            {learner.selections.map((c, j) => <div key={j} className="space-y-2 rounded-xl bg-slate-50 p-3">
              <Selection choice={c} options={options} used={learner.selections.filter((_, k) => k !== j).map(o => o.batch)}
                update={v => update(index, { selections: learner.selections.map((previous,k) => j === k ? v : previous) })} />
              {learner.selections.length > 1 && <button type="button" className={remove} onClick={() => {
                update(index, { selections: learner.selections.filter((_,k) => j !== k) }); approve(false);
              }}>Remove batch</button>}
            </div>)}
            {learner.selections.length < batchLimit && <button type="button" className={add} onClick={() => {
              update(index, { selections: [...learner.selections, blankChoice()] }); approve(false);
            }}><FiPlus />Add another batch</button>}
          </section>)}
          <button type="button" className={add} disabled={learners.length >= 20} onClick={() => {
            setLearners([...learners, blankLearner()]); approve(false);
          }}><FiPlus />Add another child</button>
        </div>
        <div className={card + ' space-y-3 text-sm'}>
          <p className="font-bold">Estimated amount due · {naira(total)}</p>
          <p className="text-slate-600">Saving does not send email, confirm payment or reserve places. Payments awaiting verification are excluded.</p>
          <label className="flex gap-2"><input type="checkbox" checked={approved} onChange={e => approve(e.target.checked)} className={box}/>
            I checked the guardian’s details, each child’s eligibility, course options and fees.</label>
          <button className={actionStyle} disabled={!approved || busy}>{busy ? 'Saving…' : 'Save registration'}</button>
        </div>
      </>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">{error}</p>}
    </fieldset>
  </form>;
}
