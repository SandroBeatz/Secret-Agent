import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { BackLink } from '../../components/BackLink'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { TextField } from '../../components/Field'
import { Skeleton, SkeletonRegion } from '../../components/Skeleton'
import { EmptyState, ErrorState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import {
  loadCatalog,
  type Brand,
  type Catalog,
  type CatalogError,
  type Category,
} from '../../lib/catalog'
import { useCityAdmin } from '../../lib/auth'
import { formatMoney } from '../../lib/format'
import { usePhone } from '../../lib/media'
import { queryKeys, unwrap, viewOf, type LoadError } from '../../lib/query'
import {
  BrandForm,
  CategoryForm,
  CityForm,
  LocationForm,
  type CatalogTable,
  type Editing,
} from './CatalogForms'

const TABLES: CatalogTable[] = ['locations', 'brands', 'cities', 'categories']
/** Города, бренды и категории ведёт админ сети: админу города — только локации (#42). */
const CITY_TABLES: CatalogTable[] = ['locations']

/** Справочники админа (#10): локации, бренды, города, категории. На телефоне — только просмотр. */
export function CatalogPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  const [params, setParams] = useSearchParams()
  const tables = useCityAdmin() ? CITY_TABLES : TABLES
  const tab = tables.find((x) => x === params.get('tab')) ?? 'locations'
  const queryClient = useQueryClient()
  const query = useQuery<Catalog, LoadError<CatalogError>>({
    queryKey: queryKeys.catalog.all,
    queryFn: () => unwrap(loadCatalog()),
  })
  const load = viewOf(query)
  const [editing, setEditing] = useState<Editing | null>(null)
  // Поиск локаций живёт здесь, чтобы не сбрасываться при смене вкладки.
  const [search, setSearch] = useState('')
  // Кнопка, открывшая окно: после закрытия фокус возвращается на неё.
  const opener = useRef<HTMLElement | null>(null)

  const catalog = load.state === 'ready' ? load.data : null
  const counts: Record<CatalogTable, number | null> = {
    locations: catalog?.locations.length ?? null,
    brands: catalog?.brands.length ?? null,
    cities: catalog?.cities.length ?? null,
    categories: catalog?.categories.length ?? null,
  }
  const canEdit = !phone && catalog !== null
  const title = t(`catalog.tabs.${tab}`)

  function open(next: Editing) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEditing(next)
  }
  const edit = canEdit ? open : undefined

  function close() {
    setEditing(null)
    const target = opener.current
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus()
    })
  }

  function closeAndReload() {
    close()
    // Локации и бренды видны в плане, на доске, в аналитике, опросниках, очереди, выплатах и отчётах.
    for (const queryKey of [
      queryKeys.catalog.all,
      queryKeys.plan.all,
      queryKeys.board.all,
      queryKeys.analytics.all,
      queryKeys.questionnaires.all,
      queryKeys.review.all,
      queryKeys.payouts.all,
      queryKeys.venueReports.all,
    ])
      void queryClient.invalidateQueries({ queryKey })
  }

  return (
    <>
      <title>{`${title} · ${t('app.name')}`}</title>
      <header className="page-header">
        <BackLink to="/admin/more" label={t('nav.toMore')} mobileOnly />
        <div className="page-title">
          <p className="muted">{t('catalog.eyebrow')}</p>
          <h1>{title}</h1>
        </div>
        {canEdit && (
          <Button onClick={() => open({ table: tab, record: null } as Editing)}>
            {t(`catalog.add.${tab}`)}
          </Button>
        )}
        {!phone && load.state === 'loading' && (
          <Skeleton shape="box" className="btn btn-md" width={180} />
        )}
      </header>
      <Tabs
        label={t('catalog.tabsLabel')}
        items={tables.map((id) => ({
          id,
          label:
            counts[id] === null
              ? t(`catalog.tabs.${id}`)
              : t('catalog.tab', { name: t(`catalog.tabs.${id}`), count: counts[id] }),
        }))}
        value={tab}
        onChange={(id) => setParams(id === 'locations' ? {} : { tab: id }, { replace: true })}
      >
        {phone && <p className="inset muted catalog-note">{t('catalog.readOnly')}</p>}
        {load.state === 'loading' && <CatalogSkeleton table={tab} phone={phone} />}
        {load.state === 'error' && (
          <section className="card">
            <ErrorState
              text={t(
                load.error === 'network'
                  ? 'catalog.errors.network'
                  : load.error === 'forbidden'
                    ? 'catalog.errors.loadForbidden'
                    : 'catalog.errors.load',
              )}
              onRetry={() => void query.refetch()}
            />
          </section>
        )}
        {catalog && tab === 'locations' && (
          <LocationsTable catalog={catalog} onEdit={edit} search={search} onSearch={setSearch} />
        )}
        {catalog && tab === 'brands' && <BrandsTable catalog={catalog} onEdit={edit} />}
        {catalog && tab === 'cities' && <CitiesTable catalog={catalog} onEdit={edit} />}
        {catalog && tab === 'categories' && <CategoriesTable catalog={catalog} onEdit={edit} />}
      </Tabs>
      {catalog && editing && (
        <EditDialog editing={editing} catalog={catalog} onClose={close} onDone={closeAndReload} />
      )}
    </>
  )
}

