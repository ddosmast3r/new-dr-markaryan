'use client';

import { useEffect, useRef, useState } from 'react';
import { awards, PRODOCTOROV, PRODOCTOROV_WRITE_REVIEW } from '@/lib/content';

const ORIGIN = 'https://prodoctorov.ru';
const DOCTOR_ID = '846542';
const REVIEW_LOAD_TIMEOUT_MS = 8000;
const logoLink = (width) => `
  <a target="_blank" rel="noopener noreferrer" href="${ORIGIN}/">
    <img class="pd_logo" ${width ? `width="${width}"` : ''} alt="ПроДокторов"
      src="${ORIGIN}/static/_v1/pd/logos/logo-pd-widget.png">
  </a>`;

const awardWidgets = Object.fromEntries(awards.map(({ year, title }) => [
  year,
  {
    title: `${title} ${year}`,
    script: 'widget_award.js?v06',
    content: '#pd-award > *',
    markup: `
      <div id="pd-award">
        <div class="pd-widget-award" data-doctor-id="${DOCTOR_ID}" data-speciality-id="21" data-year="${year}"></div>
      </div>`,
  },
]));

const widgets = {
  reviews: {
    title: 'Отзывы о враче на ПроДокторов',
    script: 'widget_big.js?v07',
    // The current widget replaces the placeholder with its own markup.
    content: '#pd_widget_big .pd-widget, #pd_widget_big_content',
    markup: `
      <div id="pd_widget_big" data-doctor="${DOCTOR_ID}" hidden>
        <div class="pd_rate_header">
          Отзывы о враче Маркарян Э. Ж.<br>
          <a target="_blank" rel="noopener noreferrer" class="pd_rate_new"
            href="${PRODOCTOROV_WRITE_REVIEW}">Оставить отзыв</a>
        </div>
        <div id="pd_widget_big_content"></div>
        <a target="_blank" rel="noopener noreferrer" class="pd_read_all"
          href="${PRODOCTOROV}#otzivi">Читать все отзывы</a>
        <span id="pd_powered_by">${logoLink()}</span>
      </div>`,
  },
  rating: {
    title: 'Рейтинг врача на ПроДокторов',
    script: 'widget_footer.js?v06',
    defer: false,
    content: '.pd_middle > div, .pd_right > div',
    markup: `
      <div id="pd_widget_footerd${DOCTOR_ID}" class="pd_widget_footer" data-doctor="${DOCTOR_ID}">
        <div class="pd_left">
          <a target="_blank" rel="noopener noreferrer" class="pd_doctor_name"
            href="${PRODOCTOROV}">Маркарян Эдуард Жорикович</a>
        </div>
        <div class="pd_middle"><div id="pd_widget_footer_content_middled${DOCTOR_ID}"></div></div>
        <div class="pd_right"><div id="pd_widget_footer_content_rightd${DOCTOR_ID}"></div></div>
      </div>
      <div class="pd_powered_by">${logoLink(132)}</div>`,
  },
  column: {
    title: 'Рейтинг и число отзывов на ПроДокторов',
    script: 'widget_column.js?v06',
    content: `#pd_widget_column .pd_widget_box, #pd_widget_column_content_d${DOCTOR_ID}`,
    markup: `
      <div id="pd_widget_column" class="pd_widget_column" data-doctor="${DOCTOR_ID}">
        ${logoLink(132)}
        <a target="_blank" rel="noopener noreferrer" class="pd_doctor_name"
          href="${PRODOCTOROV}">Маркарян Эдуард Жорикович</a>
        <div id="pd_widget_column_content_d${DOCTOR_ID}" class="pd_widget_column_content"></div>
        <a target="_blank" rel="noopener noreferrer" href="${PRODOCTOROV}#otzivi">Читать отзывы</a>
      </div>`,
  },
};

