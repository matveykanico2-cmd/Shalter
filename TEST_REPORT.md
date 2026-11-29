# Test report

Updated: 2026-11-28

## Passing

- `npm run build:api`
- `npm run build:web`
- `npm run lint -w @shalter/web`
- `npm run test:api -- --run src/modules/db/schema.spec.ts`
- `npm run test:contract -- contract/social/social.test.ts` — 7/7
- focused legacy regression contracts — 35/35 (`contacts` + `channels/posts`)
- running server smoke checks — `/api/version`, `/feed`, `/reels` all respond successfully on the test server

## Remaining verification

- Full contract suite: currently not green. Remaining failures are in compatibility schema, UI language, profile statuses, username market and story-comment scenarios.
- Playwright full suite was started; the runner did not produce a complete summary in this environment and needs a dedicated rerun after the contract failures are fixed.
- Physical-device camera/gallery and Capacitor/Tauri permission checks still require Android/iOS/desktop runners; browser smoke checks pass.
