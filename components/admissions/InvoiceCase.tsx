'use client';

import { useState } from 'react';
import { FiCheck, FiFileText, FiFlag, FiMessageCircle } from 'react-icons/fi';
import { actionStyle as primary, inputStyle } from '@/components/OperationalWorkspace';
import { closed, courses, finished, placed, reasons, type Command, type Invoice, type RecordView } from '@/lib/admissions-review';
import type { PrivatePayment } from '@/lib/zoho-admissions';

export const money = (amount: number) => '₦' + amount.toLocaleString('en-NG');
const link = 'inline-flex min-h-10 items-center gap-1.5 rounded-md py-1 text-left font-semibold text-blue-700 hover:underline';
const secondary = 'rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold hover:bg-slate-50';
const muted = 'text-sm leading-relaxed text-slate-600';
const title = 'text-base font-bold text-slate-900';
const box = 'space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4';
type Props = { invoice: Invoice; record: RecordView; admin: boolean; save: (command: Command) => void; payment?: PrivatePayment };
type Panel = 'work' | 'invoice' | 'share' | 'link' | 'parent' | 'lookup' | 'family' | 'flag' | 'reset';

function Chat({ heading, children }: { heading: string; children: React.ReactNode }) {
  return <div className="space-y-2 rounded-xl rounded-tl-sm bg-emerald-50 p-4 text-sm leading-relaxed text-emerald-950">
    <p className="flex items-center gap-2 text-xs font-bold text-emerald-800"><FiMessageCircle />{heading}</p>{children}
  </div>;
}

