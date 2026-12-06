import { paintingServices } from '../data/paintingServices';
import ServiceQuestions from '../Components/ServiceQuestions';
import { useParams } from 'react-router-dom';
import { serviceAreaData } from '../data/serviceAreas';import { motion } from 'framer-motion';
import ServiceHeroActions from '../Components/ServiceHeroActions';
import AutoCarousel from '../Components/AutoCarousel';
import { Reviews } from './Reviews';
import { PaintingCard } from '../Components/PaintingCard';
import { WhyUs } from '../Components/WhyUs';
import '../Styling/ServiceArea.css';

const ServiceArea = () => {
        const services = Object.entries(paintingServices).map(([kind, service]) => ({ src: service.image, srcSet: service.imageSrcSet, width: service.imageWidth, height: service.imageHeight, title: service.label + ' Painting', description: service.description, href: '/' + kind + '-painting' }));
  const { citySlug } = useParams();
  const cityData = serviceAreaData[citySlug];

  if (!cityData) return <div>City not found</div>;

  return (
    <div className="service-area-page painting-funnel-page">

<section className="service-area-hero">
  <img
    src={cityData.gallery[0]}
    alt={`${cityData.city} painting services`}
    className="service-area-hero-bg"
    fetchPriority="high"
    decoding="async"
  />

  <div className="service-area-hero-overlay"></div>

  <div className="service-area-hero-container">
    <div className="service-area-hero-copy">
      <span className="hero-badge">Painting Services in {cityData.city}</span>

    <motion.h1
      className="service-area-title"
      initial={{ opacity: 0, y: 35 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7 }}
    >
      <span>{cityData.headline}</span>
    </motion.h1>

      <p>Our house painters in {cityData.city} provide interior painting, exterior repainting, and cabinet painting for homes and businesses. From walls and ceilings to stucco and trim, we focus on careful preparation, clean finishes, and clear communication.</p>

      <ServiceHeroActions />
    </div>

  </div>
</section>
      {/* <div className="gallery">
        {cityData.gallery.map((img, i) => (
          <img src={img} alt={`${cityData.city} project ${i + 1}`} key={i} />
        ))}
      </div> */}


    <Reviews carousel />
        <section className="painting-services-section">
      <motion.div
        className="painting-services-container"
        initial={{ opacity: 0, y: 50 }}
        whileInView={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
        viewport={{ once: true, amount: 0.2 }}
      >
        <div className="painting-services-header">
          <span>Painting Services</span>
          <h2>Professional Painting Services In {cityData.city}</h2>
          <p>
            Whether you're refreshing your home or updating a commercial property,
            Brushline Services provides clean prep, premium finishes, and reliable
            service in {cityData.city}.
          </p>
        </div>

        <AutoCarousel label="services" autoPlay={false}>
          {services.map((service, index) => (
            <PaintingCard key={index} {...service} />
          ))}
        </AutoCarousel>
      </motion.div>
    </section>

    <WhyUs/>

    <div className="cta-wrapper">
      <motion.section
        className="cta-card"
        initial={{ scale: 0.95, opacity: 0 }}
        whileInView={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.5 }}
        viewport={{ once: true }}
      >
        <span className="cta-tag">Painting • Drywall • Home Services</span>

        <h2>See What It’ll Cost In {cityData.city}</h2>

        <p>
          Get a free estimate for your interior or exterior painting project.
          Brushline Services proudly serves homeowners and businesses in {cityData.city}.
        </p>

        <div className="cta-button-group">
          <a href="tel:2397773713" className="cta-primary-btn">Call Now</a>
          <a href="#hero-estimate" className="cta-secondary-btn">Get Free Estimate</a>
        </div>

        <div className="cta-benefits">
          <span>✓ Free estimates</span>
          <span>✓ Local service</span>
          <span>✓ Clean finishes</span>
        </div>
      </motion.section>
    </div>
    <ServiceQuestions city={cityData.city} />
    </div>
  );
};

export default ServiceArea;
