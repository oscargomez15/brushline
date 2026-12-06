import '../Styling/HomeConversion.css';
import { motion } from 'framer-motion';
import {
  FaArrowRight,
  FaPhone,
  FaStar,
} from 'react-icons/fa';

import '../Styling/Hero.css';
import '../Styling/PaintingFunnel.css';
import '../Styling/ServiceHero.css';

export const Hero = () => {

  return (
    <section className='modern-hero homepage-modal-hero' id='home'>
      {/* Background */}
      <div className='hero-bg-overlay'></div>

      <picture>
        <source
          srcSet='/images/brushline-owner-portrait.jpg'
          type='image/jpeg'
        />

        <img
          src='/images/brushline-owner-portrait.jpg'
          alt='Brushline Services owner standing in front of the business truck'
          className='hero-bg-image'
          fetchPriority='high'
          loading='eager'
        />
      </picture>

      {/* Main Content */}
      <div className='hero-content-wrapper'>
        <div className='hero-left'>
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7 }}
            className='hero-badge'
          >
            <FaStar aria-hidden="true" /> Highly rated by homeowners across SWFL
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
          >
            Expert Painting. A Fresh Start for Your Home.
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1 }}
          >
            Your local house painters for interior and exterior painting across Southwest Florida.
            We also handle drywall repairs and home services, with careful preparation and clean finishes.
          </motion.p>

          {/* CTA Buttons */}
<motion.div
            className='hero-actions'
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.1 }}
          >
            <a href='#hero-estimate' className='primary-btn'>
              Get Free Estimate
              <FaArrowRight />
            </a>

            <a
              href='tel:2397773713'
              className='secondary-btn'
              onClick={() => {
                if (window.gtag) {
                  window.gtag('event', 'conversion', {
                    send_to: 'AW-11511949240/WVoxCLH_9fYaELjPqfEq',
                  });
                }
              }}
            >
              <FaPhone />
              (239) 777-3713
            </a>
          </motion.div>

          <p className="hero-action-note">Free estimates · No obligation · Local service</p>
          {/* Stats */}
          <motion.div
            className='hero-stats'
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.8, duration: 1 }}
          >
            <div className='stat-card'>
              <h3>5★</h3>
              <p>Rated Service</p>
            </div>

            <div className='stat-card'>
              <h3>70+</h3>
              <p>Homes Transformed</p>
            </div>
          </motion.div>

        </div>


      </div>
    </section>
  );
};
