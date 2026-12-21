import type { PlanetCode } from './astro'

// Sample charts (ported from the prototype, same as the old backend's seed) added
// the first time an account signs in, so the library isn't empty. Newest first.
export const SAMPLE_CHARTS: Array<{
  name: string
  date: string
  place: string
  ascSign: number
  houses: PlanetCode[][]
  note: string
}> = [
  {
    name: 'Aarav Sharma',
    date: '14 Aug 1991',
    place: '04:32 · Pune, IN',
    ascSign: 5,
    houses: [['Su', 'Me'], ['Ve'], [], ['Mo'], ['Ju'], ['Ra'], ['Sa'], [], [], ['Ma'], [], ['Ke']],
    note:
      'Leo Lagna with Sun + Mercury in the 1st — strong sense of self, articulate, ' +
      'leadership wired into identity. Budha-Aditya yoga right on the ascendant.\n\n' +
      'Mars in the 10th (Taurus) — steady, immovable career drive; persistence over aggression.\n' +
      'Moon in the 4th (Scorpio) — emotional depth, private inner world, needs solitude to recharge.\n' +
      'Saturn in the 7th — delayed but durable partnerships; growth through relationship.\n\n' +
      'Watch: Rahu in the 6th channels into work & service; can over-identify with problems to solve.',
  },
  {
    name: 'Self · natal',
    date: '02 Mar 1994',
    place: '09:10 · Jaipur, IN',
    ascSign: 1,
    houses: [[], [], ['Mo'], [], ['Su', 'Me'], [], ['Sa'], [], [], ['Ju'], ['Ma'], ['Ve', 'Ra']],
    note: '',
  },
  {
    name: 'Practice · Gandhi',
    date: '02 Oct 1869',
    place: 'Porbandar, IN',
    ascSign: 7,
    houses: [[], ['Mo'], [], ['Ju'], [], [], ['Su', 'Ve', 'Ma', 'Me'], ['Ke'], [], [], [], ['Sa', 'Ra']],
    note: '',
  },
]
