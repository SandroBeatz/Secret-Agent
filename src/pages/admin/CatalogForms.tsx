import { useQuery } from '@tanstack/react-query'
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'
import { SelectField, TextAreaField, TextField } from '../../components/Field'
import { downloadLogo, prepareLogo, type LogoChange, type LogoProblem } from '../../lib/brandLogos'
import {
  deleteBrand,
  deleteRecord,
  isEmail,
  parseRequirements,
  saveBrand,
  saveRecord,
  type Brand,
  type Catalog,
  type CatalogError,
  type Category,
  type City,
  type Location,
  curatorsOf,
} from '../../lib/catalog'
import { formatMoney } from '../../lib/format'
import { useBlobUrl } from '../../lib/blobUrl'
import { focusFirstInvalid } from '../../lib/forms'
import { queryKeys, unwrap } from '../../lib/query'

export type CatalogTable = 'locations' | 'brands' | 'cities' | 'categories'

/** Что открыто в окне: новая запись или существующая. */
export type Editing =
  | { table: 'locations'; record: Location | null }
  | { table: 'brands'; record: Brand | null }
  | { table: 'cities'; record: City | null }
  | { table: 'categories'; record: Category | null }

type Errors = Record<string, string | undefined>

interface ShellProps {
  table: CatalogTable
  /** Имя записи для подтверждения удаления; null — запись новая. */
  name: string | null
  /** Почему удалить нельзя (вместо кнопки «Удалить»). */
  deleteBlocked?: string
  onClose: () => void
  onSave: () => Promise<CatalogError | 'invalid_form' | null>
  onDelete: () => Promise<CatalogError | null>
  onDone: () => void
  /** Значения полей: если они изменились, закрытие без сохранения надо подтвердить. */
  values: unknown
  wide?: boolean
  children: ReactNode
}

