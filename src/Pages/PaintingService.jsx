import { Link, useParams } from 'react-router-dom';
import { paintingServices } from '../data/paintingServices';
import { serviceAreaData } from '../data/serviceAreas';
import { Reviews } from './Reviews';
import { WhyUs } from '../Components/WhyUs';
import { ServiceAreaSection } from './ServiceAreaSection';
import ServiceHeroActions from '../Components/ServiceHeroActions';
import { NotFound } from './NotFound';
import '../Styling/PaintingFunnel.css';
import '../Styling/ServiceHero.css';
import '../Styling/ServiceArea.css';
import '../Styling/ServiceQuestions.css';
import '../Styling/PaintingService.css';

export function PaintingService({ kind }) {
  const { citySlug } = useParams();
  const service = paintingServices[kind];
  const city = citySlug ? serviceAreaData[`${citySlug}-painter`]?.city : null;
  if (!service || (citySlug && !city)) return <NotFound />;
  const title = city ? `${service.label} Painter in ${city}, FL` : `${service.label} Painting in Southwest Florida`;
  return <div className="painting-service-page painting-funnel-page">
    <section className="service-area-hero">
      <img className="service-area-hero-bg" src={service.image} srcSet={service.imageSrcSet} sizes="100vw" alt="" width={service.imageWidth} height={service.imageHeight} fetchPriority="high" />
      <div className="service-area-hero-overlay" />
      <div className="service-area-hero-container"><div className="service-area-hero-copy">
        <nav className="painting-breadcrumb" aria-label="Breadcrumb"><Link to="/painting">Painting</Link><span aria-hidden="true"> / </span>{city ? <><Link to={`/${kind}-painting`}>{service.label} Painting</Link><span aria-hidden="true"> / </span><span>{city}</span></> : <span>{service.label} Painting</span>}</nav>
        <span className="hero-badge">{city ? `${city}, Florida` : 'Cape Coral · Fort Myers · Estero · Bonita Springs · Naples'}</span>
        <h1 className="service-area-title">{title}</h1>
        <p>{service.heroDescription}{city ? ` Request a free estimate for your ${kind} painting project in ${city}.` : ''}</p>
        <ServiceHeroActions />
      </div></div>
    </section>
    <Reviews carousel />
    <section className="painting-service-scope">
      <span className="painting-eyebrow">What we paint</span>
      <h2>{service.label} painting services{city ? ` in ${city}` : ''}</h2>
      <p>Choose the surfaces you need. We will confirm preparation, finishes, and the scope of work in your estimate.</p>
      <ul>{service.items.map(item => <li key={item}>{item}</li>)}</ul>
      <a className="service-hero-estimate" href="#hero-estimate">Get Free Estimate</a>
    </section>
    <section className="painting-service-process">
      <div><span className="painting-eyebrow">Preparation comes first</span><h2>A clear plan for your {city ? `${city} ` : ''}project</h2><p>{service.preparation}</p></div>
      <div><span className="painting-eyebrow">From color to cleanup</span><h2>A finish you can feel good about</h2><p>{service.finish}</p></div>
    </section>
    <WhyUs />
    <ServiceAreaSection paintingKind={kind} />
    <section className="service-questions" aria-labelledby="painting-service-faq">
      <span>Planning your project</span><h2 id="painting-service-faq">{service.label} painting questions{city ? ` in ${city}` : ''}</h2>
      {service.questions.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
      <details><summary>How do I request an estimate{city ? ` in ${city}` : ''}?</summary><p>Use <a href="#hero-estimate">our free estimate form</a> or call <a href="tel:+12397773713">(239) 777-3713</a>. Share your address, the surfaces you want painted, and any preparation concerns.</p></details>
    </section>
    <div className="cta-wrapper"><section className="cta-card"><span className="cta-tag">{service.label} painting · Free estimates</span><h2>Let’s plan your {kind} painting project{city ? ` in ${city}` : ''}</h2><p>Tell us what you want to refresh and we’ll help you take the next step.</p><ServiceHeroActions /></section></div>
  </div>;
}
export const InteriorPainting = () => <PaintingService kind="interior" />;
export const ExteriorPainting = () => <PaintingService kind="exterior" />;
