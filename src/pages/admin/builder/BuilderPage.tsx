import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { plain, type Translate } from '../../../i18n'
import { useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { BackLink } from '../../../components/BackLink'
import { Button, ButtonLink } from '../../../components/Button'
import { Dialog } from '../../../components/Dialog'
import { Skeleton, SkeletonRegion } from '../../../components/Skeleton'
import { EmptyState, ErrorState } from '../../../components/States'
import {
  draftMaximums,
  draftReducer,
  fromContent,
  newId,
  penaltyOnlyCategories,
  validateDraft,
  type Draft,
  type Problem,
} from '../../../lib/builder'
import { formatDate } from '../../../lib/format'
import { useNarrow } from '../../../lib/media'
import { queryKeys, unwrap, type LoadError, type QueryView } from '../../../lib/query'
import {
  discardDraft,
  editQuestionnaire,
  loadQuestionnaire,
  loadVersionContent,
  nextPeriodStart,
  publishVersion,
  questionnairePath,
  type CategoryRef,
  type FullSection,
  type QuestionnaireDetail,
  type QuestionnaireError,
  type Version,
} from '../../../lib/questionnaires'
import { Preview } from './Preview'
import { SectionEditor } from './SectionEditor'
import { SectionList } from './SectionList'
import { Totals } from './Totals'
import { useAutosave, type SaveStatus } from './useAutosave'

type Loaded = { detail: QuestionnaireDetail; version: Version; draft: Draft }

type State =
  | { state: 'loading' }
  | { state: 'error'; error: QuestionnaireError }
  | { state: 'no_draft'; detail: QuestionnaireDetail }
  | ({ state: 'ready' } & Loaded)

/**
 * Конструктор открывается только по свежему ответу базы, не по кэшу: черновик из кэша мог
 * отстать от автосохранения, и тогда оно затёрло бы сохранённое старым.
 */
function freshView<T>(q: UseQueryResult<T, LoadError<QuestionnaireError>>) {
  if (!q.isFetchedAfterMount || (q.isFetching && q.isError)) return { state: 'loading' as const }
  if (q.isError) return { state: 'error' as const, error: q.error.code }
  if (q.data === undefined) return { state: 'loading' as const }
  return { state: 'ready' as const, data: q.data }
}

/** Пока конструктор открыт, ответы не перечитываются: правки живут на экране. */
const BUILDER_QUERY = {
  // Ответ из кэша, даже недавний, устарел: черновик берём только из базы (и при смене версии).
  staleTime: 0,
  refetchOnMount: 'always',
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const

function builderState(
  detail: QueryView<QuestionnaireDetail, QuestionnaireError>,
  version: Version | undefined,
  content: QueryView<FullSection[], QuestionnaireError>,
): State {
  if (detail.state !== 'ready') return detail
  if (!version) return { state: 'no_draft', detail: detail.data }
  if (content.state !== 'ready') return content
  return { state: 'ready', detail: detail.data, version, draft: fromContent(content.data) }
}

/** Конструктор опросника: правка черновика с автосохранением и публикация (SPEC, раздел 4). */
export function BuilderPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  // Конструктор работает на компьютере: уже 1024 px — заглушка со ссылкой на просмотр.
  const phone = useNarrow()
  const queryClient = useQueryClient()
  const detailQuery = useQuery<QuestionnaireDetail, LoadError<QuestionnaireError>>({
    queryKey: queryKeys.questionnaires.detail(id),
    queryFn: () => unwrap(loadQuestionnaire(id)),
    ...BUILDER_QUERY,
  })
  const detail = freshView(detailQuery)
  const version =
    detail.state === 'ready' ? detail.data.versions.find((v) => v.status === 'draft') : undefined
  const contentQuery = useQuery<FullSection[], LoadError<QuestionnaireError>>({
    queryKey: queryKeys.questionnaires.version(version?.id ?? ''),
    queryFn: () => unwrap(loadVersionContent(version!.id)),
    enabled: !!version,
    ...BUILDER_QUERY,
  })
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<QuestionnaireError | null>(null)
  const loaded: State = startError
    ? { state: 'error', error: startError }
    : builderState(detail, version, freshView(contentQuery))
  // Открытый конструктор остаётся на экране, что бы ни ответили потом (повтор, сбой сети):
  // правки живут в нём, а черновик из ответа он берёт один раз.
  const [opened, setOpened] = useState<Loaded | null>(null)
  if (loaded.state === 'ready' && opened?.version.id !== loaded.version.id) setOpened(loaded)
  const data: State = opened ? { state: 'ready', ...opened } : loaded
  // Новую версию начали с этого экрана: фокус — на заголовок открывшегося черновика.
  const [started, setStarted] = useState(false)
  const retry = () => {
    setStartError(null)
    void (detailQuery.isError || !version ? detailQuery.refetch() : contentQuery.refetch())
  }

  const title = `${t('questionnaires.builder.sections')} · ${t('app.name')}`
  // Название ещё не пришло: назад — к опроснику по адресу; к списку — если опросника нет.
  const back = (
    <BackLink to={questionnairePath(id)} label={t('questionnaires.builder.backToQuestionnaire')} />
  )

  // Черновик, открытый на экране пошире, не размонтируем: иначе правки на экране сбросятся.
  if (phone && data.state !== 'ready') return <PhoneNotice id={id} />

  if (data.state === 'loading') return <BuilderSkeleton title={title} back={back} />

  if (data.state === 'error' || data.state === 'no_draft') {
    const heading =
      data.state === 'no_draft'
        ? data.detail.name
        : data.error === 'not_found'
          ? t('questionnaires.detail.notFound')
          : t('nav.questionnaires')
    return (
      <>
        <title>{`${heading} · ${t('app.name')}`}</title>
        <header className="page-header">
          {data.state === 'no_draft' ? (
            <BackLink
              to={questionnairePath(id)}
              label={t('questionnaires.builder.backTo', { name: data.detail.name })}
            />
          ) : data.error === 'not_found' || data.error === 'forbidden' ? (
            <BackLink to="/admin/questionnaires" label={t('questionnaires.detail.back')} />
          ) : (
            back
          )}
          <div className="page-title">
            <p className="muted">{t('nav.questionnaires')}</p>
            <h1>{heading}</h1>
          </div>
        </header>
        <section className="card">
          {data.state === 'no_draft' ? (
            <EmptyState
              title={t('questionnaires.builder.noDraft')}
              text={t('questionnaires.builder.noDraftText')}
              action={
                <Button
                  loading={starting}
                  onClick={async () => {
                    setStarting(true)
                    const result = await editQuestionnaire(id)
                    if (result.error) {
                      setStarting(false)
                      return setStartError(result.error)
                    }
                    // Новая версия видна и в списке опросников.
                    void queryClient.invalidateQueries({
                      queryKey: queryKeys.questionnaires.all,
                      refetchType: 'none',
                    })
                    setStarted(true)
                    await detailQuery.refetch()
                    setStarting(false)
                  }}
                >
                  {t('questionnaires.builder.startDraft')}
                </Button>
              }
            />
          ) : data.error === 'not_found' ? (
            <EmptyState title={t('questionnaires.detail.notFoundText')} />
          ) : (
            <ErrorState
              text={t(`questionnaires.errors.${data.error === 'network' ? 'network' : 'load'}`)}
              onRetry={retry}
            />
          )}
        </section>
      </>
    )
  }

  return <Builder key={data.version.id} {...data} phone={phone} focusTitle={started} />
}

function Builder({
  detail,
  version,
  draft: initial,
  phone,
  focusTitle,
}: Loaded & { phone: boolean; focusTitle: boolean }) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [draft, dispatch] = useReducer(draftReducer, initial)
  const [selected, setSelected] = useState<string | null>(initial[0]?.id ?? null)
  const [open, setOpen] = useState<string | null>(null)
  // Пометки ошибок появляются после первой попытки опубликовать, не мешая набирать.
  const [checked, setChecked] = useState(false)
  const [dialog, setDialog] = useState<
    'publish' | 'problems' | 'discard' | 'section' | 'preview' | null
  >(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<QuestionnaireError | null>(null)
  const [message, setMessage] = useState('')
  const autosave = useAutosave(version.id, draft)

  useEffect(() => {
    if (focusTitle) document.getElementById('builder-title')?.focus()
  }, [focusTitle])

  const maximums = useMemo(() => draftMaximums(draft), [draft])
  const penaltyOnly = useMemo(() => penaltyOnlyCategories(draft), [draft])
  const problems = useMemo(() => validateDraft(draft), [draft])
  const shown = checked ? problems : []
  const first = !detail.versions.some((v) => v.status === 'published')
  const [startsOn] = useState(() => nextPeriodStart(new Date()))
  const section = draft.find((s) => s.id === selected) ?? draft[0] ?? null
  const sectionIndex = section ? draft.indexOf(section) : -1
  const categories: CategoryRef[] = detail.categories

  const announce = useCallback((text: string) => setMessage(text), [])

  // Окно сузилось до телефона: правки остаются в памяти и сохраняются, экран — заглушка.
  if (phone) return <PhoneNotice id={detail.id} />

  function addSection() {
    const id = newId()
    dispatch({ type: 'addSection', section: { id, title: '', questions: [] } })
    setSelected(id)
    setOpen(null)
    requestAnimationFrame(() => document.getElementById('builder-section-title')?.focus())
  }

  function goTo(p: Problem) {
    setDialog(null)
    if (p.sectionId) setSelected(p.sectionId)
    setOpen(p.questionId ?? null)
    requestAnimationFrame(() => {
      // К полю с ошибкой: условие — к «Показывать, только если», текст — к тексту вопроса.
      const target = !p.questionId
        ? document.getElementById('builder-section-title')
        : p.kind.startsWith('condition_')
          ? document.querySelector<HTMLElement>('.q-editor [data-field="show-if"]')
          : p.kind.startsWith('timer_')
            ? document.querySelector<HTMLElement>('.q-editor [data-field="timer"] input')
            : document.querySelector<HTMLElement>('.q-editor-head input, .q-editor input')
      target?.focus()
    })
  }

  function askPublish() {
    setChecked(true)
    setProblem(null)
    setDialog(problems.length > 0 ? 'problems' : 'publish')
  }

  async function publish() {
    setBusy(true)
    setProblem(null)
    const error = (await autosave.flush()) ?? (await publishVersion(version.id))
    setBusy(false)
    if (error) return setProblem(error)
    // Список и просмотр опросника перечитаются при заходе. Сейчас не перечитываем: черновик
    // пропал бы с экрана раньше, чем откроется просмотр.
    void queryClient.invalidateQueries({
      queryKey: queryKeys.questionnaires.all,
      refetchType: 'none',
    })
    navigate(questionnairePath(detail.id, version.id))
  }

  async function discard() {
    setBusy(true)
    autosave.cancel()
    const error = await discardDraft(version.id)
    setBusy(false)
    if (error) return setProblem(error)
    void queryClient.invalidateQueries({
      queryKey: queryKeys.questionnaires.all,
      refetchType: 'none',
    })
    navigate(questionnairePath(detail.id))
  }

  return (
    <>
      <title>{`${detail.name} · ${t('app.name')}`}</title>
      <header className="page-header builder-header">
        <BackLink
          to={questionnairePath(detail.id)}
          label={t('questionnaires.builder.backTo', { name: detail.name })}
        />
        <div className="page-title">
          <p className="muted">{detail.name}</p>
          <h1 id="builder-title" tabIndex={-1}>
            {t(`${b}.title`, { number: version.number })}
          </h1>
        </div>
        <div className="row-wrap page-actions">
          <SaveState
            status={autosave.status}
            failed={autosave.error !== null}
            onRetry={() =>
              void autosave.flush().then((error) => {
                if (!error) document.getElementById('builder-save-state')?.focus()
              })
            }
          />
          <Button variant="light" onClick={() => setDialog('discard')}>
            {t(`${b}.discard`)}
          </Button>
          <Button onClick={askPublish}>
            {first ? t(`${b}.publish`) : t(`${b}.publishFrom`, { date: formatDate(startsOn) })}
          </Button>
        </div>
      </header>
      {problem && !dialog && (
        <p className="auth-notice auth-notice-error" role="alert">
          {t(`questionnaires.errors.${problem}`)}
        </p>
      )}
      <p className="visually-hidden" aria-live="polite">
        {message}
      </p>

      <div className="builder">
        <SectionList
          draft={draft}
          selected={section?.id ?? null}
          problems={shown}
          onSelect={(id) => {
            setSelected(id)
            setOpen(null)
          }}
          onAdd={addSection}
          dispatch={dispatch}
          announce={announce}
        />
        {section ? (
          <SectionEditor
            key={section.id}
            section={section}
            index={sectionIndex}
            draft={draft}
            max={maximums.bySection[section.id] ?? 0}
            categories={categories}
            problems={shown}
            open={open}
            onOpen={setOpen}
            dispatch={dispatch}
            onRemoveSection={() => setDialog('section')}
            announce={announce}
          />
        ) : (
          <section className="card builder-main">
            <EmptyState
              title={t(`${b}.noSections`)}
              text={t(`${b}.noSectionsText`)}
              action={<Button onClick={addSection}>{t(`${b}.addSection`)}</Button>}
            />
          </section>
        )}
        <Totals
          categories={categories}
          byCategory={maximums.byCategory}
          total={maximums.total}
          penaltyOnly={penaltyOnly}
          onPreview={() => setDialog('preview')}
        />
      </div>
      {categories.length === 0 && (
        <p className="auth-notice" role="status">
          {t(`${b}.noCategories`)}{' '}
          <Link className="text-link" to="/admin/locations?tab=categories">
            {t(`${b}.toCategories`)}
          </Link>
        </p>
      )}

      {dialog === 'preview' && (
        <Preview
          draft={draft}
          onClose={() => {
            setDialog(null)
            // Окно предпросмотра уходит со страницы: фокус возвращаем на его кнопку.
            requestAnimationFrame(() => document.getElementById('builder-preview')?.focus())
          }}
        />
      )}

      <Dialog
        open={dialog === 'problems'}
        onClose={() => setDialog(null)}
        title={t(`${b}.problemsTitle`)}
        description={t(`${b}.problemsText`)}
        actions={
          <Button variant="secondary" onClick={() => setDialog(null)}>
            {t(`${b}.close`)}
          </Button>
        }
      >
        <ul className="problem-list">
          {problems.map((p, i) => (
            <li key={`${p.kind}-${p.questionId ?? p.sectionId ?? i}`}>
              <span>{problemText(p, draft, plain(t))}</span>
              {(p.sectionId || p.questionId) && (
                <Button size="sm" variant="light" onClick={() => goTo(p)}>
                  {t(`${b}.goTo`)}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog
        open={dialog === 'publish'}
        onClose={() => setDialog(null)}
        title={t(`${b}.publishTitle`, { number: version.number })}
        description={
          first ? t(`${b}.publishFirst`) : t(`${b}.publishNext`, { date: formatDate(startsOn) })
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              {t(`${b}.cancel`)}
            </Button>
            <Button loading={busy} onClick={() => void publish()}>
              {t(`${b}.publishConfirm`)}
            </Button>
          </>
        }
      >
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t(`questionnaires.errors.${problem}`)}
          </p>
        )}
      </Dialog>

      <Dialog
        open={dialog === 'discard'}
        onClose={() => setDialog(null)}
        title={t(`${b}.discardTitle`)}
        description={t(`${b}.discardText`)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              {t(`${b}.keep`)}
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void discard()}>
              {t(`${b}.discardConfirm`)}
            </Button>
          </>
        }
      >
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t(`questionnaires.errors.${problem}`)}
          </p>
        )}
      </Dialog>

      {section && (
        <Dialog
          open={dialog === 'section'}
          onClose={() => setDialog(null)}
          title={t(`${b}.removeSectionTitle`, { name: section.title || t(`${b}.untitled`) })}
          description={
            section.questions.length
              ? t(`${b}.removeSectionText`, { count: section.questions.length })
              : t(`${b}.removeSectionEmpty`)
          }
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                {t(`${b}.cancel`)}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const rest = draft.filter((s) => s.id !== section.id)
                  dispatch({ type: 'removeSection', sectionId: section.id })
                  setSelected(rest[Math.max(0, sectionIndex - 1)]?.id ?? null)
                  setOpen(null)
                  setDialog(null)
                  // Фокус — в название соседнего раздела, а если разделов нет — на «Раздел +».
                  requestAnimationFrame(() =>
                    (
                      document.getElementById('builder-section-title') ??
                      document.getElementById('builder-add-section')
                    )?.focus(),
                  )
                }}
              >
                {t(`${b}.remove`)}
              </Button>
            </>
          }
        />
      )}
    </>
  )
}