/** Общее у всех окон справочника: сохранение, удаление с подтверждением, ошибки базы. */
function FormShell({
  table,
  name,
  deleteBlocked,
  onClose,
  onSave,
  onDelete,
  onDone,
  values,
  wide,
  children,
}: ShellProps) {
  const { t } = useTranslation()
  const [pending, setPending] = useState<'save' | 'delete' | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [problem, setProblem] = useState<CatalogError | null>(null)
  const [initial] = useState(() => JSON.stringify(values))
  const [leaving, setLeaving] = useState(false)
  const dirty = JSON.stringify(values) !== initial
  const formRef = useRef<HTMLFormElement>(null)

  function message(error: CatalogError) {
    if (error === 'in_use' || error === 'duplicate' || error === 'invalid') {
      return t(`catalog.errors.${error}.${table}`)
    }
    return t(`catalog.errors.${error}`)
  }

  /**
   * Esc, фон или «Отмена»: с изменёнными полями сначала спрашиваем. Пока вопрос на экране,
   * повторный Esc или клик по фону ничего не делают: закрыть можно только явной кнопкой.
   */
  function requestClose() {
    if (!dirty) return onClose()
    if (leaving) return
    setLeaving(true)
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('.leave-stay')?.focus())
  }

  function stay() {
    setLeaving(false)
    formRef.current?.querySelector<HTMLElement>('input, select, textarea')?.focus()
  }

  async function run(kind: 'save' | 'delete', form?: HTMLFormElement) {
    if (pending) return
    setProblem(null)
    setPending(kind)
    const error = kind === 'save' ? await onSave() : await onDelete()
    setPending(null)
    if (error === 'invalid_form') {
      if (form) focusFirstInvalid(form)
      return
    }
    if (error) {
      setProblem(error)
      setConfirm(false)
      return
    }
    onDone()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run('save', event.currentTarget)
  }

  const title = t(`catalog.editTitle.${table}`)
  return (
    <Dialog
      open
      wide={wide}
      onClose={requestClose}
      title={name ? `${title}: ${name}` : t(`catalog.add.${table}`)}
    >
      <form ref={formRef} className="stack" onSubmit={submit} noValidate>
        {children}
        {name && deleteBlocked && <p className="field-hint">{deleteBlocked}</p>}
        {confirm && name && (
          <p className="auth-notice auth-notice-error" role="alert">
            {t('catalog.deleteConfirm', { name })}
          </p>
        )}
        {problem && (
          <p className="auth-notice auth-notice-error" role="alert">
            {message(problem)}
          </p>
        )}
        {leaving && (
          <div className="auth-notice auth-notice-error stack-tight" role="alert">
            <p>{t('catalog.leaveConfirm')}</p>
            <div className="row">
              <Button variant="danger" size="sm" onClick={onClose}>
                {t('catalog.leaveSure')}
              </Button>
              <Button variant="light" size="sm" className="leave-stay" onClick={stay}>
                {t('catalog.leaveStay')}
              </Button>
            </div>
          </div>
        )}
        <div className="dialog-actions">
          {name && !deleteBlocked && (
            <Button
              variant="danger"
              className="dialog-delete"
              loading={pending === 'delete'}
              onClick={() => (confirm ? void run('delete') : setConfirm(true))}
            >
              {confirm ? t('catalog.deleteSure') : t('catalog.delete')}
            </Button>
          )}
          <Button variant="light" onClick={requestClose}>
            {t('catalog.cancel')}
          </Button>
          <Button type="submit" loading={pending === 'save'}>
            {t('catalog.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

interface FormProps<T> {
  record: T | null
  catalog: Catalog
  onClose: () => void
  onDone: () => void
}

function useRequired() {
  const { t } = useTranslation()
  return (value: string) => (value.trim() ? undefined : t('catalog.invalid.required'))
}

/** «2000» → 2000, «» → null, иначе undefined (ошибка). */
function parseLimit(text: string): number | null | undefined {
  const clean = text.replace(/\s/g, '')
  if (!clean) return null
  return /^\d{1,7}$/.test(clean) ? Number(clean) : undefined
}

const hasErrors = (errors: Errors) => Object.values(errors).some(Boolean)

export function CityForm({ record, onClose, onDone }: FormProps<City>) {
  const { t } = useTranslation()
  const required = useRequired()
  const [name, setName] = useState(record?.name ?? '')
  const [errors, setErrors] = useState<Errors>({})

  return (
    <FormShell
      table="cities"
      name={record?.name ?? null}
      onClose={onClose}
      onDone={onDone}
      onDelete={() => deleteRecord('cities', record!.id)}
      values={[name]}
      onSave={async () => {
        const next = { name: required(name) }
        setErrors(next)
        if (hasErrors(next)) return 'invalid_form'
        return saveRecord('cities', record?.id ?? null, { name: name.trim() })
      }}
    >
      <TextField
        label={t('catalog.field.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
        autoComplete="off"
      />
    </FormShell>
  )
}

export function BrandForm({ record, catalog, onClose, onDone }: FormProps<Brand>) {
  const { t } = useTranslation()
  const required = useRequired()
  const [name, setName] = useState(record?.name ?? '')
  const [questionnaire, setQuestionnaire] = useState(record?.questionnaire_id ?? '')
  const [limit, setLimit] = useState(String(record?.check_limit ?? 2000))
  const [requirements, setRequirements] = useState((record?.visit_requirements ?? []).join('\n'))
  const [logo, setLogo] = useState<LogoChange>({ kind: 'keep' })
  // Каждый выбранный файл — новое значение: окно спросит, закрывать ли без сохранения.
  const [logoPicks, setLogoPicks] = useState(0)
  const [errors, setErrors] = useState<Errors>({})

  return (
    <FormShell
      table="brands"
      name={record?.name ?? null}
      onClose={onClose}
      onDone={onDone}
      onDelete={() => deleteBrand(record!)}
      values={[name, questionnaire, limit, requirements, logo.kind, logoPicks]}
      onSave={async () => {
        const checkLimit = parseLimit(limit)
        const next = {
          name: required(name),
          limit: typeof checkLimit === 'number' ? undefined : t('catalog.invalid.limit'),
        }
        setErrors(next)
        if (hasErrors(next) || typeof checkLimit !== 'number') return 'invalid_form'
        return saveBrand(
          record,
          {
            name: name.trim(),
            questionnaire_id: questionnaire || null,
            check_limit: checkLimit,
            visit_requirements: parseRequirements(requirements),
          },
          logo,
        )
      }}
    >
      <TextField
        label={t('catalog.field.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
        autoComplete="off"
      />
      <QuestionnaireSelect
        catalog={catalog}
        value={questionnaire}
        onChange={setQuestionnaire}
        emptyLabel={t('catalog.field.questionnaireNone')}
      />
      <TextField
        label={t('catalog.field.limit')}
        inputMode="numeric"
        value={limit}
        onChange={(e) => setLimit(e.target.value)}
        error={errors.limit}
        autoComplete="off"
      />
      <TextAreaField
        label={t('catalog.field.requirements')}
        hint={t('catalog.field.requirementsHint')}
        value={requirements}
        onChange={(e) => setRequirements(e.target.value)}
      />
      <LogoField
        current={record?.logo_path ?? null}
        change={logo}
        onChange={(next) => {
          setLogo(next)
          setLogoPicks((n) => n + 1)
        }}
      />
    </FormShell>
  )
}

/** Логотип бренда для отчёта заведению: превью, загрузить, заменить, удалить. */
function LogoField({
  current,
  change,
  onChange,
}: {
  current: string | null
  change: LogoChange
  onChange: (change: LogoChange) => void
}) {
  const { t } = useTranslation()
  const labelId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [preparing, setPreparing] = useState(false)
  const [problem, setProblem] = useState<LogoProblem | null>(null)
  const saved = useQuery({
    queryKey: queryKeys.catalog.logo(current ?? ''),
    queryFn: () => unwrap(downloadLogo(current!)),
    enabled: Boolean(current) && change.kind === 'keep',
    staleTime: Infinity,
  })
  const blob =
    change.kind === 'replace' ? change.file.blob : change.kind === 'keep' ? saved.data : null
  const url = useBlobUrl(blob)
  const has = change.kind === 'replace' || (change.kind === 'keep' && Boolean(current))

  async function pick(files: FileList | null) {
    const file = files?.[0]
    if (input.current) input.current.value = ''
    if (!file) return
    setPreparing(true)
    setProblem(null)
    const ready = await prepareLogo(file)
    setPreparing(false)
    if (ready.problem) return setProblem(ready.problem)
    onChange({ kind: 'replace', file: ready.file })
  }

  return (
    <div className="field" role="group" aria-labelledby={labelId}>
      <p id={labelId} className="field-label">
        {t('catalog.field.logo')}
      </p>
      <div className="brand-logo">
        <div className="brand-logo-preview">
          {has && url ? (
            <img src={url} alt={t('catalog.field.logoAlt')} />
          ) : has ? (
            <span className="brand-logo-empty" role="img" aria-label={t('catalog.field.logoAlt')} />
          ) : (
            <span className="field-hint">{t('catalog.field.logoNone')}</span>
          )}
        </div>
        <div className="row">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/svg+xml"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => void pick(event.target.files)}
          />
          <Button
            variant="secondary"
            size="sm"
            loading={preparing}
            onClick={() => input.current?.click()}
          >
            {preparing
              ? t('catalog.field.logoPreparing')
              : t(has ? 'catalog.field.logoReplace' : 'catalog.field.logoUpload')}
          </Button>
          {has && (
            <Button
              variant="light"
              size="sm"
              onClick={() => {
                setProblem(null)
                onChange(current ? { kind: 'remove' } : { kind: 'keep' })
              }}
            >
              {t('catalog.field.logoRemove')}
            </Button>
          )}
        </div>
      </div>
      {problem ? (
        <p className="field-error" role="alert">
          {t(`catalog.field.logoProblem.${problem}`)}
        </p>
      ) : (
        <p className="field-hint">{t('catalog.field.logoHint')}</p>
      )}
    </div>
  )
}

function QuestionnaireSelect({
  catalog,
  value,
  onChange,
  emptyLabel,
}: {
  catalog: Catalog
  value: string
  onChange: (value: string) => void
  emptyLabel: string
}) {
  const { t } = useTranslation()
  return (
    <SelectField
      label={t('catalog.field.questionnaire')}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      hint={catalog.questionnaires.length ? undefined : t('catalog.field.questionnaireHint')}
    >
      <option value="">{emptyLabel}</option>
      {catalog.questionnaires.map((q) => (
        <option key={q.id} value={q.id}>
          {q.name}
        </option>
      ))}
    </SelectField>
  )
}

export function LocationForm({ record, catalog, onClose, onDone }: FormProps<Location>) {
  const { t } = useTranslation()
  const required = useRequired()
  // Город один (у админа города — всегда, #42): выбирать нечего.
  const onlyCity = catalog.cities.length === 1 ? catalog.cities[0]!.id : ''
  const [city, setCity] = useState(record?.city_id ?? onlyCity)
  const [brand, setBrand] = useState(record?.brand_id ?? '')
  const [address, setAddress] = useState(record?.address ?? '')
  const onlyCurator = () => {
    const inCity = curatorsOf(catalog, onlyCity)
    return inCity.length === 1 ? inCity[0]!.id : ''
  }
  const [curator, setCurator] = useState(record ? (record.curator_id ?? '') : onlyCurator)
  const [questionnaire, setQuestionnaire] = useState(record?.questionnaire_id ?? '')
  const [limit, setLimit] = useState(record?.check_limit == null ? '' : String(record.check_limit))
  const [email, setEmail] = useState(record?.manager_email ?? '')
  const [status, setStatus] = useState(record?.status ?? 'active')
  const [errors, setErrors] = useState<Errors>({})

  const curators = curatorsOf(catalog, city)
  // Нынешний куратор мог уйти из списка (отключён): показываем его, чтобы не сбросить молча.
  const current = record?.curator_id
    ? catalog.people.find((p) => p.id === record.curator_id && p.city_id === city)
    : undefined
  const curatorOptions = current && !curators.includes(current) ? [current, ...curators] : curators
  const brandLimit = catalog.brands.find((b) => b.id === brand)?.check_limit

  function chooseCity(next: string) {
    setCity(next)
    // Вернули прежний город — возвращается и прежний куратор, даже если он отключён.
    if (record && next === record.city_id) return setCurator(record.curator_id ?? '')
    const inCity = curatorsOf(catalog, next)
    if (!inCity.some((p) => p.id === curator)) setCurator(inCity.length === 1 ? inCity[0]!.id : '')
  }
  // У локации с заданиями город и бренд не меняются (их проверяет и база).
  const locked = (record?.tasks ?? 0) > 0
  // Если куратор в городе один, «Без куратора» не сохранится: база подставит его сама.
  const onlyOne = curators.length === 1 && !current

  const label = record
    ? `${catalog.brands.find((b) => b.id === record.brand_id)?.name ?? ''} · ${record.address}`
    : null

  return (
    <FormShell
      table="locations"
      name={label}
      onClose={onClose}
      onDone={onDone}
      onDelete={() => deleteRecord('locations', record!.id)}
      values={[city, brand, address, curator, questionnaire, limit, email, status]}
      wide
      onSave={async () => {
        const checkLimit = parseLimit(limit)
        const next = {
          city: required(city),
          brand: required(brand),
          address: required(address),
          limit: checkLimit === undefined ? t('catalog.invalid.limit') : undefined,
          email: email.trim() && !isEmail(email.trim()) ? t('catalog.invalid.email') : undefined,
        }
        setErrors(next)
        if (hasErrors(next) || checkLimit === undefined) return 'invalid_form'
        return saveRecord('locations', record?.id ?? null, {
          city_id: city,
          brand_id: brand,
          address: address.trim(),
          curator_id: curator || null,
          questionnaire_id: questionnaire || null,
          check_limit: checkLimit,
          manager_email: email.trim() || null,
          status,
        })
      }}
    >
      <div className="grid-2">
        <SelectField
          label={t('catalog.field.city')}
          value={city}
          onChange={(e) => chooseCity(e.target.value)}
          error={errors.city}
          disabled={locked}
          hint={
            locked
              ? t('catalog.field.locked')
              : catalog.cities.length === 0
                ? t('catalog.field.noCities')
                : undefined
          }
        >
          <option value="">{t('catalog.field.choose')}</option>
          {catalog.cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('catalog.field.brand')}
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          error={errors.brand}
          disabled={locked}
          hint={catalog.brands.length === 0 ? t('catalog.field.noBrands') : undefined}
        >
          <option value="">{t('catalog.field.choose')}</option>
          {catalog.brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </SelectField>
      </div>
      <TextField
        label={t('catalog.field.address')}
        placeholder={t('catalog.field.addressPlaceholder')}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        error={errors.address}
        autoComplete="off"
      />
      <SelectField
        label={t('catalog.field.curator')}
        value={curator}
        onChange={(e) => setCurator(e.target.value)}
        disabled={!city}
        hint={
          !city
            ? undefined
            : curators.length === 0
              ? t('catalog.field.curatorNoneInCity')
              : curators.length === 1 && curator === curators[0]!.id
                ? t('catalog.field.curatorOnly')
                : undefined
        }
      >
        {!onlyOne && <option value="">{t('catalog.field.curatorNone')}</option>}
        {curatorOptions.map((p) => (
          <option key={p.id} value={p.id}>
            {p.full_name}
          </option>
        ))}
      </SelectField>
      <QuestionnaireSelect
        catalog={catalog}
        value={questionnaire}
        onChange={setQuestionnaire}
        emptyLabel={t('catalog.field.questionnaireBrand')}
      />
      <div className="grid-2">
        <TextField
          label={t('catalog.field.limit')}
          inputMode="numeric"
          value={limit}
          placeholder={brandLimit === undefined ? undefined : String(brandLimit)}
          hint={
            brandLimit === undefined
              ? undefined
              : t('catalog.field.limitBrand', { limit: formatMoney(brandLimit) })
          }
          onChange={(e) => setLimit(e.target.value)}
          error={errors.limit}
          autoComplete="off"
        />
        <SelectField
          label={t('catalog.field.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value as Location['status'])}
        >
          <option value="active">{t('catalog.status.active')}</option>
          <option value="paused">{t('catalog.status.paused')}</option>
        </SelectField>
      </div>
      <TextField
        label={t('catalog.field.managerEmail')}
        type="email"
        hint={t('catalog.field.managerEmailHint')}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={errors.email}
        autoComplete="off"
      />
    </FormShell>
  )
}

export function CategoryForm({ record, onClose, onDone }: FormProps<Category>) {
  const { t } = useTranslation()
  const required = useRequired()
  const [code, setCode] = useState(record?.code ?? '')
  const [name, setName] = useState(record?.name ?? '')
  const [description, setDescription] = useState(record?.description ?? '')
  const [active, setActive] = useState(record?.is_active ?? true)
  const [errors, setErrors] = useState<Errors>({})

  return (
    <FormShell
      table="categories"
      name={record ? `${record.code} · ${record.name}` : null}
      deleteBlocked={
        record && record.questions > 0
          ? t('catalog.categoryInUse', { count: record.questions })
          : undefined
      }
      onClose={onClose}
      onDone={onDone}
      onDelete={() => deleteRecord('categories', record!.id)}
      values={[code, name, description, active]}
      onSave={async () => {
        const next = { code: required(code), name: required(name) }
        setErrors(next)
        if (hasErrors(next)) return 'invalid_form'
        return saveRecord('categories', record?.id ?? null, {
          code: code.trim(),
          name: name.trim(),
          description: description.trim() || null,
          is_active: active,
        })
      }}
    >
      <div className="grid-2">
        <TextField
          label={t('catalog.field.code')}
          hint={t('catalog.field.codeHint')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={errors.code}
          autoComplete="off"
        />
        <SelectField
          label={t('catalog.field.visibility')}
          value={active ? 'active' : 'hidden'}
          onChange={(e) => setActive(e.target.value === 'active')}
        >
          <option value="active">{t('catalog.status.active')}</option>
          <option value="hidden">{t('catalog.status.hidden')}</option>
        </SelectField>
      </div>
      <TextField
        label={t('catalog.field.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
        autoComplete="off"
      />
      <TextAreaField
        label={t('catalog.field.description')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
    </FormShell>
  )
}
