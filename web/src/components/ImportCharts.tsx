import { useRef, useState } from 'react'
import { useCharts } from '../store/useCharts'
import { useToast } from '../store/useToast'
import type { Chart } from '../types'

/**
 * One-time import of charts from the old local app (SQLite). Run
 * `python api/scripts/export_charts.py` on the computer that ran the old app, then
 * pick the charts.json file it writes. Charts are added; nothing is replaced.
 */
export function ImportCharts() {
  const importCharts = useCharts((s) => s.importCharts)
  const flash = useToast((s) => s.flash)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const data = JSON.parse(await file.text())
      const list: Chart[] = Array.isArray(data) ? data : data?.charts
      if (!Array.isArray(list)) throw new Error('This file has no charts in it')
      const n = await importCharts(list)
      flash(`Imported ${n} chart${n === 1 ? '' : 's'}`)
    } catch (e) {
      flash(`Import failed: ${(e as Error).message}`)
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div
      style={{
        marginTop: 26,
        padding: '14px 18px',
        border: '1px dashed var(--dashed-border)',
        borderRadius: 14,
        fontSize: 13,
        color: 'var(--sub-text)',
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        flexWrap: 'wrap',
      }}
    >
      <div style={{ flex: 1, minWidth: 240 }}>
        Charts from the old local app? Export them with <code>api/scripts/export_charts.py</code>,
        then import the <code>charts.json</code> file here.
      </div>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        style={{ display: 'none' }}
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <button
        disabled={busy}
        onClick={() => input.current?.click()}
        style={{
          border: '1px solid var(--hairline)',
          background: 'var(--surface-2)',
          color: 'var(--accent-deep)',
          fontSize: 13,
          fontWeight: 600,
          padding: '8px 13px',
          borderRadius: 9,
          cursor: busy ? 'default' : 'pointer',
        }}
      >
        {busy ? 'Importing…' : 'Import charts'}
      </button>
    </div>
  )
}
