'use strict';
/* =========================================================
   services.js – exchange rates, weather, real routes, file storage
   All free, no API key:
     • open.er-api.com           exchange rates
     • api.open-meteo.com        weather forecast (16 days ahead)
     • routing.openstreetmap.de  OSRM routes (car / foot / bike)
   ========================================================= */

function onServiceUpdate() { if (typeof scheduleRender === 'function') scheduleRender(); }

/* ---------- exchange rates ---------- */
let fxCache = readLS('suntravel.fx', {}); // { JPY: { rates: {THB: 0.22, ...}, time } }
const fxInflight = new Set();
const FX_TTL = 12 * 3600e3;

async function ensureFx(t = trip()) {
  const cur = t.localCurrency;
  if (!cur || cur === t.currency || fxInflight.has(cur)) return;
  const c = fxCache[cur];
  if (c && Date.now() - c.time < FX_TTL && c.rates && c.rates[t.currency]) return;
  if (c && c.failAt && Date.now() - c.failAt < 60e3) return;
  fxInflight.add(cur);
  try {
    const r = await fetch(`https://open.er-api.com/v6/latest/${cur}`);
    const d = await r.json();
    if (d.result !== 'success') throw new Error('fx');
    fxCache[cur] = { rates: d.rates, time: Date.now() };
    writeLS('suntravel.fx', fxCache);
    onServiceUpdate();
  } catch (e) {
    fxCache[cur] = { ...(fxCache[cur] || {}), failAt: Date.now() };
  } finally {
    fxInflight.delete(cur);
  }
}
function fxInfo(t = trip()) {
  if (!t.localCurrency) return null;
  const manual = +t.rateManual > 0;
  const c = fxCache[t.localCurrency];
  return {
    rate: rateToHome(t.localCurrency, t),
    manual,
    time: !manual && c && c.time ? new Date(c.time) : null,
  };
}

/* ---------- weather (Open-Meteo) ---------- */
let wxCache = readLS('suntravel.wx', {}); // "lat,lng,date" -> {c,max,min,pp,time}
const WX_TTL = 3 * 3600e3;
let wxBusy = false, wxFailAt = 0;

function dayAnchor(t, i) {
  for (let k = i; k >= 0; k--) { const p = t.days[k].places.find(hasLL); if (p) return p; }
  for (let k = i + 1; k < t.days.length; k++) { const p = t.days[k].places.find(hasLL); if (p) return p; }
  return null;
}
const wxKey = (lat, lng, date) => `${(+lat).toFixed(2)},${(+lng).toFixed(2)},${date}`;
function wxInRange(date) {
  const today = ymd(new Date());
  const max = ymd(new Date(Date.now() + 15 * 864e5));
  return date >= today && date <= max;
}
function getWx(t, i) {
  const date = dayIso(t, i);
  const a = dayAnchor(t, i);
  if (!date || !a) return null;
  return { date, inRange: wxInRange(date), data: wxCache[wxKey(a.lat, a.lng, date)] };
}
function wxInfo(c) {
  if (c === 0) return ['☀️', 'แดดจัด ท้องฟ้าแจ่มใส'];
  if (c <= 2) return ['🌤️', 'มีเมฆบางส่วน'];
  if (c === 3) return ['☁️', 'เมฆมาก'];
  if (c === 45 || c === 48) return ['🌫️', 'หมอก'];
  if (c >= 51 && c <= 57) return ['🌦️', 'ฝนปรอย'];
  if (c >= 61 && c <= 67) return ['🌧️', 'ฝนตก'];
  if (c >= 71 && c <= 77) return ['🌨️', 'หิมะตก'];
  if (c >= 80 && c <= 82) return ['🌦️', 'ฝนตกเป็นช่วง ๆ'];
  if (c === 85 || c === 86) return ['🌨️', 'หิมะตกเป็นช่วง ๆ'];
  if (c >= 95) return ['⛈️', 'พายุฝนฟ้าคะนอง'];
  return ['🌡️', ''];
}

