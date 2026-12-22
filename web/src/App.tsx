import { useEffect, useState } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { Toast } from './components/Toast'
import { HomeScreen } from './app/HomeScreen'
import { CreateScreen } from './app/CreateScreen'
import { ChartScreen } from './app/ChartScreen'
import { LibraryScreen } from './app/LibraryScreen'
import { initFirebase, onUser, signInWithGoogle, signOut } from './lib/firebase'
import { ensureSamples, isAllowed } from './lib/chartsDb'
import { useCharts } from './store/useCharts'

function CenterMessage({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        textAlign: 'center',
        color: 'var(--sub-text)',
        fontSize: 14,
      }}
    >
      <div style={{ maxWidth: 420 }}>{children}</div>
    </div>
  )
}

const btnStyle: React.CSSProperties = {
  marginTop: 16,
  border: 'none',
  background: 'var(--accent)',
  color: 'var(--on-accent)',
  fontSize: 13.5,
  fontWeight: 600,
  padding: '10px 18px',
  borderRadius: 9,
  cursor: 'pointer',
}

const linkBtnStyle: React.CSSProperties = {
  marginTop: 12,
  border: 'none',
  background: 'transparent',
  color: 'var(--sub-text)',
  fontSize: 12.5,
  textDecoration: 'underline',
  cursor: 'pointer',
}

type Phase =
  | { kind: 'starting' }
  | { kind: 'signedOut' }
  | { kind: 'notAllowed'; uid: string; email: string | null }
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' })

  useEffect(() => {
    let unsub: (() => void) | undefined
    let cancelled = false
    ;(async () => {
      try {
        await initFirebase()
      } catch (e) {
        if (!cancelled) setPhase({ kind: 'error', message: (e as Error).message })
        return
      }
      if (cancelled) return
      unsub = onUser(async (user) => {
        if (!user) {
          useCharts.getState().reset()
          setPhase({ kind: 'signedOut' })
          return
        }
        setPhase({ kind: 'loading' })
        try {
          if (!(await isAllowed())) {
            setPhase({ kind: 'notAllowed', uid: user.uid, email: user.email })
            return
          }
          await ensureSamples()
          await useCharts.getState().load()
          setPhase({ kind: 'ready' })
        } catch (e) {
          setPhase({ kind: 'error', message: (e as Error).message })
        }
      })
    })()
    return () => {
      cancelled = true
      unsub?.()
    }
  }, [])

  const doSignIn = async () => {
    try {
      await signInWithGoogle()
    } catch (e) {
      const msg = (e as Error).message
      if (!/popup-closed|cancelled-popup/.test(msg)) setPhase({ kind: 'error', message: msg })
    }
  }

  if (phase.kind === 'error') {
    return (
      <CenterMessage>
        Something went wrong while connecting to Astro Karma's database.
        <br />
        <span style={{ fontSize: 12 }}>({phase.message})</span>
        <br />
        <button style={btnStyle} onClick={() => window.location.reload()}>
          Try again
        </button>
      </CenterMessage>
    )
  }

  if (phase.kind === 'signedOut') {
    return (
      <CenterMessage>
        <div style={{ fontFamily: 'var(--font-head)', fontSize: 24, color: 'var(--ink)' }}>Astro Karma</div>
        <div style={{ marginTop: 8 }}>Sign in with your Google account to open your charts.</div>
        <button style={btnStyle} onClick={doSignIn}>
          Sign in with Google
        </button>
      </CenterMessage>
    )
  }

  if (phase.kind === 'notAllowed') {
    return (
      <CenterMessage>
        {phase.email ?? 'This account'} isn't allowed to use this Astro Karma yet.
        <div style={{ marginTop: 10, fontSize: 12.5 }}>
          To allow it, open Firestore in the Firebase console and add a document to the{' '}
          <code>allowlist</code> collection with this ID:
        </div>
        <code style={{ display: 'block', marginTop: 8, fontSize: 13, userSelect: 'all' }}>{phase.uid}</code>
        <button style={btnStyle} onClick={() => window.location.reload()}>
          I've added it
        </button>
        <br />
        <button style={linkBtnStyle} onClick={() => signOut()}>
          Use another account
        </button>
      </CenterMessage>
    )
  }

  if (phase.kind !== 'ready') {
    return <CenterMessage>Loading your charts…</CenterMessage>
  }

  return (
    <div className="app">
      <TopBar />
      <div className="app__body">
        <Sidebar />
        <main className="app__main">
          <Routes>
            <Route path="/" element={<HomeScreen />} />
            <Route path="/chart/new" element={<CreateScreen />} />
            <Route path="/chart/:id/edit" element={<CreateScreen />} />
            <Route path="/chart/:id" element={<ChartScreen />} />
            <Route path="/library" element={<LibraryScreen />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <Toast />
    </div>
  )
}
