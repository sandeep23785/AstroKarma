# Deep review checklist

A review of the whole app after every 10 features (the count is in [FEATURES.md](FEATURES.md)). It starts only when Sandeep says yes, and it only reads and reports: nothing is fixed until he picks.

**To start one,** open a new Claude session on this repo and say: "Do the deep review in docs/DEEP-REVIEW.md." It must not be a session that wrote any of the features.

## 1. Get ready
- [ ] Start from the latest `main` and run every check in CLAUDE.md step 2. Write down anything that already fails.
- [ ] Read `SPEC.md`, `DESIGN.md`, `CHART_GEOMETRY.md` and `functions/README.md`, so known work isn't reported as new.
- [ ] Read the last review in `docs/log/`, if there is one. Check that what it marked as fixed is still fixed.
- [ ] List the features since the last review. Read those parts of the code first and most closely, then the rest of the app.
- [ ] Run the connector on the Firestore emulator, and the app with a test chart only. Never test on his own charts.

## 2. Look for
**Security**
- [ ] Every page, function and MCP tool refuses someone who isn't signed in or isn't on the allowlist, and the MCP tools can do no more than the screens can.
- [ ] Input is checked before it's used: what the Firestore rules let through, what the function accepts, and text shown as HTML.
- [ ] No key, token or private text in the code, the git history, the logs or error messages.
- [ ] Sign-in, cookies, redirects and security headers; what the deploy workflow and its accounts are allowed to do.
- [ ] Packages with known security holes.

**Bugs**
- [ ] Wrong results: houses and signs from the Lagna, divisional charts that were never placed, the Word export, empty or missing data.
- [ ] Two things at once: double clicks, two tabs, two devices, a refresh during a save.
- [ ] What happens when an outside service is slow, down or sends something odd. Errors that nobody sees.
- [ ] A changed field or shape: do documents already saved still open, do the Firestore rules and the function agree on it, and does the old version still work while the new one starts?

**Speed**
- [ ] Firestore reads per screen and per tool: whole collections read to show a few, reads in loops, missing indexes.
- [ ] Size of the first page load, screens that redraw too much, slow starts.
- [ ] Measure before and after where you can. Say when a number is an estimate.

**Running cost**
- [ ] What keeps a function running or listening: open connections (Claude holding `/mcp` open, for one), polling, timers, scheduled jobs, listeners left on.
- [ ] Paid services: calls that could be cached or skipped, and whether a limit stops a runaway.
- [ ] What grows for ever: old sign-in records, logs, old function images.

**Test gaps**
- [ ] Main actions with no test, and tests that would pass even if the feature broke.
- [ ] Anything only ever tested against made-up data.

**Leftover code**
- [ ] Files, functions, endpoints, settings, packages and collections nothing uses. Check each one with a search before listing it.
- [ ] The same logic in two places, and files that have grown too big to follow. The unused `api/` folder counts: say whether it is still needed.
- [ ] Docs that no longer match the app.

**Connector**
- [ ] MCP tools that no longer match the screens. For a feature marked `mcp:declined` or `mcp:not-needed`, leave it.

## 3. Write it up
- [ ] Check every finding again in the code, or by running it, before it goes in. Drop what you can't show; mark a real doubt as "not confirmed".
- [ ] Save the report as `docs/log/REVIEW-YYYY-MM-DD.md`: what was checked and how, the ranked table below, and what wasn't checked.

| # | Priority | Area | Finding | Where | Fix | Size |
|---|---|---|---|---|---|---|
| 1 | High | Security | What is wrong and what it could cause | `functions/tools.js:123` | What to change | S / M / L |

**High:** data at risk, open to others, money leaking, or a wrong result on a main screen. **Medium:** real trouble that is rare or grows with use. **Low:** polish and tidying.

This repository is public, so keep an unfixed security hole out of it and tell him directly.

- [ ] In FEATURES.md, add `## Deep review YYYY-MM-DD` with a link to the report right under "Since the last deep review". That sets the count back to 0.
- [ ] Open a pull request with only the report and that heading.

## 4. Let him pick
- [ ] Tell him the few findings that matter most in plain words, how many there are of each priority, and which you'd fix first. Ask which ones to fix.
- [ ] Each fix is its own pull request with a test that fails without it, and merging waits for his yes.
- [ ] Mark each finding fixed, left or dropped in the report as it's settled.
