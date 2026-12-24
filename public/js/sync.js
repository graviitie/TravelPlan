'use strict';
/* =========================================================
   sync.js – online sync through Netlify Functions + Netlify Blobs
   • A shared trip has trip.cloud = { id, etag, dirty, rev }
   • Pull: GET /api/trip?id=..&etag=..  (cheap when nothing changed)
   • Push: PUT /api/trip with the etag we last saw; if someone else
     saved first (409), merge their version with ours and retry.
   ========================================================= */

const SYNC = { timers: new Map(), running: new Set(), again: new Set(), pollTimer: null, lastActivity: Date.now() };
ui.sync = { state: 'ok', msg: '' };

async function api(path, opts) {
  const r = await fetch('/api/' + path, opts);
  let body = null;
  try { body = await r.json(); } catch (e) { /* empty */ }
  return { status: r.status, ok: r.ok, body };
}
const putTrip = (cid, payload) => api(`trip?id=${encodeURIComponent(cid)}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
});

function setSyncStatus(s, msg = '') {
  ui.sync = { state: s, msg };
  if (typeof updateSyncBtn === 'function') updateSyncBtn();
}

function scheduleSync(id, delay = 800) {
  SYNC.lastActivity = Date.now();
  clearTimeout(SYNC.timers.get(id));
  SYNC.timers.set(id, setTimeout(() => syncTrip(id), delay));
}

/** Merge a remote version into the local trip and store the result. */
function applyRemote(id, remoteDoc, etag) {
  const local = findTripById(id);
  if (!local || !local.cloud) throw new Error('trip removed');
  const remote = normalizeTrip(remoteDoc);
  const merged = mergeTrips(local, remote);
  merged.id = local.id;
  const differs = docSig(merged) !== docSig(remote);
  const changedHere = docSig(merged) !== docSig(local);
  merged.cloud = { ...local.cloud, etag, dirty: !!local.cloud.dirty || differs };
  state.trips = state.trips.map((t) => (t.id === id ? merged : t));
  snapshot(merged);
  persist();
  if (changedHere) {
    SYNC.lastActivity = Date.now();
    if (typeof scheduleRender === 'function') scheduleRender();
  }
  return merged;
}

async function syncTrip(id) {
  if (SYNC.running.has(id)) { SYNC.again.add(id); return; }
  let t = findTripById(id);
  if (!t || !t.cloud) return;
  if (!navigator.onLine) { setSyncStatus('offline'); return; }
  SYNC.running.add(id);
  if (id === trip().id) setSyncStatus('syncing');
  try {
    const q = `trip?id=${encodeURIComponent(t.cloud.id)}${t.cloud.etag ? `&etag=${encodeURIComponent(t.cloud.etag)}` : ''}`;
    const g = await api(q);
    if (g.status === 404) { setSyncStatus('error', 'ไม่พบทริปนี้บนออนไลน์แล้ว'); return; }
    if (!g.ok || !g.body) throw new Error('get');
    if (!g.body.same) t = applyRemote(id, g.body.doc, g.body.etag);

    for (let i = 0; i < 5 && t.cloud.dirty; i++) {
      const rev = t.cloud.rev || 0;
      const p = await putTrip(t.cloud.id, { doc: docOf(t), etag: t.cloud.etag });
      t = findTripById(id);
      if (!t || !t.cloud) return;
      if (p.status === 409 && p.body && p.body.doc) { t = applyRemote(id, p.body.doc, p.body.etag); continue; }
      if (!p.ok || !p.body) throw new Error('put');
      t.cloud.etag = p.body.etag;
      if ((t.cloud.rev || 0) === rev) t.cloud.dirty = false;
    }
    persist();
    await uploadPending(findTripById(id));
    if (id === trip().id) setSyncStatus('ok');
  } catch (e) {
    if (id === trip().id) setSyncStatus(navigator.onLine ? 'error' : 'offline', navigator.onLine ? 'ซิงก์ไม่สำเร็จ จะลองใหม่อัตโนมัติ' : '');
  } finally {
    SYNC.running.delete(id);
    if (SYNC.again.delete(id)) scheduleSync(id, 300);
  }
}

/** Poll faster while people are actively editing, slower when idle. */
function startPolling() {
  clearTimeout(SYNC.pollTimer);
  const idle = Date.now() - SYNC.lastActivity;
  const delay = idle < 2 * 60e3 ? 5000 : idle < 10 * 60e3 ? 12000 : 30000;
  SYNC.pollTimer = setTimeout(async () => {
    const t = trip();
    if (t.cloud && document.visibilityState === 'visible') await syncTrip(t.id);
    startPolling();
  }, delay);
}

/* ---------- share / join ---------- */
async function enableSharing() {
  const t = trip();
  if (t.cloud) return;
  if (location.protocol === 'file:') { toast('ต้องเปิดผ่านเว็บที่ deploy บน Netlify ก่อน จึงจะซิงก์ได้'); return; }
  const cid = crypto.randomUUID ? crypto.randomUUID() : (uid() + uid() + uid());
  setSyncStatus('syncing');
  try {
    const p = await putTrip(cid, { doc: docOf(t), create: true });
    if (!p.ok || !p.body) throw new Error('create');
    t.cloud = { id: cid, etag: p.body.etag, dirty: false, rev: 0 };
    persist();
    setSyncStatus('ok');
    uploadPending(t);
    startPolling();
    toast('เปิดซิงก์ออนไลน์แล้ว ☁️ ส่งลิงก์ให้เพื่อนได้เลย');
  } catch (e) {
    setSyncStatus('error');
    toast('เปิดซิงก์ไม่สำเร็จ — ฟังก์ชันออนไลน์ใช้ได้เมื่อ deploy ผ่าน Git หรือ Netlify CLI');
  }
}

async function joinTrip(cid) {
  if (!/^[A-Za-z0-9-]{16,64}$/.test(cid)) return toast('ลิงก์ทริปไม่ถูกต้อง');
  const ex = state.trips.find((t) => t.cloud && t.cloud.id === cid);
  if (ex) {
    state.currentId = ex.id; persist();
    ui.mapFilter = 'all';
    renderAll(true);
    syncTrip(ex.id);
    return;
  }
  toast('กำลังเปิดทริปที่แชร์มา…');
  try {
    const g = await api(`trip?id=${encodeURIComponent(cid)}`);
    if (!g.ok || !g.body || !g.body.doc) throw new Error('join');
    const t = normalizeTrip(g.body.doc);
    t.id = uid();
    t.cloud = { id: cid, etag: g.body.etag, dirty: false, rev: 0 };
    state.trips.push(t);
    state.currentId = t.id;
    snapshot(t);
    persist();
    ui.mapFilter = 'all';
    renderAll(true);
    setSyncStatus('ok');
    toast(`เข้าร่วมทริป “${t.name}” แล้ว — แก้ไขพร้อมกันได้เลย`);
  } catch (e) {
    toast('เปิดลิงก์ทริปไม่สำเร็จ (ทริปอาจถูกลบ หรือไม่มีอินเทอร์เน็ต)');
  }
}

const shareLink = (t = trip()) => (t.cloud ? `${location.origin}/#join=${t.cloud.id}` : '');

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && trip().cloud) { SYNC.lastActivity = Date.now(); syncTrip(trip().id); startPolling(); }
});
window.addEventListener('online', () => { if (trip().cloud) syncTrip(trip().id); });
window.addEventListener('offline', () => { if (trip().cloud) setSyncStatus('offline'); });
