import PublicLoading from './PublicLoading';
import {lazy, Suspense, useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {useLocation} from 'react-router-dom';
import {trackPixelLead} from '../utils/openaiPixel';
import '../Styling/HomeConversion.css';
const EstimateRequestModal = lazy(() => import('./EstimateRequestModal'));
const serviceRoutes={'/painting':'painting','/drywall':'drywall','/cleaning':'cleaning','/home-services':'handyman'};
export default function GuidedEstimateHost(){
  const {pathname}=useLocation();
  const isServiceArea = pathname.startsWith('/service-area/');
  const isPaintingDetail = /^\/(interior|exterior)-painting(?:\/|$)/.test(pathname);
  const enabled=isPaintingDetail || pathname==='/' || Boolean(serviceRoutes[pathname]) || isServiceArea;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const launch = event => {
      const link = event.target.closest?.('a[href="#hero-estimate"], a[href="#contact"]');
      if (!enabled || (link?.getAttribute('href') === '#contact' && pathname === '/')) return;
      if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); setContactStatus({ type: '', message: '' }); setOpen(true);
    };
    document.addEventListener('click', launch);
    setOpen(enabled && (window.location.hash === '#hero-estimate' || (pathname !== '/' && window.location.hash === '#contact')));
  return () => document.removeEventListener('click', launch);
  }, [enabled, pathname]);
  const [contactStatus, setContactStatus] = useState({ type: '', message: '' });
  const [submitting, setSubmitting] = useState(false);

  const handleContactSubmit = async (details) => {

    setSubmitting(true);
    setContactStatus({ type: '', message: '' });

    try {
      const response = await fetch('/.netlify/functions/send-contact-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Failed to send request.');
      trackPixelLead();


      setContactStatus({
        type: 'success',
        message: 'Thanks! Your request was sent. Our team will contact you within 24 hours to discuss your project and next steps.',
      });
    } catch (error) {
      setContactStatus({
        type: 'error',
        message: error.message || 'We could not send your request. Please try again.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return open && enabled ? createPortal(<Suspense fallback={<PublicLoading label="Loading estimate form…" />}><EstimateRequestModal initialService={isServiceArea || isPaintingDetail ? 'painting' : serviceRoutes[pathname] || ''} onClose={() => setOpen(false)} onRequest={handleContactSubmit} onConfirmed={result => {trackPixelLead();setContactStatus({type:'success',message:'Your free estimate is booked for ' + result.preferredAppointment + '. We’ve saved your appointment and will send your confirmation details.'});}} submitting={submitting} status={contactStatus}/></Suspense>,document.body):null;
}
