// Resolves short Google Maps links (maps.app.goo.gl/...) to the full URL,
// and tries to pull the coordinates out of it. Browsers can't do this
// directly because of CORS, so the site calls /api/resolve?url=...

const ALLOWED_HOSTS = new Set([
  'maps.app.goo.gl', 'goo.gl', 'g.co',
  'maps.google.com', 'www.google.com', 'google.com',
  'maps.google.co.th', 'www.google.co.th',
]);

function coordsFrom(s) {
  const m = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
    || s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
    || s.match(/[?&](?:q|query|ll|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i)
    || s.match(/center=(-?\d+\.\d+)%2C(-?\d+\.\d+)/);
  return m ? { lat: +m[1], lng: +m[2] } : null;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' },
});

export default async (req) => {
  const target = new URL(req.url).searchParams.get('url') || '';
  let u;
  try { u = new URL(target); } catch { return json({ error: 'invalid url' }, 400); }
  if (!/^https?:$/.test(u.protocol) || !ALLOWED_HOSTS.has(u.hostname)) {
    return json({ error: 'only Google Maps links are supported' }, 400);
  }

  try {
    const res = await fetch(u.href, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TripPlanner/1.0)', 'Accept-Language': 'th,en;q=0.8' },
    });
    let finalUrl = res.url || u.href;
    try {
      const f = new URL(finalUrl);
      if (f.hostname.startsWith('consent.')) finalUrl = f.searchParams.get('continue') || finalUrl;
    } catch { /* keep finalUrl */ }

    let c = coordsFrom(finalUrl);
    if (!c) {
      const body = (await res.text()).slice(0, 600000);
      c = coordsFrom(body);
    }
    return json({ url: finalUrl, lat: c ? c.lat : null, lng: c ? c.lng : null });
  } catch {
    return json({ error: 'fetch failed' }, 502);
  }
};

export const config = { path: '/api/resolve' };
