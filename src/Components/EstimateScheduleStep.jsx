import { useCallback, useEffect, useRef, useState } from 'react';

const zone = 'America/New_York';
const dayLabel = day => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: zone, weekday:'short', month:'short', day:'numeric' });
const timeLabel = start => new Date(start).toLocaleTimeString('en-US', { timeZone:zone, hour:'numeric', minute:'2-digit' });

export default function EstimateScheduleStep({ details, onConfirmed, onRequest, onBack, onBusy, requestBusy }) {
  const [token, setToken] = useState(''), [slots, setSlots] = useState([]), [day, setDay] = useState(''), [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [saving, setSaving] = useState(false), [uncertain, setUncertain] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async existingToken => {
    setLoading(true); setError(''); setSelected('');
    try {
      let session = existingToken;
      if (!session) {
        const response = await fetch('/.netlify/functions/estimate-booking-session', { method:'POST' });
        const result = await response.json().catch(() => { throw new Error('Online booking is unavailable here. Request a call instead.'); });
        if (!response.ok) throw new Error(result.error || 'Online booking is unavailable.');
        session = result.bookingToken;
        if (mounted.current) setToken(session);
      }
      const response = await fetch('/.netlify/functions/estimate-availability', { headers: { 'X-Booking-Token': session } });
      const result = await response.json().catch(() => { throw new Error('Availability could not be checked. Please try again or request a call.'); });
      if (!response.ok) throw new Error(result.error || 'Availability could not be checked.');
      if (mounted.current) { setSlots(result.slots); setDay(result.slots[0]?.date || ''); }
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setLoading(false); }
  }, []);
  useEffect(() => { load(''); }, [load]); // One signed session per booking attempt; retain it for retries.
  async function confirm() {
    setSaving(true); onBusy(true); setError('');
    let definitiveResponse = false;
    try {
      const response = await fetch('/.netlify/functions/book-estimate-appointment', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ bookingToken:token, start:selected, confirmed:true, lead:{fullName:details.name, phone:details.phone, email:details.email, address:details.address, service:details.service, projectDetails:details.message} }) });
      const result = await response.json().catch(() => { throw new Error('The booking response was interrupted. Retry this same appointment to check its status.'); });
      if (!response.ok) {
        definitiveResponse = (response.status < 500 && response.status !== 409) || Boolean(result.refreshAvailability);
        if (result.refreshAvailability) { setUncertain(false); await load(token); }
        else if (response.status >= 500 || response.status === 409) setUncertain(true);
        throw new Error(result.error || 'We could not confirm the appointment.');
      }
      onConfirmed(result);
    } catch (failure) { setError(failure.message); if (!definitiveResponse) setUncertain(true); }
    finally { setSaving(false); onBusy(false); }
  }
  const busy = saving || requestBusy;
  return <div className="estimate-schedule-step">
    <p className="estimate-visit-summary">Free in-home estimate · 45 minutes · Eastern time<br />{details.address}</p>
    {loading ? <p role="status">Checking available appointments…</p> : <>
      {!slots.length && !error && <p>No openings in the next 30 days. Request a call to arrange another time.</p>}
      {!!slots.length && <fieldset disabled={busy || uncertain}>
        <label>Choose a date<select aria-label="Estimate date" value={day} onChange={event => { setDay(event.target.value); setSelected(''); }}>{[...new Set(slots.map(slot => slot.date))].map(date => <option key={date} value={date}>{dayLabel(date)}</option>)}</select></label>
        <div className="estimate-time-options" role="group" aria-label="Available estimate times">{slots.filter(slot => slot.date === day).map(slot => <button key={slot.start} type="button" aria-pressed={selected === slot.start} className={selected === slot.start ? 'selected' : ''} onClick={() => setSelected(slot.start)}>{timeLabel(slot.start)}</button>)}</div>
      </fieldset>}
    </>}
    {selected && <p className="estimate-selected-time">{dayLabel(day)} at {timeLabel(selected)} Eastern</p>}
    {error && <p role="alert" className="estimate-wizard-error">{error}</p>}
    {uncertain && <p>Retry this same appointment to check its confirmation before choosing another time.</p>}
    <button className="estimate-wizard-next" disabled={!selected || busy || loading} onClick={confirm}>{saving ? 'Confirming…' : uncertain ? 'Retry confirmation' : 'Confirm free estimate'}</button>
    <div className="estimate-schedule-actions"><button disabled={busy || uncertain} onClick={onBack}>Back</button><button disabled={busy || uncertain || loading} onClick={() => load(token)}>Refresh times</button><button disabled={busy || uncertain} onClick={() => onRequest(details)}>{requestBusy ? 'Sending…' : 'Ask us to call instead'}</button></div>
  </div>;
}
