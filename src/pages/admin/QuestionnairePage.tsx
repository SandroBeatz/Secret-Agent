import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { BackLink } from '../../components/BackLink'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { SelectField } from '../../components/Field'
import { Skeleton, SkeletonLines, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { formatDate, formatDateNumeric, formatPoints } from '../../lib/format'
import { useCityAdmin } from '../../lib/auth'
import { usePhone } from '../../lib/media'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  builderPath,
  editQuestionnaire,
  effectiveFrom,
  loadQuestionnaire,
  loadVersionContent,
  maxOf,
  toScoreQuestion,
  type FullQuestion,
  type FullSection,
  type QuestionnaireDetail,
  type QuestionnaireError,
  type Version,
} from '../../lib/questionnaires'
import { versionMaximums } from '../../lib/scoring'

/** Просмотр любой версии опросника (#13): разделы, вопросы, варианты, правила, максимумы. */
export function QuestionnairePage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const phone = usePhone()
  // Админ города опросники только смотрит (#42).
  const cityAdmin = useCityAdmin()
  const queryClient = useQueryClient()
  const detailQuery = useQuery<QuestionnaireDetail, LoadError<QuestionnaireError>>({
    queryKey: queryKeys.questionnaires.detail(id),
    queryFn: () => unwrap(loadQuestionnaire(id)),
  })
  const detail = viewOf(detailQuery)
  const [editing, setEditing] = useState(false)
  const [problem, setProblem] = useState<QuestionnaireError | null>(null)
  // «Сейчас» для подписей версий: какая действует, какая только начнёт.
  const [now] = useState(() => Date.now())

  const versions = detail.state === 'ready' ? detail.data.versions : []
  const published = versions.filter((v) => v.status === 'published')
  const asked = params.get('v')
  const version: Version | undefined =
    versions.find((v) => v.id === asked) ?? published[0] ?? versions[0]
  const versionId = version?.id

  // Новая версия — новое содержимое: показываем загрузку, пока не придёт ответ.
  const contentQuery = useQuery<FullSection[], LoadError<QuestionnaireError>>({
    queryKey: queryKeys.questionnaires.version(versionId ?? ''),
    queryFn: () => unwrap(loadVersionContent(versionId!)),
    enabled: !!versionId,
  })
  const content = viewOf(contentQuery)

  async function edit() {
    setEditing(true)
    setProblem(null)
    const result = await editQuestionnaire(id)
    setEditing(false)
    if (result.error) return setProblem(result.error)
    // Появился черновик: список и просмотр перечитаются при следующем заходе.
    void queryClient.invalidateQueries({
      queryKey: queryKeys.questionnaires.all,
      refetchType: 'none',
    })
    void navigate(builderPath(id))
  }

  const back = <BackLink to="/admin/questionnaires" label={t('questionnaires.detail.back')} />
  const eyebrow = <p className="muted">{t('nav.questionnaires')}</p>

  if (detail.state === 'loading') {
    return (
      <>
        <title>{`${t('nav.questionnaires')} · ${t('app.name')}`}</title>
        <header className="page-header">
          {back}
          <div className="page-title">
            {eyebrow}
            <h1>
              <span className="visually-hidden">{t('nav.questionnaires')}</span>
              <Skeleton width={phone ? '70%' : 320} />
            </h1>
          </div>
          {!phone && !cityAdmin && (
            <div className="page-actions" aria-hidden="true">
              <Skeleton shape="box" className="btn btn-md" width={150} />
            </div>
          )}
        </header>
        <SkeletonRegion className="stack-section">
          <section className="card stack">
            <div className="section-head">
              <p className="muted">
                <Skeleton width={140} />
              </p>
              <div className="field section-filter">
                <label>{t('questionnaires.detail.version')}</label>
                <Skeleton shape="box" className="input" width={phone ? undefined : 300} />
              </div>
            </div>
            <p className="inset muted">
              <SkeletonLines widths={phone ? ['95%', '90%', '40%'] : ['80%']} />
            </p>
          </section>
          <VersionSkeleton />
        </SkeletonRegion>
      </>
    )
  }
  if (detail.state === 'error') {
    const heading =
      detail.error === 'not_found' ? t('questionnaires.detail.notFound') : t('nav.questionnaires')
    return (
      <>
        <title>{`${heading} · ${t('app.name')}`}</title>
        <header className="page-header">
          {back}
          <div className="page-title">
            {eyebrow}
            <h1>{heading}</h1>
          </div>
        </header>
        <section className="card">
          {detail.error === 'not_found' ? (
            <EmptyState title={t('questionnaires.detail.notFoundText')} />
          ) : (
            <ErrorState
              text={t(
                detail.error === 'network'
                  ? 'questionnaires.errors.network'
                  : 'questionnaires.errors.load',
              )}
              onRetry={() => void detailQuery.refetch()}
            />
          )}
        </section>
      </>
    )
  }

  const q = detail.data
  // Когда действовала каждая опубликованная версия: с её начала до начала следующей.
  const starts = new Map(
    published.map((v, i) => [v.id, effectiveFrom(v, i === published.length - 1)]),
  )
  /** Срок версии. short — для закрытого списка на телефоне: полный срок виден под списком. */
  const stateOf = (v: Version, short = false) => {
    if (v.status === 'draft') return t('questionnaires.detail.draft')
    const from = starts.get(v.id)
    if (!from) return ''
    if (from.getTime() > now)
      return short
        ? t('questionnaires.detail.startsOnShort', { date: formatDateNumeric(from) })
        : t('questionnaires.detail.startsOn', { date: formatDate(from) })
    // Список версий — от новых к старым: следующая по времени стоит перед этой.
    const index = published.findIndex((x) => x.id === v.id)
    const next = index > 0 ? starts.get(published[index - 1]!.id) : null
    if (next && next.getTime() <= now)
      return short
        ? t('questionnaires.detail.wasInEffectShort', { date: formatDateNumeric(next) })
        : t('questionnaires.detail.wasInEffect', { from: formatDate(from), to: formatDate(next) })
    return short
      ? t('questionnaires.detail.inEffectShort')
      : t('questionnaires.detail.inEffect', { date: formatDate(from) })
  }

  return (
    <>
      <title>{`${q.name} · ${t('app.name')}`}</title>
      <header className="page-header">
        {back}
        <div className="page-title">
          {eyebrow}
          <h1>{q.name}</h1>
        </div>
        {/* Конструктор работает на компьютере: на телефоне опросник только смотрят. */}
        {!phone && !cityAdmin && (
          <div className="page-actions">
            <Button onClick={() => void edit()} loading={editing}>
              {t('questionnaires.edit')}
            </Button>
          </div>
        )}
      </header>

      <div className="stack-section">
        <section className="card stack">
          <div className="section-head">
            <p className="muted">
              {q.brands.length
                ? t('questionnaires.brands', { list: q.brands.join(', ') })
                : t('questionnaires.brandsNone')}
              {q.pendingBrands.length > 0 &&
                ` · ${t('questionnaires.brandsPending', { list: q.pendingBrands.join(', ') })}`}
            </p>
            {versions.length > 0 && (
              <SelectField
                label={t('questionnaires.detail.version')}
                value={version?.id ?? ''}
                onChange={(e) => setParams({ v: e.target.value }, { replace: true })}
                className="section-filter"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {t('questionnaires.detail.versionOption', {
                      number: v.number,
                      state: stateOf(v, phone),
                    })}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
          {version && (
            <p className="inset muted">
              {version.status === 'draft'
                ? t('questionnaires.detail.draftNote')
                : // Срок действия — и здесь: в закрытом списке версий на телефоне он обрезается.
                  // Дата сама может кончаться точкой («2026 г.»): вторую не ставим.
                  [
                    t('questionnaires.detail.versionState', {
                      number: version.number,
                      state: stateOf(version),
                    }),
                    t('questionnaires.detail.publishedOn', {
                      date: formatDate(version.published_at!),
                    }),
                    t('questionnaires.detail.readOnly'),
                  ]
                    .map(sentence)
                    .join(' ')}
            </p>
          )}
          {problem && (
            <p className="auth-notice auth-notice-error" role="alert">
              {t(`questionnaires.errors.${problem}`)}
            </p>
          )}
        </section>

        {!version ? (
          <section className="card">
            <EmptyState title={t('questionnaires.detail.noVersions')} />
          </section>
        ) : content.state === 'loading' ? (
          <SkeletonRegion>
            <VersionSkeleton />
          </SkeletonRegion>
        ) : content.state === 'error' ? (
          <section className="card">
            <ErrorState
              text={t(
                content.error === 'network'
                  ? 'questionnaires.errors.network'
                  : 'questionnaires.errors.loadVersion',
              )}
              onRetry={() => void contentQuery.refetch()}
            />
          </section>
        ) : (
          <VersionContent sections={content.data} detail={q} />
        )}
      </div>
    </>
  )
}

/** Предложение с одной точкой в конце, даже если текст уже кончается точкой. */
const sentence = (text: string) => (text.endsWith('.') ? text : `${text}.`)

/** Содержимое версии без данных: максимум по системам и раздел с вопросами. */
function VersionSkeleton() {
  return (
    <>
      <section className="card stack-tight">
        <p>
          <strong>
            <Skeleton width={110} />
          </strong>
        </p>
        <ul className="row-wrap q-categories">
          {[0, 1].map((i) => (
            <li key={i}>
              <Skeleton shape="box" className="badge" width={56} />
            </li>
          ))}
        </ul>
      </section>
      <section className="card stack">
        <div className="catalog-card-head">
          <h2>
            <Skeleton width={200} />
          </h2>
          <span className="muted">
            <Skeleton width={150} />
          </span>
        </div>
        <ol className="q-questions">
          {['45%', '55%'].map((width, index) => (
            <li key={index} className="q-question stack-tight">
              <div className="catalog-card-head">
                <strong>
                  <Skeleton width={width} />
                </strong>
                <Skeleton shape="box" className="badge" width={36} />
              </div>
              <ul className="q-options">
                <li>
                  <Skeleton width={60} />
                </li>
                <li>
                  <Skeleton width={80} />
                </li>
              </ul>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}

function VersionContent({
  sections,
  detail,
}: {
  sections: FullSection[]
  detail: QuestionnaireDetail
}) {
  const { t } = useTranslation()
  const questions = useMemo(() => sections.flatMap((s) => s.questions), [sections])
  const max = useMemo(() => versionMaximums(questions.map(toScoreQuestion)), [questions])
  const category = new Map(detail.categories.map((c) => [c.id, c]))

  if (sections.length === 0) {
    return (
      <section className="card">
        <EmptyState
          title={t('questionnaires.detail.empty')}
          text={t('questionnaires.detail.emptyText')}
        />
      </section>
    )
  }

  return (
    <>
      <section className="card stack-tight" aria-label={t('questionnaires.detail.total')}>
        <p>
          <strong>
            {t('questionnaires.detail.total')}: {max.total}
          </strong>
        </p>
        <ul className="row-wrap q-categories" aria-label={t('questionnaires.detail.byCategory')}>
          {Object.entries(max.byCategory).map(([id, points]) => (
            <li key={id}>
              <Badge tone="soft">
                {category.get(id)?.code ?? '—'} · {points}
              </Badge>
            </li>
          ))}
        </ul>
      </section>
      {sections.map((s, index) => {
        const sectionMax = versionMaximums(s.questions.map(toScoreQuestion)).total
        return (
          <section key={s.id} className="card stack" aria-labelledby={`s-${s.id}`}>
            <div className="catalog-card-head">
              <h2 id={`s-${s.id}`}>
                {index + 1}. {s.title}
              </h2>
              <span className="muted">
                {t('questionnaires.detail.sectionMeta', {
                  questions: t('questionnaires.questionsCount', { count: s.questions.length }),
                  max: sectionMax,
                })}
              </span>
            </div>
            <ol className="q-questions">
              {s.questions.map((question) => (
                <QuestionView
                  key={question.id}
                  question={question}
                  code={category.get(question.category_id)?.code ?? '—'}
                  all={questions}
                />
              ))}
            </ol>
          </section>
        )
      })}
    </>
  )
}

function QuestionView({
  question,
  code,
  all,
}: {
  question: FullQuestion
  code: string
  all: FullQuestion[]
}) {
  const { t } = useTranslation()
  const parent = question.show_if_question_id
    ? all.find((q) => q.id === question.show_if_question_id)
    : undefined
  const rules = [
    question.not_applicable === 'max' && t('questionnaires.detail.naMax'),
    question.not_applicable === 'exclude' && t('questionnaires.detail.naExclude'),
    question.photo === 'low_score' && t('questionnaires.detail.photoLowScore'),
    question.photo === 'required' && t('questionnaires.detail.photoRequired'),
    question.note_required_below !== null &&
      t('questionnaires.detail.noteBelow', { points: question.note_required_below }),
    question.timer &&
      t('timeMarks.builder.summary', {
        from: t(`timeMarks.marks.${question.timer.from}`),
        to: t(`timeMarks.marks.${question.timer.to}`),
      }),
  ].filter((x): x is string => Boolean(x))

  return (
    <li className="q-question stack-tight">
      <div className="catalog-card-head">
        <strong>{question.text}</strong>
        <span className="row-wrap">
          <Badge tone="neutral">{code}</Badge>
          <span className="muted nowrap">≤ {maxOf(question)}</span>
        </span>
      </div>
      <ul className="q-options">
        {question.question_options.map((o) => (
          <li key={o.id} className={o.points < 0 ? 'q-penalty' : undefined}>
            {o.label
              ? t('questionnaires.detail.option', {
                  points: formatPoints(o.points),
                  label: o.label,
                })
              : formatPoints(o.points)}
            {o.points < 0 && ` · ${t('questionnaires.detail.penalty')}`}
          </li>
        ))}
      </ul>
      {question.hints.length > 0 && (
        <div className="field-hint">
          <span>{t('questionnaires.detail.hints')}: </span>
          {question.hints.join(' · ')}
        </div>
      )}
      {parent && (
        <p className="field-hint">
          {t('questionnaires.detail.showIf', {
            question: parent.text,
            options: parent.question_options
              .filter((o) => question.show_if_option_ids?.includes(o.id))
              .map((o) => o.label || String(o.points))
              .join(', '),
          })}
        </p>
      )}
      {!parent && question.show_if_option_ids && (
        // Условие на удалённый вопрос: у агента вопрос скрыт, опубликовать такую версию нельзя.
        <p className="field-error">{t('questionnaires.builder.brokenCondition')}</p>
      )}
      {rules.length > 0 && (
        <ul className="row-wrap q-rules">
          {rules.map((rule) => (
            <li key={rule}>
              <Badge tone="sand">{rule}</Badge>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
