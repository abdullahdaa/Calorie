// Photo sync helpers (no route). One photo per row in `photos`; google_sub ALWAYS comes from the verified session.
export const MAX_PHOTO_REQUEST_BYTES = 300 * 1024;
export const PHOTO_PAGE = 500;
export const PHOTO_ID = /^ph_[A-Za-z0-9_-]{6,80}$/;
// Compressed images only: WebP (preferred) or JPEG/PNG fallback for browsers that cannot encode WebP.
export const PHOTO_DATA = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

// Newer-only upsert. A soft delete (deleted = 1) without data keeps the stored bytes.
export function photoUpsert(db, sub, p) {
  return db.prepare(
    'INSERT INTO photos (google_sub, id, data, updated_at, deleted) VALUES (?1, ?2, ?3, ?4, ?5) ' +
    'ON CONFLICT(google_sub, id) DO UPDATE SET ' +
    "data = CASE WHEN excluded.data = '' THEN photos.data ELSE excluded.data END, " +
    'updated_at = excluded.updated_at, deleted = excluded.deleted ' +
    'WHERE excluded.updated_at > photos.updated_at'
  ).bind(sub, p.id, p.data, p.updated_at, p.deleted);
}
