import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import type { Chart, ChartPositions, VargaChart } from '../types'
import type { PlanetCode } from './astro'
import { currentUser, firestore } from './firebase'
import { SAMPLE_CHARTS } from './samples'

/**
 * Firestore data layer.
 *
 *   allowlist/{uid}                 exists → this Google account may use the app
 *   users/{uid}                     { seeded: true } once the sample charts were added
 *   users/{uid}/charts/{chartId}    one document per chart, note included
 *
 * Firestore cannot store an array directly inside another array, so the 12 houses
 * (string[][]) are stored as [{ p: string[] }, ...] and converted on the way in/out.
 */

export interface ChartInput {
  name: string
  date: string
  place: string
  ascSign: number
  houses: PlanetCode[][]
  computed: boolean
  positions?: ChartPositions | null
  vargas: Record<string, VargaChart>
}

type StoredHouses = Array<{ p: string[] }>

function uid(): string {
  const u = currentUser()
  if (!u) throw new Error('Not signed in')
  return u.uid
}

const chartsCol = () => collection(firestore(), 'users', uid(), 'charts')
const chartDoc = (id: string) => doc(firestore(), 'users', uid(), 'charts', id)

function packHouses(h: string[][] | undefined): StoredHouses {
  const out: StoredHouses = []
  for (let i = 0; i < 12; i++) out.push({ p: [...(h?.[i] ?? [])] })
  return out
}

function unpackHouses(h: unknown): PlanetCode[][] {
  const arr = Array.isArray(h) ? (h as StoredHouses) : []
  return Array.from({ length: 12 }, (_, i) => (arr[i]?.p ?? []) as PlanetCode[])
}

function packVargas(v: Record<string, VargaChart> | undefined) {
  const out: Record<string, { ascSign: number; houses: StoredHouses }> = {}
  for (const [k, val] of Object.entries(v ?? {})) {
    out[k] = { ascSign: val.ascSign, houses: packHouses(val.houses) }
  }
  return out
}

function unpackVargas(v: unknown): Record<string, VargaChart> {
  const out: Record<string, VargaChart> = {}
  if (!v || typeof v !== 'object') return out
  for (const [k, val] of Object.entries(v as Record<string, DocumentData>)) {
    out[k] = { ascSign: Number(val?.ascSign ?? 1), houses: unpackHouses(val?.houses) }
  }
  return out
}

function toMs(t: unknown): number | null {
  if (t instanceof Timestamp) return t.toMillis()
  return null
}

function fromDoc(id: string, d: DocumentData): Chart {
  return {
    id,
    name: d.name ?? '',
    date: d.date ?? '—',
    place: d.place ?? '',
    ascSign: Number(d.ascSign ?? 1),
    houses: unpackHouses(d.houses),
    notes: { whole: d.note ?? '' },
    savedAt: toMs(d.savedAt),
    positions: (d.positions as ChartPositions | null) ?? null,
    vargas: unpackVargas(d.vargas),
  }
}

function chartFields(c: ChartInput) {
  return {
    name: c.name.trim(),
    date: c.date || '—',
    place: c.place || '',
    ascSign: Math.min(12, Math.max(1, Math.round(Number(c.ascSign) || 1))),
    houses: packHouses(c.houses),
    computed: !!c.computed,
    positions: c.positions ?? null,
    vargas: packVargas(c.vargas),
  }
}

async function readOne(id: string): Promise<Chart> {
  const snap = await getDoc(chartDoc(id))
  if (!snap.exists()) throw new Error('Chart not found')
  return fromDoc(snap.id, snap.data())
}

/** True when an allowlist/{uid} document exists for the signed-in account. */
export async function isAllowed(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(firestore(), 'allowlist', uid()))
    return snap.exists()
  } catch {
    return false
  }
}

/** Add the sample charts once per account (the old backend did this on first login). */
export async function ensureSamples(): Promise<void> {
  const profileRef = doc(firestore(), 'users', uid())
  const profile = await getDoc(profileRef)
  if (profile.exists() && profile.data()?.seeded) return
  const existing = await getDocs(chartsCol())
  const batch = writeBatch(firestore())
  if (existing.empty) {
    const now = Date.now()
    SAMPLE_CHARTS.forEach((s, i) => {
      // Stagger createdAt so the first sample sorts first (newest).
      const created = Timestamp.fromMillis(now - i * 1000)
      batch.set(doc(chartsCol()), {
        ...chartFields({ ...s, computed: false, positions: null, vargas: {} }),
        note: s.note,
        savedAt: s.note ? created : null,
        createdAt: created,
        updatedAt: created,
      })
    })
  }
  batch.set(profileRef, { seeded: true }, { merge: true })
  await batch.commit()
}

export async function listCharts(): Promise<Chart[]> {
  const snap = await getDocs(query(chartsCol(), orderBy('createdAt', 'desc')))
  return snap.docs.map((d: QueryDocumentSnapshot) => fromDoc(d.id, d.data()))
}

export async function createChart(c: ChartInput, note = ''): Promise<Chart> {
  const ref = await addDoc(chartsCol(), {
    ...chartFields(c),
    note,
    savedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  return readOne(ref.id)
}

export async function updateChart(id: string, c: ChartInput): Promise<Chart> {
  await updateDoc(chartDoc(id), { ...chartFields(c), updatedAt: serverTimestamp() })
  return readOne(id)
}

export async function duplicateChart(src: Chart): Promise<Chart> {
  // Same as the old backend: copies the D1 placement and the note.
  return createChart(
    {
      name: src.name + ' (copy)',
      date: src.date,
      place: src.place,
      ascSign: src.ascSign,
      houses: src.houses,
      computed: false,
      positions: null,
      vargas: {},
    },
    src.notes.whole,
  )
}

export async function deleteChart(id: string): Promise<void> {
  await deleteDoc(chartDoc(id))
}

export async function saveNote(id: string, body: string): Promise<Chart> {
  await updateDoc(chartDoc(id), { note: body, savedAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return readOne(id)
}

/**
 * Import charts exported from the old local app (api/scripts/export_charts.py).
 * Each entry uses the app's Chart shape; ids are ignored and new ones assigned.
 */
export async function importCharts(entries: Chart[]): Promise<number> {
  let n = 0
  // Oldest first, so the newest ends up on top (createdAt order).
  const list = [...entries].reverse()
  const base = Date.now() - list.length * 1000
  for (let i = 0; i < list.length; i += 400) {
    const batch = writeBatch(firestore())
    list.slice(i, i + 400).forEach((c, j) => {
      const created = Timestamp.fromMillis(base + (i + j) * 1000)
      batch.set(doc(chartsCol()), {
        ...chartFields({
          name: c.name || 'Untitled',
          date: c.date,
          place: c.place,
          ascSign: c.ascSign || 1,
          houses: c.houses ?? [],
          computed: false,
          positions: c.positions ?? null,
          vargas: c.vargas ?? {},
        }),
        note: c.notes?.whole ?? '',
        savedAt: c.savedAt ? Timestamp.fromMillis(c.savedAt) : null,
        createdAt: created,
        updatedAt: created,
      })
      n++
    })
    await batch.commit()
  }
  return n
}

