# Astro Karma: notes for Claude

Read `README.md` first. How the app works is in `docs/SPEC.md` (§2 is the current Firebase setup) and `docs/DESIGN.md`, the Claude connector in `functions/README.md`.

- At the start of a session, read `docs/FEATURES.md` and say which features still wait for an answer about their MCP tool (`mcp:ask`) or for the tool itself (`mcp:approved`).

## Every feature: finish, test, ask, then the MCP tool
Sandeep's standing rule (31 Dec 2026), so he never has to remind you. Do the steps in order.

1. **Build the feature** in its own pull request, without its MCP tool. If it changes something an existing tool uses, keep that tool working in the same change. Add one line for it at the top of "Since the last deep review" in `docs/FEATURES.md`, with the next ID, today's date and `mcp:ask`.
2. **Test it completely.** All of these, on the finished code:
   - New tests cover the new behaviour: `functions/test/` for the connector, and for chart and sign logic in `functions/astro.js`. `web/` has no test setup yet: say so when a feature adds logic there, and offer to add one.
   - Everything the workflow runs passes: `npm run build` in `web/`, and `npm test --prefix functions` (needs Java and firebase-tools). The pull request's own checks are green.
   - The feature was used in the running app at desktop and phone width. `npm run dev` in `web/` signs in to the live database: add a test chart, use only that one, and delete it afterwards.
   - A changed chart field is in `validChart()` in `firestore.rules`, in the app and in `functions/store.js`, and charts saved before the change still open and save.
   - If one of these can't be done here, say which one when you ask in step 3. Don't call it tested.
3. **Ask him** in the message that says the feature is finished: "Shall I go for the MCP tool?" Say in a line what the tool would let Claude do. If the feature gives Claude nothing to do (a layout change, for example), say you'd skip it and let him decide. Don't build the tool before he answers.
4. **Record his answer** by changing `mcp:ask` in the feature's line: `mcp:approved`, `mcp:declined`, or `mcp:not-needed` if he agrees there is nothing to build. No answer yet: leave `mcp:ask`, so the next session sees it and asks again. If the feature is already merged, the change goes in with the tool's pull request, or in a one-line pull request of its own when there is no tool.
5. **If he says yes, start the tool straight away,** with no further reminder, in its own pull request (from the feature's branch if that isn't merged yet). It is finished when:
   - `functions/tools.js` has the new or changed tools, going through `functions/store.js` and its checks, with the read-only or destructive hint set, and the server's `instructions` mention them;
   - `functions/test/tools.test.mjs` covers them, and the tool count in `functions/test/mcp.test.mjs` and the tool table in `functions/README.md` are up to date;
   - step 2's checks pass again, and the feature's line says `mcp:built`.

His yes to the tool covers building and testing it. Merging and deploying either pull request still needs his yes (a merge to `main` deploys by itself).

**What counts as a feature:** something new he can see or do in the app, big or small. One request that ships in parts counts once per part he can use on its own. Bug fixes, package updates, docs, clean-ups, speed work and the MCP tool itself don't count and don't get a line.

## Every 10 features: a deep review
- The count is the number of features above the newest "Deep review" heading in `docs/FEATURES.md`; say it in the message of step 3. When your feature brings it to 10, say so in the same message as step 3 and ask to start the deep review. Don't start it without his yes. If he puts it off, remind him with each later feature.
- The session that wrote the features doesn't review them. Start a fresh session with: "Do the deep review in docs/DEEP-REVIEW.md."
