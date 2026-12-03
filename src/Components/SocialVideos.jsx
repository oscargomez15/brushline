import { FaArrowRight, FaTiktok } from "react-icons/fa";
import "../Styling/SocialVideos.css";

const PROJECT_STILLS = [
  {src: "/images/services/paint-interior.webp", alt: "Brushline interior painting in progress"},
  {src: "/images/services/exterior.webp", alt: "Brushline exterior painting in progress"},
  {src: "/images/services/drywall-install.webp", alt: "Brushline drywall installation in progress"},
];

export function SocialVideos() {
  return (
    <section className="social-videos" aria-labelledby="social-videos-title">
      <div className="social-videos-heading">
        <div>
          <span className="social-videos-kicker">
            <FaTiktok aria-hidden="true" /> On the job
          </span>
          <h2 id="social-videos-title">See Our Work in Action</h2>
          <p>
            Step behind the scenes with Brushline and see real painting projects
            come together across Southwest Florida.
          </p>
        </div>

        <a
          className="social-videos-profile"
          href="https://www.tiktok.com/@brushlinepainting"
          target="_blank"
          rel="noreferrer"
        >
          Follow on TikTok <FaArrowRight aria-hidden="true" />
        </a>
      </div>

      <div className="social-videos-track" aria-label="Brushline project photos">
        {PROJECT_STILLS.map((photo) => (
          <article className="social-video-card" key={photo.src}>
            <img src={photo.src} alt={photo.alt} loading="lazy" decoding="async" width="800" height="1422" />
          </article>
        ))}
      </div>

      <p className="social-videos-hint">Swipe or scroll to see more projects</p>
    </section>
  );
}
