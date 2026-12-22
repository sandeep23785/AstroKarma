# web/ — Frontend (React + Vite + TypeScript)

Desktop-first responsive SPA + PWA. Recreates the prototype in `../design/reference/`
faithfully. See [../docs/DESIGN.md](../docs/DESIGN.md) for tokens and per-screen specs and
[../docs/CHART_GEOMETRY.md](../docs/CHART_GEOMETRY.md) for the chart SVG.

> Status: **built** (all four screens). Data is in Cloud Firestore and sign-in is Google
> via Firebase Auth (project `astrokarma-c03bb`). `npm install && npm run dev` runs it; see
> `.env.example` for the optional Firebase config.

## Stack
- React 18 + Vite + TypeScript
- Zustand (chart cache + UI state)
- Firebase JS SDK: Auth (Google) + Firestore (`src/lib/firebase.ts`, `src/lib/chartsDb.ts`)
- Plain CSS with design tokens as CSS custom properties (`src/styles/tokens.css`)
- PWA (installable, offline app-shell cache)

## Intended structure
```
web/
├── index.html
├── vite.config.ts
├── package.json
├── .env.example                # optional VITE_FIREBASE_* config
├── public/
│   └── manifest.webmanifest    # PWA
└── src/
    ├── main.tsx
    ├── app/                    # screens (route-level)
    │   ├── HomeScreen.tsx
    │   ├── CreateScreen.tsx    # create + edit
    │   ├── ChartScreen.tsx     # workspace
    │   └── LibraryScreen.tsx
    ├── components/
    │   ├── TopBar.tsx
    │   ├── Sidebar.tsx
    │   ├── NorthIndianChart.tsx   # SVG: houses, ascSign, onHouse?, selected?
    │   ├── PlanetPalette.tsx
    │   ├── NotesPanel.tsx
    │   ├── ChartCard.tsx
    │   └── Toast.tsx
    ├── lib/
    │   ├── chartGeometry.ts    # POLY, CEN, signOf()
    │   ├── astro.ts            # SIGNS, PMETA, PORDER
    │   ├── exportDoc.ts        # client-side Word export
    │   ├── firebase.ts         # Firebase init, Google sign-in, Drive token
    │   ├── chartsDb.ts         # Firestore reads/writes for charts + notes
    │   └── drive.ts            # Save to Drive (browser upload)
    ├── store/                  # zustand stores
    └── styles/tokens.css
```

## Routes (map to the prototype's `screen` enum)
- `/` — Home (chart gallery)
- `/chart/new`, `/chart/:id/edit` — Create / Edit
- `/chart/:id` — Workspace
- `/library` — Learning library

## Build / deploy
Static build (`npm run build` → `dist/`) → Firebase Hosting, deployed by
`../.github/workflows/firebase-deploy.yml` on push to `main` (see the root README).
