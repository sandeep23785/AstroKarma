# Astro Karma

A personal, desktop-first web app for studying Vedic (Jyotish) astrology charts and
keeping learning notes against them. Maintain a library of birth charts, open any chart
to study it, write free-form notes, switch between divisional charts, and export a chart
+ notes as an editable Word document. Built as a single-user learning tool.

> Status: **built and moving to Firebase (Dec 2026).** All four screens work: chart
> library, add/edit with manual placement for every divisional chart (D1–D60), the chart
> workspace with notes, Word export and Save to Drive. Data lives in Cloud Firestore,
> sign-in is Google (Firebase Auth), and the site is served by Firebase Hosting from
> project `astrokarma-c03bb`. Automatic chart generation is built but hidden.

## What it does

- **Chart library** — browse/search saved charts; add, edit, duplicate, delete.
- **Chart generation** — compute planet + ascendant positions from birth details via
  a Swiss Ephemeris backend (Lahiri ayanāṁśa). Manual planet placement also supported.
- **Chart workspace** — study a chart as a North-Indian (diamond) SVG, switch divisional
  charts (D1 + D9 now, more later), and write free-form notes per chart.
- **Word export** — export a chart image + planet table + notes as a `.doc`.
- **Learning library** — findings aggregated across charts (foundation now; AI-generated
  flashcards added in a later phase).

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | React + Vite + TypeScript (responsive SPA + PWA) |
| UI state | Zustand |
| Database | Cloud Firestore (`users/{uid}/charts/{chartId}`) |
| Auth | Firebase Auth, Google sign-in, plus an allowlist in the Firestore rules |
| Hosting | Firebase Hosting, deployed by GitHub Actions on push to `main` |
| Drive | "Save to Drive" uploads the `.doc` from the browser (`drive.file` scope) |
| Ephemeris (dormant) | `pyswisseph` in the FastAPI backend under `api/`, not deployed |
| AI (later) | Claude API for flashcard generation |

The original plan (FastAPI + Postgres on AWS) is kept in [docs/SPEC.md](docs/SPEC.md) for
reference; §2 there describes the current Firebase setup.

## Running locally

1. Copy `web/.env.example` to `web/.env` and fill in the Firebase web config (Firebase
   console > Project settings > Your apps > Web app). After the first deploy you can leave
   it empty: the app then reads its config from the hosted site.
2. `cd web && npm install && npm run dev`, or double-click `Run Astro Karma.bat` on
   Windows. Open http://localhost:5173 and sign in with Google.

## Firebase setup (one time, project `astrokarma-c03bb`)

1. **Firestore:** Firebase console > Build > Firestore Database > Create database
   (Native mode; a region near you, for example `asia-south1`). Start in production mode;
   the rules in `firestore.rules` are deployed by the workflow.
2. **Google sign-in:** Build > Authentication > Get started > Sign-in method > Google >
   Enable, and pick a support email.
3. **Web app:** Project settings > Your apps > Add app > Web. Hosting picks up its config
   automatically; copy the values into `web/.env` for local runs.
4. **Allow your account:** open the app and sign in. It shows your user ID. In Firestore,
   start a collection named `allowlist` and add a document with that ID (no fields
   needed), then press "I've added it".
5. **Save to Drive:** in Google Cloud console for the same project, enable the
   **Google Drive API** (APIs & Services > Library). The first Save to Drive asks you to
   allow access to files the app creates.
6. **Old local charts (optional):** on the computer that ran the old local app, run
   `python api/scripts/export_charts.py`, then in the app go to Learning library >
   Import charts and pick the `charts.json` it wrote.

## Deploying to Firebase

The workflow [.github/workflows/firebase-deploy.yml](.github/workflows/firebase-deploy.yml)
builds `web/` and deploys Hosting plus the Firestore rules on every push to `main` (or by
hand from the Actions tab). It needs one repository secret:

- `FIREBASE_SERVICE_ACCOUNT`: in Google Cloud console > IAM & Admin > Service accounts,
  create a service account (for example `github-deploy`) with the **Firebase Admin**
  role, create a JSON key for it, and paste the whole JSON into GitHub > Settings >
  Secrets and variables > Actions > New repository secret.

Without the secret the workflow still builds, and skips the deploy with a warning.
To deploy by hand instead: `npm i -g firebase-tools`, `firebase login`,
`cd web && npm run build && cd ..`, `firebase deploy --only hosting,firestore`.

The live site is https://astrokarma-c03bb.web.app once deployed.

## Repository map

```
AstroKarma/
├── README.md                  ← you are here
├── firebase.json              ← Firebase Hosting + Firestore config
├── .firebaserc                ← default project astrokarma-c03bb
├── firestore.rules            ← who can read/write what
├── .github/workflows/         ← deploy to Firebase on push to main
├── web/                       ← the app (React + Vite + TypeScript)
├── api/                       ← old FastAPI backend (not deployed; ephemeris + export script)
├── docs/
│   ├── SPEC.md                ← architecture, data model, API, build phases
│   ├── DESIGN.md              ← design spec: tokens, screens, components, interactions
│   └── CHART_GEOMETRY.md      ← North-Indian SVG geometry + sign/varga math
└── design/
    └── reference/             ← the original high-fidelity prototype (source of truth for look & behavior)
        ├── Nakshatra.dc.html  ← primary design source (template + logic)
        ├── Astro Karma.html   ← self-contained runnable prototype (click through real behavior)
        ├── support.js         ← prototype runtime (reference only — do not depend on)
        ├── HANDOFF.md         ← original design handoff notes
        └── screens/           ← PNG snapshots of the four key screens
```

## Design fidelity

The wireframes, layout, copy, colors, and interactions are **fixed** — recreate the
prototype faithfully. The prototype in `design/reference/` is the authority for look and
behavior; `docs/DESIGN.md` captures the exact tokens and per-screen specs. Open
`design/reference/Astro Karma.html` in a browser to click through the intended behavior.