function EditDialog({
  editing,
  catalog,
  onClose,
  onDone,
}: {
  editing: Editing
  catalog: Catalog
  onClose: () => void
  onDone: () => void
}) {
  const props = { catalog, onClose, onDone }
  switch (editing.table) {
    case 'locations':
      return <LocationForm record={editing.record} {...props} />
    case 'brands':
      return <BrandForm record={editing.record} {...props} />
    case 'cities':
      return <CityForm record={editing.record} {...props} />
    case 'categories':
      return <CategoryForm record={editing.record} {...props} />
  }
}

interface TableProps {
  catalog: Catalog
  /** Нет — только просмотр (телефон). */
  onEdit?: (editing: Editing) => void
}

function EditButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={onClick}
      aria-label={t('catalog.editLabel', { name })}
    >
      {t('catalog.edit')}
    </Button>
  )
}

/** Таблица шире экрана прокручивается вбок: область доступна с клавиатуры и подписана. */
function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  )
}

/** Строка справочника на телефоне: таблица там не помещается, поэтому карточки. */
interface Card {
  id: string
  title: string
  lines: string[]
  badge?: ReactNode
}

function CardList({ label, cards }: { label: string; cards: Card[] }) {
  return (
    <ul className="catalog-cards" aria-label={label}>
      {cards.map((c) => (
        <li key={c.id}>
          <div className="catalog-card-head">
            <strong>{c.title}</strong>
            {c.badge}
          </div>
          {c.lines.map((line, i) => (
            <p key={i} className="muted">
              {line}
            </p>
          ))}
        </li>
      ))}
    </ul>
  )
}

const ORDER = { numeric: true } as const

/** Столбцы таблиц справочника для скелетона: подпись, число ли, ширина плашки в ячейке. */
const SKELETON_COLUMNS: Record<CatalogTable, [string, boolean, number | string][]> = {
  locations: [
    ['location', false, 180],
    ['city', false, 70],
    ['curator', false, 110],
    ['questionnaire', false, 130],
    ['limit', true, 70],
    ['status', false, 0],
  ],
  brands: [
    ['brand', false, 90],
    ['questionnaire', false, 130],
    ['limit', true, 70],
    ['requirements', false, '70%'],
    ['locations', true, 20],
  ],
  cities: [
    ['city', false, 90],
    ['locations', true, 20],
    ['curators', false, '50%'],
    ['agents', true, 20],
  ],
  categories: [
    ['code', false, 0],
    ['name', false, 120],
    ['description', false, '70%'],
    ['questions', true, 20],
    ['status', false, 0],
  ],
}

/** Строк у карточек на телефоне — как в CardList каждой вкладки. */
const SKELETON_CARD_LINES: Record<CatalogTable, number> = {
  locations: 2,
  brands: 4,
  cities: 2,
  categories: 2,
}

/**
 * Первая загрузка справочника: таблица выбранной вкладки (на телефоне — карточки) с теми же
 * столбцами и отступами, строки — плашками. Ширина 0 — плашка метки (статус, код).
 */