// Keep the vendor's script, styles and DOM in their own document. A parser-inserted
// defer script also initializes normally when Next.js remounts this page.
function widgetDocument({ title, script, defer = true, content, markup }) {
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <base href="${ORIGIN}/">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { margin: 0; display: flow-root; overflow-wrap: anywhere; font: 16px/1.5 system-ui, sans-serif; color: #1d2320; }
    body:has(.pd_widget_footer) {
      box-sizing: border-box; width: fit-content; max-width: 100%; margin-inline: auto;
      padding: .5rem .75rem; background: #fbfcfa; border-radius: .75rem;
    }
    img { max-width: 100%; }
    iframe { max-width: 100%; }
    #pd_widget_big, #pd_widget_column, .pd_widget_footer { box-sizing: border-box; max-width: 100%; min-width: 0; }
    #pd_widget_column, #pd_widget_column .pd_widget_box { box-sizing: border-box; width: 100% !important; }
    #pd-award > * { box-sizing: border-box; max-width: 100%; min-width: 0; }
  </style>
</head>
<body>
  ${markup}
  <script>
    window.addEventListener('error', event => {
      if (event.target.id === 'prodoctorov-widget-script') {
        parent.postMessage({ type: 'prodoctorov-widget-unavailable' }, '*');
      }
    }, true);
    function reportHeight() {
      const targets = [...document.querySelectorAll(${JSON.stringify(content)})];
      const ready = targets.some(node => node.getClientRects().length && (node.childElementCount || node.textContent.trim()));
      const height = ready ? Math.ceil(document.body.getBoundingClientRect().height) : 0;
      parent.postMessage({ type: 'prodoctorov-widget-size', height }, '*');
    }
    new ResizeObserver(reportHeight).observe(document.body, { box: 'border-box' });
    new MutationObserver(reportHeight).observe(document.body, { attributes: true, childList: true, characterData: true, subtree: true });
    reportHeight();
  </script>
  <script id="prodoctorov-widget-script"${defer ? ' defer' : ''} src="${ORIGIN}/static/js/${script}"></script>
</body>
</html>`;
}

export default function ProDoctorovWidget({ variant, year }) {
  const widget = variant === 'award' ? awardWidgets[year] : widgets[variant];
  const frame = useRef(null);
  const [height, setHeight] = useState(0);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const element = frame.current;
    const showLoadStatus = variant === 'reviews';
    let timeout;

    function reportUnavailable() {
      window.clearTimeout(timeout);
      setUnavailable(true);
    }

    function receiveHeight(event) {
      if (event.source !== element.contentWindow || event.origin !== 'null') return;
      const { type, height } = event.data ?? {};
      if (type === 'prodoctorov-widget-unavailable' && showLoadStatus) {
        reportUnavailable();
      }
      if (type === 'prodoctorov-widget-size' && Number.isSafeInteger(height) && height >= 0 && height <= 24000) {
        setHeight(height);
        if (height > 0 && showLoadStatus) {
          window.clearTimeout(timeout);
          setUnavailable(false);
        }
      }
    }

    window.addEventListener('message', receiveHeight);
    const load = () => {
      if (showLoadStatus) timeout = window.setTimeout(reportUnavailable, REVIEW_LOAD_TIMEOUT_MS);
      element.srcdoc = widgetDocument(widget);
    };
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      load();
    }, { rootMargin: '320px 0px' }) : null;

    if (observer) observer.observe(element);
    else load();
    return () => {
      observer?.disconnect();
      window.clearTimeout(timeout);
      window.removeEventListener('message', receiveHeight);
    };
  }, [variant, widget]);

  return (
    <>
      <iframe
        ref={frame}
        className={`pd-widget-frame pd-widget-frame--${variant}`}
        title={widget.title}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        height={height || 1}
        data-ready={height > 0}
        aria-hidden={height ? undefined : true}
        tabIndex={height ? undefined : -1}
      />
      {variant === 'reviews' && (
        <p className="reviews-feed-status" role="status">
          {unavailable && 'Не удалось загрузить ленту отзывов. Отзывы доступны на ПроДокторов.'}
        </p>
      )}
    </>
  );
}
