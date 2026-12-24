'use strict';
/* =========================================================
   core.js – constants, helpers, state, change tracking, merge, money math
   ========================================================= */

const STORE_KEY = 'suntravel.v1';
const DAY_COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#00acc1', '#d81b60', '#6d4c41', '#3949ab', '#7cb342'];
const CATS = {
  attraction: { label: 'ที่เที่ยว', icon: '📸' },
  food:       { label: 'อาหาร/คาเฟ่', icon: '🍜' },
  hotel:      { label: 'ที่พัก', icon: '🏨' },
  transport:  { label: 'การเดินทาง', icon: '🚗' },
  activity:   { label: 'ตั๋ว/กิจกรรม', icon: '🎟️' },
  shopping:   { label: 'ช้อปปิ้ง', icon: '🛍️' },
  other:      { label: 'อื่นๆ', icon: '📌' },
};
const CHECK_PRESET = [
  'บัตรประชาชน / พาสปอร์ต', 'เงินสด + บัตร ATM/เครดิต', 'มือถือ + สายชาร์จ', 'พาวเวอร์แบงก์',
  'ยาประจำตัว / ยาสามัญ', 'เสื้อผ้าตามจำนวนวัน', 'ของใช้ส่วนตัว', 'ครีมกันแดด / แว่นกันแดด',
  'ร่ม / เสื้อกันฝน', 'ยืนยันการจองที่พัก', 'ตั๋วเดินทาง / บอร์ดดิ้งพาส', 'ประกันการเดินทาง',
];
const CURRENCIES = {
  THB: { s: '฿', n: 'บาทไทย' }, JPY: { s: '¥', n: 'เยนญี่ปุ่น' }, KRW: { s: '₩', n: 'วอนเกาหลี' },
  CNY: { s: 'CN¥', n: 'หยวนจีน' }, TWD: { s: 'NT$', n: 'ดอลลาร์ไต้หวัน' }, HKD: { s: 'HK$', n: 'ดอลลาร์ฮ่องกง' },
  SGD: { s: 'S$', n: 'ดอลลาร์สิงคโปร์' }, MYR: { s: 'RM', n: 'ริงกิตมาเลเซีย' }, VND: { s: '₫', n: 'ดองเวียดนาม' },
  LAK: { s: '₭', n: 'กีบลาว' }, KHR: { s: '៛', n: 'เรียลกัมพูชา' }, MMK: { s: 'K', n: 'จ๊าดเมียนมา' },
  IDR: { s: 'Rp', n: 'รูเปียห์อินโดนีเซีย' }, PHP: { s: '₱', n: 'เปโซฟิลิปปินส์' }, INR: { s: '₹', n: 'รูปีอินเดีย' },
  USD: { s: '$', n: 'ดอลลาร์สหรัฐ' }, EUR: { s: '€', n: 'ยูโร' }, GBP: { s: '£', n: 'ปอนด์อังกฤษ' },
  AUD: { s: 'A$', n: 'ดอลลาร์ออสเตรเลีย' }, CHF: { s: 'CHF ', n: 'ฟรังก์สวิส' },
};
const LEGACY_CUR = { '฿': 'THB', '¥': 'JPY', '₩': 'KRW', '$': 'USD', '€': 'EUR', '£': 'GBP', 'S$': 'SGD', 'RM': 'MYR', '₫': 'VND' };
const MODES = {
  car:  { icon: '🚗', label: 'รถยนต์', g: 'driving', osrm: 'routed-car' },
  foot: { icon: '🚶', label: 'เดิน', g: 'walking', osrm: 'routed-foot' },
  bike: { icon: '🚲', label: 'จักรยาน', g: 'bicycling', osrm: 'routed-bike' },
};
const DEFAULT_CENTER = [13.75, 100.5];
const MAX_FILE = 5 * 1024 * 1024;

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const dayColor = (i) => DAY_COLORS[i % DAY_COLORS.length];
const hasLL = (p) => p && typeof p.lat === 'number' && typeof p.lng === 'number' && !isNaN(p.lat) && !isNaN(p.lng);
const nf = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
const isDesktop = () => matchMedia('(min-width: 900px)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const catOptions = () => Object.entries(CATS).map(([k, c]) => `<option value="${k}">${c.icon} ${c.label}</option>`).join('');
const curOptions = (sel) => Object.entries(CURRENCIES).map(([k, c]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${k} – ${c.n}</option>`).join('');
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtSize = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

function readLS(key, def) { try { return JSON.parse(localStorage.getItem(key)) || def; } catch (e) { return def; } }
function writeLS(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* quota */ } }

function distKm(a, b) {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (km) => (km < 1 ? `${Math.round(km * 1000)} ม.` : `${km.toFixed(km < 10 ? 1 : 0)} กม.`);
function fmtDur(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m} นาที`;
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${h} ชม. ${mm} นาที` : `${h} ชม.`;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  const host = $('dialog[open]') || document.body;
  if (el.parentNode !== host) host.appendChild(el);
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}

/* ---------- trip model ---------- */
const LISTS = ['expenses', 'checklist', 'members', 'files', 'hotels'];
const META = ['name', 'startDate', 'budget', 'people', 'currency', 'localCurrency', 'rateManual', 'travelMode'];

function newTrip(name = 'ทริปใหม่', days = 3) {
  return {
    id: uid(), name, startDate: '', budget: 0, people: 1,
    currency: 'THB', localCurrency: '', rateManual: 0, travelMode: 'car', metaU: 0,
    days: Array.from({ length: days }, () => ({ id: uid(), title: '', places: [] })),
    expenses: [], checklist: [], members: [], files: [], hotels: [], tomb: {}, cloud: null,
  };
}

/* ---------- hotels ----------
   hotel = { id, name, lat, lng, dayId (check-in day), nights, cost, cur, note }
   Night n = the night after day n. */
const hotelStartIdx = (t, h) => t.days.findIndex((d) => d.id === h.dayId);
const hotelNights = (h) => Math.max(1, parseInt(h.nights, 10) || 1);
function hotelForNight(t, n) {
  return t.hotels.find((h) => {
    const s = hotelStartIdx(t, h);
    return s > -1 && n >= s && n < s + hotelNights(h);
  }) || null;
}
const nightsCount = (t) => Math.max(0, t.days.length - 1);
const findHotel = (id, t = trip()) => t.hotels.find((h) => h.id === id);

/** Ordered stops of a day: hotel you woke up at → pinned places → hotel you sleep at. */
function dayStops(t, i) {
  const stops = [];
  const sh = i > 0 ? hotelForNight(t, i - 1) : null;
  if (sh && hasLL(sh)) stops.push({ id: 'hs:' + sh.id, lat: sh.lat, lng: sh.lng, hotel: sh, kind: 'start' });
  t.days[i].places.filter(hasLL).forEach((p) => stops.push({ id: p.id, lat: p.lat, lng: p.lng, place: p, kind: 'place' }));
  const eh = hotelForNight(t, i);
  if (eh && hasLL(eh)) stops.push({ id: 'he:' + eh.id, lat: eh.lat, lng: eh.lng, hotel: eh, kind: 'end' });
  return stops;
}

/** Move hotels whose check-in day was removed to another day. */
function rehomeHotels(t, removedIds, targetDayId) {
  t.hotels.forEach((h) => { if (removedIds.has(h.dayId)) h.dayId = targetDayId; });
}

function normalizeTrip(t) {
  const n = Object.assign(newTrip(t.name || 'ทริป', 0), t);
  if (LEGACY_CUR[n.currency]) n.currency = LEGACY_CUR[n.currency];
  if (!CURRENCIES[n.currency]) n.currency = 'THB';
  if (n.localCurrency && !CURRENCIES[n.localCurrency]) n.localCurrency = '';
  if (n.localCurrency === n.currency) n.localCurrency = '';
  if (!MODES[n.travelMode]) n.travelMode = 'car';
  n.days = Array.isArray(n.days) && n.days.length ? n.days : [{ id: uid(), title: '', places: [] }];
  n.days.forEach((d) => {
    d.id = d.id || uid();
    d.places = Array.isArray(d.places) ? d.places : [];
    d.places.forEach((p) => { p.id = p.id || uid(); });
  });
  LISTS.forEach((k) => {
    if (!Array.isArray(n[k])) n[k] = [];
    n[k].forEach((x) => { x.id = x.id || uid(); });
  });
  n.tomb = n.tomb && typeof n.tomb === 'object' ? n.tomb : {};
  return n;
}

function seed() {
  const t = newTrip('ตัวอย่าง: เชียงใหม่ 3 วัน 2 คืน', 3);
  t.budget = 12000; t.people = 2;
  const me = { id: uid(), name: 'ฉัน' }, friend = { id: uid(), name: 'เพื่อน' };
  t.members = [me, friend];
  const P = (name, lat, lng, category, time, cost, note = '') => ({ id: uid(), name, lat, lng, category, time, cost, note, done: false });
  t.days[0].title = 'เข้าเมือง + ดอยสุเทพ';
  t.days[0].places = [
    P('สนามบินเชียงใหม่', 18.7668, 98.9626, 'transport', '09:30', 0, 'รับรถเช่าที่สนามบิน'),
    P('วัดพระธาตุดอยสุเทพ', 18.8048, 98.9216, 'attraction', '11:00', 60, 'ขึ้นลิฟต์ได้'),
    P('นิมมานเหมินท์ (One Nimman)', 18.8001, 98.9675, 'food', '15:00', 400),
    P('ถนนคนเดินท่าแพ', 18.7877, 98.9932, 'shopping', '18:00', 500, 'มีเฉพาะวันอาทิตย์'),
  ];
  t.days[1].title = 'เมืองเก่า';
  t.days[1].places = [
    P('วัดเจดีย์หลวง', 18.7870, 98.9866, 'attraction', '09:00', 40),
    P('วัดพระสิงห์', 18.7887, 98.9817, 'attraction', '10:30', 0),
    P('ตลาดวโรรส (กาดหลวง)', 18.7905, 99.0006, 'food', '13:00', 300),
    P('ไนท์บาซาร์', 18.7851, 99.0004, 'shopping', '19:00', 500),
  ];
  t.days[2].title = 'ดอยอินทนนท์';
  t.days[2].places = [
    P('พระมหาธาตุนภเมทนีดล-นภพลภูมิสิริ', 18.5466, 98.4794, 'attraction', '09:30', 100),
    P('ยอดดอยอินทนนท์', 18.5884, 98.4867, 'attraction', '11:00', 0),
    P('น้ำตกวชิรธาร', 18.5427, 98.5944, 'attraction', '13:30', 0),
    P('สนามบินเชียงใหม่', 18.7668, 98.9626, 'transport', '18:00', 0, 'คืนรถ'),
  ];
  const hotel = { id: uid(), name: 'โรงแรมย่านประตูท่าแพ (ตัวอย่าง)', lat: 18.7883, lng: 98.9921, dayId: t.days[0].id, nights: 2, cost: 2400, cur: 'THB', note: 'เช็กอิน 14:00 / เช็กเอาต์ 12:00' };
  t.hotels = [hotel];
  t.expenses = [
    { id: uid(), title: 'ที่พัก: ' + hotel.name, amount: 2400, cur: 'THB', category: 'hotel', dayId: t.days[0].id, hotelId: hotel.id, paidBy: me.id, split: [], createdAt: Date.now() },
    { id: uid(), title: 'เช่ารถ 3 วัน', amount: 2700, cur: 'THB', category: 'transport', dayId: '', paidBy: friend.id, split: [], createdAt: Date.now() + 1 },
  ];
  t.checklist = CHECK_PRESET.slice(0, 6).map((text) => ({ id: uid(), text, done: false }));
  return { trips: [t], currentId: t.id };
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && Array.isArray(s.trips) && s.trips.length) { s.trips = s.trips.map(normalizeTrip); return s; }
  } catch (e) { /* ignore */ }
  return seed();
}

let state = load();
const ui = { view: 'plan', mapFilter: 'all', needFit: false, lastPayer: '' };

function trip() { return state.trips.find((t) => t.id === state.currentId) || state.trips[0]; }
const findTripById = (id) => state.trips.find((t) => t.id === id);

function findPlace(id, t = trip()) {
  for (let di = 0; di < t.days.length; di++) {
    const d = t.days[di];
    const pi = d.places.findIndex((p) => p.id === id);
    if (pi > -1) return { p: d.places[pi], d, di, pi };
  }
  return null;
}
const findDay = (id, t = trip()) => t.days.find((d) => d.id === id);
const memberName = (id, t = trip()) => { const m = t.members.find((x) => x.id === id); return m ? m.name : '?'; };

function dayIso(t, i) {
  if (!t.startDate) return null;
  const d = new Date(t.startDate + 'T00:00:00');
  d.setDate(d.getDate() + i);
  return ymd(d);
}
function dayDate(t, i, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  const iso = dayIso(t, i);
  return iso ? new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', opts) : '';
}
function dateRange(t) {
  if (!t.startDate) return 'ยังไม่กำหนดวันเดินทาง';
  const o = { day: 'numeric', month: 'short', year: '2-digit' };
  return t.days.length > 1 ? `${dayDate(t, 0, o)} – ${dayDate(t, t.days.length - 1, o)}` : dayDate(t, 0, o);
}

/* =========================================================
   Change tracking (for sync). Every entity gets
   u  = last time its content changed
   ou = last time its position (day / order) changed
   Deleted ids go to trip.tomb {id: time}.
   ========================================================= */
const snaps = new Map();

function entIndex(t) {
  const m = new Map();
  t.days.forEach((d, di) => {
    m.set(d.id, { o: d, c: JSON.stringify([d.title || '']), p: String(di) });
    d.places.forEach((p, pi) => {
      const { u, ou, ...rest } = p;
      m.set(p.id, { o: p, c: JSON.stringify(rest), p: d.id + ':' + pi });
    });
  });
  LISTS.forEach((k) => t[k].forEach((x) => {
    const { u, ...rest } = x;
    m.set(x.id, { o: x, c: JSON.stringify(rest), p: '' });
  }));
  return m;
}
const metaSig = (t) => JSON.stringify(META.map((f) => t[f] ?? null));

function snapshot(t) {
  const ents = new Map();
  entIndex(t).forEach((e, id) => ents.set(id, { c: e.c, p: e.p }));
  snaps.set(t.id, { meta: metaSig(t), ents });
}

/** Marks what changed since the last snapshot. Returns true if anything changed. */
function stamp(t) {
  const prev = snaps.get(t.id);
  if (!prev) { snapshot(t); return false; }
  const now = Date.now();
  const cur = entIndex(t);
  const meta = metaSig(t);
  let changed = false;
  if (prev.meta !== meta) { t.metaU = now; changed = true; }
  cur.forEach((e, id) => {
    const pe = prev.ents.get(id);
    if (!pe) { e.o.u = now; if (e.p) e.o.ou = now; changed = true; return; }
    if (pe.c !== e.c) { e.o.u = now; changed = true; }
    if (pe.p !== e.p) { e.o.ou = now; changed = true; }
  });
  prev.ents.forEach((_, id) => { if (!cur.has(id)) { t.tomb[id] = now; changed = true; } });
  snapshot(t);
  return changed;
}

function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('บันทึกไม่สำเร็จ: พื้นที่เก็บข้อมูลเต็ม'); }
}

function save() {
  state.trips.forEach((t) => {
    if (stamp(t) && t.cloud) {
      t.cloud.dirty = true;
      t.cloud.rev = (t.cloud.rev || 0) + 1;
      if (typeof scheduleSync === 'function') scheduleSync(t.id);
    }
  });
  persist();
}

/* ---------- merge two versions of the same trip ---------- */
const clone = (x) => JSON.parse(JSON.stringify(x));
const docOf = (t) => { const { id, cloud, ...doc } = t; return clone(doc); };

function docSig(t) {
  const ents = [...entIndex(t)].map(([id, e]) => [id, e.c, e.p, e.o.u || 0, e.o.ou || 0]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return JSON.stringify([metaSig(t), t.metaU || 0, ents, Object.entries(t.tomb || {}).sort()]);
}

function mergeTrips(a, b) {
  const tomb = { ...(a.tomb || {}) };
  Object.entries(b.tomb || {}).forEach(([k, v]) => { if (!(tomb[k] >= v)) tomb[k] = v; });
  // Only a content edit made after the delete brings an item back; position shifts caused
  // by neighbours being moved must not resurrect it.
  const alive = (id, u) => !(tomb[id] && tomb[id] >= (u || 0));
  const out = { ...a, tomb };

  if ((b.metaU || 0) > (a.metaU || 0)) { META.forEach((f) => { out[f] = b[f]; }); out.metaU = b.metaU; }

  LISTS.forEach((k) => {
    const m = new Map();
    [...(a[k] || []), ...(b[k] || [])].forEach((x) => {
      const c = m.get(x.id);
      if (!c || (x.u || 0) > (c.u || 0)) m.set(x.id, x);
    });
    out[k] = [...m.values()].filter((x) => alive(x.id, x.u));
  });

  const dm = new Map();
  [a.days || [], b.days || []].forEach((list) => list.forEach((d, i) => {
    let c = dm.get(d.id);
    if (!c) { c = { d, ou: -1, pos: i }; dm.set(d.id, c); }
    if ((d.u || 0) > (c.d.u || 0)) c.d = d;
    if ((d.ou || 0) > c.ou) { c.ou = d.ou || 0; c.pos = i; }
  }));
  const days = [...dm.values()]
    .filter((c) => alive(c.d.id, c.d.u))
    .sort((x, y) => x.pos - y.pos || y.ou - x.ou)
    .map((c) => ({ id: c.d.id, title: c.d.title || '', u: c.d.u || 0, ou: c.ou, places: [] }));

  const pm = new Map();
  [a.days || [], b.days || []].forEach((list) => list.forEach((d) => d.places.forEach((p, i) => {
    let c = pm.get(p.id);
    if (!c) { c = { p, ou: -1, day: d.id, pos: i }; pm.set(p.id, c); }
    if ((p.u || 0) > (c.p.u || 0)) c.p = p;
    if ((p.ou || 0) > c.ou) { c.ou = p.ou || 0; c.day = d.id; c.pos = i; }
  })));
  if (!days.length) days.push({ id: uid(), title: '', places: [] });
  const byId = new Map(days.map((d) => [d.id, d]));
  [...pm.values()]
    .filter((c) => alive(c.p.id, c.p.u))
    .sort((x, y) => x.pos - y.pos || y.ou - x.ou)
    .forEach((c) => { (byId.get(c.day) || days[days.length - 1]).places.push({ ...c.p, ou: c.ou }); });
  out.days = days;
  return clone(out);
}

/* =========================================================
   Money
   ========================================================= */
const curSym = (c) => (CURRENCIES[c] || { s: (c || '') + ' ' }).s;
const fmtCur = (n, cur) => `${(+n || 0) < 0 ? '-' : ''}${curSym(cur)}${nf.format(Math.abs(Math.round((+n || 0) * 100) / 100))}`;
const money = (n, t = trip()) => fmtCur(n, t.currency);

/** How many home-currency units 1 unit of `cur` is worth (null = unknown yet). */
function rateToHome(cur, t = trip()) {
  if (!cur || cur === t.currency) return 1;
  if (cur === t.localCurrency && +t.rateManual > 0) return +t.rateManual;
  const fx = typeof fxCache !== 'undefined' && fxCache[cur];
  return fx && fx.rates && fx.rates[t.currency] ? fx.rates[t.currency] : null;
}
function toHome(a, cur, t = trip()) { const r = rateToHome(cur, t); return r == null ? 0 : (+a || 0) * r; }
function moneyAny(a, cur, t = trip()) {
  if (!cur || cur === t.currency) return money(a, t);
  const r = rateToHome(cur, t);
  return `${fmtCur(a, cur)}${r != null ? ` <span class="conv">≈${money(a * r, t)}</span>` : ''}`;
}

function calc(t = trip()) {
  const exp = t.expenses.filter((e) => e.kind !== 'settle');
  const paid = new Map(exp.filter((e) => e.placeId).map((e) => [e.placeId, e]));
  let missing = false;
  const conv = (a, cur) => {
    const r = rateToHome(cur, t);
    if (r == null) { if (+a) missing = true; return 0; }
    return (+a || 0) * r;
  };
  let spent = 0, pending = 0;
  const catPend = {}, dayPend = {}, catSpent = {}, daySpent = {};
  t.days.forEach((d) => d.places.forEach((p) => {
    if (!+p.cost || paid.has(p.id)) return;
    const c = conv(p.cost, p.cur);
    pending += c;
    const k = p.category || 'other';
    catPend[k] = (catPend[k] || 0) + c;
    dayPend[d.id] = (dayPend[d.id] || 0) + c;
  }));
  const paidH = new Map(exp.filter((e) => e.hotelId).map((e) => [e.hotelId, e]));
  t.hotels.forEach((h) => {
    if (!+h.cost || paidH.has(h.id)) return;
    const c = conv(h.cost, h.cur);
    pending += c;
    catPend.hotel = (catPend.hotel || 0) + c;
    const dk = h.dayId && findDay(h.dayId, t) ? h.dayId : '_';
    dayPend[dk] = (dayPend[dk] || 0) + c;
  });
  exp.forEach((e) => {
    const a = conv(e.amount, e.cur);
    spent += a;
    const k = e.category || 'other';
    catSpent[k] = (catSpent[k] || 0) + a;
    const dk = e.dayId && findDay(e.dayId, t) ? e.dayId : '_';
    daySpent[dk] = (daySpent[dk] || 0) + a;
  });
  return { paid, paidH, spent, pending, projected: spent + pending, catPend, dayPend, catSpent, daySpent, missing };
}

/** Splitwise-style balances + minimal transfers (in home currency). */
function computeSplit(t = trip()) {
  const ids = t.members.map((m) => m.id);
  const st = {};
  ids.forEach((id) => { st[id] = { paid: 0, share: 0, net: 0 }; });
  let unassigned = 0;
  t.expenses.forEach((e) => {
    const a = toHome(e.amount, e.cur, t);
    if (e.kind === 'settle') {
      if (st[e.paidBy] && st[e.to]) { st[e.paidBy].net += a; st[e.to].net -= a; }
      return;
    }
    if (!st[e.paidBy]) { unassigned++; return; }
    const sp = (e.split && e.split.length ? e.split : ids).filter((id) => st[id]);
    if (!sp.length) return;
    st[e.paidBy].paid += a;
    sp.forEach((id) => { st[id].share += a / sp.length; });
  });
  ids.forEach((id) => { st[id].net += st[id].paid - st[id].share; });
  const cr = ids.filter((id) => st[id].net > 0.005).map((id) => ({ id, v: st[id].net })).sort((x, y) => y.v - x.v);
  const db = ids.filter((id) => st[id].net < -0.005).map((id) => ({ id, v: -st[id].net })).sort((x, y) => y.v - x.v);
  const tr = [];
  let i = 0, j = 0;
  while (i < db.length && j < cr.length) {
    const v = Math.min(db[i].v, cr[j].v);
    if (v > 0.005) tr.push({ from: db[i].id, to: cr[j].id, amount: Math.round(v * 100) / 100 });
    db[i].v -= v; cr[j].v -= v;
    if (db[i].v < 0.005) i++;
    if (cr[j].v < 0.005) j++;
  }
  return { st, tr, unassigned };
}
