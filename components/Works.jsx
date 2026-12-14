import Reveal from './Reveal';
import Reels from './Reels';
import Procedures from './Procedures';
import { reels, procedures } from '@/lib/content';
import { publishedVideos } from '@/lib/video-library.mjs';

const practiceVideos = [
  {
    id: 'perianal-itch',
    title: 'Перианальный зуд',
    summary: 'Эдуард Маркарян рассказывает о возможных причинах зуда в области заднего прохода.',
    src: '/video/perianal-itch.mp4',
    poster: '/video/posters/perianal-itch.webp',
    width: 720,
    height: 1280,
    duration: 30,
  },
  {
    id: 'preparation-for-surgery',
    title: 'Как хирург готовится к операции',
    summary: 'Подготовка рук, стерильный халат и перчатки. Затем врач комментирует случай из практики.',
    src: '/video/preparation-for-surgery.mp4',
    poster: '/video/posters/preparation-for-surgery.webp',
    width: 720,
    height: 1280,
    duration: 39,
    sensitive: true,
    warning: 'Видео содержит кадры хирургического вмешательства',
  },
];

// level=1 — секция открывает отдельную страницу и её заголовок
// должен быть H1; по умолчанию это обычная секция главной.
export default async function Works({ level = 2, heading = 'Рабочие моменты и полезные материалы' }) {
  const uploads = await publishedVideos('video');
  const H = level === 1 ? 'h1' : 'h2';

  return (
    <section className="section section-tint" id="video">
      <div className="container">
        <Reveal className="section-head">
          <p className="eyebrow">Видео</p>
          <H>{heading}</H>
          <p className="section-sub">
            Обследования, рабочие моменты и обработка оборудования.
          </p>
        </Reveal>

        <Procedures items={[...uploads, ...practiceVideos]} />
        <Reels items={reels} />

        <Reveal className="section-head works-subhead">
          <h3>Как проходит процедура</h3>
          <p className="section-sub">
            Что происходит до, во время и после вмешательства. Ролики можно
            посмотреть прямо здесь, они не запускаются сами.
          </p>
        </Reveal>

        <Procedures items={procedures} />
      </div>
    </section>
  );
}
