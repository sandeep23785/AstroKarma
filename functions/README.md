# Astro Karma connector for Claude (Cloud Function)

A remote MCP server that lets Claude read, search, add and edit your Astro
Karma charts, their divisional charts and their notes. It runs as the `mcp`
Cloud Function behind Firebase Hosting, at the app's own address:

```
https://astrokarma.sidelab.in/mcp
```

(`https://astrokarma-c03bb.web.app/mcp` works too; a connector stays on the
address it was added with.) You add the address once as a **custom connector
in Claude**, and it then works in Claude on the web, desktop and phone.

It uses the same sign-in as the AstroBook and TodoApp connectors:

- **Sign-in is the app's own.** When you connect, Claude opens `/connect` on
  the app, where you sign in with Google through Firebase Auth, exactly as in
  the app, and press Allow. No separate Google client ID or secret is needed.
- **Locked to the allowlist.** Only an account with an `allowlist/{uid}`
  document can connect, the same gate the app uses, so no email address goes
  in the repo or a secret. The allowlist is checked at sign-in, on every call
  and on every token refresh (answers are kept for up to a minute), so
  deleting that document cuts Claude off too.
- **Your charts only.** Every tool works on `users/{uid}/charts` of the
  account that signed in, and nothing else.
- **Claude gets its own tokens**, never a Google or Firebase one. Access tokens
  last an hour; refresh tokens 30 days and are replaced on each use. Using a
  replaced one again later cancels the connection. Only SHA-256 hashes of
  codes and tokens are stored, in the server-only collections `oauth_config`,
  `oauth_requests`, `oauth_codes` and `oauth_tokens`. `firestore.rules`
  closes everything outside `allowlist` and `users`, so browsers can't reach
  these and the rules need no change.
- **Only claude.ai / claude.com clients** (OAuth Client ID Metadata
  Documents) are accepted.
- **Same limits as the app.** The function uses the Admin SDK, which is not
  bound by `firestore.rules`, so `store.js` keeps the limits itself: exactly
  the fields `validChart()` lists (a test reads the rules file to check),
  the same text lengths, 12 houses, Lagna 1 to 12, and each planet in one
  house only. A field the rules don't list would make the app's own Save fail,
  so the connector never adds one.

## Tools

| Tool | What it does |
|---|---|
| `overview` | Chart count, counts per Lagna, divisional charts placed, charts with no note, the 10 newest |
| `list_charts` | Charts by text (name, date, place, note), Lagna, a placed divisional chart, having a note; sort and paging |
| `get_chart` | One chart in full by id or name: D1 and each placed divisional chart as planet, sign and house, positions, the note |
| `find_placements` | Charts where planets sit in given houses or signs, in D1 or a divisional chart; planets together; `match` all/any |
| `search_notes` | Words in notes, with the matching lines |
| `create_chart` | Add a chart: details, Lagna, D1 placements, divisional charts, note |
| `update_chart` | Change details or the Lagna (keep houses or keep signs), move or remove planets, or replace D1 |
| `set_varga` | Place or clear one divisional chart (D9, D10, D12, D24, D30, D60) |
| `update_note` | Add to the note (default) or replace it; stamps the note's saved time |
| `duplicate_chart` | Copy a chart, keeping divisional charts unless asked not to |
| `delete_chart` | Delete one chart (marked destructive, so Claude asks first); returns it in the app's Import format |

Planets accept English names, the app's codes (Su, Mo, …) and Sanskrit names
(Surya, Chandra, Mangal, Budh, Guru, Shukra, Shani); signs accept English,
Sanskrit (Mesha to Meena) or 1 to 12. A planet's place can be a house
("7th") or a sign ("Libra"); the server converts it with that chart's Lagna.
The app keeps the birth time inside the place field ("04:32 · Pune, IN"), and
`create_chart` does the same.

A divisional chart that was never placed is shown by the app as the D1
layout. The tools say "not placed yet" instead, and `find_placements` never
matches one.

## Going live (once)

Deploys run from GitHub Actions (`.github/workflows/firebase-deploy.yml`):
every push and pull request builds the app and runs these tests; a push to
`main` also deploys. Until the repository variable `MCP_CONNECTOR` is `on`,
the deploy leaves the connector out and deploys the app exactly as before.

1. **Blaze plan.** Cloud Functions need the pay-as-you-go Blaze plan.
   Firebase console → project `astrokarma-c03bb` → Usage and billing →
   Details & settings → Modify plan → Blaze. A personal connector stays inside
   the free allowance; set a small budget alert there.
2. **More roles for the deploy account.** The keyless `github-deploy` account
   (README.md, "Deploying to Firebase") needs a few more roles to deploy a
   function. In Cloud Shell, signed in as the project owner:

   ```sh
   PROJECT=astrokarma-c03bb
   SA=github-deploy@$PROJECT.iam.gserviceaccount.com
   gcloud config set project $PROJECT
   for ROLE in roles/cloudfunctions.admin roles/run.admin roles/iam.serviceAccountUser \
               roles/artifactregistry.admin roles/serviceusage.serviceUsageAdmin; do
     gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$SA" --role=$ROLE --condition=None --quiet
   done
   ```

3. **Switch it on.** Repository → Settings → Secrets and variables → Actions
   → Variables → New repository variable: `MCP_CONNECTOR` = `on`. It is not a
   secret; it only tells the deploy to include the function.
4. **Deploy.** Merge to `main`, or Actions → Deploy to Firebase → Run
   workflow. The first function deploy turns on the APIs it needs; if it stops
   on a missing permission or API, the log names it.
5. **Add the connector.** claude.ai → Customize → Connectors → Add custom
   connector. Name `Astro Karma`, URL `https://astrokarma.sidelab.in/mcp`.
   For sign-in choose OAuth with Claude's published identity (or leave the
   advanced fields empty) → Add → Connect. Sign in with Google on the page
   that opens and press Allow.

The function runs in `asia-south1` (Mumbai). Another address can be added
through the `MCP_HOSTS` repository variable (comma-separated, keeping the
three defaults).

## Tests

```
cd functions
npm install
npm test        # starts the Firestore emulator; needs Java and firebase-tools
```

`test/mcp.test.mjs` runs the whole sign-in (discovery, authorize, approve,
token, refresh), the allowlist and MCP calls; `test/tools.test.mjs` runs
every tool, the store's checks and the check against `firestore.rules`.

| File | What it is |
|---|---|
| `index.js` | The `mcp` function and its settings |
| `mcp.js` | HTTP routing: `/mcp`, `/oauth/*`, `/.well-known/*` |
| `oauth.js` | The small OAuth 2.1 server Claude signs in through |
| `allowlist.js` | The `allowlist/{uid}` check |
| `tools.js` | The MCP tools |
| `store.js` | Firestore access, with the app's chart checks and a one-minute cache |
| `astro.js` | Planets, signs, divisional charts and Sanskrit names |
| `../web/public/connect.html` | The sign-in page Claude opens |
