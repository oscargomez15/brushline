import { Link } from "react-router-dom";
import "../Styling/PaintingService.css";
import { useState } from "react";
import { FaCheck } from "react-icons/fa";

export const PaintingCard = ({ src, srcSet, width = 800, height = 1422, title, items = [], description, href }) => {
  const [expanded, setExpanded] = useState(false);
  const visibleItems = expanded ? items : items.slice(0, 4);

  return (
    <div
      className="painting-card-modern"
    >
      <div className="painting-video-wrap">
        <img src={src} srcSet={srcSet} sizes="(max-width: 700px) 90vw, 520px" alt={title} loading="lazy" decoding="async" width={width} height={height} className="painting-video" />

        <div className="painting-video-overlay"></div>
      </div>

      <div className="painting-card-content">
        <div className="painting-card-top">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>

        {href ? <Link className="painting-learn-more" to={href} aria-label={`Learn more about ${title.toLowerCase()}`}>Learn more</Link> : <><ul className="painting-services-list">
          {visibleItems.map((item, index) => (
            <li key={index}>
              <div className="painting-check">
                <FaCheck />
              </div>

              <span>{item}</span>
            </li>
          ))}
        </ul>
        {items.length > 4 && <button className="painting-services-expand" type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Show less' : `View all ${items.length} services`}</button>}</>}
      </div>
    </div>
  );
};