function CatalogSkeleton({ table, phone }: { table: CatalogTable; phone: boolean }) {
  const { t } = useTranslation()
  const rows = [0, 1, 2, 3, 4]
  const badge = table === 'locations' || table === 'categories'
  const search = table === 'locations' && (
    <div className="field catalog-search">
      <label>{t('catalog.search')}</label>
      <Skeleton shape="box" className="input" />
    </div>
  )
  const cards = (
    <ul className="catalog-cards">
      {rows.map((i) => (
        <li key={i}>
          <div className="catalog-card-head">
            <strong>
              <Skeleton width={i % 2 ? 150 : 190} />
            </strong>
            {badge && <Skeleton shape="box" className="badge" width={80} />}
          </div>
          {Array.from({ length: SKELETON_CARD_LINES[table] }, (_, line) => (
            <p key={line} className="muted">
              <Skeleton width={line % 2 ? '55%' : '75%'} />
            </p>
          ))}
        </li>
      ))}
    </ul>
  )
  if (phone) {
    return table === 'locations' ? (
      <SkeletonRegion as="section" className="card">
        {search}
        {cards}
      </SkeletonRegion>
    ) : (
      <SkeletonRegion>{cards}</SkeletonRegion>
    )
  }
  const columns = SKELETON_COLUMNS[table]
  return (
    <SkeletonRegion as="section" className="card">
      {search}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {columns.map(([key, num]) => (
                <th key={key} scope="col" className={num ? 'num' : undefined}>
                  {t(`catalog.col.${key as 'city'}`)}
                </th>
              ))}
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i}>
                {columns.map(([key, num, width]) => (
                  <td key={key} className={num ? 'num' : undefined}>
                    {width === 0 ? (
                      <Skeleton shape="box" className="badge" width={key === 'code' ? 40 : 80} />
                    ) : (
                      <Skeleton width={width} />
                    )}
                  </td>
                ))}
                <td className="num">
                  <Skeleton shape="box" className="btn btn-sm" width={92} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SkeletonRegion>
  )
}

function Empty({ table }: { table: CatalogTable }) {
  const { t } = useTranslation()
  return (
    <section className="card">
      <EmptyState title={t(`catalog.empty.${table}`)} text={t(`catalog.emptyText.${table}`)} />
    </section>
  )
}

