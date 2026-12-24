import { useTranslation } from 'react-i18next'
import { Skeleton, SkeletonLines } from '../../components/Skeleton'
import { formatDelta, formatPercent, formatsFor } from '../../lib/format'
import {
  isVisitPhotos,
  monthDelta,
  previousMonth,
  visibleNotes,
  type VenueNote,
  type VenueReport,
} from '../../lib/venueReports'
import { StoredImage } from '../agent/Photos'
import { ManagerImage } from '../manager/ManagerImage'
import { VenueLogo } from './VenueLogo'

/**
 * Отчёт заведению, каким его увидит управляющий (макет VenueReportPdf, правая часть).
 * Только то, что админ оставил: скрытые примечания и фото сюда не попадают. Имени агента нет.
 */
export function VenuePreview({
  report,
  managerReport,
}: {
  report: VenueReport
  /** id отчёта у управляющего: его фото приходят из функции manager-photo, без пути. */
  managerReport?: string
}) {
  // Отчёт заведению не переводится: он такой же, как PDF для управляющего (#44).
  const { t } = useTranslation(undefined, { lng: 'ru' })
  const { formatDateTime, formatMonth, formatPeriod } = formatsFor('ru')
  const periods = report.periods.filter((p) => p.selected)
  const notes = visibleNotes(report.notes)
  const photos = notes.flatMap((n) =>
    n.photos.flatMap((p) =>
      managerReport || p.storage_path ? [{ ...p, path: p.storage_path ?? '', note: n }] : [],
    ),
  )
  const photoAlt = (note: VenueNote, index: number) =>
    isVisitPhotos(note)
      ? t('venuePreview.photoVisit', { number: index + 1 })
      : t('venuePreview.photo', {
          number: index + 1,
          question: note.question ?? t('venuePreview.review'),
        })
  const change = monthDelta(report.percent, report.previous)
  const previous = previousMonth(report.month)
  const comparisons = [
    change !== null &&
      t('venuePreview.toPrevious', {
        delta: formatDelta(change),
        month: formatMonth(previous),
      }),
    report.brand !== null &&
      t('venuePreview.brand', {
        brand: report.location.brand_name,
        percent: formatPercent(report.brand),
      }),
  ].filter(Boolean)

  return (
    <article className="venue-paper" lang="ru" aria-label={t('venuePreview.label')}>
      <header className="venue-paper-top">
        <VenueLogo report={managerReport ?? report.id} brand={report.location.brand_name} />
        <p className="venue-paper-kicker">
          {t('venuePreview.kicker', { month: formatMonth(report.month) })}
        </p>
      </header>

      <div className="venue-paper-head">
        <div>
          <h2>
            {report.location.brand_name} · {report.location.address}
          </h2>
          <p className="venue-paper-muted">
            {t('venuePreview.visits', { count: report.reports })}
            {periods.length > 0 &&
              ` · ${periods.map((p) => formatPeriod(p.starts_on, p.ends_on)).join(t('venuePreview.and'))}`}
          </p>
        </div>
        <div className="venue-paper-score">
          <p className="venue-paper-percent">{formatPercent(report.percent)}</p>
          {comparisons.length > 0 && <p className="venue-paper-muted">{comparisons.join(' · ')}</p>}
        </div>
      </div>

      {report.categories.length > 0 && (
        <section aria-label={t('venuePreview.categories')} className="venue-paper-bars">
          {report.categories.map((c) => (
            <div key={c.id} className="venue-paper-bar">
              <p>
                <span>
                  {c.code} · {c.name}
                </span>
                <span className="venue-paper-muted venue-paper-value">
                  {formatPercent(c.percent)}
                </span>
              </p>
              <span className="venue-paper-track" aria-hidden="true">
                <span style={{ width: `${Math.max(0, Math.min(100, c.percent ?? 0))}%` }} />
              </span>
            </div>
          ))}
        </section>
      )}

      {report.visits.length > 1 && (
        <section className="venue-paper-block">
          <h3>{t('venuePreview.visitsTitle')}</h3>
          <ul className="venue-paper-visits">
            {report.visits.map((v, index) => (
              <li key={v.assignment_id}>
                <span>
                  {t('venuePreview.visit', { number: index + 1 })} ·{' '}
                  {report.show_time
                    ? formatDateTime(v.started_at)
                    : formatPeriod(v.starts_on, v.ends_on)}
                </span>
                <strong className="venue-paper-value">{formatPercent(v.percent)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      {report.summary?.trim() && (
        <section className="venue-paper-summary">
          <h3>{t('venuePreview.summary')}</h3>
          <p>{report.summary}</p>
        </section>
      )}

      {(report.strengths.length > 0 || report.weaknesses.length > 0) && (
        <div className="venue-paper-two">
          {report.strengths.length > 0 && (
            <section className="venue-paper-block">
              <h3>{t('venuePreview.strengths')}</h3>
              <p>{report.strengths.map((s) => s.text).join(' · ')}</p>
            </section>
          )}
          {report.weaknesses.length > 0 && (
            <section className="venue-paper-block venue-paper-low">
              <h3>{t('venuePreview.weaknesses')}</h3>
              <p>
                {report.weaknesses.map((s) => `${s.text} ${formatPercent(s.percent)}`).join(' · ')}
              </p>
            </section>
          )}
        </div>
      )}

      {notes.some((n) => n.note) && (
        <section className="venue-paper-block">
          <h3>{t('venuePreview.notes')}</h3>
          <ul className="venue-paper-notes">
            {notes
              .filter((n) => n.note)
              .map((n) => (
                <li key={n.key}>
                  {n.question ? (
                    <span className="venue-paper-muted">{n.question}: </span>
                  ) : (
                    <span className="venue-paper-muted">{t('venuePreview.review')}: </span>
                  )}
                  {n.note}
                  {report.show_time && (
                    <span className="venue-paper-muted"> · {formatDateTime(n.visited_at)}</span>
                  )}
                </li>
              ))}
          </ul>
        </section>
      )}

      {photos.length > 0 && (
        <ul className="venue-paper-photos" aria-label={t('venuePreview.photos')}>
          {photos.map((p, index) => (
            <li key={p.id}>
              {managerReport ? (
                <ManagerImage
                  className="venue-paper-photo"
                  report={managerReport}
                  photo={p.id}
                  alt={photoAlt(p.note, index)}
                />
              ) : (
                <StoredImage
                  className="venue-paper-photo"
                  path={p.path}
                  alt={photoAlt(p.note, index)}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {report.recommendations?.trim() && (
        <section className="venue-paper-block">
          <h3>{t('venuePreview.recommendations')}</h3>
          <p className="venue-paper-pre">{report.recommendations}</p>
        </section>
      )}
    </article>
  )
}

/**
 * Заготовка листа, пока отчёт загружается: шапка, итог, категории и резюме на своих местах.
 * Кладётся внутрь SkeletonRegion.
 */
export function VenuePreviewSkeleton() {
  return (
    <article className="venue-paper">
      <header className="venue-paper-top">
        <Skeleton shape="block" width={96} height={32} />
        <p className="venue-paper-kicker">
          <Skeleton width={140} />
        </p>
      </header>
      <div className="venue-paper-head">
        <div>
          <h2>
            <Skeleton width={240} />
          </h2>
          <p className="venue-paper-muted">
            <Skeleton width={180} />
          </p>
        </div>
        <div className="venue-paper-score">
          <p className="venue-paper-percent">
            <Skeleton width={90} />
          </p>
          {/* Сравнение с прошлым месяцем и брендом: в узкой колонке справа — две строки,
              на телефоне колонка во всю ширину — одна. */}
          <p className="venue-paper-muted">
            <span className="skeleton-line">
              <Skeleton width={150} />
            </span>
            <span className="skeleton-line venue-paper-wide-line">
              <Skeleton width={110} />
            </span>
          </p>
        </div>
      </div>
      <div className="venue-paper-bars">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="venue-paper-bar">
            <p>
              <Skeleton width="60%" />
              <Skeleton width={36} />
            </p>
            <span className="venue-paper-track" />
          </div>
        ))}
      </div>
      <section className="venue-paper-summary">
        <h3>
          <Skeleton width={70} />
        </h3>
        <p>
          <SkeletonLines widths={['95%', '85%', '50%']} />
        </p>
      </section>
    </article>
  )
}