function problemText(p: Problem, draft: Draft, t: Translate): string {
  const sectionIndex = draft.findIndex((s) => s.id === p.sectionId)
  const section = draft[sectionIndex]
  let question = 0
  for (const s of draft) {
    const i = s.questions.findIndex((q) => q.id === p.questionId)
    if (i >= 0) {
      question += i + 1
      break
    }
    question += s.questions.length
  }
  return t(`questionnaires.builder.problems.${p.kind}`, {
    section: section?.title || String(sectionIndex + 1),
    question,
  })
}

function SaveState({
  status,
  failed,
  onRetry,
}: {
  status: SaveStatus
  failed: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  // Кнопка повтора не исчезает, пока идёт повтор: иначе фокус ушёл бы со страницы.
  if (failed) {
    const saving = status === 'saving'
    return (
      <span className={`save-state ${saving ? 'muted' : 'save-state-error'}`} role="alert">
        {saving ? t(`${b}.saving`) : t(`${b}.saveFailed`)}{' '}
        <button
          type="button"
          className="text-link"
          aria-disabled={saving || undefined}
          onClick={() => !saving && onRetry()}
        >
          {t(`${b}.retrySave`)}
        </button>
      </span>
    )
  }
  // tabIndex -1: после удачного повтора фокус переходит сюда, а не теряется.
  return (
    <span id="builder-save-state" className="save-state muted" role="status" tabIndex={-1}>
      {t(`${b}.${status === 'saving' ? 'saving' : status === 'pending' ? 'unsaved' : 'saved'}`)}
    </span>
  )
}

/** Первая загрузка: шапка, разделы, вопросы и итоги на тех же местах, что у конструктора. */
function BuilderSkeleton({ title, back }: { title: string; back: ReactNode }) {
  const { t } = useTranslation()
  const b = 'questionnaires.builder'
  return (
    <>
      <title>{title}</title>
      <header className="page-header builder-header">
        {back}
        <div className="page-title">
          <p className="muted">
            <Skeleton width={180} />
          </p>
          <h1>
            <span className="visually-hidden">{t(`${b}.sections`)}</span>
            <Skeleton width={260} />
          </h1>
        </div>
        <div className="row-wrap page-actions" aria-hidden="true">
          <Skeleton shape="box" className="btn btn-md" width={150} />
          <Skeleton shape="box" className="btn btn-md" width={220} />
        </div>
      </header>
      <SkeletonRegion className="builder">
        <div className="card stack builder-sections">
          <h2>{t(`${b}.sections`)}</h2>
          <ol className="section-rows">
            {[0, 1, 2].map((i) => (
              <li key={i} className="section-row">
                <span className="drag-handle" />
                <span className="section-row-button">
                  <span>
                    <Skeleton width={i === 0 ? '80%' : '65%'} />
                  </span>
                  <Skeleton width={14} />
                </span>
              </li>
            ))}
          </ol>
        </div>
        <div className="card stack builder-main">
          <div className="builder-section-head">
            <span className="builder-section-number">1.</span>
            {/* Тот же класс, что у поля названия: высота строки и отступы совпадают. */}
            <span className="builder-section-title">
              <Skeleton width="50%" />
            </span>
            <p className="muted small">
              <Skeleton width={150} />
            </p>
          </div>
          <ol className="q-rows">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="q-row">
                <div className="q-row-head">
                  <span className="drag-handle" />
                  <span className="q-row-number">{i + 1}</span>
                  <Skeleton shape="box" className="badge" width={36} />
                  <span className="q-row-toggle">
                    <Skeleton width={i % 2 ? '55%' : '75%'} />
                  </span>
                  <span className="muted small q-row-scale">
                    <Skeleton width={40} />
                  </span>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="card stack builder-totals">
          <h2>{t(`${b}.totals`)}</h2>
          <div className="totals-sum">
            <span className="muted">{t(`${b}.maximum`)}</span>
            <Skeleton width={24} />
          </div>
          <p className="muted small">
            <Skeleton width="90%" />
          </p>
          <Skeleton shape="box" className="btn btn-md btn-block" />
        </div>
      </SkeletonRegion>
    </>
  )
}

/** Конструктор работает на компьютере: на телефоне — ссылка на просмотр. */
function PhoneNotice({ id }: { id: string }) {
  const { t } = useTranslation()
  return (
    <>
      <title>{`${t('questionnaires.builder.phoneTitle')} · ${t('app.name')}`}</title>
      <header className="page-header">
        {/* Нижней панели на подстранице нет: назад — отсюда. */}
        <BackLink
          to={questionnairePath(id)}
          label={t('questionnaires.builder.backToQuestionnaire')}
        />
        <div className="page-title">
          <p className="muted">{t('nav.questionnaires')}</p>
          <h1>{t('questionnaires.builder.phoneTitle')}</h1>
        </div>
      </header>
      <section className="card">
        <EmptyState
          title={t('questionnaires.builder.phoneText')}
          action={
            <ButtonLink to={questionnairePath(id)}>{t('questionnaires.builder.toView')}</ButtonLink>
          }
        />
      </section>
    </>
  )
}