export default function InvoiceCase({ invoice: d, record, admin, save, payment }: Props) {
  const r = record.state;
  const [panel, setPanel] = useState<Panel>('work');
  const [confirmed, setConfirmed] = useState(false);
  const [contact, setContact] = useState(d.contact);
  const [reason, setReason] = useState(reasons[0]);
  const [course, setCourse] = useState('Python 101');
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [group, setGroup] = useState<Record<string, string>>({});
  const [history, setHistory] = useState(false);
  const total = payment ? paymentAmount(payment) : money(d.unit * d.quantity);
  const number = payment ? payment.number || 'No invoice number' : d.id;
  const existing = d.journey === 'Already registered';
  const isNew = d.journey === 'New parent';
  const privatePlan = d.journey === 'Private plan';
  const selections = Object.entries(picks).map(([child, course]) => ({ child, course }));
  const valid = selections.length === d.quantity && selections.every(item => courses.includes(item.course));
  function go(next: Panel) { setPanel(next); setConfirmed(false); }
  const back = <button className={secondary} onClick={() => go('work')}>Back to case</button>;
  const confirm = (text: string) => <label className="flex cursor-pointer items-start gap-2 py-2">
    <input className="mt-0.5 h-4 w-4 shrink-0" type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{text}
  </label>;
  const attachment = <div className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-white p-2">
    <span className="rounded bg-red-50 p-1 text-xs font-bold text-red-700">{payment ? 'Sample PDF' : 'PDF'}</span>{number}.pdf</div>;
  const controls = (child: React.ReactNode) => <div className="flex flex-wrap items-center gap-2">{child}{back}</div>;
  function invoicePanel() {
    if (payment) return <>
      <div className={box}>
        <h3 className={title}>Zoho payment summary</h3>
        <p>{number} · {payment.payer}</p>
        <p className="font-bold text-emerald-800">{total} paid · Zero balance</p>
        {payment.paymentDate && <p>Last payment · {payment.paymentDate}</p>}
        <p className={muted}>The family, courses and class choices are fictional. No PDF was downloaded.</p>
      </div>{back}
    </>;
    return <>
      <div className={box}>
        <h3 className={title}>9jacodekids Academy · Sample invoice</h3>
        <p>Billed to {d.payer} · {d.id}</p>
        <p>{d.programme} · {d.period}</p>
        <p className="border-t pt-3">{d.quantity} × {money(d.unit)} = {total}</p>
        <p className="font-bold text-emerald-800">Paid {total} · Balance ₦0.00</p>
      </div>{back}
    </>;
  }
  function sharing() {
    const includeLink = panel === 'link';
    return <>
      <h3 className={title}>WhatsApp reply preview</h3>
      <p className={muted}>{payment ? 'Practice only. The attachment and reply are simulated. Nothing will be sent.' :
        'Use the original chat on the shared number. In this trial, use the button below to simulate sharing.'}</p>
      <Chat heading="Suggested message">
        {!r.shared && attachment}
        <p>Thank you for paying for {d.programme}! {includeLink ? 'Please register your child using this personal link.' :
          d.journey === 'Returning parent' && !r.seats.length ? 'Which children and courses would you like for this term?' : 'Here’s your paid invoice.'}</p>
        {includeLink && <><span className="block break-all font-semibold">9jacodekids.example/enrol/••••••</span>
          <p>We’ll email your class details after placement.</p></>}
      </Chat>
      {controls(<button className={primary} onClick={() => save({ action: includeLink ? 'link' : 'share' })}>
        {includeLink ? (r.shared ? 'Mark link as shared' : 'Mark invoice and link as shared') : 'Mark invoice as shared'}
      </button>)}
    </>;
  }
  function newFamily() {
    if (!r.linkShared) return <>
      <h3 className={title}>New parent · Paid before registering</h3>
      <p className={muted}>Support identified a new parent in the original WhatsApp conversation. Send the personal link there so the parent can register without opening the PDF.</p>
      <Chat heading="Sample parent message">“This is our first time. I’ve paid for one child for Holiday Camp. How do I register?”</Chat>
      <button className={primary} onClick={() => go('link')}>Prepare WhatsApp reply</button>
    </>;
    if (panel !== 'parent') return <>
      <h3 className={title}>Waiting for registration</h3>
      <p className={muted}>The link belongs to {number}. {payment ? 'Try the sample form to continue in this private test.' : 'Any Support officer can continue once the form arrives.'}</p>
      <button className={secondary} onClick={() => go('parent')}>Try the parent form</button>
    </>;
    return <>
      <h3 className={title}>Parent’s view · Sample registration</h3>
      <div className={box}><p>{d.payer} · Verified sample phone ending {d.contact}</p><p>Child · {d.children[0]}</p>
        <label className="block font-semibold">Preferred course
          <select className={inputStyle + ' mt-1'} value={course} onChange={e => setCourse(e.target.value)}>
            {courses.map(c => <option key={c}>{c}</option>)}
          </select>
        </label>
      </div>
      {controls(<button className={primary} onClick={() => save({ action: 'register', course })}>Submit sample registration</button>)}
    </>;
  }
  function matchFamily() {
    if (panel === 'lookup') return <>
      <h3 className={title}>{existing ? 'Find the original form' : 'Find the guardian'}</h3>
      <p className={muted}>Use the contact from the WhatsApp conversation. A payer name alone cannot identify a family.</p>
      <label className="block font-semibold">WhatsApp number · Sample contacts
        <select value={contact} onChange={e => setContact(e.target.value)} className={inputStyle + ' mt-2'}>
          <option value={d.contact}>Parent’s number ending {d.contact}</option>
          <option value="shared">Shared number · Multiple families</option>
        </select>
      </label>
      {contact === 'shared' ? <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-amber-950">
        <p>Two families share this number. Ask for a different contact or refer the case to Admin.</p>
        {controls(<button className={primary} onClick={() => save({ action: 'flag', reason: reasons[0] })}>Flag shared number</button>)}
      </div> : controls(<button className={primary} onClick={() => go('family')}>{existing ? 'Find registration' : 'Find family'}</button>)}
    </>;
    if (panel !== 'family') return existing ? <>
      <h3 className={title}>New parent · Registered before paying</h3>
      <p className={muted}>Find the original WordPress submission. The parent won’t need to register again.</p>
      <button className={primary} onClick={() => go('lookup')}>Look up registration</button>
    </> : <>
      <h3 className={title}>Returning parent · Use saved details</h3>
      <p className={muted}>Confirm the children and courses in the parent’s WhatsApp conversation. No repeat registration form is needed.</p>
      <Chat heading="Sample parent reply">“Ada would like Scratch 102 and Tobi wants Python 101. Zara won’t be joining this term.”</Chat>
      <button className={primary} onClick={() => go('lookup')}>Find existing family</button>
    </>;
    const agreement = confirm('I confirmed the guardian’s contact, children and courses in the original chat.');
    if (existing) return <>
      <h3 className={title}>One registration found · REG-371</h3>
      <div className={box}><p>{d.payer} · Phone ending {contact}</p><p>{d.children[0]} · Python 102 · {d.period}</p></div>
      {agreement}
      {controls(<button disabled={!confirmed} className={primary} onClick={() => save({ action: 'existing', contact, confirmed })}>Use this registration</button>)}
    </>;
    return <>
      <h3 className={title}>Choose children and courses</h3>
      <Chat heading="Parent’s choices">Ada · Scratch 102 &nbsp; / &nbsp; Tobi · Python 101</Chat>
      {d.children.map(child => <div key={child} className="grid items-center gap-2 border-b pb-3 sm:grid-cols-2">
        <label className="flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
          <input className="h-4 w-4" type="checkbox" checked={child in picks} onChange={e => {
            const next = { ...picks };
            if (e.target.checked) next[child] = ''; else delete next[child];
            setPicks(next); setConfirmed(false);
          }} />{child}
        </label>
        <select className={inputStyle} aria-label={'Course for ' + child} disabled={!(child in picks)}
          value={picks[child] || ''} onChange={e => { setPicks({ ...picks, [child]: e.target.value }); setConfirmed(false); }}>
          <option value="">Choose course</option>{courses.map(c => <option key={c}>{c}</option>)}
        </select>
      </div>)}
      <p aria-live="polite" className={selections.length > d.quantity ? 'text-red-700' : muted}>
        {selections.length} of {d.quantity} paid places selected{selections.length > d.quantity && ' · Remove one child or flag for Admin.'}
      </p>
      {agreement}
      {controls(<button className={primary} disabled={!valid || !confirmed}
        onClick={() => save({ action: 'returning', contact, confirmed, selections })}>Enrol selected children</button>)}
    </>;
  }
  function placement() {
    if (privatePlan && !payment) return <>
      <h3 className={title}>{r.scheduled ? 'Sent to scheduling' : 'Private plan · Paid upfront'}</h3>
      <p className={muted}>Parent portal registration REG-372 · {r.seats[0].child} · Python 101</p>
      <p>Eight 90-minute lessons, twice a week for four weeks.</p>
      {r.scheduled ? <p className={box}>Tutor assignment and timetable pending.</p> :
        <button className={primary} onClick={() => save({ action: 'schedule' })}>Send to tutor scheduling</button>}
    </>;
    return <>
      <h3 className={title}>{privatePlan ? 'Tutor and timetable' : 'Class placement'} · {placed(r)} of {d.quantity} placed</h3>
      <p className={muted}>{privatePlan ? 'Choose a sample tutor for eight 90-minute lessons over four weeks in the learner’s local time (Lagos).' :
        'Choose a class in Lagos time.'} Placing a child simulates their allocation email.</p>
      {r.seats.map(seat => <div key={seat.child} className="flex flex-wrap items-center gap-2 border-t pt-3">
        <div className="mr-auto"><strong>{seat.child}</strong><p className="text-xs text-slate-600">{seat.course}</p></div>
        {seat.group ? <div><strong>{seat.group}</strong><p className="text-xs text-emerald-800">Placed · Email simulated</p></div> :
          <><select className={inputStyle + (privatePlan ? ' sm:max-w-72' : ' sm:max-w-44')} aria-label={'Class for ' + seat.child} value={group[seat.child] || ''}
            onChange={e => setGroup({ ...group, [seat.child]: e.target.value })}><option value="">{privatePlan ? 'Choose tutor and time' : 'Choose class'}</option>
            {d.sessions.map(item => <option key={item}>{item}</option>)}</select>
            <button className={primary} disabled={!group[seat.child]} aria-label={'Place ' + seat.child}
              onClick={() => save({ action: 'place', child: seat.child, group: group[seat.child] })}>Place</button></>}
      </div>)}
      {payment && r.seats.filter(seat => seat.group).map(seat =>
        <details key={seat.child} className={box}>
          <summary className="cursor-pointer font-semibold text-blue-700">Preview placement email for {seat.child}</summary>
          <p>Dear {d.payer},</p>
          <p>{seat.child} has a place in {seat.course} for {d.programme}.</p>
          <p>{seat.group} · Lagos time · {d.period}</p>
          <p className={muted}>Practice email only. No message was sent.</p>
        </details>)}
      {finished(d, r) && !r.shared && <p className="text-amber-800">The paid invoice still needs to be shared.</p>}
    </>;
  }
  function task() {
    if (panel === 'invoice') return invoicePanel();
    if (admin && panel === 'reset') return <>
      <h3 className={title}>{payment ? 'Restart this private scenario?' : 'Restart ' + d.id + ' for everyone?'}</h3>
      <p>{payment ? 'Only this scenario will restart. Your other scenarios and the payment in Zoho stay unchanged.' :
        'This returns only this fictional case to its starting point. Its history stays available.'}</p>
      {controls(<button className={primary} onClick={() => save({ action: 'reset' })}>Restart this case</button>)}
    </>;
    if (r.hold) return <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-amber-950">
      <h3 className={title}>Admin review needed</h3><p>{r.hold}. The invoice stays paid. Placement is on hold.</p>
      {admin && <>{confirm('I resolved the discrepancy with the family in this exercise.')}
        <button disabled={!confirmed} className={primary} onClick={() => save({ action: 'resolve', confirmed })}>Return to Support</button></>}
    </div>;
    if (panel === 'flag') return <>
      <label className="block font-semibold">Reason for review<select className={inputStyle + ' mt-2'} value={reason} onChange={e => setReason(e.target.value)}>
        {reasons.map(item => <option key={item}>{item}</option>)}</select></label>
      {controls(<button className={primary} onClick={() => save({ action: 'flag', reason })}>Send for review</button>)}
    </>;
    if ((panel === 'share' && !r.shared) || panel === 'link') return sharing();
    return r.seats.length ? placement() : isNew ? newFamily() : matchFamily();
  }

  return <>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><p className="text-xs font-bold uppercase tracking-wider text-slate-500">{payment ? 'Practice family' : 'Zoho Invoice · ' + d.id}</p>
        <h2 className="mt-1 text-xl font-bold">{d.payer}</h2><p className={muted}>{d.programme} · {d.period} · {d.quantity} {d.quantity === 1 ? 'child' : 'children'}</p></div>
      {!payment && <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end"><strong className="text-lg">{total}</strong>
        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800"><FiCheck /> Paid in Zoho</span></div>}
    </div>
    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 border-b pb-2">
      <button className={link} onClick={() => go(panel === 'invoice' ? 'work' : 'invoice')}><FiFileText />{panel === 'invoice' ? 'Close invoice' : payment ? 'View payment' : 'View paid invoice'}</button>
      {r.shared ? <span className="inline-flex items-center gap-1 text-emerald-800"><FiCheck /> {payment ? 'WhatsApp simulated' : 'Shared on WhatsApp'}</span> :
        !r.hold && <button className={link} onClick={() => go('share')}><FiMessageCircle /> Share invoice</button>}
    </div>
    <ol className="my-4 grid grid-cols-3 gap-2 text-xs font-semibold">
      {['Payment', privatePlan ? 'Plan' : 'Registration', privatePlan ? 'Scheduling' : 'Placement'].map((name, i) => {
        const complete = i === 0 || (i === 1 && r.seats.length) || finished(d, r);
        const active = !complete && !r.hold && (i === 1 || r.seats.length);
        return <li key={name} className={'rounded-sm border-t-4 pt-1 ' + (complete ? 'border-emerald-600 text-emerald-800' :
          active ? 'border-blue-600 text-blue-800' : 'border-slate-200 text-slate-500')}>{complete ? '✓ ' : ''}{name}</li>;
      })}
    </ol>
    <section className="space-y-3">{task()}</section>
    <div className="mt-4 flex flex-wrap justify-between gap-x-4 border-t pt-1 text-xs">
      <button className={link} aria-expanded={history} onClick={() => setHistory(!history)}>{history ? 'Hide' : 'Show'} history</button>
      {!r.hold && !closed(d, r) && <button className={link} onClick={() => go('flag')}><FiFlag /> Flag for Admin</button>}
      {admin && <button className={link} onClick={() => go('reset')}>Restart sample</button>}
    </div>
    <ol className="space-y-2 text-xs text-slate-600">
      {record.history.slice(0, history ? 15 : 1).map((event, i) => <li key={i}>
        <strong>{event.by}</strong> · {event.event} · {new Date(event.time).toLocaleString('en-GB', { timeZone: 'Africa/Lagos' })} WAT
      </li>)}
      {(history || !record.history.length) && <li>{payment ? 'Zoho reported a paid invoice. Admissions steps are private simulations.' :
        'Sample import · Paid invoice received from Zoho after the academy bank check.'}</li>}
    </ol>
  </>;
}

export const paymentAmount = (row: PrivatePayment) => row.currency + ' ' +
  row.total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
