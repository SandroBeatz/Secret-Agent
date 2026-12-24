import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getQueryClient, queryKeys } from '../../lib/query'
import type { VenueReport } from '../../lib/venueReports'
import { VenuePreview } from './VenuePreview'

// Шапка отчёта заведению (SPEC, раздел 9): логотип бренда этого отчёта, а без логотипа —
// название бренда текстом. Логотип сети в отчёте не появляется.

// Ответ «базы + хранилища» одним вызовом: что вернуть для отчёта.
const api = vi.hoisted(() => ({ loadVenueLogo: vi.fn(), lastBlob: null as Blob | null }))
vi.mock('../../lib/supabase', () => ({
  getSupabase: () => ({
    rpc: async (_name: string, args: { report: string }) => {
      const r = (await api.loadVenueLogo(args.report)) as {
        data: { path: string; blob: Blob } | null
        error: string | null
      }
      if (r.error) return { data: null, error: { message: r.error } }
      api.lastBlob = r.data?.blob ?? null
      return { data: r.data?.path ?? null, error: null }
    },
    storage: {
      from: () => ({ download: async () => ({ data: api.lastBlob, error: null }) }),
    },
  }),
}))

function report(patch: Partial<VenueReport> = {}): VenueReport {
  return {
    id: 'vr1',
    month: '2026-12-01',
    status: 'draft',
    location: { id: 'l1', brand_name: 'Капито', address: 'Чуй, 1', city_name: 'Бишкек' },
    periods: [],
    percent: 80,
    reports: 1,
    previous: null,
    brand: null,
    network: null,
    categories: [],
    visits: [],
    strengths: [],
    weaknesses: [],
    notes: [],
    summary: null,
    recommendations: null,
    reviewed: false,
    show_time: false,
    hidden_notes: [],
    hidden_photos: [],
    manager_email: null,
    sent_at: null,
    ...patch,
  }
}

const header = () => screen.getByRole('article').querySelector('header')!
const logo = { path: 'b2/logo.png', blob: new Blob(['png'], { type: 'image/png' }) }

beforeEach(() => {
  api.loadVenueLogo.mockReset()
  let made = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:logo-${++made}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})

describe('логотип в отчёте заведению', () => {
  it('у бренда есть логотип — он в шапке, а не логотип сети', async () => {
    api.loadVenueLogo.mockResolvedValue({ data: logo, error: null })
    render(<VenuePreview report={report()} />)
    const img = await screen.findByRole('img', { name: 'Логотип Капито' })
    expect(img).toHaveAttribute('src', 'blob:logo-1')
    expect(api.loadVenueLogo).toHaveBeenCalledWith('vr1')
    expect(document.querySelector('img[src*="navat"]')).toBeNull()
  })

  it('логотипа нет — название бренда текстом', async () => {
    api.loadVenueLogo.mockResolvedValue({ data: null, error: null })
    render(<VenuePreview report={report()} />)
    await waitFor(() => expect(header()).toHaveTextContent('Капито'))
    expect(header().querySelector('img')).toBeNull()
    expect(document.querySelector('img[src*="navat"]')).toBeNull()
  })

  it('логотип не скачался — тоже название, а не пустое место', async () => {
    api.loadVenueLogo.mockResolvedValue({ data: null, error: 'network' })
    render(<VenuePreview report={report()} />)
    await waitFor(() => expect(header()).toHaveTextContent('Капито'))
  })

  it('пока логотип грузится, названия в шапке нет: оно не мелькает перед картинкой', () => {
    api.loadVenueLogo.mockReturnValue(new Promise(() => {}))
    render(<VenuePreview report={report()} />)
    expect(header()).not.toHaveTextContent('Капито')
  })

  it('у управляющего логотип ищется по его отчёту', async () => {
    api.loadVenueLogo.mockResolvedValue({ data: logo, error: null })
    render(<VenuePreview report={report({ id: 'snapshot-id' })} managerReport="vr9" />)
    await screen.findByRole('img', { name: 'Логотип Капито' })
    expect(api.loadVenueLogo).toHaveBeenCalledWith('vr9')
  })

  it('логотип удалили в справочнике: отчёт переходит на название', async () => {
    api.loadVenueLogo.mockResolvedValueOnce({ data: logo, error: null })
    render(<VenuePreview report={report()} />)
    await screen.findByRole('img', { name: 'Логотип Капито' })
    api.loadVenueLogo.mockResolvedValue({ data: null, error: null })
    // Справочник после правки помечает устаревшим всё venueReports (CatalogPage).
    await act(() => getQueryClient().invalidateQueries({ queryKey: queryKeys.venueReports.all }))
    await waitFor(() => expect(header().querySelector('img')).toBeNull())
    expect(header()).toHaveTextContent('Капито')
  })
})
