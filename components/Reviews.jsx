import Reveal from './Reveal';
import Icon from './Icon';
import ProDoctorovWidget from './ProDoctorovWidget';
import { awards, PRODOCTOROV_REVIEWS, PRODOCTOROV_WRITE_REVIEW } from '@/lib/content';

export default function Reviews({ showReviewFeed = false }) {
  return (
    <section className="section" id="reviews" aria-labelledby="reviews-title">
      <div className="container">
        <Reveal className="reviews-panel">
          <div className="reviews-heading">
            <p className="eyebrow"><span aria-hidden="true" />Отзывы пациентов</p>
            <h2 id="reviews-title">О приёме{' '}<br /><span>из первых рук</span></h2>
          </div>

          <div className="reviews-copy">
            <p>Выбрать врача бывает непросто. Опыт других пациентов поможет лучше представить, как проходит приём.</p>
            {!showReviewFeed && (
              <a href={PRODOCTOROV_REVIEWS} className="btn btn-primary reviews-link" target="_blank" rel="noopener">
                <span>Читать отзывы на ПроДокторов</span>
                <Icon name="arrowRight" width="20" height="20" />
              </a>
            )}
          </div>

          {showReviewFeed && (
            <div className="reviews-feed">
              <ProDoctorovWidget variant="reviews" />
              <div className="reviews-feed-links">
                <a href={PRODOCTOROV_REVIEWS} className="btn btn-primary reviews-link" target="_blank" rel="noopener noreferrer">
                  <span>Читать отзывы на ПроДокторов</span>
                  <Icon name="arrowRight" width="18" height="18" />
                </a>
                <a href={PRODOCTOROV_WRITE_REVIEW} className="btn btn-ghost" target="_blank" rel="noopener noreferrer">Оставить отзыв</a>
              </div>
            </div>
          )}

          {awards.length > 0 && (
            <div className="reviews-awards" aria-label="Награды ПроДокторов">
              <div className="reviews-awards-heading">
                <span className="reviews-award-icon"><Icon name="trophy" width="25" height="25" /></span>
                <span>Премия <strong>ПроДокторов</strong></span>
              </div>
              <ul className="reviews-award-years" aria-label="Годы получения премии">
                {awards.map((award) => <li key={award.year}>{award.year}</li>)}
              </ul>
            </div>
          )}
        </Reveal>
      </div>
    </section>
  );
}
