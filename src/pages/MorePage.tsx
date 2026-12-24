import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SECTIONS, sectionHref, type Role } from '../app/nav'
import { Icon } from '../components/Icon'
import { useShownRole } from '../lib/auth'

/** Разделы, которым на телефоне не хватило места в нижней панели. */
export function MorePage({ role }: { role: Role }) {
  const { t } = useTranslation()
  const shown = useShownRole(role)

  return (
    <>
      <title>{`${t('nav.more')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <div className="page-title">
          <p className="muted">{t(`roles.${shown}`)}</p>
          <h1>{t('nav.more')}</h1>
        </div>
      </header>
      <ul className="card list">
        {SECTIONS[role]
          .filter((s) => s.mobile === 'more')
          .map((s) => (
            <li key={s.key}>
              {/* Как нижняя панель: раздел сменяет «Ещё», а не добавляет шаг в историю. */}
              <Link to={sectionHref(role, s.path)} replace>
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
