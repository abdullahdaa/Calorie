# Cloud sync — deployment checklist

1. **D1 binding** — Cloudflare Pages → Settings → Functions → D1 bindings: variable `DB` → database `su3rah-db`
   (Preview and Production). Without it `/api/sync/*` answers `500 db_not_configured`; local data is untouched.
2. **Schema** (additive, `IF NOT EXISTS`; re-applying is a no-op: `npx wrangler d1 migrations apply su3rah-db --remote`)
   - `0001_cloud_sync.sql` — meals / chats / weights / settings. Applied 2026-12-05.
   - `0002_products_recipes_photos_secrets.sql` — products / recipes / photos / user_secrets. Applied 2026-12-05.
   - D1 rejects a compound SELECT with many UNION terms, so `/api/sync/pull` runs one SELECT per table in a single
     `DB.batch` and merges the results (same order and paging as before).
   - Safety snapshot taken before v13: tables `bak_20261205_meals|chats|weights|settings` (copies; nothing was changed).
3. **Secrets** (Cloudflare Pages → Settings → Variables and Secrets, type *Secret*, Production + Preview, then redeploy)
   - `SESSION_SECRET` — session cookie (existing).
   - `ENCRYPTION_KEY` — **new**. 32 random bytes, base64: `openssl rand -base64 32`. Encrypts each user's Gemini key
     (AES-256-GCM, google_sub bound as additional data). Without it `/api/me/secrets` answers
     `500 encryption_not_configured` and the key simply stays on the device. Never change it once keys are stored
     (stored keys would no longer decrypt; users would re-enter theirs).
   - `USDA_API_KEY` — **new**. The FoodData Central key used for every user by `/api/usda/search`
     (60 requests / minute / IP). Without it the endpoint answers `503 usda_not_configured` and the app falls back to
     its embedded USDA reference.
4. A self-test account `google_sub = '__sync_selftest__'` holds soft-deleted test rows. It belongs to no real account.

## Tests
- `node tests/sync-merge.test.mjs` — pure merge
- `node tests/sync-functions.test.mjs` — sync endpoints (D1 emulated with node:sqlite)
- `node tests/sync-v13-functions.test.mjs` — products / recipes, photos, encrypted Gemini key, USDA proxy + rate guard
- `TW_CSS=/tmp/tw.css node tests/sync-e2e.mjs` — two devices: first upload / resume / mismatch / restore
- `TW_CSS=/tmp/tw.css node tests/sync-v13-e2e.mjs` — auto restore on sign-in, photos (compression, lazy), Gemini key,
  products / recipes, USDA signed out, 10 s sign-in timeouts + step timings
