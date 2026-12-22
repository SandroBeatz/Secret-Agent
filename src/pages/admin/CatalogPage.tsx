import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Icon } from '../../components/Icon'
import { TextField } from '../../components/Field'
import { EmptyState, ErrorState, LoadingState } from '../../components/States'
import { Tabs } from '../../components/Tabs'
import { loadCatalog, type Catalog, type CatalogError } from '../../lib/catalog'
import { formatMoney } from '../../lib/format'
import { usePhone } from '../../lib/media'
import {
  BrandForm,
  CategoryForm,
  CityForm,
  LocationForm,
  type CatalogTable,
  type Editing,
} from './CatalogForms'

const TABLES: CatalogTable[] = ['locations', 'brands', 'cities', 'categories']

type Load =
  | { state: 'loading' }
  | { state: 'error'; error: CatalogError }
  | { state: 'ready'; catalog: Catalog }

/** Справочники админа (#10): локации, бренды, города, категории. На телефоне — только просмотр. */
export function CatalogPage() {
  const { t } = useTranslation()
  const phone = usePhone()
  const [params, setParams] = useSearchParams()
  const tab = TABLES.find((x) => x === params.get('tab')) ?? 'locations'
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [editing, setEditing] = useState<Editing | null>(null)

  const reload = useCallback(async () => {
    const result = await loadCatalog()
    setLoad(
      result.error
        ? { state: 'error', error: result.error }
        : { state: 'ready', catalog: result.data },
    )
  }, [])

  useEffect(() => {
    // Загрузка при открытии экрана: состояние меняется после ответа базы.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  const catalog = load.state === 'ready' ? load.catalog : null
  const counts: Record<CatalogTable, number | null> = {
    locations: catalog?.locations.length ?? null,
    brands: catalog?.brands.length ?? null,
    cities: catalog?.cities.length ?? null,
    categories: catalog?.categories.length ?? null,
  }
  const canEdit = !phone && catalog !== null
  const edit = canEdit ? setEditing : undefined
  const title = t(`catalog.tabs.${tab}`)

  function closeAndReload() {
    setEditing(null)
    void reload()
  }

  return (
    <>
      <title>{`${title} · ${t('app.name')}`}</title>
      <header className="page-header">
        <Link className="round-link" to="/admin/more" aria-label={t('nav.back')}>
          <Icon name="back" />
        </Link>
        <div className="page-title">
          <p className="muted">{t('catalog.eyebrow')}</p>
          <h1>{title}</h1>
        </div>
        {canEdit && (
          <Button onClick={() => setEditing({ table: tab, record: null } as Editing)}>
            {t(`catalog.add.${tab}`)}
          </Button>
        )}
      </header>
      <Tabs
        label={t('catalog.tabsLabel')}
        items={TABLES.map((id) => ({
          id,
          label:
            counts[id] === null
              ? t(`catalog.tabs.${id}`)
              : t('catalog.tab', { name: t(`catalog.tabs.${id}`), count: counts[id] }),
        }))}
        value={tab}
        onChange={(id) => setParams(id === 'locations' ? {} : { tab: id }, { replace: true })}
      >
        {phone && <p className="inset muted">{t('catalog.readOnly')}</p>}
        {load.state === 'loading' && <LoadingState />}
        {load.state === 'error' && (
          <section className="card">
            <ErrorState
              text={t(
                `catalog.errors.${load.error === 'network' || load.error === 'forbidden' ? load.error : 'server'}`,
              )}
              onRetry={() => void reload()}
            />
          </section>
        )}
        {catalog && tab === 'locations' && <LocationsTable catalog={catalog} onEdit={edit} />}
        {catalog && tab === 'brands' && <BrandsTable catalog={catalog} onEdit={edit} />}
        {catalog && tab === 'cities' && <CitiesTable catalog={catalog} onEdit={edit} />}
        {catalog && tab === 'categories' && <CategoriesTable catalog={catalog} onEdit={edit} />}
      </Tabs>
      {catalog && editing && (
        <EditDialog
          editing={editing}
          catalog={catalog}
          onClose={() => setEditing(null)}
          onDone={closeAndReload}
        />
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
      variant="light"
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

function Empty({ table }: { table: CatalogTable }) {
  const { t } = useTranslation()
  return (
    <section className="card">
      <EmptyState title={t(`catalog.empty.${table}`)} text={t(`catalog.emptyText.${table}`)} />
    </section>
  )
}

function LocationsTable({ catalog, onEdit }: TableProps) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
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
    .sort((a, b) => a.city.localeCompare(b.city, 'ru') || a.label.localeCompare(b.label, 'ru'))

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
        onChange={(e) => setSearch(e.target.value)}
        className="catalog-search"
      />
      {shown.length === 0 ? (
        <EmptyState icon="pin" title={t('catalog.noResults')} text={t('catalog.noResultsText')} />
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
                {onEdit && (
                  <th scope="col">
                    <span className="visually-hidden">{t('catalog.col.actions')}</span>
                  </th>
                )}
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
                  {onEdit && (
                    <td className="num">
                      <EditButton
                        name={r.label}
                        onClick={() => onEdit({ table: 'locations', record: r.location })}
                      />
                    </td>
                  )}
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
              {onEdit && (
                <th scope="col">
                  <span className="visually-hidden">{t('catalog.col.actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {catalog.brands.map((b) => (
              <tr key={b.id}>
                <th scope="row">{b.name}</th>
                <td>
                  {(b.questionnaire_id && questionnaire.get(b.questionnaire_id)) ??
                    t('catalog.none')}
                </td>
                <td className="num nowrap">{formatMoney(b.check_limit)}</td>
                <td className="muted">
                  {b.visit_requirements.length
                    ? b.visit_requirements.join(' + ')
                    : t('catalog.noRequirements')}
                </td>
                <td className="num">
                  {catalog.locations.filter((l) => l.brand_id === b.id).length}
                </td>
                {onEdit && (
                  <td className="num">
                    <EditButton
                      name={b.name}
                      onClick={() => onEdit({ table: 'brands', record: b })}
                    />
                  </td>
                )}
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
              {onEdit && (
                <th scope="col">
                  <span className="visually-hidden">{t('catalog.col.actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {catalog.cities.map((c) => {
              const curators = active.filter((p) => p.role === 'curator' && p.city_id === c.id)
              return (
                <tr key={c.id}>
                  <th scope="row">{c.name}</th>
                  <td className="num">
                    {catalog.locations.filter((l) => l.city_id === c.id).length}
                  </td>
                  <td className={curators.length ? undefined : 'muted'}>
                    {curators.length
                      ? curators.map((p) => p.full_name).join(', ')
                      : t('catalog.noCurator')}
                  </td>
                  <td className="num">
                    {active.filter((p) => p.role === 'agent' && p.city_id === c.id).length}
                  </td>
                  {onEdit && (
                    <td className="num">
                      <EditButton
                        name={c.name}
                        onClick={() => onEdit({ table: 'cities', record: c })}
                      />
                    </td>
                  )}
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
              {onEdit && (
                <th scope="col">
                  <span className="visually-hidden">{t('catalog.col.actions')}</span>
                </th>
              )}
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
                <td>
                  <Badge tone={c.is_active ? 'soft' : 'sand'}>
                    {t(`catalog.status.${c.is_active ? 'active' : 'hidden'}`)}
                  </Badge>
                </td>
                {onEdit && (
                  <td className="num">
                    <EditButton
                      name={`${c.code} · ${c.name}`}
                      onClick={() => onEdit({ table: 'categories', record: c })}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="muted">{t('catalog.categoriesNote')}</p>
    </section>
  )
}
