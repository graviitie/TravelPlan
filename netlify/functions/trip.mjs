// Shared trip storage (Netlify Blobs).
//   GET /api/trip?id=ID[&etag=V]       -> { doc, etag } | { same: true, etag }
//   PUT /api/trip?id=ID  { doc, etag }  -> { etag } | 409 { doc, etag } when someone saved first
//   PUT /api/trip?id=ID  { doc, create: true } creates a new shared trip
// "etag" here is our own version id, kept in the blob's metadata, so it works
// the same on Netlify and in local dev. The trip id is a random UUID:
// anyone who has the link can view and edit.
import { getStore } from '@netlify/blobs';
import { randomUUID } from 'node:crypto';

const ID_RE = /^[A-Za-z0-9-]{16,64}$/;
const MAX_BYTES = 2_000_000;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

async function current(store, id) {
  const r = await store.getWithMetadata(id, { type: 'json' });
  return r ? { doc: r.data, etag: (r.metadata && r.metadata.ver) || null } : null;
}

export default async (req) => {
  const url = new URL(req.url);
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json({ error: 'invalid id' }, 400);
  const store = getStore({ name: 'trips', consistency: 'strong' });

  if (req.method === 'GET') {
    const known = url.searchParams.get('etag');
    const meta = await store.getMetadata(id);
    if (!meta) return json({ error: 'not found' }, 404);
    const ver = (meta.metadata && meta.metadata.ver) || null;
    if (known && ver && known === ver) return json({ same: true, etag: ver });
    const cur = await current(store, id);
    if (!cur) return json({ error: 'not found' }, 404);
    return json(cur);
  }

  if (req.method === 'PUT') {
    const text = await req.text();
    if (text.length > MAX_BYTES) return json({ error: 'trip too large' }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    const doc = body && body.doc;
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.days)) return json({ error: 'bad trip' }, 400);

    const ver = randomUUID();
    let res;
    if (body.create) {
      res = await store.setJSON(id, doc, { metadata: { ver }, onlyIfNew: true });
    } else {
      const meta = await store.getMetadata(id);
      if (!meta) return json({ error: 'not found' }, 404);
      const curVer = (meta.metadata && meta.metadata.ver) || null;
      if (curVer && body.etag !== curVer) {
        const cur = await current(store, id);
        return json({ conflict: true, ...cur }, 409);
      }
      // The storage etag (when available) makes the check-and-write atomic.
      res = await store.setJSON(id, doc, { metadata: { ver }, ...(meta.etag ? { onlyIfMatch: meta.etag } : {}) });
    }
    if (res && res.modified === false) {
      const cur = await current(store, id);
      return json({ conflict: true, ...(cur || { doc: null, etag: null }) }, 409);
    }
    return json({ etag: ver });
  }

  return json({ error: 'method not allowed' }, 405);
};

export const config = { path: '/api/trip' };
