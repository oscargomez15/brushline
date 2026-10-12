import { useEffect, useRef, useState, Children } from 'react';
import '../Styling/HomeConversion.css';

export default function AutoCarousel({ children, label, autoPlay = true }) {
  const slides = Children.toArray(children);
  const [index, setIndex] = useState(0), [paused, setPaused] = useState(false), [hover, setHover] = useState(false);
  const [reduced, setReduced] = useState(true);
  const touch = useRef(null);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!autoPlay || paused || hover || reduced || slides.length < 2) return;
    const timer = setInterval(() => { if (!document.hidden) setIndex(value => (value + 1) % slides.length); }, 6500);
    return () => clearInterval(timer);
  }, [autoPlay, paused, hover, reduced, slides.length]);
  const move = direction => { setPaused(true); setIndex(value => (value + direction + slides.length) % slides.length); };
  return <div className="home-carousel" role="region" aria-roledescription="carousel" aria-label={label} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocusCapture={() => setPaused(true)}>
    <div className="home-carousel-window" onTouchStart={event => { touch.current = event.touches[0].clientX; }} onTouchEnd={event => { if (touch.current !== null) { const delta = touch.current - event.changedTouches[0].clientX; if (Math.abs(delta) > 50) move(delta > 0 ? 1 : -1); } touch.current = null; }}>
      <div className="home-carousel-track" style={{ transform: `translateX(-${index * 100}%)` }}>{slides.map((slide, position) => <div className="home-carousel-slide" key={position} inert={position !== index ? '' : undefined} aria-hidden={position !== index} role="group" aria-label={`${position + 1} of ${slides.length}`}>{slide}</div>)}</div>
    </div>
    <div className="home-carousel-controls"><button type="button" aria-label={`Previous ${label}`} onClick={() => move(-1)}>←</button><span>{index + 1} / {slides.length}</span><button type="button" aria-label={`Next ${label}`} onClick={() => move(1)}>→</button>{autoPlay && !reduced && <button type="button" onClick={() => setPaused(value => !value)}>{paused ? 'Play' : 'Pause'}</button>}</div>
  </div>;
}
