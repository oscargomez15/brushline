import {ArrowRight, Phone, Star} from 'lucide-react';
export default function ServiceHeroActions(){
  return <><div className="service-hero-actions"><a href="#hero-estimate" className="service-hero-estimate">Get Free Estimate <ArrowRight size={18} aria-hidden="true"/></a><a href="tel:+12397773713" className="service-hero-call"><Phone size={18} aria-hidden="true"/>(239) 777-3713</a></div><p className="service-hero-note">Let’s talk about your project. No obligation.</p><span className="service-hero-trust"><Star size={15} aria-hidden="true"/> Highly rated by homeowners across SWFL</span></>;
}
