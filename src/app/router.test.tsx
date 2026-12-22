import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import { ru } from '../i18n/ru'
import { ROLES, SECTIONS, sectionHref } from './nav'
import { routes } from './router'

function open(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

describe('маршруты', () => {
  const pages = ROLES.flatMap((role) =>
    SECTIONS[role].map((s) => ({ href: sectionHref(role, s.path), title: ru.nav[s.key] })),
  )

  it.each(pages)('$href открывает «$title»', async ({ href, title }) => {
    open(href)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  })

  it('неизвестный адрес показывает «Страница не найдена»', async () => {
    open('/admin/unknown')
    expect(await screen.findByRole('heading', { name: ru.notFound.title })).toBeInTheDocument()
  })
})
