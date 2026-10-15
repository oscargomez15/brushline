import { useEffect, useRef, useState, Children } from 'react';
import '../Styling/HomeConversion.css';

export default function AutoCarousel({ children, label, autoPlay = true, desktopItems = 2 }) {
  const slides = Children.toArray(children);
  const [index, setIndex] = useState(0), [paused, setPaused] = useState(false), [hover, setHover] = useState(false);
  const [reduced, setReduced] = useState(true);
  const [desktop, setDesktop] = useState(false);
  const visibleCount = Math.min(slides.length || 1, desktop ? desktopItems : 1);
  const lastIndex = Math.max(0, slides.length - visibleCount);
  const firstVisible = Math.min(index, lastIndex);
  const touch = useRef(null);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 981px)');
    const update = () => setDesktop(query.matches);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => { setIndex(value => Math.min(value, lastIndex)); }, [lastIndex]);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!autoPlay || paused || hover || reduced || lastIndex === 0) return;
    const timer = setInterval(() => { if (!document.hidden) setIndex(value => (value + 1) % (lastIndex + 1)); }, 6500);
    return () => clearInterval(timer);
  }, [autoPlay, paused, hover, reduced, lastIndex]);
  const move = direction => { setPaused(true); setIndex(value => (value + direction + lastIndex + 1) % (lastIndex + 1)); };
  return <div className="home-carousel" style={{ '--carousel-items':visibleCount }} role="region" aria-roledescription="carousel" aria-label={label} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocusCapture={() => setPaused(true)}>
    <div className="home-carousel-window" onTouchStart={event => { touch.current = event.touches[0].clientX; }} onTouchEnd={event => { if (touch.current !== null) { const delta = touch.current - event.changedTouches[0].clientX; if (Math.abs(delta) > 50) move(delta > 0 ? 1 : -1); } touch.current = null; }}>
      <div className="home-carousel-track" style={{ transform: visibleCount === 1 ? `translateX(-${firstVisible * 100}%)` : `translateX(calc(-${firstVisible} * (100% + 24px) / ${visibleCount}))` }}>{slides.map((slide, position) => { const visible = position >= firstVisible && position < firstVisible + visibleCount; return <div className="home-carousel-slide" key={position} inert={!visible ? '' : undefined} aria-hidden={!visible} role="group" aria-label={`${position + 1} of ${slides.length}`}>{slide}</div>; })}</div>
    </div>
    {lastIndex > 0 && <div className="home-carousel-controls"><button type="button" aria-label={`Previous ${label}`} onClick={() => move(-1)}>←</button><span>{visibleCount === 1 ? firstVisible + 1 : `${firstVisible + 1}–${firstVisible + visibleCount}`} / {slides.length}</span><button type="button" aria-label={`Next ${label}`} onClick={() => move(1)}>→</button>{autoPlay && !reduced && <button type="button" onClick={() => setPaused(value => !value)}>{paused ? 'Play' : 'Pause'}</button>}</div>}
  </div>;
}
