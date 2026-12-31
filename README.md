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
5. **Keyless deploy and Drive API:** paste the Cloud Shell commands under
   "Deploying to Firebase" below once. They let GitHub deploy without a key file and turn
   on the Google Drive API for Save to Drive. The first Save to Drive asks you to allow
   access to files the app creates.
6. **Old local charts (optional):** on the computer that ran the old local app, run
   `python api/scripts/export_charts.py`, then in the app go to Learning library >
   Import charts and pick the `charts.json` it wrote.

## Deploying to Firebase

The workflow [.github/workflows/firebase-deploy.yml](.github/workflows/firebase-deploy.yml)
builds `web/` and deploys Hosting plus the Firestore rules on every push to `main` (or by
hand from the Actions tab).

**Keyless deploy access (one time).** GitHub Actions signs in to Google Cloud with its own
short-lived token (Workload Identity Federation), so there is no key file and no GitHub
secret. Open Cloud Shell (the `>_` button at the top of https://console.cloud.google.com,
signed in as the project owner, project `astrokarma-c03bb`) and paste this once:

```sh
PROJECT=astrokarma-c03bb
REPO=sandeep23785/AstroKarma
SA=github-deploy@$PROJECT.iam.gserviceaccount.com
gcloud config set project $PROJECT
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com drive.googleapis.com
gcloud iam service-accounts create github-deploy --display-name="GitHub deploy"
for ROLE in roles/firebase.admin roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$SA" --role=$ROLE --condition=None --quiet
done
gcloud iam workload-identity-pools create github --location=global --display-name="GitHub"
gcloud iam workload-identity-pools providers create-oidc astrokarma --location=global \
  --workload-identity-pool=github --display-name="AstroKarma repo" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'"
NUM=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
gcloud iam service-accounts add-iam-policy-binding $SA --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUM/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"
```

This also turns on the Google Drive API that Save to Drive uses. Only workflow runs on
`main` of `sandeep23785/AstroKarma` can use the `github-deploy` account. The workflow
expects project number `278383659559` (the last command prints the same number as `NUM`;
if it differs, update `WIF_PROVIDER` in the workflow). If the repository is renamed or
moved, change `REPO` and run the provider and binding lines again.

To deploy by hand instead: `npm i -g firebase-tools`, `firebase login`,
`cd web && npm run build && cd ..`, `firebase deploy --only hosting,firestore:rules`.

The live site is https://astrokarma-c03bb.web.app once deployed.

## Claude connector (MCP)

The `mcp` Cloud Function in `functions/` lets Claude read, search, add and edit your charts,
divisional charts and notes, through a custom connector at `https://astrokarma.sidelab.in/mcp`.
It signs in with the same Google account and allowlist as the app, and deploys with the app on
every push to main (the project is on the Blaze plan, which Cloud Functions need). Setup, tools
and tests: [functions/README.md](functions/README.md).

## Repository map

```
AstroKarma/
├── README.md                  ← you are here
├── CLAUDE.md                  ← how Claude works on this app
├── firebase.json              ← Firebase Hosting + Firestore config
├── .firebaserc                ← default project astrokarma-c03bb
├── firestore.rules            ← who can read/write what
├── .github/workflows/         ← tests on every push/PR, deploy to Firebase on push to main
├── web/                       ← the app (React + Vite + TypeScript); web/public/connect.html is the connector sign-in page
├── functions/                 ← the Claude connector (MCP server, Cloud Function)
├── api/                       ← old FastAPI backend (not deployed; ephemeris + export script)
├── docs/
│   ├── SPEC.md                ← architecture, data model, API, build phases
│   ├── DESIGN.md              ← design spec: tokens, screens, components, interactions
│   ├── CHART_GEOMETRY.md      ← North-Indian SVG geometry + sign/varga math
│   ├── FEATURES.md            ← finished features, their MCP tools, the count to the next deep review
│   └── DEEP-REVIEW.md         ← checklist for that review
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