async function ensureWeather(t = trip()) {
  if (wxBusy || Date.now() - wxFailAt < 60e3) return;
  const need = [];
  t.days.forEach((d, i) => {
    const date = dayIso(t, i);
    const a = dayAnchor(t, i);
    if (!date || !a || !wxInRange(date)) return;
    const c = wxCache[wxKey(a.lat, a.lng, date)];
    if (c && Date.now() - c.time < WX_TTL) return;
    need.push({ lat: (+a.lat).toFixed(2), lng: (+a.lng).toFixed(2), date });
  });
  if (!need.length) return;
  const locs = [...new Map(need.map((n) => [`${n.lat},${n.lng}`, n])).values()];
  const dates = need.map((n) => n.date).sort();
  wxBusy = true;
  try {
    const url = 'https://api.open-meteo.com/v1/forecast'
      + `?latitude=${locs.map((l) => l.lat).join(',')}&longitude=${locs.map((l) => l.lng).join(',')}`
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
      + `&timezone=auto&start_date=${dates[0]}&end_date=${dates[dates.length - 1]}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('wx');
    let data = await r.json();
    if (!Array.isArray(data)) data = [data];
    data.forEach((loc, li) => {
      const L0 = locs[li], dl = loc.daily;
      if (!L0 || !dl) return;
      dl.time.forEach((date, k) => {
        wxCache[wxKey(L0.lat, L0.lng, date)] = {
          c: dl.weather_code[k], max: dl.temperature_2m_max[k], min: dl.temperature_2m_min[k],
          pp: dl.precipitation_probability_max ? dl.precipitation_probability_max[k] : null, time: Date.now(),
        };
      });
    });
    const today = ymd(new Date());
    Object.keys(wxCache).forEach((k) => { if (k.split(',')[2] < today) delete wxCache[k]; });
    writeLS('suntravel.wx', wxCache);
    onServiceUpdate();
  } catch (e) {
    wxFailAt = Date.now();
  } finally {
    wxBusy = false;
  }
}

/* ---------- real routes (OSRM via routing.openstreetmap.de) ---------- */
let rtCache = readLS('suntravel.rt', {}); // key -> {legs:[[sec,m]], geom:[[lat,lng]], time}
const rtQueue = [];
const rtFailed = new Map();
let rtRunning = false;

const routeKey = (mode, pts) => mode + '|' + pts.map((p) => `${(+p.lat).toFixed(5)},${(+p.lng).toFixed(5)}`).join(';');
/** Route for day index i, including the trip from / back to the hotel. */
function getRoute(t, i) {
  const pts = dayStops(t, i);
  if (pts.length < 2) return null;
  return rtCache[routeKey(t.travelMode || 'car', pts)] || null;
}
function ensureRoutes(t = trip()) {
  const mode = t.travelMode || 'car';
  t.days.forEach((d, i) => {
    const pts = dayStops(t, i);
    if (pts.length < 2 || pts.length > 60) return;
    const k = routeKey(mode, pts);
    if (rtCache[k] || rtQueue.some((q) => q.k === k) || Date.now() - (rtFailed.get(k) || 0) < 5 * 60e3) return;
    rtQueue.push({ k, mode, pts: pts.map((p) => ({ lat: p.lat, lng: p.lng })) });
  });
  runRtQueue();
}
async function runRtQueue() {
  if (rtRunning) return;
  rtRunning = true;
  while (rtQueue.length) {
    const q = rtQueue.shift();
    try {
      const coords = q.pts.map((p) => `${p.lng},${p.lat}`).join(';');
      const r = await fetch(`https://routing.openstreetmap.de/${MODES[q.mode].osrm}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`);
      const d = await r.json();
      if (d.code !== 'Ok' || !d.routes || !d.routes[0]) throw new Error('route');
      const rt = d.routes[0];
      let g = rt.geometry.coordinates;
      const step = Math.max(1, Math.ceil(g.length / 300));
      g = g.filter((_, i) => i % step === 0 || i === g.length - 1).map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]);
      rtCache[q.k] = { legs: rt.legs.map((l) => [Math.round(l.duration), Math.round(l.distance)]), geom: g, time: Date.now() };
      const keys = Object.keys(rtCache).sort((a, b) => rtCache[b].time - rtCache[a].time);
      keys.slice(40).forEach((k) => delete rtCache[k]);
      writeLS('suntravel.rt', rtCache);
      onServiceUpdate();
    } catch (e) {
      rtFailed.set(q.k, Date.now());
    }
    await sleep(1100); // be polite to the free server
  }
  rtRunning = false;
}

/* ---------- files: IndexedDB (local) + Netlify Blobs (cloud) ---------- */
const fileDB = {
  _p: null,
  open() {
    if (!this._p) {
      this._p = new Promise((res, rej) => {
        const r = indexedDB.open('suntravel-files', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    return this._p;
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const tx = db.transaction('files', mode);
      const req = fn(tx.objectStore('files'));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
    });
  },
  put(id, blob) { return this.tx('readwrite', (s) => s.put(blob, id)); },
  get(id) { return this.tx('readonly', (s) => s.get(id)); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); },
};

const fileApiUrl = (t, f) => `/api/file?trip=${encodeURIComponent(t.cloud.id)}&id=${encodeURIComponent(f.id)}`;

/** Shrinks photos to max 1600px JPEG so they upload fast and fit the 5 MB limit. */
async function prepareFile(file) {
  if (/^image\/(jpeg|png|webp)$/.test(file.type) && window.createImageBitmap) {
    try {
      const bmp = await createImageBitmap(file);
      const sc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * sc);
      c.height = Math.round(bmp.height * sc);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
      if (blob && blob.size < file.size) return { blob, type: 'image/jpeg', name: file.name.replace(/\.\w+$/, '') + '.jpg' };
    } catch (e) { /* use original */ }
  }
  return { blob: file, type: file.type || 'application/octet-stream', name: file.name };
}

const objUrls = new Map();
async function getFileBlob(t, f) {
  let blob = await fileDB.get(f.id).catch(() => null);
  if (blob) return blob;
  if (t.cloud && f.up) {
    const r = await fetch(fileApiUrl(t, f));
    if (r.ok) {
      blob = await r.blob();
      fileDB.put(f.id, blob).catch(() => {});
      return blob;
    }
  }
  return null;
}
async function fileObjectUrl(t, f) {
  if (objUrls.has(f.id)) return objUrls.get(f.id);
  const b = await getFileBlob(t, f);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  objUrls.set(f.id, u);
  return u;
}

const uploading = new Set();
async function uploadPending(t) {
  if (!t || !t.cloud) return;
  let any = false;
  for (const f of t.files) {
    if (f.up || uploading.has(f.id)) continue;
    const blob = await fileDB.get(f.id).catch(() => null);
    if (!blob) continue;
    uploading.add(f.id);
    try {
      const r = await fetch(fileApiUrl(t, f), { method: 'PUT', headers: { 'Content-Type': f.type || 'application/octet-stream' }, body: blob });
      if (r.ok) {
        const live = findTripById(t.id);
        const lf = live && live.files.find((x) => x.id === f.id);
        if (lf) { lf.up = true; any = true; }
      }
    } catch (e) { /* retry next sync */ }
    uploading.delete(f.id);
  }
  if (any) { save(); onServiceUpdate(); }
}
