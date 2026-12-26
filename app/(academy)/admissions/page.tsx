'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { workspaceRequest, card, inputStyle, actionStyle } from '@/components/OperationalWorkspace';
import { PlacementAction } from '@/components/admissions/GroupPlacement';
import { WhatsAppFields } from '@/components/WhatsAppFields';
import { PhoneInput } from '@/components/ui';
import { whatsappDraft, whatsappPayload } from '@/lib/whatsapp';
import { latestBirthday } from '@/lib/learner-birthday';

type Person = { firstName: string; lastName: string };
type Match = { id: string; displayName: string; guardians: (Person & { needsReview?: boolean })[] };
type Batch = { id: string; name: string; batch: number; groups: { id: string; name: string; schedule: string }[] };
type Enrollment = {
  id: string; programId: string; program: { name: string }; batchNumber: number; class?: { name: string };
  paymentStatus: string; status: string; claim: 'mine' | 'busy' | 'open';
};
type Case = { placementEmail: boolean; family: Match & { students: (Person & { id: string; certificates: { id: string; courseTitleSnapshot: string }[]; enrollments: Enrollment[] })[] }; options: Batch[] };
const endpoint = '/api/portal/admissions';
const blank = { phone: '', phoneCountryCode: 'NG' };

export default function Admissions() {
  const params = useSearchParams();
  const [waitlistOnly, setWaitlistOnly] = useState(params.get('view') === 'waitlist');
  const requests = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    requests.current = controller;
    return () => controller.abort();
  }, []);
  const [matches, setMatches] = useState<Match[]>();
  const [detail, setDetail] = useState<Case>();
  const [newFamily, setNewFamily] = useState(false);
  const [contact, setContact] = useState(blank);
  const [whatsapp, setWhatsapp] = useState(() => whatsappDraft());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await task(); } catch (err: any) { setMessage(err.message); } finally { setBusy(false); }
  }
  async function open(id: string) {
    setDetail(await workspaceRequest(endpoint + '?family=' + encodeURIComponent(id), undefined, requests.current?.signal));
    setNewFamily(false);
    setMatches(undefined);
  }
  function save(action: string, fields: object, confirmation: string) {
    if (!detail) return;
    const familyId = detail.family.id;
    return run(async () => {
      const result = await workspaceRequest(endpoint, { familyId, action, ...fields });
      await open(familyId);
      setMessage(result?.emailStatus ? 'Placed in group. ' + result.emailStatus : confirmation);
    });
  }
  function names(guardian = false) {
    return <div className="grid gap-3 sm:grid-cols-2">
      <label>{guardian ? 'Guardian first name' : 'Learner first name'}<input required name="firstName" className={inputStyle} /></label>
      <label>{guardian ? 'Guardian last name' : 'Learner last name'}<input required name="lastName" className={inputStyle} /></label>
    </div>;
  }
  return <>
    <section className={card}>
      <h2 className="text-lg font-bold">Find a family</h2>
      <p className="mt-1 text-sm text-slate-600">Open a family to see their learners, manage the waitlist or place a student after payment is confirmed.</p>
      <form className="mt-3 flex flex-wrap gap-3" onSubmit={e => {
        e.preventDefault();
        const q = String(new FormData(e.currentTarget).get('q'));
        run(async () => {
          setDetail(undefined);
          setMatches(undefined);
          setNewFamily(false);
          setMatches((await workspaceRequest(endpoint + '?q=' + encodeURIComponent(q), undefined, requests.current?.signal)).matches);
        });
      }}>
        <input required minLength={3} maxLength={80} name="q" aria-label="Family search" placeholder="Family name, learner name or guardian email"
          className={inputStyle + ' sm:max-w-md'} />
        <button className={actionStyle} disabled={busy}>Search</button>
        <button type="button" className="px-2 font-semibold text-blue-700" disabled={busy}
          onClick={() => { setNewFamily(true); setDetail(undefined); setMessage(''); setMatches(undefined); }}>+ New family</button>
      </form>
      {matches?.length === 0 && <p className="mt-3 text-sm">No matches. Check the spelling before adding a family.</p>}
      {matches?.map(item => <button className="mt-3 block w-full border-t pt-3 text-left text-sm" key={item.id} disabled={busy}
        onClick={() => run(() => open(item.id))}>
        <strong className="text-blue-700">{item.displayName}</strong> · {item.guardians[0]?.firstName} {item.guardians[0]?.lastName}
      </button>)}
    </section>
    {message && <p className="sticky top-2 z-10 rounded-xl bg-blue-100 p-4 text-sm" role="status">{message}</p>}
    {newFamily && <form className={card + ' max-w-2xl space-y-4 text-sm'} onSubmit={e => {
      e.preventDefault();
      const fields = Object.fromEntries(new FormData(e.currentTarget));
      run(async () => {
        const guardian = { firstName: fields.firstName, lastName: fields.lastName, email: fields.email, ...contact,
          whatsapp: whatsappPayload(whatsapp, contact) };
        const family = await workspaceRequest('/api/families', { guardians: [guardian] });
        setContact(blank);
        setWhatsapp(whatsappDraft());
        await open(family.id);
        setMessage('Family created. Add the learner below.');
      });
    }}>
      <h2 className="text-lg font-bold">New family</h2>
      {names(true)}
      <label className="block">Guardian email<input type="email" name="email" className={inputStyle} /></label>
      <PhoneInput label="Guardian Phone" required value={contact.phone} countryCode={contact.phoneCountryCode}
        onChange={phone => setContact({ ...contact, phone })}
        onCountryCodeChange={phoneCountryCode => setContact({ ...contact, phoneCountryCode })} />
      <WhatsAppFields contact={contact} value={whatsapp} onChange={setWhatsapp} />
      <button className={actionStyle} disabled={busy}>Create family</button>
    </form>}
    {detail && <section key={detail.family.id} className="space-y-4">
      <h2 className="text-xl font-bold">{detail.family.displayName}</h2>
      {detail.family.guardians[0]?.needsReview && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">Admin must review this guardian before portal access or placement.</p>}
      <details className={card} open={!detail.family.students.length}>
        <summary className="cursor-pointer font-bold text-blue-700">Add learner</summary>
        <form className="mt-4 max-w-xl space-y-3 text-sm" onSubmit={e => {
          e.preventDefault();
          const form = e.currentTarget;
          save('learner', Object.fromEntries(new FormData(form)), 'Learner added.');
        }}>
          {names()}
          <label className="block">Learner date of birth (optional)
            <input type="date" name="dateOfBirth" max={latestBirthday()} className={inputStyle + ' min-h-10'} />
          </label>
          <button className={actionStyle} disabled={busy}>Save learner</button>
        </form>
      </details>
      {!!detail.family.students.length && <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={waitlistOnly} onChange={event => setWaitlistOnly(event.target.checked)} />
        Show only this family’s waitlist
      </label>}
      {waitlistOnly && !detail.family.students.some(s => s.enrollments.some(row => row.status === 'WAITLIST')) &&
        <p className="text-sm text-slate-600">No one in this family is on the waitlist.</p>}
      {detail.family.students.filter(s => !waitlistOnly || s.enrollments.some(row => row.status === 'WAITLIST')).map(s => <article key={s.id} className={card + ' space-y-4'}>
        <h3 className="text-lg font-bold">{s.firstName} {s.lastName}</h3>
        {!waitlistOnly && s.certificates.map(cert => <div key={cert.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Certificate issued · {cert.courseTitleSnapshot}</span>
          <button disabled={busy} className="font-semibold text-blue-700" onClick={() => {
            if (window.confirm('Resend this certificate to the verified primary guardian?')) {
              save('resend', { certificateId: cert.id }, 'Sent to the verified primary guardian.');
            }
          }}>Resend to verified guardian</button>
        </div>)}
        {s.enrollments.filter(row => !waitlistOnly || row.status === 'WAITLIST').map(row => {
          const groups = detail.options.find(o => o.id === row.programId && o.batch === row.batchNumber)?.groups || [];
          const enrollmentId = row.id;
          return <div className="space-y-3 border-t pt-3 text-sm" key={row.id}>
            <p className="font-semibold">{row.program.name} · Batch {row.batchNumber} · {row.class?.name || 'Waitlist'} · Payment {row.paymentStatus.toLowerCase()}</p>
            {detail.placementEmail && row.claim !== 'busy' &&
              <PlacementAction id={enrollmentId} familyId={detail.family.id}
                label={row.class ? 'Transfer or check email' : 'Review placement'}
                onSave={text => { void run(async () => { await open(detail.family.id); setMessage(text); }); }} />}
            {row.status === 'WAITLIST' && <>
              {row.claim === 'busy' && <p>Another officer is working on this case.</p>}
              {row.claim === 'open' && <button disabled={busy} className={actionStyle}
                onClick={() => save('claim', { enrollmentId }, 'Claimed for 20 minutes.')}>Claim case</button>}
              {row.claim === 'mine' && <>
                <button className="text-blue-700" disabled={busy} onClick={() => save('release', { enrollmentId }, 'Case released.')}>Release case</button>
                {!detail.placementEmail && row.paymentStatus !== 'PENDING' && groups.length > 0 && !detail.family.guardians[0]?.needsReview &&
                  <form className="flex flex-wrap gap-2" onSubmit={e => {
                    e.preventDefault();
                    save('place', { enrollmentId, classId: new FormData(e.currentTarget).get('group') }, 'Placed in group. Admin can send the allocation.');
                  }}>
                    <select className={inputStyle + ' max-w-md'} name="group" aria-label="Group" required>
                      {groups.map(g => <option key={g.id} value={g.id}>{g.name} · {g.schedule}</option>)}
                    </select>
                    <button disabled={busy} className={actionStyle}>{detail.placementEmail ? 'Place and email' : 'Place in group'}</button>
                    {detail.placementEmail && <p className="w-full text-sm text-amber-900">Staging sends real class emails to eligible guardians and the learner if they have an email address.</p>}
                  </form>}
              </>}
            </>}
            {row.status === 'ASSIGNED' && row.class && <details>
              <summary className="cursor-pointer font-semibold text-blue-700">Prepare completion review</summary>
              <form className="mt-3 max-w-lg space-y-3" onSubmit={e => {
                e.preventDefault();
                save('draft', { enrollmentId, ...Object.fromEntries(new FormData(e.currentTarget)) }, 'Draft submitted to Admin. Enrolment unchanged.');
              }}>
                <select className={inputStyle} name="suggestion" aria-label="Proposed outcome">
                  <option value="COMPLETED">Completed</option><option value="NOT_COMPLETED">Not completed</option>
                </select>
                <textarea aria-label="Reason for recommendation" placeholder="Reason for recommendation" name="note" required maxLength={500} className={inputStyle} />
                <button disabled={busy} className={actionStyle}>Submit for Admin review</button>
              </form>
            </details>}
          </div>;
        })}
        {!waitlistOnly && (detail.options.length ? <form className="flex flex-wrap gap-2" onSubmit={e => {
          e.preventDefault();
          const option = detail.options[Number(new FormData(e.currentTarget).get('option'))];
          save('waitlist', { studentId: s.id, programId: option.id, batch: option.batch }, 'Added to waitlist with payment pending.');
        }}>
          <select name="option" className={inputStyle + ' max-w-md'} aria-label="Open programme batch" defaultValue="" required>
            <option disabled value="">Choose a programme and batch</option>
            {detail.options.map((o, i) => <option key={i} value={i}>{o.name} · Batch {o.batch}</option>)}
          </select>
          <button className={actionStyle} disabled={busy}>Add to waitlist</button>
        </form> : <p className="text-sm text-slate-600">No open batches.</p>)}
      </article>)}
    </section>}
  </>;
}
