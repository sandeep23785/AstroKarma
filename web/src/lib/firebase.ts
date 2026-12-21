import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app'
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut as fbSignOut,
  type Auth,
  type User,
} from 'firebase/auth'
import { getFirestore, type Firestore } from 'firebase/firestore'

/**
 * Firebase setup for Astro Karma (project `astrokarma-c03bb`).
 *
 * Config comes from VITE_FIREBASE_* variables when they are set (local dev, or a
 * build that bakes them in). Otherwise it is read from `/__/firebase/init.json`,
 * which Firebase Hosting serves automatically for the project's web app, so a
 * deployed build needs no extra configuration. In local dev, Vite proxies that
 * path to the hosted site (see vite.config.ts).
 */

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

let app: FirebaseApp | null = null
let auth: Auth | null = null
let db: Firestore | null = null

function envConfig(): FirebaseOptions | null {
  const env = import.meta.env
  const apiKey = env.VITE_FIREBASE_API_KEY as string | undefined
  if (!apiKey) return null
  return {
    apiKey,
    authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string) || 'astrokarma-c03bb.firebaseapp.com',
    projectId: (env.VITE_FIREBASE_PROJECT_ID as string) || 'astrokarma-c03bb',
    appId: env.VITE_FIREBASE_APP_ID as string | undefined,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  }
}

async function loadConfig(): Promise<FirebaseOptions> {
  const fromEnv = envConfig()
  if (fromEnv) return fromEnv
  const res = await fetch('/__/firebase/init.json')
  if (!res.ok) {
    throw new Error(
      'Firebase config not found. Set VITE_FIREBASE_* in web/.env, or register a web app in the Firebase project.',
    )
  }
  return (await res.json()) as FirebaseOptions
}

/** Initialise Firebase once. Safe to call repeatedly. */
export async function initFirebase(): Promise<void> {
  if (app) return
  const config = await loadConfig()
  app = initializeApp(config)
  auth = getAuth(app)
  db = getFirestore(app)
}

export function firestore(): Firestore {
  if (!db) throw new Error('Firebase is not initialised')
  return db
}

export function firebaseAuth(): Auth {
  if (!auth) throw new Error('Firebase is not initialised')
  return auth
}

export function currentUser(): User | null {
  return auth?.currentUser ?? null
}

export function onUser(cb: (u: User | null) => void): () => void {
  return onAuthStateChanged(firebaseAuth(), cb)
}

export async function signInWithGoogle(): Promise<void> {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  await signInWithPopup(firebaseAuth(), provider)
}

export async function signOut(): Promise<void> {
  driveToken = null
  await fbSignOut(firebaseAuth())
}

// --- Google Drive access token (for "Save to Drive") ---
// Firebase sign-in gives a Google OAuth access token only at the moment of a popup.
// We ask for the drive.file scope (the app can only see files it creates) the first
// time the user saves to Drive in a session and keep the token in memory (~1 hour).
let driveToken: { token: string; expires: number } | null = null

export function hasDriveToken(): boolean {
  return !!driveToken && driveToken.expires > Date.now()
}

export async function getDriveToken(): Promise<string> {
  if (driveToken && driveToken.expires > Date.now()) return driveToken.token
  const user = currentUser()
  if (!user) throw new Error('Sign in first')
  const provider = new GoogleAuthProvider()
  provider.addScope(DRIVE_SCOPE)
  provider.setCustomParameters({ login_hint: user.email ?? '' })
  const result = await reauthenticateWithPopup(user, provider)
  const cred = GoogleAuthProvider.credentialFromResult(result)
  const token = cred?.accessToken
  if (!token) throw new Error('Google did not grant Drive access')
  // Google access tokens last 1 hour; refresh a few minutes early.
  driveToken = { token, expires: Date.now() + 55 * 60 * 1000 }
  return token
}
