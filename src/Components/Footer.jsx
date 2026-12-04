import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Phone, MessageSquare, Mail, MapPin, Clock, ArrowRight } from 'lucide-react';
import { FaInstagram, FaTiktok } from 'react-icons/fa';
import { AiOutlineFacebook } from 'react-icons/ai';
import { IoLogoGoogle } from 'react-icons/io';
import mascotLogo from '../Assets/logo/brushline-logo-white-letters.webp';
import '../Styling/Footer.css';

const services = [
  ['/interior-painting', 'Interior Painting'],
  ['/exterior-painting', 'Exterior Painting'],
  ['/painting', 'All Painting Services'],
  ['/drywall', 'Drywall Repair'],
  ['/home-services', 'Home Repairs & Assembly'],
  ['/cleaning', 'House Cleaning'],
];
const cities = [
  ['cape-coral', 'Cape Coral'], ['fort-myers', 'Fort Myers'],
  ['estero', 'Estero'], ['bonita-springs', 'Bonita Springs'], ['naples', 'Naples'],
];
const socials = [
  ['https://www.facebook.com/BrushlineServices/', 'Facebook', AiOutlineFacebook],
  ['https://maps.app.goo.gl/nScSNDEyUSUgrR8q9', 'Google Business Profile', IoLogoGoogle],
  ['https://www.tiktok.com/@brushlinepainting', 'TikTok', FaTiktok],
  ['https://www.instagram.com/brushlinefl/', 'Instagram', FaInstagram],
];
function trackCall() {
  if (window.gtag) window.gtag('event', 'conversion', { send_to: 'AW-11511949240/WVoxCLH_9fYaELjPqfEq' });
}

export const Footer = () => {
  const { pathname } = useLocation();
  const estimateHref = /^\/(?:$|painting$|drywall$|cleaning$|home-services$|service-area\/|(?:interior|exterior)-painting(?:\/|$))/.test(pathname) ? '#hero-estimate' : '/#hero-estimate';
  return (
  <footer className="footer-modern">
    <div className="footer-container">
      <div className="footer-brand">
        <Link to="/" className="footer-brand-logo" aria-label="Brushline Services home"><img src={mascotLogo} alt="Brushline Services" width="180" height="180" loading="lazy" decoding="async" /></Link>
        <p>Painting, drywall, home services, and cleaning for homeowners and businesses across Southwest Florida.</p>
        <a href={estimateHref} className="footer-estimate-badge"><span aria-hidden="true" />Local service · Free estimates<ArrowRight size={14} aria-hidden="true" /></a>
        <div className="footer-socials" aria-label="Follow Brushline">{socials.map(([url, label, Icon]) => <a key={label} href={url} target="_blank" rel="noreferrer" aria-label={label}><Icon aria-hidden="true" /></a>)}</div>
      </div>
      <nav className="footer-column" aria-labelledby="footer-services-heading">
        <h2 id="footer-services-heading">Services</h2>
        <ul>{services.map(([url, label]) => <li key={url}><Link to={url}>{label}</Link></li>)}</ul>
      </nav>
      <nav className="footer-column footer-areas" aria-labelledby="footer-areas-heading">
        <h2 id="footer-areas-heading">Areas we serve</h2>
        <ul>{cities.map(([slug, city]) => <li key={slug}><Link to={'/service-area/' + slug + '-painter'}>{city}</Link></li>)}</ul>
        <p>Serving homes and businesses throughout these Southwest Florida communities. Contact us to discuss your project and location.</p>
      </nav>
      <section className="footer-column footer-contact" aria-labelledby="footer-contact-heading">
        <h2 id="footer-contact-heading">Get in touch</h2>
        <a className="footer-contact-row" href="tel:+12397773713" onClick={trackCall}><span className="footer-contact-icon"><Phone size={18} aria-hidden="true" /></span><span><span className="footer-detail-label">Call</span><strong>(239) 777-3713</strong></span></a>
        <a className="footer-contact-row" href="sms:+12397773713"><span className="footer-contact-icon"><MessageSquare size={18} aria-hidden="true" /></span><span><span className="footer-detail-label">Text</span><strong>(239) 777-3713</strong></span></a>
        <a className="footer-contact-row" href="mailto:contact@brushlineservices.com"><span className="footer-contact-icon"><Mail size={18} aria-hidden="true" /></span><span><span className="footer-detail-label">Email</span><strong>contact@brushlineservices.com</strong></span></a>
        <div className="footer-contact-row"><span className="footer-contact-icon"><MapPin size={18} aria-hidden="true" /></span><span><span className="footer-detail-label">Proudly serving</span><strong>Southwest Florida</strong></span></div>
        <div className="footer-contact-row footer-hours"><span className="footer-contact-icon"><Clock size={18} aria-hidden="true" /></span><span><span className="footer-detail-label">Business hours</span><p>8:00 AM – 6:00 PM</p></span></div>
      </section>
    </div>
    <div className="footer-bottom">
      <p>© {new Date().getFullYear()} Brushline LLC. All rights reserved. Serving Southwest Florida.</p>
      <div><Link to="/privacy">Privacy Policy</Link><span aria-hidden="true">·</span><Link to="/accessibility">Accessibility</Link><span aria-hidden="true">·</span><a href={estimateHref}>Free Estimates</a></div>
    </div>
  </footer>
  );
};
