import { useRef, useState } from 'react';
import { PaintRoller, PanelsTopLeft, Sparkles, House, Mic, ChevronRight, Phone, Check, X, ArrowLeft } from 'lucide-react';
import CrmModal from './CrmModal';
import logo from '../Assets/logo/brushline-logo-white-letters.webp';
import EstimateScheduleStep from './EstimateScheduleStep';
import ProjectAddressFields from './ProjectAddressFields';

const services = [
  { value: 'painting', title: 'Painting', detail: 'Interior, exterior, and fresh finishes', Icon: PaintRoller },
  { value: 'drywall', title: 'Drywall', detail: 'Repairs, installation, and texture matching', Icon: PanelsTopLeft },
  { value: 'cleaning', title: 'Cleaning', detail: 'Homes, rentals, and businesses', Icon: Sparkles },
  { value: 'handyman', title: 'Home services', detail: 'Repairs, assembly, and small projects', Icon: House },
];

export default function EstimateRequestModal({ onClose, onRequest, onConfirmed, submitting, status, initialService = '' }) {
  const [service, setService] = useState(initialService), [step, setStep] = useState(1);
  const [details, setDetails] = useState(null), [bookingBusy, setBookingBusy] = useState(false);
  const heading = useRef(null), name = useRef(null);
  const next = () => { setStep(2); requestAnimationFrame(() => name.current?.focus()); };
  const back = () => { setStep(1); requestAnimationFrame(() => heading.current?.focus()); };
  const close = () => { if (!submitting && !bookingBusy) onClose(); };
  const schedule = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (values.company) return;
    setDetails(values); setStep(3);
    requestAnimationFrame(() => heading.current?.focus());
  };
  return <CrmModal label="Request your free estimate" onDismiss={close} onClick={close}>
    <div className="estimate-wizard">
      <header className="estimate-wizard-header"><img src={logo} alt="Brushline Services" /><strong>Free estimate</strong><button type="button" aria-label="Close estimate form" disabled={submitting || bookingBusy} onClick={close}><X size={20} /></button></header>
      <div className="estimate-wizard-body">
        {status.type === 'success' ? <div className="estimate-wizard-success" role="status"><Check size={36} /><h2>Request received</h2><p>{status.message}</p><button className="estimate-wizard-next" onClick={close}>Done</button></div> : <>
          <div className="estimate-wizard-intro"><small>Step {step} of 3</small><h2 ref={heading} tabIndex={-1}>{step === 1 ? 'What can we help you with?' : step === 2 ? 'Tell us how to reach you' : 'Choose your date and time'}</h2><p>{step === 1 ? 'Pick the closest match for your project.' : step === 2 ? 'Add your contact details and project address to plan your visit.' : 'Pick an available time, then confirm your free estimate.'}</p></div>
          <div hidden={step !== 1}>
            <div className="estimate-service-options" role="group" aria-label="Choose your service">{services.map(({ value, title, detail, Icon }) => <button key={value} type="button" className={service === value ? 'selected' : ''} aria-pressed={service === value} onClick={() => setService(value)}><Icon size={24} aria-hidden="true" /><span><strong>{title}</strong><small>{detail}</small></span>{service === value ? <Check size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />}</button>)}</div>
            <div className="estimate-wizard-or">or let us guide you</div>
            <a className="estimate-ai-option" href="/assistant" onClick={close}><Mic size={24} aria-hidden="true" /><span><strong>Talk with our AI assistant</strong><small>Describe your project and choose an available visit time.</small></span><ChevronRight size={20} aria-hidden="true" /></a>
          </div>
          <form hidden={step !== 2} className="estimate-details-form" onSubmit={schedule}>
            <input type="hidden" name="service" value={service} />
            <input type="text" name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position:'absolute', left:'-10000px' }} />
            <fieldset disabled={submitting}>
              <label>Name<input ref={name} name="name" autoComplete="name" required maxLength={150} /></label>
              <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
              <label>Phone number<input name="phone" type="tel" autoComplete="tel" required maxLength={40} /></label>
              <ProjectAddressFields />
              <small className="estimate-consent">Online estimates: Cape Coral, Fort Myers, Estero, Bonita Springs, and Naples.</small>
              <label>Project details <span>(optional)</span><textarea name="message" rows={3} maxLength={3000} /></label>
            </fieldset>
            {status.type === 'error' && <p role="alert" className="estimate-wizard-error">{status.message}</p>}
            <div className="estimate-details-actions"><button type="button" className="estimate-back" disabled={submitting} onClick={back}><ArrowLeft size={16} />Back</button><button className="estimate-wizard-next" disabled={submitting}>Next: Date & time</button></div>
            <small className="estimate-consent">By submitting, you agree to our <a href="/privacy">Privacy Policy</a>.</small>
          </form>
          {step === 3 && <EstimateScheduleStep details={details} onConfirmed={onConfirmed} onRequest={onRequest} requestBusy={submitting} onBusy={setBookingBusy} onBack={() => { setStep(2); requestAnimationFrame(() => name.current?.focus()); }} />}
          {step === 3 && status.type === 'error' && <p role="alert" className="estimate-wizard-error">{status.message}</p>}
        </>}
      </div>
      <footer className="estimate-wizard-footer">{step === 1 && status.type !== 'success' && <button className="estimate-wizard-next" type="button" disabled={!service} onClick={next}>Next: Your details <ChevronRight size={18} /></button>}<a href="tel:2397773713"><Phone size={16} />Questions? Call (239) 777-3713</a><div><span><Check size={14} />Free estimates</span><span><Check size={14} />No obligation</span><span><Check size={14} />Local team</span></div></footer>
    </div>
  </CrmModal>;
}
