// Attachments for shared trips (photos, PDFs of tickets / bookings), stored in Netlify Blobs.
//   GET    /api/file?trip=TRIP&id=FILE
//   PUT    /api/file?trip=TRIP&id=FILE   (raw body, Content-Type = file type, max 5 MB)
//   DELETE /api/file?trip=TRIP&id=FILE
import { getStore } from '@netlify/blobs';

const TRIP_RE = /^[A-Za-z0-9-]{16,64}$/;
const FILE_RE = /^[A-Za-z0-9-]{6,64}$/;
const MAX_BYTES = 5 * 1024 * 1024;
// Only these types are shown inline; anything else is forced to download (avoids serving HTML/SVG from our domain).
const INLINE_TYPES = /^(image\/(jpeg|png|gif|webp|heic|heif|avif)|application\/pdf)$/;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export default async (req) => {
  const url = new URL(req.url);
  const trip = url.searchParams.get('trip') || '';
  const id = url.searchParams.get('id') || '';
  if (!TRIP_RE.test(trip) || !FILE_RE.test(id)) return json({ error: 'invalid id' }, 400);
  const files = getStore({ name: 'files', consistency: 'strong' });
  const key = `${trip}/${id}`;

  if (req.method === 'GET') {
    const r = await files.getWithMetadata(key, { type: 'arrayBuffer' });
    if (!r || !r.data) return json({ error: 'not found' }, 404);
    const type = (r.metadata && r.metadata.type) || '';
    const inline = INLINE_TYPES.test(type);
    return new Response(r.data, {
      headers: {
        'Content-Type': inline ? type : 'application/octet-stream',
        ...(inline ? {} : { 'Content-Disposition': 'attachment' }),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  }

  if (req.method === 'PUT') {
    const trips = getStore({ name: 'trips', consistency: 'strong' });
    if (!(await trips.getMetadata(trip))) return json({ error: 'trip not found' }, 404);
    const type = (req.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().slice(0, 100);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ error: 'empty file' }, 400);
    if (buf.byteLength > MAX_BYTES) return json({ error: 'file too large' }, 413);
    await files.set(key, buf, { metadata: { type } });
    return json({ ok: true });
  }

  if (req.method === 'DELETE') {
    await files.delete(key);
    return json({ ok: true });
  }

  return json({ error: 'method not allowed' }, 405);
};

export const config = { path: '/api/file' };
