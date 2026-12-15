'use client';

import { useEffect, useState } from 'react';
import BookButton from './BookButton';

// Плавающая кнопка «Записаться» на мобильном (видимость — в CSS).
// Пока на экране есть своя кнопка записи (первый экран, блок контактов),
// кнопка прячется: иначе она висит поверх ссылок в карточках услуг.
const ANCHORS = '.hero-actions, .svc-actions, #contacts, .diag-cta, button.btn, .hero-awards, .about-award';

export default function Fab() {
  // На первом кадре скрываем сразу, без вспышки дублирующей кнопки до того,
  // как IntersectionObserver успеет определить видимость основного CTA.
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    const targets = document.querySelectorAll(ANCHORS);
    if (!targets.length) {
      setHidden(false);
      return undefined;
    }

    const visible = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) visible.add(entry.target);
          else visible.delete(entry.target);
        });
        setHidden(visible.size > 0);
      },
      // Hide before a regular booking button enters the bottom 64px occupied
      // by the floating action, including FAQ and long mobile hero sections.
      { rootMargin: '0px 0px 64px 0px' }
    );

    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, []);

  return (
    <BookButton
      className={`fab${hidden ? ' fab-hidden' : ''}`}
      aria-label="Записаться на приём"
      aria-hidden={hidden}
      tabIndex={hidden ? -1 : undefined}
    >
      <span>Записаться</span>
    </BookButton>
  );
}
