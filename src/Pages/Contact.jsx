import { ArrowRight, CalendarClock, Check, Phone } from 'lucide-react';
import '../Styling/HomeConversion.css';

export const Contact = () => <section id="contact" className="estimate-contact-cta" aria-labelledby="estimate-contact-title">
  <div className="estimate-contact-card">
    <div className="estimate-contact-copy">
      <span className="estimate-contact-tag"><CalendarClock size={16} aria-hidden="true" /> Free estimates · Local service</span>
      <h2 id="estimate-contact-title">Ready to plan your project?</h2>
      <p>Tell us what you need, add your details, and choose an available time for your free estimate.</p>
      <div className="estimate-contact-benefits"><span><Check size={16} aria-hidden="true" />No obligation</span><span><Check size={16} aria-hidden="true" />45-minute visits</span><span><Check size={16} aria-hidden="true" />AI assistant available</span></div>
    </div>
    <div className="estimate-contact-actions">
      <a href="#hero-estimate" className="estimate-contact-primary">Get Free Estimate <ArrowRight size={18} aria-hidden="true" /></a>
      <a href="tel:+12397773713" className="estimate-contact-phone"><Phone size={18} aria-hidden="true" /> (239) 777-3713</a>
    </div>
  </div>
</section>;
