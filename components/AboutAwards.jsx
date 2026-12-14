'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import ProDoctorovWidget from './ProDoctorovWidget';

export default function AboutAwards({ awards }) {
  const container = useRef(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const selectedAward = awards[index];

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = () => setPlaying(!motion.matches);
    syncMotion();
    motion.addEventListener('change', syncMotion);

    let inView = false;
    const syncVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= 0.5;
      syncVisibility();
    }, { threshold: 0.5 });
    observer.observe(container.current);
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', syncMotion);
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, []);

  useEffect(() => {
    if (!playing || !visible || hovered || awards.length < 2) return;
    const timer = window.setInterval(() => {
      // Focus inside the provider's iframe stays in its own document.
      if (container.current.querySelector('iframe') === document.activeElement) return;
      setIndex(current => (current + 1) % awards.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [playing, visible, hovered, awards.length]);

  return (
    <div className="about-award" ref={container}
      onPointerEnter={event => setHovered(event.pointerType === 'mouse')}
      onPointerLeave={() => setHovered(false)}>
      <div className="about-award-controls">
        <button type="button" className="about-award-playback" aria-controls="about-award-current"
          aria-label={playing ? 'Приостановить смену наград' : 'Включить смену наград'}
          title={playing ? 'Приостановить смену наград' : 'Включить смену наград'}
          onClick={() => setPlaying(current => !current)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d={playing ? 'M3 2h3v12H3zm7 0h3v12h-3z' : 'M4 2v12l9-6z'} />
          </svg>
        </button>
        <div className="about-award-years" role="group" aria-label="Год премии ПроДокторов" onFocus={() => setPlaying(false)}>
          {awards.map((award, awardIndex) => (
            <button type="button" key={award.year} aria-pressed={selectedAward.year === award.year}
              aria-controls="about-award-current" onClick={() => {
                setIndex(awardIndex);
                setPlaying(false);
              }}>
              {award.year}
            </button>
          ))}
        </div>
      </div>
      <div className="about-award-card" id="about-award-current" onFocus={() => setPlaying(false)}>
        <ProDoctorovWidget key={selectedAward.year} variant="award" year={selectedAward.year} />
        <a className="about-award-link" href={selectedAward.image.src} target="_blank" rel="noopener noreferrer">
          <Image key={selectedAward.year} src={selectedAward.image} sizes="300px"
            alt={`Грамота ПроДокторов за ${selectedAward.year} год`} />
          <span>
            <strong>Открыть грамоту</strong>
            <small>{selectedAward.year} · {selectedAward.place}-е место</small>
          </span>
        </a>
      </div>
    </div>
  );
}
