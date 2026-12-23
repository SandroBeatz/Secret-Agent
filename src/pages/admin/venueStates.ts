import type { BadgeTone } from '../../components/Badge'
import type { VenueState } from '../../lib/venueReports'

/** Цвет метки статуса отчёта заведению. */
export const STATE_TONES: Record<VenueState, BadgeTone> = {
  waiting: 'neutral',
  draft: 'sand',
  ready: 'soft',
  sent: 'teal',
}
