# Cloud sync — deployment checklist

1. **D1 binding** — Cloudflare Pages → Settings → Functions → D1 bindings: variable `DB` → database `su3rah-db`.
   Already bound in **Preview**. Add the same binding in **Production** before merging to `main`
   (without it `/api/sync/*` answers `500 db_not_configured` and the app shows the Arabic error; local data is untouched).
2. **Schema** — `0001_cloud_sync.sql` (additive, `IF NOT EXISTS`). Already applied to `su3rah-db` on 2026-12-05.
   Re-applying is a no-op: `npx wrangler d1 migrations apply su3rah-db --remote`.
3. **Secrets** — none new. Sync reuses `SESSION_SECRET` (session cookie). No API key is ever sent to the server.
4. A self-test row exists (`google_sub = '__sync_selftest__'`, soft-deleted). It belongs to no real account.

## Tests
- `node tests/sync-merge.test.mjs` — pure merge
- `node tests/sync-functions.test.mjs` — endpoints (D1 emulated with node:sqlite)
- `TW_CSS=/tmp/tw.css node tests/sync-e2e.mjs` — two devices, real functions, first upload / resume / mismatch / restore / 380px
