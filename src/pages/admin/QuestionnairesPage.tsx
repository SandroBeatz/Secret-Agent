import { plain, type Translate } from '../../i18n'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { CheckField, TextField } from '../../components/Field'
import { Icon } from '../../components/Icon'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { formatDate } from '../../lib/format'
import { focusFirstInvalid } from '../../lib/forms'
import { useCityAdmin } from '../../lib/auth'
import { usePhone } from '../../lib/media'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  assignBrands,
  createQuestionnaire,
  editQuestionnaire,
  loadQuestionnaires,
  builderPath,
  questionnairePath,
  type BrandRef,
  type QuestionnaireError,
  type QuestionnaireSummary,
} from '../../lib/questionnaires'

interface Data {
  list: QuestionnaireSummary[]
  brands: BrandRef[]
}

type Open = { kind: 'copy'; source?: string } | { kind: 'new' } | { kind: 'assign'; id: string }

/** Опросники админа (#13): список, копия, новый, бренды, переход к правке и просмотру. */
export function QuestionnairesPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  // Опросники общие для сети: админ города их только смотрит (#42).
  const cityAdmin = useCityAdmin()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const query = useQuery<Data, LoadError<QuestionnaireError>>({
    queryKey: queryKeys.questionnaires.list(),
    queryFn: () => unwrap(loadQuestionnaires()),
  })
  const load = viewOf(query)
  const [dialog, setDialog] = useState<Open | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [problem, setProblem] = useState<QuestionnaireError | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  function open(next: Open) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setDialog(next)
  }

  function close() {
    setDialog(null)
    const target = opener.current
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus()
    })
  }

  async function edit(id: string) {
    setEditing(id)
    setProblem(null)
    const result = await editQuestionnaire(id)
    setEditing(null)
    if (result.error) return setProblem(result.error)
    void navigate(builderPath(id))
  }

  const ready = load.state === 'ready' ? load.data : null
  const assigning =
    dialog?.kind === 'assign' ? ready?.list.find((q) => q.id === dialog.id) : undefined

  return (
    <>
      <title>{`${t('nav.questionnaires')} · ${t('app.name')}`}</title>
      <header className="page-header">
        {phone && (
          <Link className="round-link" to="/admin/more" aria-label={t('nav.back')}>
            <Icon name="back" />
          </Link>
        )}
        <div className="page-title">
          <p className="muted">{t('questionnaires.eyebrow')}</p>
          <h1>{t('nav.questionnaires')}</h1>
        </div>
        {!cityAdmin && (
          <div className="row-wrap page-actions">
            <Button
              variant="secondary"
              onClick={() => open({ kind: 'copy' })}
              disabled={!ready || !ready.list.some((q) => q.stats.sections > 0)}
            >
              {t('questionnaires.createCopy')}
            </Button>
            <Button onClick={() => open({ kind: 'new' })} disabled={!ready}>
              {t('questionnaires.createNew')}
            </Button>
          </div>
        )}
      </header>

      {load.state === 'loading' && (
        <SkeletonRegion className="stack-section">
          <p className="inset muted">
            {t(cityAdmin ? 'questionnaires.readOnlyNetwork' : 'questionnaires.note')}
          </p>
          <ul className="q-grid">
            {[0, 1].map((index) => (
              <li key={index} className="card q-card">
                <QuestionnaireCardSkeleton
                  actions={
                    cityAdmin
                      ? ['view']
                      : phone
                        ? ['copy', 'view', 'assign']
                        : ['edit', 'copy', 'view', 'assign']
                  }
                />
              </li>
            ))}
          </ul>
        </SkeletonRegion>
      )}
      {load.state === 'error' && (
        <section className="card">
          <ErrorState
            text={t(
              load.error === 'network'
                ? 'questionnaires.errors.network'
                : 'questionnaires.errors.load',
            )}
            onRetry={() => void query.refetch()}
          />
        </section>
      )}
      {ready && (
        <div className="stack-section">
          <p className="inset muted">
            {t(cityAdmin ? 'questionnaires.readOnlyNetwork' : 'questionnaires.note')}
          </p>
          {problem && (
            <p className="auth-notice auth-notice-error" role="alert">
              {t(`questionnaires.errors.${problem}`)}
            </p>
          )}
          {ready.list.length === 0 ? (
            <section className="card">
              <EmptyState title={t('questionnaires.empty')} text={t('questionnaires.emptyText')} />
            </section>
          ) : (
            <ul className="q-grid" aria-label={t('nav.questionnaires')}>
              {ready.list.map((q) => (
                <li key={q.id} className="card q-card">
                  <QuestionnaireCard
                    questionnaire={q}
                    editing={editing === q.id}
                    // Конструктор работает на компьютере: на телефоне опросник только смотрят.
                    onEdit={phone || cityAdmin ? undefined : () => void edit(q.id)}
                    onCopy={cityAdmin ? undefined : () => open({ kind: 'copy', source: q.id })}
                    onAssign={cityAdmin ? undefined : () => open({ kind: 'assign', id: q.id })}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {ready && (dialog?.kind === 'copy' || dialog?.kind === 'new') && (
        <CreateDialog
          copy={dialog.kind === 'copy'}
          initialSource={dialog.kind === 'copy' ? dialog.source : undefined}
          list={ready.list}
          brands={ready.brands}
          onClose={close}
          onCreated={(id) => void navigate(questionnairePath(id))}
        />
      )}
      {ready && assigning && (
        <AssignDialog
          questionnaire={assigning}
          list={ready.list}
          brands={ready.brands}
          onClose={close}
          onSaved={() => {
            void queryClient.invalidateQueries({ queryKey: queryKeys.questionnaires.all })
            close()
          }}
        />
      )}
    </>
  )
}

/** Карточка опросника без данных: метка, версия, название, бренды, три числа, кнопки. */
function QuestionnaireCardSkeleton({
  actions,
}: {
  actions: ('edit' | 'copy' | 'view' | 'assign')[]
}) {
  const { t } = useTranslation()
  return (
    <article className="stack-tight">
      <div className="catalog-card-head">
        <Skeleton shape="box" className="badge" width={90} />
        <span className="muted">
          <Skeleton width={150} />
        </span>
      </div>
      <h2>
        <Skeleton width="60%" />
      </h2>
      <p className="muted">
        <Skeleton width="40%" />
      </p>
      <dl className="q-stats">
        {(['sections', 'questions', 'max'] as const).map((key) => (
          <div key={key}>
            <dt>{t(`questionnaires.stats.${key}`)}</dt>
            <dd>
              <Skeleton width={24} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="row-wrap q-actions">
        {/* Настоящие подписи под прозрачной плашкой: кнопки той же ширины и так же переносятся. */}
        {actions.map((action) => (
          <span key={action} className="skeleton skeleton-box btn btn-sm">
            {t(`questionnaires.${action}`)}
          </span>
        ))}
      </div>
    </article>
  )
}

function QuestionnaireCard({
  questionnaire: q,
  editing,
  onEdit,
  onCopy,
  onAssign,
}: {
  questionnaire: QuestionnaireSummary
  editing: boolean
  onEdit?: () => void
  onCopy?: () => void
  onAssign?: () => void
}) {
  const { t } = useTranslation()
  const line = q.published
    ? t('questionnaires.versionFrom', {
        number: q.published.number,
        date: q.effectiveFrom ? formatDate(q.effectiveFrom) : '',
      })
    : q.copiedFrom
      ? t('questionnaires.draftOf', { name: q.copiedFrom })
      : t('questionnaires.draftOnly', { number: q.draft?.number ?? 1 })
  return (
    <article className="stack-tight" aria-labelledby={`q-${q.id}`}>
      <div className="catalog-card-head">
        <Badge tone={q.published ? 'soft' : 'new'}>
          {t(`questionnaires.status.${q.published ? 'published' : 'draft'}`)}
        </Badge>
        <span className="muted">{line}</span>
      </div>
      <h2 id={`q-${q.id}`}>{q.name}</h2>
      <p className="muted">
        {q.brands.length
          ? t('questionnaires.brands', { list: q.brands.join(', ') })
          : t('questionnaires.brandsNone')}
        {q.pendingBrands.length > 0 &&
          ` · ${t('questionnaires.brandsPending', { list: q.pendingBrands.join(', ') })}`}
      </p>
      <dl className="q-stats">
        <div>
          <dt>{t('questionnaires.stats.sections')}</dt>
          <dd>{q.stats.sections}</dd>
        </div>
        <div>
          <dt>{t('questionnaires.stats.questions')}</dt>
          <dd>{q.stats.questions}</dd>
        </div>
        <div>
          <dt>{t('questionnaires.stats.max')}</dt>
          <dd>{q.stats.max}</dd>
        </div>
      </dl>
      {q.published && q.draft && (
        <p className="field-hint">{t('questionnaires.hasDraft', { number: q.draft.number })}</p>
      )}
      <div className="row-wrap q-actions">
        {onEdit && (
          <Button
            size="sm"
            loading={editing}
            onClick={onEdit}
            aria-label={t('questionnaires.editLabel', { name: q.name })}
          >
            {t('questionnaires.edit')}
          </Button>
        )}
        {onCopy && (
          <Button
            size="sm"
            variant="secondary"
            onClick={onCopy}
            disabled={q.stats.sections === 0}
            aria-label={t('questionnaires.copyLabel', { name: q.name })}
          >
            {t('questionnaires.copy')}
          </Button>
        )}
        <Link
          className="btn btn-secondary btn-sm"
          to={questionnairePath(q.id)}
          aria-label={t('questionnaires.viewLabel', { name: q.name })}
        >
          {t('questionnaires.view')}
        </Link>
        {onAssign && (
          <Button
            size="sm"
            variant="light"
            onClick={onAssign}
            aria-label={t('questionnaires.assignLabel', { name: q.name })}
          >
            {t('questionnaires.assign')}
          </Button>
        )}
      </div>
    </article>
  )
}

/** Подсказка у бренда: на каком опроснике он сейчас и чего ждёт. */
function brandHint(
  brand: BrandRef,
  list: QuestionnaireSummary[],
  own: string | null,
  t: Translate,
): string {
  const name = (id: string | null) => list.find((q) => q.id === id)?.name
  // Ждёт другой опросник — об этом важнее сказать: выбор здесь отменит ожидание.
  if (brand.next_questionnaire_id && brand.next_questionnaire_id !== own) {
    return t('questionnaires.brandWaits', { name: name(brand.next_questionnaire_id) ?? '' })
  }
  if (own && brand.questionnaire_id === own) return t('questionnaires.brandHere')
  const current = name(brand.questionnaire_id)
  return current ? t('questionnaires.brandNow', { name: current }) : t('questionnaires.brandFree')
}

function CreateDialog({
  copy,
  initialSource,
  list,
  brands,
  onClose,
  onCreated,
}: {
  copy: boolean
  initialSource?: string
  list: QuestionnaireSummary[]
  brands: BrandRef[]
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const { t } = useTranslation()
  // Копировать есть смысл только версию с разделами.
  const sources = list.filter((q) => (q.published ?? q.draft) && q.stats.sections > 0)
  const [source, setSource] = useState(
    sources.find((q) => q.id === initialSource)?.id ?? sources[0]?.id ?? '',
  )
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState<string | undefined>()
  const [problem, setProblem] = useState<QuestionnaireError | null>(null)
  const [pending, setPending] = useState(false)
  const from = sources.find((q) => q.id === source)
  const fromVersion = from ? (from.published ?? from.draft) : null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    if (!name.trim()) {
      setError(t('questionnaires.errors.name_required'))
      focusFirstInvalid(form)
      return
    }
    setPending(true)
    setProblem(null)
    const result = await createQuestionnaire({
      name: name.trim(),
      sourceVersion: copy ? fromVersion?.id : undefined,
      brandIds: chosen,
    })
    setPending(false)
    if (result.error) return setProblem(result.error)
    onCreated(result.data)
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t(copy ? 'questionnaires.copyTitle' : 'questionnaires.newTitle')}
    >
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        {copy && (
          <fieldset className="check-group choice-list">
            <legend>{t('questionnaires.source')}</legend>
            {sources.map((q) => (
              <CheckField
                key={q.id}
                radio
                name="source"
                checked={source === q.id}
                onChange={() => setSource(q.id)}
                label={t('questionnaires.sourceOption', {
                  name: q.name,
                  number: (q.published ?? q.draft)?.number,
                })}
                hint={t('questionnaires.sourceLine', {
                  sections: t('questionnaires.sectionsCount', { count: q.stats.sections }),
                  questions: t('questionnaires.questionsCount', { count: q.stats.questions }),
                  max: q.stats.max,
                })}
              />
            ))}
          </fieldset>
        )}
        <TextField
          label={t('questionnaires.name')}
          hint={t('questionnaires.nameHint')}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(undefined)
          }}
          error={error}
          autoComplete="off"
        />
        <fieldset className="check-group">
          <legend>{t('questionnaires.forBrands')}</legend>
          {brands.map((b) => (
            <CheckField
              key={b.id}
              label={b.name}
              hint={brandHint(b, list, null, plain(t))}
              checked={chosen.includes(b.id)}
              onChange={(e) =>
                setChosen((old) =>
                  e.target.checked ? [...old, b.id] : old.filter((x) => x !== b.id),
                )
              }
            />
          ))}
        </fieldset>
        <p className="inset muted">
          {t(copy ? 'questionnaires.copyNote' : 'questionnaires.newNote')}
        </p>
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t(`questionnaires.errors.${problem}`)}
          </p>
        )}
        <div className="dialog-actions">
          <Button variant="light" onClick={onClose}>
            {t('questionnaires.cancel')}
          </Button>
          <Button type="submit" loading={pending}>
            {t('questionnaires.createDraft')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function AssignDialog({
  questionnaire,
  list,
  brands,
  onClose,
  onSaved,
}: {
  questionnaire: QuestionnaireSummary
  list: QuestionnaireSummary[]
  brands: BrandRef[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation()
  // Уже на этом опроснике (и ничего другого не ждёт) или ждёт его публикации — снять нельзя.
  // Бренд на этом опроснике, который ждёт другой, можно выбрать: ожидание отменится.
  const mine = (b: BrandRef) =>
    (b.questionnaire_id === questionnaire.id && !b.next_questionnaire_id) ||
    (!questionnaire.published && b.next_questionnaire_id === questionnaire.id)
  const [chosen, setChosen] = useState<string[]>([])
  const [problem, setProblem] = useState<QuestionnaireError | null>(null)
  const [pending, setPending] = useState(false)

  async function save() {
    setPending(true)
    setProblem(null)
    const error = await assignBrands(questionnaire.id, chosen)
    setPending(false)
    if (error) return setProblem(error)
    onSaved()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('questionnaires.assignTitle')}
      description={questionnaire.name}
    >
      <div className="stack">
        <fieldset className="check-group">
          <legend className="visually-hidden">{t('questionnaires.forBrands')}</legend>
          {brands.map((b) => (
            <CheckField
              key={b.id}
              label={b.name}
              hint={
                mine(b) && b.questionnaire_id !== questionnaire.id
                  ? t('questionnaires.brandWaits', { name: questionnaire.name })
                  : brandHint(b, list, questionnaire.id, plain(t))
              }
              checked={mine(b) || chosen.includes(b.id)}
              disabled={mine(b)}
              onChange={(e) =>
                setChosen((old) =>
                  e.target.checked ? [...old, b.id] : old.filter((x) => x !== b.id),
                )
              }
            />
          ))}
        </fieldset>
        <p className="inset muted">{t('questionnaires.assignNote')}</p>
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t(`questionnaires.errors.${problem}`)}
          </p>
        )}
        <div className="dialog-actions">
          <Button variant="light" onClick={onClose}>
            {t('questionnaires.cancel')}
          </Button>
          <Button loading={pending} disabled={chosen.length === 0} onClick={() => void save()}>
            {t('questionnaires.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
