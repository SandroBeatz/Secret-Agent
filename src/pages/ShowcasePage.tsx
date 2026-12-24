import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackLink } from '../components/BackLink'
import { Badge } from '../components/Badge'
import { BottomBar } from '../components/BottomBar'
import { Button, ButtonLink } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { CheckField, SelectField, TextAreaField, TextField } from '../components/Field'
import { Segmented } from '../components/Segmented'
import { Icon } from '../components/Icon'
import { Logo } from '../components/Logo'
import { Skeleton, SkeletonLines, SkeletonRegion } from '../components/Skeleton'
import { EmptyState, ErrorState, LoadingState } from '../components/States'
import { Tabs } from '../components/Tabs'
import { ThemeSwitch } from '../components/ThemeSwitch'

const SAMPLE_ROWS = ['row1', 'row2', 'row3'] as const
const ROW_TONE = { row1: 'teal', row2: 'neutral', row3: 'danger' } as const

/** Витрина дизайн-системы: все компоненты на одной странице, в выбранной теме. */
export function ShowcasePage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'total' | 'systems'>('total')
  const [photo, setPhoto] = useState<'none' | 'low_score' | 'required'>('low_score')
  const [dialogOpen, setDialogOpen] = useState(false)

  return (
    <main className="showcase has-bottom-bar">
      <title>{`${t('showcase.title')} · ${t('app.name')}`}</title>
      <header className="page-header">
        <ButtonLink to="/" variant="light" className="icon-btn" aria-label={t('nav.back')}>
          <Icon name="back" />
        </ButtonLink>
        <div className="page-title">
          <p className="muted">{t('showcase.lead')}</p>
          <h1>{t('showcase.title')}</h1>
        </div>
      </header>

      <section className="card">
        <ThemeSwitch />
      </section>

      <section className="card" aria-labelledby="sc-buttons">
        <h2 id="sc-buttons">{t('showcase.buttons')}</h2>
        <div className="row">
          <Button>{t('showcase.primary')}</Button>
          <Button variant="secondary">{t('showcase.secondary')}</Button>
          <Button variant="light">{t('showcase.light')}</Button>
          <Button variant="ghost">{t('showcase.ghost')}</Button>
          <Button variant="danger">{t('showcase.danger')}</Button>
        </div>
        <div className="row">
          <Button size="sm">{t('showcase.primary')}</Button>
          <Button size="lg">{t('showcase.primary')}</Button>
          <Button loading>{t('showcase.loadingButton')}</Button>
          <Button disabled>{t('showcase.disabled')}</Button>
        </div>
      </section>

      <section className="card" aria-labelledby="sc-fields">
        <h2 id="sc-fields">{t('showcase.fields')}</h2>
        <div className="grid-2">
          <TextField
            label={t('showcase.email')}
            type="email"
            autoComplete="off"
            placeholder="name@example.test"
            hint={t('showcase.emailHint')}
          />
          <TextField
            label={t('showcase.phone')}
            type="tel"
            autoComplete="off"
            defaultValue="+996 000"
            error={t('showcase.phoneError')}
          />
          <SelectField
            label={t('showcase.city')}
            defaultValue="bishkek"
            hint={t('showcase.cityHint')}
          >
            <option value="bishkek">{t('showcase.row1.city')}</option>
            <option value="osh">{t('showcase.row3.city')}</option>
          </SelectField>
          <TextAreaField label={t('showcase.note')} placeholder={t('showcase.notePlaceholder')} />
          <div>
            <CheckField label={t('showcase.checkOn')} defaultChecked />
            <CheckField label={t('showcase.checkOff')} hint={t('showcase.checkHint')} />
            <CheckField label={t('showcase.checkLocked')} checked disabled readOnly />
          </div>
          <div>
            <CheckField toggle label={t('showcase.toggleOn')} defaultChecked />
            <CheckField toggle label={t('showcase.toggleOff')} hint={t('showcase.toggleHint')} />
          </div>
          <fieldset className="check-group">
            <legend>{t('showcase.radioLegend')}</legend>
            <CheckField
              radio
              name="showcase-radio"
              label={t('showcase.radioA')}
              hint={t('showcase.radioHint')}
              defaultChecked
            />
            <CheckField radio name="showcase-radio" label={t('showcase.radioB')} />
          </fieldset>
        </div>
      </section>

      <section className="card" aria-labelledby="sc-badges">
        <h2 id="sc-badges">{t('showcase.badges')}</h2>
        <div className="row">
          <Badge>{t('showcase.badgeNeutral')}</Badge>
          <Badge tone="teal">{t('showcase.badgeTeal')}</Badge>
          <Badge tone="soft">{t('showcase.badgeSoft')}</Badge>
          <Badge tone="sand">{t('showcase.badgeSand')}</Badge>
          <Badge tone="new">{t('showcase.badgeNew')}</Badge>
          <Badge tone="danger">{t('showcase.badgeDanger')}</Badge>
        </div>
      </section>

      <section aria-labelledby="sc-cards" className="stack-section">
        <h2 id="sc-cards">{t('showcase.cards')}</h2>
        <div className="grid-3">
          <div className="card highlight">
            <span className="muted">{t('showcase.highlightLabel')}</span>
            <p className="metric">{t('showcase.highlightValue')}</p>
          </div>
          <div className="card">
            <span className="muted">{t('showcase.cardLabel')}</span>
            <p className="metric">{t('showcase.cardValue')}</p>
          </div>
          <div className="card compact">
            <div className="inset">
              <p className="muted">{t('showcase.insetLabel')}</p>
              <p className="strong">{t('showcase.insetValue')}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="sc-table">
        <h2 id="sc-table">{t('showcase.table')}</h2>
        <div className="table-wrap">
          <table className="table">
            <caption className="visually-hidden">{t('showcase.tableCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('showcase.colLocation')}</th>
                <th scope="col">{t('showcase.colCity')}</th>
                <th scope="col" className="num">
                  {t('showcase.colTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {SAMPLE_ROWS.map((row) => (
                <tr key={row}>
                  <th scope="row">{t(`showcase.${row}.name`)}</th>
                  <td className="muted">{t(`showcase.${row}.city`)}</td>
                  <td className="num">
                    <Badge tone={ROW_TONE[row]}>{t(`showcase.${row}.total`)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card stack-tight" aria-labelledby="sc-back">
        <h2 id="sc-back">{t('showcase.backLink')}</h2>
        <p className="muted">{t('showcase.backLinkText')}</p>
        <div className="page-header inset">
          <BackLink to="/ui" label={t('reviewReport.back')} />
          <div className="page-title">
            <p className="muted">{t('showcase.backLinkEyebrow')}</p>
            <h3>{t('showcase.backLinkTitle')}</h3>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="sc-tabs">
        <h2 id="sc-tabs">{t('showcase.tabs')}</h2>
        <div>
          <Tabs
            label={t('showcase.tabsLabel')}
            items={[
              { id: 'total', label: t('showcase.tabTotal') },
              { id: 'systems', label: t('showcase.tabSystems') },
            ]}
            value={tab}
            onChange={setTab}
          >
            <p className="muted">
              {tab === 'total' ? t('showcase.tabTotalText') : t('showcase.tabSystemsText')}
            </p>
          </Tabs>
        </div>
        <Segmented
          block
          label={t('showcase.segmented')}
          value={photo}
          options={(['none', 'low_score', 'required'] as const).map((value) => ({
            value,
            label: t(`questionnaires.builder.photoRule.${value}`),
          }))}
          onChange={setPhoto}
        />
      </section>

      <section className="card" aria-labelledby="sc-dialog">
        <h2 id="sc-dialog">{t('showcase.dialog')}</h2>
        <div className="row">
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>
            {t('showcase.openDialog')}
          </Button>
        </div>
        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title={t('showcase.dialogTitle')}
          description={t('showcase.dialogText')}
          actions={
            <>
              <Button variant="secondary" size="lg" onClick={() => setDialogOpen(false)}>
                {t('showcase.back')}
              </Button>
              <Button variant="danger" size="lg" onClick={() => setDialogOpen(false)}>
                {t('showcase.danger')}
              </Button>
            </>
          }
        />
      </section>

      <section aria-labelledby="sc-states" className="stack-section">
        <h2 id="sc-states">{t('showcase.states')}</h2>
        <div className="grid-3">
          <div className="card">
            <EmptyState
              icon="pin"
              title={t('showcase.emptyTitle')}
              text={t('showcase.emptyText')}
            />
          </div>
          <div className="card">
            <LoadingState />
          </div>
          <div className="card">
            <ErrorState onRetry={() => undefined} />
          </div>
        </div>
      </section>

      <section aria-labelledby="sc-skeleton" className="stack-section">
        <h2 id="sc-skeleton">{t('showcase.skeleton')}</h2>
        <p className="muted">{t('showcase.skeletonText')}</p>
        <SkeletonRegion className="grid-3">
          <article className="card">
            <div className="row">
              <Skeleton shape="circle" width={44} />
              <h2 style={{ flex: 1 }}>
                <Skeleton width="70%" />
              </h2>
            </div>
            <p className="muted">
              <SkeletonLines widths={['95%', '80%', '55%']} />
            </p>
            <div className="row">
              <Skeleton shape="box" className="badge" width={64} />
              <Skeleton shape="box" className="badge" width={48} />
            </div>
          </article>
          <article className="card">
            <Skeleton shape="block" height={120} style={{ borderRadius: 'var(--radius-inner)' }} />
            <p className="muted">
              <SkeletonLines widths={['60%', '40%']} />
            </p>
            <Skeleton shape="box" className="btn btn-md btn-block" />
          </article>
          <article className="card">
            <p className="muted">
              <Skeleton width="50%" />
            </p>
            <p className="metric">
              <Skeleton width="40%" />
            </p>
            <p className="muted">
              <Skeleton width="65%" />
            </p>
          </article>
        </SkeletonRegion>
      </section>

      <section className="card" aria-labelledby="sc-logo">
        <h2 id="sc-logo">{t('showcase.logo')}</h2>
        <div className="row">
          <Logo size={48} />
          <Logo variant="full" size={48} />
        </div>
      </section>

      <section className="card" aria-labelledby="sc-bottom">
        <h2 id="sc-bottom">{t('showcase.bottomBar')}</h2>
        <p className="muted">{t('showcase.bottomBarText')}</p>
      </section>

      <BottomBar>
        <div>
          <p className="muted caption">{t('showcase.sectionScore')}</p>
          <p className="score">
            {t('showcase.scoreValue')} <span className="faint">{t('showcase.scoreMax')}</span>
          </p>
        </div>
        <Button size="lg">
          {t('showcase.next')}
          <Icon name="forward" size={18} />
        </Button>
      </BottomBar>
    </main>
  )
}
