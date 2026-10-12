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
        const services = [
        {
          src: "https://oscargomez-webportfolio.s3.us-east-1.amazonaws.com/paint-interior.mp4",
          title: 'Interior Painting',
          description:' Our expert team delivers flawless walls, ceilings, trim and accent walls using premium low-VOC paints for a durable, beautiful finish.',
          items: [
            "Walls & Ceilings (rooms, hallways, stairwells)",
            "Trim, Baseboards & Crown Molding",
            "Doors & Door Frames",
            "Window Frames & Sills",
            "Cabinet & Built-in Refinishing",
            "Closets & Pantry Interiors",
            "Accent Walls & Color-Blocking",
            "Popcorn/Texture Removal & Repaint"]
        },
        {
          src: "https://oscargomez-webportfolio.s3.us-east-1.amazonaws.com/exterior.mp4",
          title: 'Exterior Painting',
          description: 'Boost curb appeal with expert exterior painting. We use top of the line weather-resistant coatings for lasting protection and vibrant color.',
          items: [    "Siding (Vinyl, Wood, Fiber Cement, Stucco)",
            "Fascia, Soffits & Eaves",
            "Trim, Shutters & Window Casings",
            "Decks, Patios & Fences (Staining & Sealing)",
            "Garage Doors & Carports",
            "Porches & Railings",
            "Stucco & Brick Painting",
            "Pressure-Washing & Surface Prep"]
        },
      ];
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

      <p>{cityData.description}</p>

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
