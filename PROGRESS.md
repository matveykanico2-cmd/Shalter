# Progress

Updated: 2026-11-28

## Social foundation

- Separate SQLite/Drizzle entities for social posts, follows, likes, saves and comments.
- NestJS Social API under `/api/social`.
- Public/followers visibility checked on the backend.
- Feed UI with publication creation, image/video uploads, likes, saves, comments, replies and cursor pagination.
- Author-only edit/delete actions for publications.
- Explore API and `/explore` grid with user search and popular-post ranking.
- Contract coverage: 7 social scenarios passing, including archive, pinning, drafts and restore.

## Current boundary

- Post archive, deleted items, pinning and drafts are connected to `/feed`.
- Social profile grids, counts and follow/unfollow are connected at `/social-profile/:userId`.

## Completed in this continuation

- Reels: upload with camera/gallery capture, captions, sound URL, subtitles, vertical feed, view counters, fullscreen control and chat sharing.
- Stories: highlights/close-friends backend, reactions/polls/questions support in the existing viewer, fullscreen media and chat sharing.
- Chat sharing: posts, Reels, Stories and profiles use the existing chat picker and message endpoint; no second Direct implementation.
- Mobile/PWA/native: social bottom rail links, safe-area-aware shell, camera capture inputs, PWA service-worker path and existing Capacitor/Tauri bridges verified by build and route smoke checks.
- Verification: API tests, web build, targeted web tests, social contract tests and focused legacy regression contracts pass.

## Remaining

- Full contract suite still has unrelated pre-existing failures in schema compatibility, UI language, profile statuses, username market and story comments; these are listed in `TEST_REPORT.md` and must be fixed before calling the entire regression gate green.
- Native device permissions and visual checks on physical Capacitor/Tauri devices require device runners; browser route smoke checks are complete.
