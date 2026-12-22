import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SECTIONS, sectionHref, type Role } from '../app/nav'
import { Icon } from '../components/Icon'

/** Разделы, которым на телефоне не хватило места в нижней панели. */
export function MorePage({ role }: { role: Role }) {
  const { t } = useTranslation()

  return (
    <>
      <title>{`${t('nav.more')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t(`roles.${role}`)}</p>
          <h1>{t('nav.more')}</h1>
        </div>
      </header>
      <ul className="card list">
        {SECTIONS[role]
          .filter((s) => s.mobile === 'more')
          .map((s) => (
            <li key={s.key}>
              <Link to={sectionHref(role, s.path)}>
                <Icon name={s.icon} />
                {t(`nav.${s.key}`)}
                <span className="chevron">
                  <Icon name="forward" size={16} />
                </span>
              </Link>
            </li>
          ))}
      </ul>
    </>
  )
}