function LocationsTable({
  catalog,
  onEdit,
  search,
  onSearch,
}: TableProps & { search: string; onSearch: (value: string) => void }) {
  const { t } = useTranslation()
  const names = useMemo(() => {
    const of = <T extends { id: string; name: string }>(list: T[]) =>
      new Map(list.map((x) => [x.id, x.name]))
    return {
      city: of(catalog.cities),
      brand: of(catalog.brands),
      questionnaire: of(catalog.questionnaires),
      person: new Map(catalog.people.map((p) => [p.id, p.full_name])),
    }
  }, [catalog])

  const rows = catalog.locations
    .map((l) => {
      const brand = catalog.brands.find((b) => b.id === l.brand_id)
      const questionnaire = l.questionnaire_id ?? brand?.questionnaire_id ?? null
      return {
        location: l,
        label: `${brand?.name ?? ''} · ${l.address}`,
        city: names.city.get(l.city_id) ?? '',
        curator: l.curator_id ? names.person.get(l.curator_id) : undefined,
        questionnaire: questionnaire ? names.questionnaire.get(questionnaire) : undefined,
        limit: l.check_limit ?? brand?.check_limit ?? 0,
      }
    })
    .sort(
      (a, b) => a.city.localeCompare(b.city, 'ru') || a.label.localeCompare(b.label, 'ru', ORDER),
    )

  if (rows.length === 0) return <Empty table="locations" />
  const needle = search.trim().toLowerCase()
  const shown = needle
    ? rows.filter((r) => `${r.label} ${r.city}`.toLowerCase().includes(needle))
    : rows

  return (
    <section className="card">
      <TextField
        label={t('catalog.search')}
        type="search"
        placeholder={t('catalog.searchPlaceholder')}
        value={search}
        onChange={(e) => onSearch(e.target.value)}
        className="catalog-search"
      />
      {shown.length === 0 ? (
        <EmptyState icon="pin" title={t('catalog.noResults')} text={t('catalog.noResultsText')} />
      ) : !onEdit ? (
        <CardList
          label={t('catalog.tabs.locations')}
          cards={shown.map((r) => ({
            id: r.location.id,
            title: r.label,
            lines: [
              `${r.city} · ${r.curator ?? t('catalog.noCurator')}`,
              `${r.questionnaire ?? t('catalog.none')} · ${formatMoney(r.limit)}`,
            ],
            badge: (
              <Badge tone={r.location.status === 'active' ? 'soft' : 'sand'}>
                {t(`catalog.status.${r.location.status}`)}
              </Badge>
            ),
          }))}
        />
      ) : (
        <TableWrap label={t('catalog.tabs.locations')}>
          <table className="table">
            <caption className="visually-hidden">{t('catalog.tabs.locations')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('catalog.col.location')}</th>
                <th scope="col">{t('catalog.col.city')}</th>
                <th scope="col">{t('catalog.col.curator')}</th>
                <th scope="col">{t('catalog.col.questionnaire')}</th>
                <th scope="col" className="num">
                  {t('catalog.col.limit')}
                </th>
                <th scope="col">{t('catalog.col.status')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('catalog.col.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.location.id}>
                  <th scope="row">{r.label}</th>
                  <td className="muted">{r.city}</td>
                  <td className={r.curator ? undefined : 'muted'}>
                    {r.curator ?? t('catalog.noCurator')}
                  </td>
                  <td>{r.questionnaire ?? t('catalog.none')}</td>
                  <td className="num nowrap">{formatMoney(r.limit)}</td>
                  <td>
                    <Badge tone={r.location.status === 'active' ? 'soft' : 'sand'}>
                      {t(`catalog.status.${r.location.status}`)}
                    </Badge>
                  </td>
                  <td className="num">
                    <EditButton
                      name={r.label}
                      onClick={() => onEdit({ table: 'locations', record: r.location })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  )
}

function BrandsTable({ catalog, onEdit }: TableProps) {
  const { t } = useTranslation()
  if (catalog.brands.length === 0) return <Empty table="brands" />
  const questionnaire = new Map(catalog.questionnaires.map((q) => [q.id, q.name]))
  const requirements = (b: Brand) =>
    b.visit_requirements.length
      ? b.visit_requirements.join(t('catalog.requirementsJoin'))
      : t('catalog.noRequirements')
  const questionnaireOf = (b: Brand) =>
    (b.questionnaire_id && questionnaire.get(b.questionnaire_id)) || t('catalog.none')
  const locations = (b: Brand) => catalog.locations.filter((l) => l.brand_id === b.id).length
  if (!onEdit) {
    return (
      <CardList
        label={t('catalog.tabs.brands')}
        cards={catalog.brands.map((b) => ({
          id: b.id,
          title: b.name,
          lines: [
            t('catalog.cardQuestionnaire', { name: questionnaireOf(b) }),
            t('catalog.cardLimit', { sum: formatMoney(b.check_limit) }),
            t('catalog.cardRequirements', { list: requirements(b) }),
            t('catalog.locationsCount', { count: locations(b) }),
          ],
        }))}
      />
    )
  }
  return (
    <section className="card">
      <TableWrap label={t('catalog.tabs.brands')}>
        <table className="table">
          <caption className="visually-hidden">{t('catalog.tabs.brands')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('catalog.col.brand')}</th>
              <th scope="col">{t('catalog.col.questionnaire')}</th>
              <th scope="col" className="num">
                {t('catalog.col.limit')}
              </th>
              <th scope="col">{t('catalog.col.requirements')}</th>
              <th scope="col" className="num">
                {t('catalog.col.locations')}
              </th>
              <th scope="col">
                <span className="visually-hidden">{t('catalog.col.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {catalog.brands.map((b) => (
              <tr key={b.id}>
                <th scope="row">{b.name}</th>
                <td>{questionnaireOf(b)}</td>
                <td className="num nowrap">{formatMoney(b.check_limit)}</td>
                <td className="muted">{requirements(b)}</td>
                <td className="num">{locations(b)}</td>
                <td className="num">
                  <EditButton
                    name={b.name}
                    onClick={() => onEdit({ table: 'brands', record: b })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </section>
  )
}

function CitiesTable({ catalog, onEdit }: TableProps) {
  const { t } = useTranslation()
  if (catalog.cities.length === 0) return <Empty table="cities" />
  const active = catalog.people.filter((p) => p.status === 'active')
  const curatorsIn = (id: string) => active.filter((p) => p.role === 'curator' && p.city_id === id)
  const curatorNames = (id: string) =>
    curatorsIn(id)
      .map((p) => p.full_name)
      .join(', ') || t('catalog.noCurator')
  const agents = (id: string) => active.filter((p) => p.role === 'agent' && p.city_id === id).length
  const locations = (id: string) => catalog.locations.filter((l) => l.city_id === id).length
  if (!onEdit) {
    return (
      <CardList
        label={t('catalog.tabs.cities')}
        cards={catalog.cities.map((c) => ({
          id: c.id,
          title: c.name,
          lines: [
            curatorNames(c.id),
            `${t('catalog.locationsCount', { count: locations(c.id) })} · ${t('catalog.agentsCount', { count: agents(c.id) })}`,
          ],
        }))}
      />
    )
  }
  return (
    <section className="card">
      <TableWrap label={t('catalog.tabs.cities')}>
        <table className="table">
          <caption className="visually-hidden">{t('catalog.tabs.cities')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('catalog.col.city')}</th>
              <th scope="col" className="num">
                {t('catalog.col.locations')}
              </th>
              <th scope="col">{t('catalog.col.curators')}</th>
              <th scope="col" className="num">
                {t('catalog.col.agents')}
              </th>
              <th scope="col">
                <span className="visually-hidden">{t('catalog.col.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {catalog.cities.map((c) => {
              const hasCurators = curatorsIn(c.id).length > 0
              return (
                <tr key={c.id}>
                  <th scope="row">{c.name}</th>
                  <td className="num">{locations(c.id)}</td>
                  <td className={hasCurators ? undefined : 'muted'}>{curatorNames(c.id)}</td>
                  <td className="num">{agents(c.id)}</td>
                  <td className="num">
                    <EditButton
                      name={c.name}
                      onClick={() => onEdit({ table: 'cities', record: c })}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </TableWrap>
      <p className="muted">{t('catalog.citiesNote')}</p>
    </section>
  )
}

function CategoriesTable({ catalog, onEdit }: TableProps) {
  const { t } = useTranslation()
  if (catalog.categories.length === 0) return <Empty table="categories" />
  const status = (c: Category) => (
    <Badge tone={c.is_active ? 'soft' : 'sand'}>
      {t(`catalog.status.${c.is_active ? 'active' : 'hidden'}`)}
    </Badge>
  )
  if (!onEdit) {
    return (
      <CardList
        label={t('catalog.tabs.categories')}
        cards={catalog.categories.map((c) => ({
          id: c.id,
          title: `${c.code} · ${c.name}`,
          lines: [
            c.description ?? t('catalog.none'),
            t('catalog.questionsCount', { count: c.questions }),
          ],
          badge: status(c),
        }))}
      />
    )
  }
  return (
    <section className="card">
      <TableWrap label={t('catalog.tabs.categories')}>
        <table className="table">
          <caption className="visually-hidden">{t('catalog.tabs.categories')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('catalog.col.code')}</th>
              <th scope="col">{t('catalog.col.name')}</th>
              <th scope="col">{t('catalog.col.description')}</th>
              <th scope="col" className="num">
                {t('catalog.col.questions')}
              </th>
              <th scope="col">{t('catalog.col.status')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('catalog.col.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {catalog.categories.map((c) => (
              <tr key={c.id}>
                <td>
                  <Badge>{c.code}</Badge>
                </td>
                <th scope="row">{c.name}</th>
                <td className="muted">{c.description ?? t('catalog.none')}</td>
                <td className="num">{c.questions}</td>
                <td>{status(c)}</td>
                <td className="num">
                  <EditButton
                    name={`${c.code} · ${c.name}`}
                    onClick={() => onEdit({ table: 'categories', record: c })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="muted">{t('catalog.categoriesNote')}</p>
    </section>
  )
}
