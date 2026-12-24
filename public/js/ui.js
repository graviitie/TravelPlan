'use strict';
/* =========================================================
   ui.js – rendering, dialogs, actions, boot
   ========================================================= */

/* ---------- render scheduling ---------- */
let renderTimer = null, pendingRender = false;
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    const a = document.activeElement;
    if (a && a.matches && a.matches('#panel input, #panel textarea, #panel select')) { pendingRender = true; return; }
    renderAll();
  }, 80);
}
document.addEventListener('focusout', () => {
  if (pendingRender) { pendingRender = false; setTimeout(scheduleRender, 0); }
});

function renderAll(fit = false) {
  renderTripSelect();
  updateSyncBtn();
  renderPlan();
  renderHotels();
  renderBudget();
  renderPrep();
  renderMap(fit);
  refreshOpenDialogs();
  const t = trip();
  ensureFx(t);
  ensureWeather(t);
  ensureRoutes(t);
}

function renderTripSelect() {
  $('#tripSelect').innerHTML = state.trips
    .map((t) => `<option value="${t.id}" ${t.id === trip().id ? 'selected' : ''}>${t.cloud ? '☁️ ' : ''}${esc(t.name)}</option>`).join('');
}

function updateSyncBtn() {
  const t = trip();
  const b = $('#syncBtn');
  if (!t.cloud) { b.className = 'sync-btn'; b.innerHTML = '👥 <span>แชร์</span>'; b.title = 'แชร์ทริป / ซิงก์ออนไลน์'; return; }
  const labels = { ok: ['☁️', 'ซิงก์แล้ว'], syncing: ['🔄', 'กำลังซิงก์'], offline: ['📴', 'ออฟไลน์'], error: ['⚠️', ui.sync.msg || 'ซิงก์ไม่สำเร็จ'] };
  const s = ui.sync.state;
  const [ic, txt] = labels[s] || labels.ok;
  b.className = `sync-btn on ${s}`;
  b.innerHTML = `${ic} <span>${t.cloud.dirty && s === 'ok' ? 'รอซิงก์' : txt}</span>`;
  b.title = txt;
}

const fmtRate = (r) => (r >= 100 ? nf.format(Math.round(r * 100) / 100) : String(+r.toPrecision(4)));
function tripCurOptions(t, sel) {
  const list = [t.currency];
  if (t.localCurrency) list.push(t.localCurrency);
  if (sel && !list.includes(sel)) list.push(sel);
  const s = sel || t.currency;
  return list.map((c) => `<option value="${c}" ${c === s ? 'selected' : ''}>${c} ${curSym(c).trim()}</option>`).join('');
}
const navMode = (t = trip()) => MODES[t.travelMode || 'car'].g;
function navUrl(p, t = trip()) {
  const dest = hasLL(p) ? `${p.lat},${p.lng}` : encodeURIComponent(p.name);
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=${navMode(t)}`;
}
/** Opens Google Maps from where you are now → places not yet visited → back to tonight's hotel. */
function navDay(d) {
  const t = trip();
  const i = t.days.indexOf(d);
  const pts = d.places.filter(hasLL);
  const night = hotelForNight(t, i);
  const back = night && hasLL(night) ? night : null;
  if (!pts.length && !back) return toast('วันนี้ยังไม่มีหมุดให้นำทาง');
  const notDone = pts.filter((p) => !p.done);
  const list = [...(notDone.length ? notDone : pts), ...(back ? [back] : [])];
  const dest = list[list.length - 1];
  let wps = list.slice(0, -1);
  if (wps.length > 9) { toast('Google Maps รับจุดแวะได้สูงสุด 9 จุด — ใช้ 9 จุดแรก'); wps = wps.slice(0, 9); }
  let url = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}&travelmode=${navMode()}`;
  if (wps.length) url += `&waypoints=${encodeURIComponent(wps.map((p) => `${p.lat},${p.lng}`).join('|'))}`;
  window.open(url, '_blank', 'noopener');
}

/* =========================================================
   PLAN
   ========================================================= */
/** Travel legs of day i keyed by stop id (place id, or 'he:<hotel>' for the trip back to the hotel). */
function dayLegs(t, i) {
  const stops = dayStops(t, i);
  const route = getRoute(t, i);
  const legs = {};
  let total = 0;
  stops.forEach((s, k) => {
    if (!k) return;
    const fromHotel = stops[k - 1].kind === 'start';
    if (route && route.legs[k - 1]) {
      const [sec, m] = route.legs[k - 1];
      legs[s.id] = { real: true, sec, km: m / 1000, fromHotel };
      total += sec;
    } else {
      legs[s.id] = { real: false, km: distKm(stops[k - 1], s), fromHotel };
    }
  });
  return { legs, total: route ? total : null };
}
function legText(leg, mode) {
  return leg.real ? `${mode.icon} ${fmtDur(leg.sec)} · ${fmtDist(leg.km)}` : `↔ ${fmtDist(leg.km)} <span class="muted">(เส้นตรง)</span>`;
}

function wxHtml(t, i) {
  const w = getWx(t, i);
  if (!w || !w.inRange) return '';
  if (!w.data) return '<span class="wx muted">⏳ อากาศ</span>';
  const [ic, txt] = wxInfo(w.data.c);
  return `<span class="wx" title="${txt}">${ic} ${Math.round(w.data.min)}–${Math.round(w.data.max)}°${w.data.pp != null ? ` · 💧${w.data.pp}%` : ''}</span>`;
}

function tripHints(t) {
  const out = [];
  if (!t.startDate) out.push('🌤️ ใส่วันเดินทางเพื่อดูพยากรณ์อากาศรายวัน');
  else if (dayIso(t, 0) > ymd(new Date(Date.now() + 15 * 864e5))) out.push('🌤️ พยากรณ์อากาศจะขึ้นเมื่อเหลือไม่เกิน 16 วันก่อนเดินทาง');
  const fx = fxInfo(t);
  if (fx) out.push(fx.rate != null ? `💱 1 ${t.localCurrency} ≈ ${curSym(t.currency)}${fmtRate(fx.rate)}${fx.manual ? ' (ตั้งเอง)' : ''}` : '💱 กำลังโหลดอัตราแลกเปลี่ยน…');
  return out.length ? `<div class="trip-hints">${out.map((x) => `<span>${x}</span>`).join('')}</div>` : '';
}

function renderPlan() {
  const t = trip();
  const c = calc(t);
  const mode = MODES[t.travelMode || 'car'];
  const nPlaces = t.days.reduce((a, d) => a + d.places.length, 0);
  let html = `
    <div class="card trip-card">
      <div class="trip-card-top">
        <div>
          <h1>${esc(t.name)}</h1>
          <div class="muted sm">${dateRange(t)} · ${t.days.length} วัน · ${nPlaces} สถานที่ · ${t.members.length || t.people || 1} คน · ${mode.icon} ${mode.label}</div>
        </div>
        <button class="btn ghost sm" data-action="edit-trip">แก้ไข</button>
      </div>
      ${budgetMini(t, c)}
      ${tripHints(t)}
    </div>`;

  t.days.forEach((d, i) => {
    const col = dayColor(i);
    const dayCost = d.places.reduce((a, p) => a + toHome(p.cost, p.cur, t), 0);
    const { legs, total } = dayLegs(t, i);
    const startH = i > 0 ? hotelForNight(t, i - 1) : null;
    const endH = hotelForNight(t, i);
    const endLeg = endH && legs['he:' + endH.id];
    const meta = [
      dayDate(t, i), wxHtml(t, i), d.places.length ? `${d.places.length} ที่` : '',
      dayCost ? `≈ ${money(dayCost, t)}` : '', total ? `${mode.icon} รวม ${fmtDur(total)}` : '',
    ].filter(Boolean).join(' · ');
    html += `
    <section class="day" style="--c:${col}">
      <header class="day-head">
        <div class="day-badge">วัน ${i + 1}</div>
        <div class="day-meta">
          <input class="day-title" data-day="${d.id}" value="${esc(d.title)}" placeholder="ตั้งชื่อวัน เช่น เที่ยวในเมือง" aria-label="ชื่อวัน">
          <div class="muted sm">${meta || '&nbsp;'}</div>
        </div>
        <div class="day-actions">
          <button class="icon-btn" title="ดูวันนี้บนแผนที่" data-action="map-day" data-day="${d.id}">🗺️</button>
          <button class="icon-btn" title="นำทางทั้งวัน (Google Maps)" data-action="nav-day" data-day="${d.id}">🧭</button>
          <button class="icon-btn" title="เรียงตามเวลา" data-action="sort-day" data-day="${d.id}">⏱️</button>
          <button class="icon-btn" title="ลบวันนี้" data-action="del-day" data-day="${d.id}">🗑️</button>
        </div>
      </header>
      ${startH ? hotelRow(t, startH, 'start') : ''}
      <ol class="place-list" data-day="${d.id}">${d.places.map((p, j) => placeCard(t, p, j, col, c.paid, legs[p.id], mode)).join('')}</ol>
      ${endH ? hotelRow(t, endH, 'end', endLeg && (endLeg.km > 0.05 ? endLeg : null), mode)
        : i < t.days.length - 1 ? `<button class="hotel-row missing" data-action="add-hotel" data-day="${d.id}">🏨 คืนนี้ยังไม่ได้ระบุที่พัก — <u>เพิ่มที่พัก</u></button>` : ''}
      <button class="add-place" data-action="add-place" data-day="${d.id}">+ เพิ่มที่เที่ยว</button>
    </section>`;
  });
  html += '<button class="btn block outline" data-action="add-day">+ เพิ่มวัน</button>';
  $('#view-plan').innerHTML = html;
  initSortable();
}

function budgetMini(t, c) {
  const b = +t.budget || 0;
  if (!b) {
    return `<div class="mini-budget"><button class="link" data-action="edit-trip">💰 ตั้งงบประมาณทริป</button>
      <span class="muted sm"> · ใช้ไปแล้ว ${money(c.spent, t)} · ประมาณการ ${money(c.projected, t)}</span></div>`;
  }
  const over = c.projected > b;
  const sp = Math.min(100, (c.spent / b) * 100);
  const pp = Math.max(0, Math.min(100 - sp, (c.pending / b) * 100));
  return `
    <div class="mini-budget" data-action="view" data-view="budget">
      <div class="mb-row">
        <span>ใช้ไป <b>${money(c.spent, t)}</b> จากงบ ${money(b, t)}</span>
        <span class="${b - c.spent < 0 ? 'neg' : 'pos'}">${b - c.spent < 0 ? 'เกินงบ' : 'เหลือ'} ${money(Math.abs(b - c.spent), t)}</span>
      </div>
      <div class="bar"><i class="s ${c.spent > b ? 'over' : ''}" style="width:${sp}%"></i><i class="p" style="width:${pp}%"></i></div>
      <div class="muted sm">คาดว่าใช้ทั้งทริป ${money(c.projected, t)} ${over ? `<span class="neg">(เกินงบ ${money(c.projected - b, t)})</span>` : '· อยู่ในงบ 👍'}</div>
    </div>`;
}

function hotelRow(t, h, kind, leg = null, mode = null) {
  return `
    <div class="hotel-row ${kind}">
      ${leg ? `<div class="leg">${legText(leg, mode)} <span class="muted">กลับที่พัก</span></div>` : ''}
      <div class="hr-main">
        <span class="hr-ic">🏨</span>
        <div class="hr-body" data-action="focus-hotel" data-id="${h.id}">
          <div class="hr-lbl">${kind === 'start' ? 'ออกจากที่พัก' : 'กลับที่พัก'}</div>
          <div class="hr-name">${esc(h.name)}${!hasLL(h) ? ' <span class="warn sm">(ยังไม่ปักหมุด)</span>' : ''}</div>
        </div>
        ${kind === 'end' ? `<a class="btn nav sm" href="${navUrl(h, t)}" target="_blank" rel="noopener">🧭 นำทาง</a>` : ''}
      </div>
    </div>`;
}

function placeCard(t, p, j, col, paid, leg, mode) {
  const cat = CATS[p.category] || CATS.other;
  const isPaid = paid.has(p.id);
  const nFiles = t.files.filter((f) => f.ownerType === 'place' && f.ownerId === p.id).length;
  const sub = [
    p.time ? `🕒 ${esc(p.time)}` : '',
    +p.cost ? (isPaid ? `<span class="paid">✓ จ่ายแล้ว ${moneyAny(paid.get(p.id).amount, paid.get(p.id).cur, t)}</span>` : `≈ ${moneyAny(p.cost, p.cur, t)}`) : '',
    nFiles ? `📎 ${nFiles}` : '',
    !hasLL(p) ? '<span class="warn">ยังไม่ปักหมุด</span>' : '',
  ].filter(Boolean).join(' · ');
  const legHtml = leg
    ? `<div class="leg">${legText(leg, mode)} <span class="muted">${leg.fromHotel ? 'จากที่พัก' : 'จากจุดก่อน'}</span></div>`
    : '';
  return `
    <li class="place ${p.done ? 'done' : ''}" data-id="${p.id}">
      <span class="drag" title="ลากเพื่อย้าย/เรียงลำดับ" aria-hidden="true">⋮⋮</span>
      <button class="num" style="background:${col}" data-action="focus" data-id="${p.id}" title="ดูบนแผนที่">${j + 1}</button>
      <div class="place-body" data-action="focus" data-id="${p.id}">
        ${legHtml}
        <div class="place-name">${cat.icon} ${esc(p.name)}</div>
        ${sub ? `<div class="place-sub">${sub}</div>` : ''}
        ${p.note ? `<div class="place-note">${esc(p.note)}</div>` : ''}
      </div>
      <div class="place-actions">
        <a class="btn nav sm" href="${navUrl(p, t)}" target="_blank" rel="noopener">🧭 นำทาง</a>
        <div class="row-mini">
          <button class="icon-btn sm" title="${p.done ? 'ยกเลิกไปแล้ว' : 'ไปแล้ว'}" data-action="toggle-done" data-id="${p.id}"><span class="tick ${p.done ? 'on' : ''}">✓</span></button>
          <button class="icon-btn sm" title="บันทึกจ่ายจริง" data-action="pay-place" data-id="${p.id}">💸</button>
          <button class="icon-btn sm" title="แก้ไข / แนบไฟล์" data-action="edit-place" data-id="${p.id}">✏️</button>
        </div>
      </div>
    </li>`;
}

let sortables = [];
function initSortable() {
  sortables.forEach((s) => s.destroy());
  sortables = [];
  if (!window.Sortable) return;
  $$('.place-list').forEach((list) => {
    sortables.push(new Sortable(list, {
      group: 'places', handle: '.drag', animation: 150, ghostClass: 'ghost',
      onEnd: () => setTimeout(syncOrderFromDOM, 0),
    }));
  });
}
function syncOrderFromDOM() {
  const t = trip();
  const all = {};
  t.days.forEach((d) => d.places.forEach((p) => { all[p.id] = p; }));
  $$('.place-list').forEach((list) => {
    const d = findDay(list.dataset.day, t);
    if (d) d.places = $$('.place', list).map((li) => all[li.dataset.id]).filter(Boolean);
  });
  save();
  renderAll();
}

/* =========================================================
   HOTELS
   ========================================================= */
function dayLabelAt(t, idx) {
  const date = dayDate(t, idx, { weekday: 'short', day: 'numeric', month: 'short' });
  const name = idx < t.days.length ? `วันที่ ${idx + 1}` : '';
  return [name, date].filter(Boolean).join(' · ') || `วันที่ ${idx + 1}`;
}

function renderHotels() {
  const t = trip();
  const c = calc(t);
  const n = nightsCount(t);
  const hotels = [...t.hotels].sort((a, b) => hotelStartIdx(t, a) - hotelStartIdx(t, b));
  const nights = Array.from({ length: n }, (_, k) => {
    const h = hotelForNight(t, k);
    const overlap = t.hotels.filter((x) => { const s = hotelStartIdx(t, x); return s > -1 && k >= s && k < s + hotelNights(x); }).length > 1;
    return `<li class="${h ? '' : 'none'}">
      <span class="nt">คืนที่ ${k + 1}${t.startDate ? ` <span class="muted">${dayDate(t, k, { day: 'numeric', month: 'short' })}</span>` : ''}</span>
      ${h ? `<span class="nh" data-action="focus-hotel" data-id="${h.id}">🏨 ${esc(h.name)}${overlap ? ' <span class="warn">⚠️ จองซ้อน</span>' : ''}</span>`
        : `<button class="link" data-action="add-hotel" data-day="${t.days[k].id}">+ ยังไม่มีที่พัก</button>`}
    </li>`;
  }).join('');
  const missing = Array.from({ length: n }, (_, k) => k).filter((k) => !hotelForNight(t, k)).length;

  $('#view-hotel').innerHTML = `
    <div class="card">
      <div class="card-head"><h2>🛏️ นอนที่ไหนแต่ละคืน</h2><span class="muted sm">${n - missing}/${n} คืน</span></div>
      ${n ? `<ul class="nights">${nights}</ul>` : '<div class="muted sm">ทริปวันเดียว ไม่ต้องค้างคืน</div>'}
      ${missing ? `<div class="muted sm" style="margin-top:6px">⚠️ ยังขาดที่พัก ${missing} คืน</div>` : ''}
    </div>
    <div class="card">
      <div class="card-head"><h2>🏨 ที่พักในทริปนี้</h2><button class="btn primary sm" data-action="add-hotel">+ เพิ่มที่พัก</button></div>
      ${hotels.length ? hotels.map((h) => hotelCard(t, h, c)).join('') : '<div class="muted sm">ยังไม่มีที่พัก — เพิ่มแล้วแผนแต่ละวันจะคำนวณเวลาเดินทางออกจาก/กลับที่พักให้อัตโนมัติ</div>'}
    </div>`;
}

function hotelCard(t, h, c) {
  const s = hotelStartIdx(t, h);
  const nn = hotelNights(h);
  const paidE = c.paidH.get(h.id);
  const nFiles = t.files.filter((f) => f.ownerType === 'hotel' && f.ownerId === h.id).length;
  const per = +h.cost && nn > 1 ? ` <span class="muted">(${moneyAny(h.cost / nn, h.cur, t)}/คืน)</span>` : '';
  return `
    <div class="hotel-card">
      <div class="hc-body" data-action="focus-hotel" data-id="${h.id}">
        <div class="hc-name">🏨 ${esc(h.name)}</div>
        <div class="hc-dates">
          <span><b>เช็กอิน</b> ${s > -1 ? dayLabelAt(t, s) : '—'}</span>
          <span><b>${nn} คืน</b></span>
          <span><b>เช็กเอาต์</b> ${s > -1 ? dayLabelAt(t, s + nn) : '—'}</span>
        </div>
        <div class="sm">${+h.cost ? (paidE ? `<span class="paid">✓ จ่ายแล้ว ${moneyAny(paidE.amount, paidE.cur, t)}</span>` : `≈ ${moneyAny(h.cost, h.cur, t)}${per}`) : '<span class="muted">ยังไม่ใส่ราคา</span>'}${nFiles ? ` · 📎 ${nFiles}` : ''}${!hasLL(h) ? ' · <span class="warn">ยังไม่ปักหมุด</span>' : ''}</div>
        ${h.note ? `<div class="place-note">${esc(h.note)}</div>` : ''}
      </div>
      <div class="hc-actions">
        <a class="btn nav sm" href="${navUrl(h, t)}" target="_blank" rel="noopener">🧭 นำทาง</a>
        <button class="icon-btn sm" title="บันทึกจ่ายจริง" data-action="pay-hotel" data-id="${h.id}">💸</button>
        <button class="icon-btn sm" title="แก้ไข / แนบใบจอง" data-action="edit-hotel" data-id="${h.id}">✏️</button>
      </div>
    </div>`;
}

/* =========================================================
   BUDGET
   ========================================================= */
function renderBudget() {
  const t = trip();
  const c = calc(t);
  const b = +t.budget || 0;
  const ppl = Math.max(1, t.members.length || +t.people || 1);
  const remain = b - c.spent;

  const catRows = Object.keys(CATS)
    .map((k) => ({ label: `${CATS[k].icon} ${CATS[k].label}`, s: c.catSpent[k] || 0, p: c.catPend[k] || 0 }))
    .filter((r) => r.s || r.p);
  const dayRows = t.days.map((d, i) => ({ label: `วัน ${i + 1}`, color: dayColor(i), s: c.daySpent[d.id] || 0, p: c.dayPend[d.id] || 0 }));
  if (c.daySpent._ || c.dayPend._) dayRows.push({ label: 'ไม่ระบุวัน', color: '#9ca3af', s: c.daySpent._ || 0, p: c.dayPend._ || 0 });
  const max = (rows) => Math.max(1, ...rows.map((r) => r.s + r.p));

  const exps = t.expenses.filter((e) => e.kind !== 'settle').sort((a, b2) => (b2.createdAt || 0) - (a.createdAt || 0));
  const dayLabel = (id) => { const i = t.days.findIndex((d) => d.id === id); return i > -1 ? `วัน ${i + 1}` : ''; };

  $('#view-budget').innerHTML = `
    ${c.missing ? '<div class="alert">⚠️ ยังโหลดอัตราแลกเปลี่ยนไม่ได้ ยอดในสกุลเงินต่างประเทศยังไม่ถูกนับ — ตั้งอัตราเองได้ใน “แก้ไขข้อมูลทริป”</div>' : ''}
    <div class="stats">
      <div class="stat"><div class="k">งบทั้งหมด</div><div class="v">${b ? money(b, t) : '—'}</div><div class="muted sm">${b ? `≈ ${money(b / ppl, t)} / คน` : '<button class="link" data-action="edit-trip">ตั้งงบ</button>'}</div></div>
      <div class="stat"><div class="k">ใช้ไปแล้ว</div><div class="v">${money(c.spent, t)}</div><div class="muted sm">${b ? `${Math.round((c.spent / b) * 100)}% ของงบ` : `≈ ${money(c.spent / ppl, t)} / คน`}</div></div>
      <div class="stat"><div class="k">คงเหลือ</div><div class="v ${remain < 0 ? 'neg' : 'pos'}">${b ? money(remain, t) : '—'}</div><div class="muted sm">${b && t.days.length ? `≈ ${money(Math.max(0, remain) / t.days.length, t)} / วัน` : ''}</div></div>
      <div class="stat"><div class="k">คาดว่าจะใช้ทั้งทริป</div><div class="v ${b && c.projected > b ? 'neg' : ''}">${money(c.projected, t)}</div><div class="muted sm">${b ? (c.projected > b ? `เกินงบ ${money(c.projected - b, t)}` : 'อยู่ในงบ 👍') : `≈ ${money(c.projected / ppl, t)} / คน`}</div></div>
    </div>

    ${b ? `<div class="card">
      <div class="bar big"><i class="s ${c.spent > b ? 'over' : ''}" style="width:${Math.min(100, (c.spent / b) * 100)}%"></i><i class="p" style="width:${Math.max(0, Math.min(100 - (c.spent / b) * 100, (c.pending / b) * 100))}%"></i></div>
      <div class="legend"><span><i class="lg s"></i>จ่ายจริง</span><span><i class="lg p"></i>ยังไม่จ่าย (จากแผนเที่ยว)</span></div>
    </div>` : ''}

    ${fxCard(t)}

    <div class="card">
      <div class="card-head"><h2>รายการจ่ายจริง</h2><button class="btn primary sm" data-action="add-expense">+ เพิ่ม</button></div>
      ${exps.length ? `<ul class="exp-list">${exps.map((e) => {
        const nF = t.files.filter((f) => f.ownerType === 'expense' && f.ownerId === e.id).length;
        const who = e.paidBy && t.members.some((m) => m.id === e.paidBy)
          ? `จ่ายโดย ${esc(memberName(e.paidBy, t))}${t.members.length > 1 ? ` · หาร ${(e.split && e.split.length) || t.members.length} คน` : ''}` : '';
        return `
        <li data-action="edit-expense" data-id="${e.id}">
          <span class="exp-ic">${(CATS[e.category] || CATS.other).icon}</span>
          <div class="exp-body"><div>${esc(e.title)}${nF ? ` <span class="muted sm">📎${nF}</span>` : ''}</div>
            <div class="muted sm">${[(CATS[e.category] || CATS.other).label, dayLabel(e.dayId), who].filter(Boolean).join(' · ')}</div></div>
          <b class="exp-amt">${moneyAny(e.amount, e.cur, t)}</b>
        </li>`;
      }).join('')}</ul>` : '<div class="muted sm">ยังไม่มีรายการ — กด 💸 ที่การ์ดสถานที่ หรือ “+ เพิ่ม” เพื่อบันทึก</div>'}
    </div>

    ${splitCard(t)}

    <div class="card">
      <div class="card-head"><h2>แยกตามหมวด</h2></div>
      ${catRows.length ? barRows(catRows, max(catRows), t) : '<div class="muted sm">ยังไม่มีค่าใช้จ่าย</div>'}
    </div>

    <div class="card">
      <div class="card-head"><h2>แยกตามวัน</h2></div>
      ${barRows(dayRows, max(dayRows), t)}
    </div>`;
}

function barRows(rows, max, t) {
  return rows.map((r) => `
    <div class="brow">
      <div class="brow-label">${r.color ? `<i class="dot" style="background:${r.color}"></i>` : ''}${r.label}</div>
      <div class="brow-bar"><i class="s" style="width:${(r.s / max) * 100}%;${r.color ? `background:${r.color}` : ''}"></i><i class="p" style="width:${(r.p / max) * 100}%;${r.color ? `background:${r.color}` : ''}"></i></div>
      <div class="brow-val">${money(r.s + r.p, t)}</div>
    </div>`).join('');
}

function fxCard(t) {
  if (!t.localCurrency) return '';
  const fx = fxInfo(t);
  const r = fx.rate;
  const when = r == null ? 'กำลังโหลดอัตรา…' : fx.manual ? 'อัตราที่ตั้งเอง' : fx.time ? `อัปเดต ${fx.time.toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })}` : '';
  return `<div class="card">
    <div class="card-head"><h2>💱 แปลงสกุลเงิน</h2><span class="muted sm">${when}</span></div>
    <div class="conv-row" data-rate="${r == null ? '' : r}">
      <label>${t.localCurrency}<input type="number" inputmode="decimal" step="any" id="convLocal" placeholder="0"></label>
      <span class="swap">⇄</span>
      <label>${t.currency}<input type="number" inputmode="decimal" step="any" id="convHome" placeholder="0"></label>
    </div>
    ${r != null ? `<div class="muted sm">1 ${t.localCurrency} = ${fmtRate(r)} ${t.currency} · 1 ${t.currency} = ${fmtRate(1 / r)} ${t.localCurrency}</div>` : ''}
  </div>`;
}

function splitCard(t) {
  const chips = t.members.map((m) => `<span class="mchip">${esc(m.name)}<button class="x" data-action="del-member" data-id="${m.id}" aria-label="ลบ ${esc(m.name)}">×</button></span>`).join('');
  let body = '';
  if (t.members.length < 2) {
    body = '<div class="muted sm" style="margin-top:8px">เพิ่มชื่อคนในทริปอย่างน้อย 2 คน แล้วเลือก “คนจ่าย” ในแต่ละรายการ ระบบจะคำนวณให้ว่าใครต้องโอนให้ใครเท่าไร</div>';
  } else {
    const { st, tr, unassigned } = computeSplit(t);
    const settles = t.expenses.filter((e) => e.kind === 'settle').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    body = `
      <table class="bal">
        <thead><tr><th>ชื่อ</th><th>จ่ายไป</th><th>ส่วนของตัวเอง</th><th>สุทธิ</th></tr></thead>
        <tbody>${t.members.map((m) => {
          const s = st[m.id];
          return `<tr><td>${esc(m.name)}</td><td>${money(s.paid, t)}</td><td>${money(s.share, t)}</td>
            <td class="${s.net > 0.005 ? 'pos' : s.net < -0.005 ? 'neg' : 'muted'}">${s.net > 0.005 ? '+' : ''}${money(s.net, t)}</td></tr>`;
        }).join('')}</tbody>
      </table>
      <h3 class="sub-h">ใครต้องโอนให้ใคร</h3>
      ${tr.length ? `<ul class="transfers">${tr.map((x) => `
        <li><span><b>${esc(memberName(x.from, t))}</b> → <b>${esc(memberName(x.to, t))}</b></span>
          <span class="amt">${money(x.amount, t)}</span>
          <button class="btn sm" data-action="settle" data-from="${x.from}" data-to="${x.to}" data-amount="${x.amount}">✓ โอนแล้ว</button></li>`).join('')}</ul>`
        : '<div class="ok-box">เคลียร์กันครบแล้ว 🎉</div>'}
      ${unassigned ? `<div class="muted sm" style="margin-top:6px">มี ${unassigned} รายการที่ยังไม่ระบุคนจ่าย (ไม่ถูกนำมาหาร)</div>` : ''}
      ${settles.length ? `<details class="settle-hist"><summary>ประวัติการโอนคืน (${settles.length})</summary><ul>${settles.map((e) => `
        <li>${esc(memberName(e.paidBy, t))} → ${esc(memberName(e.to, t))} <b>${money(toHome(e.amount, e.cur, t), t)}</b>
        <button class="icon-btn sm" data-action="del-settle" data-id="${e.id}" aria-label="ลบ">×</button></li>`).join('')}</ul></details>` : ''}`;
  }
  return `<div class="card">
    <div class="card-head"><h2>👥 หารค่าใช้จ่าย</h2></div>
    ${chips ? `<div class="mchips">${chips}</div>` : ''}
    <form id="memberForm" class="search-row"><input name="mname" placeholder="เพิ่มชื่อคนในทริป เช่น ต้น" autocomplete="off" maxlength="30"><button class="btn">เพิ่ม</button></form>
    ${body}
  </div>`;
}

/* =========================================================
   PREP (documents + checklist)
   ========================================================= */
function ownerLabel(t, f) {
  if (f.ownerType === 'place') { const r = findPlace(f.ownerId, t); return r ? `📍 ${r.p.name}` : ''; }
  if (f.ownerType === 'expense') { const e = t.expenses.find((x) => x.id === f.ownerId); return e ? `💸 ${e.title}` : ''; }
  if (f.ownerType === 'hotel') { const h = findHotel(f.ownerId, t); return h ? `🏨 ${h.name}` : ''; }
  return '';
}
function filesHtml(t, list, add = null, showOwner = false) {
  return `<div class="files">${list.map((f) => `
    <button type="button" class="file-chip" data-action="open-file" data-id="${f.id}" title="${esc(f.name)}">
      ${f.type && f.type.startsWith('image/') ? `<img data-thumb="${f.id}" alt="">` : `<span class="file-ic">${f.type === 'application/pdf' ? '📄' : '📎'}</span>`}
      <span class="file-name">${esc(f.name)}</span>
      ${showOwner ? `<span class="file-owner">${esc(ownerLabel(t, f))}</span>` : ''}
      ${t.cloud && !f.up ? '<span class="file-up" title="รออัปโหลด">⏳</span>' : ''}
    </button>`).join('')}
    ${add ? `<button type="button" class="file-add" data-action="add-file" data-otype="${add.type}" data-oid="${add.id}"><span>＋</span>แนบไฟล์</button>` : ''}
  </div>`;
}
function hydrateThumbs(root = document) {
  const t = trip();
  $$('img[data-thumb]', root).forEach((img) => {
    if (img.getAttribute('src')) return;
    const f = t.files.find((x) => x.id === img.dataset.thumb);
    if (!f) return;
    fileObjectUrl(t, f).then((u) => {
      if (u) img.src = u;
      else img.replaceWith(Object.assign(document.createElement('span'), { className: 'file-ic', textContent: '🖼️' }));
    }).catch(() => {});
  });
}

function renderPrep() {
  const t = trip();
  const docs = t.files.filter((f) => f.ownerType === 'trip');
  const others = t.files.filter((f) => f.ownerType !== 'trip' && ownerLabel(t, f));
  const done = t.checklist.filter((c) => c.done).length;
  const pct = t.checklist.length ? (done / t.checklist.length) * 100 : 0;
  $('#view-check').innerHTML = `
    <div class="card">
      <div class="card-head"><h2>📎 เอกสารการเดินทาง</h2><span class="muted sm">${docs.length} ไฟล์</span></div>
      <div class="muted sm" style="margin-bottom:8px">ตั๋วเครื่องบิน ใบจองที่พัก ประกัน วีซ่า — รูปหรือ PDF ไม่เกิน 5 MB${t.cloud ? ' · ซิงก์ให้ทุกคนในทริป' : ''}</div>
      ${filesHtml(t, docs, { type: 'trip', id: t.id })}
    </div>
    ${others.length ? `<div class="card">
      <div class="card-head"><h2>ไฟล์แนบอื่น ๆ ในทริป</h2><span class="muted sm">${others.length} ไฟล์</span></div>
      ${filesHtml(t, others, null, true)}
    </div>` : ''}
    <div class="card">
      <div class="card-head"><h2>✅ เช็กลิสต์ก่อนเดินทาง</h2><span class="muted">${done}/${t.checklist.length}</span></div>
      <div class="bar"><i class="s" style="width:${pct}%"></i></div>
      <form id="checkForm" class="search-row" style="margin-top:12px">
        <input name="text" placeholder="เพิ่มรายการ เช่น ปลั๊กแปลง" autocomplete="off">
        <button class="btn primary">เพิ่ม</button>
      </form>
      <ul class="checklist">${t.checklist.map((c) => `
        <li class="${c.done ? 'done' : ''}">
          <label><input type="checkbox" data-check="${c.id}" ${c.done ? 'checked' : ''}><span>${esc(c.text)}</span></label>
          <button class="icon-btn sm" data-action="check-del" data-id="${c.id}" aria-label="ลบ">×</button>
        </li>`).join('')}</ul>
      <div class="row">
        <button class="btn ghost sm" data-action="check-preset">+ เพิ่มรายการพื้นฐาน</button>
        ${done ? '<button class="btn ghost sm" data-action="check-clear">ลบรายการที่ติ๊กแล้ว</button>' : ''}
      </div>
    </div>`;
  hydrateThumbs($('#view-check'));
}

/* ---------- file actions ---------- */
let fileTarget = null;
async function addFiles(files, target) {
  const t = trip();
  for (const file of files) {
    try {
      const pf = await prepareFile(file);
      if (pf.blob.size > MAX_FILE) { toast(`“${file.name}” ใหญ่เกิน 5 MB`); continue; }
      const meta = { id: uid(), name: pf.name, type: pf.type, size: pf.blob.size, ownerType: target.type, ownerId: target.id, createdAt: Date.now(), up: false };
      await fileDB.put(meta.id, pf.blob);
      trip().files.push(meta);
      save();
    } catch (e) {
      toast(`แนบ “${file.name}” ไม่สำเร็จ`);
    }
  }
  renderAll();
  if (t.cloud) uploadPending(trip());
}
function deleteFileData(t, f) {
  fileDB.del(f.id).catch(() => {});
  if (t.cloud && f.up) fetch(fileApiUrl(t, f), { method: 'DELETE' }).catch(() => {});
  if (objUrls.has(f.id)) { URL.revokeObjectURL(objUrls.get(f.id)); objUrls.delete(f.id); }
}
function deleteFilesOf(ownerId) {
  const t = trip();
  const fs = t.files.filter((f) => f.ownerId === ownerId);
  if (!fs.length) return false;
  fs.forEach((f) => deleteFileData(t, f));
  t.files = t.files.filter((f) => f.ownerId !== ownerId);
  return true;
}

let viewingFileId = null;
async function openFile(id) {
  const t = trip();
  const f = t.files.find((x) => x.id === id);
  if (!f) return;
  viewingFileId = id;
  $('#fileDlgName').textContent = f.name;
  const body = $('#fileDlgBody');
  const o = $('#fileDlgOpen'), dl = $('#fileDlgDl');
  o.hidden = dl.hidden = true;
  body.innerHTML = '<div class="muted" style="padding:30px;text-align:center">กำลังโหลด…</div>';
  $('#fileDlg').showModal();
  const u = await fileObjectUrl(t, f).catch(() => null);
  if (viewingFileId !== id) return;
  if (!u) {
    body.innerHTML = '<div class="muted" style="padding:30px;text-align:center">โหลดไฟล์ไม่ได้ — ไฟล์อาจยังไม่ถูกอัปโหลดจากเครื่องที่แนบไว้</div>';
    return;
  }
  if (f.type.startsWith('image/')) body.innerHTML = `<img src="${u}" alt="${esc(f.name)}">`;
  else if (f.type === 'application/pdf') body.innerHTML = `<iframe src="${u}" title="${esc(f.name)}"></iframe>`;
  else body.innerHTML = `<div class="file-big">📎<div>${esc(f.name)}</div><div class="muted sm">${fmtSize(f.size)}</div></div>`;
  o.href = u; dl.href = u; dl.download = f.name;
  o.hidden = dl.hidden = false;
}

/* =========================================================
   MAP
   ========================================================= */
let map, layer, meMarker;
let markers = {};
let lastMapSig = '';
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_OPTS = { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' };

function pinIcon(color, label, done = false) {
  return L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin ${done ? 'done' : ''}" style="--c:${color}"><span>${label}</span></div>`,
    iconSize: [30, 30], iconAnchor: [15, 36], popupAnchor: [0, -32],
  });
}

function initMap() {
  map = L.map('map', { zoomControl: false }).setView(DEFAULT_CENTER, 6);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer(TILE_URL, TILE_OPTS).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('popupopen', (e) => {
    $$('[data-action]', e.popup.getElement()).forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); handleAction(b, ev); });
    });
  });
}

function popupHtml(t, p, i, j) {
  return `<div class="pop">
    <div class="pop-day" style="color:${dayColor(i)}">วันที่ ${i + 1} · จุดที่ ${j + 1}${p.time ? ` · 🕒 ${esc(p.time)}` : ''}</div>
    <div class="pop-name">${esc(p.name)}</div>
    ${p.note ? `<div class="pop-note">${esc(p.note)}</div>` : ''}
    <div class="pop-actions">
      <a class="btn nav sm" href="${navUrl(p, t)}" target="_blank" rel="noopener">🧭 นำทาง</a>
      <button class="btn ghost sm" data-action="edit-place" data-id="${p.id}">แก้ไข</button>
    </div></div>`;
}

function hotelIcon() {
  return L.divIcon({
    className: 'pin-wrap',
    html: '<div class="pin hotel"><span>🏨</span></div>',
    iconSize: [34, 34], iconAnchor: [17, 40], popupAnchor: [0, -36],
  });
}
function hotelPopupHtml(t, h) {
  const s = hotelStartIdx(t, h);
  const nn = hotelNights(h);
  return `<div class="pop">
    <div class="pop-day" style="color:#334155">🏨 ที่พัก · ${nn} คืน${s > -1 ? ` · เช็กอินวันที่ ${s + 1}` : ''}</div>
    <div class="pop-name">${esc(h.name)}</div>
    ${h.note ? `<div class="pop-note">${esc(h.note)}</div>` : ''}
    <div class="pop-actions">
      <a class="btn nav sm" href="${navUrl(h, t)}" target="_blank" rel="noopener">🧭 นำทาง</a>
      <button class="btn ghost sm" data-action="edit-hotel" data-id="${h.id}">แก้ไข</button>
    </div></div>`;
}

function renderMap(fit = false) {
  const t = trip();
  const sig = JSON.stringify([t.id, ui.mapFilter, t.travelMode,
    t.days.map((d, i) => [d.id, d.title, d.places.map((p) => [p.id, p.lat, p.lng, p.done, p.name, p.time, p.note]), !!getRoute(t, i)]),
    t.hotels.map((h) => [h.id, h.name, h.lat, h.lng, h.dayId, h.nights, h.note])]);
  if (sig !== lastMapSig) {
    lastMapSig = sig;
    layer.clearLayers();
    markers = {};
    const shownHotels = new Set();
    t.days.forEach((d, i) => {
      if (ui.mapFilter !== 'all' && ui.mapFilter !== d.id) return;
      const col = dayColor(i);
      d.places.forEach((p, j) => {
        if (!hasLL(p)) return;
        const m = L.marker([p.lat, p.lng], { icon: pinIcon(col, j + 1, p.done), riseOnHover: true })
          .bindPopup(popupHtml(t, p, i, j), { maxWidth: 260 });
        m.addTo(layer);
        markers[p.id] = m;
      });
      const stops = dayStops(t, i);
      stops.forEach((s) => { if (s.hotel) shownHotels.add(s.hotel.id); });
      const route = getRoute(t, i);
      if (route) L.polyline(route.geom, { color: col, weight: 4, opacity: 0.75 }).addTo(layer);
      else if (stops.length > 1) L.polyline(stops.map((s) => [s.lat, s.lng]), { color: col, weight: 3, opacity: 0.7, dashArray: '6 8' }).addTo(layer);
    });
    t.hotels.forEach((h) => {
      if (!hasLL(h) || (ui.mapFilter !== 'all' && !shownHotels.has(h.id))) return;
      const m = L.marker([h.lat, h.lng], { icon: hotelIcon(), zIndexOffset: 500, riseOnHover: true })
        .bindPopup(hotelPopupHtml(t, h), { maxWidth: 260 });
      m.addTo(layer);
      markers['h:' + h.id] = m;
    });
    renderDayFilter();
  }
  if (fit) {
    if ($('#map').offsetWidth > 0) fitMap(); else ui.needFit = true;
  }
}

function fitMap() {
  const pts = Object.values(markers).map((m) => m.getLatLng());
  if (pts.length === 1) map.setView(pts[0], 14);
  else if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 15 });
  else map.setView(DEFAULT_CENTER, 6);
}

function renderDayFilter() {
  const t = trip();
  $('#dayFilter').innerHTML =
    `<button class="chip ${ui.mapFilter === 'all' ? 'on' : ''}" data-action="map-filter" data-day="all">ทั้งหมด</button>` +
    t.days.map((d, i) => `<button class="chip ${ui.mapFilter === d.id ? 'on' : ''}" style="--c:${dayColor(i)}" data-action="map-filter" data-day="${d.id}" title="${esc(d.title)}"><i class="dot"></i>วัน ${i + 1}</button>`).join('');
}

function focusPlace(id) {
  const r = findPlace(id);
  if (!r) return;
  if (!hasLL(r.p)) { toast('สถานที่นี้ยังไม่ได้ปักหมุด — กด ✏️ เพื่อปักหมุด'); return; }
  if (ui.mapFilter !== 'all' && ui.mapFilter !== r.d.id) { ui.mapFilter = 'all'; renderMap(); }
  ui.needFit = false;
  if (!isDesktop()) setView('map');
  setTimeout(() => {
    map.invalidateSize();
    map.setView([r.p.lat, r.p.lng], Math.max(map.getZoom(), 15));
    if (markers[id]) markers[id].openPopup();
  }, 80);
}

function focusHotel(id) {
  const h = findHotel(id);
  if (!h) return;
  if (!hasLL(h)) { toast('ที่พักนี้ยังไม่ได้ปักหมุด — กด ✏️ เพื่อปักหมุด'); return; }
  if (ui.mapFilter !== 'all') { ui.mapFilter = 'all'; renderMap(); }
  ui.needFit = false;
  if (!isDesktop()) setView('map');
  setTimeout(() => {
    map.invalidateSize();
    map.setView([h.lat, h.lng], Math.max(map.getZoom(), 15));
    if (markers['h:' + id]) markers['h:' + id].openPopup();
  }, 80);
}

function locateMe(onOk) {
  if (!navigator.geolocation) return toast('อุปกรณ์นี้ไม่รองรับการหาตำแหน่ง');
  toast('กำลังหาตำแหน่ง…');
  navigator.geolocation.getCurrentPosition(
    (pos) => onOk(pos.coords.latitude, pos.coords.longitude),
    () => toast('หาตำแหน่งไม่ได้ — โปรดอนุญาตการเข้าถึงตำแหน่ง'),
    { enableHighAccuracy: true, timeout: 10000 },
  );
}

/* ---------- view switching ---------- */
function setView(v) {
  ui.view = v;
  document.body.dataset.view = v;
  $$('[data-action="view"]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  if (v === 'map' || isDesktop()) {
    setTimeout(() => {
      map.invalidateSize();
      if (ui.needFit) { fitMap(); ui.needFit = false; }
    }, 60);
  }
  if (!isDesktop()) $('#panel').scrollTop = 0;
}

/* =========================================================
   PLACE DIALOG
   ========================================================= */
let editingPlaceId = null, placeDraftId = null, placeSaved = false, dlgKind = 'place';
let pick = null, pickMap = null, pickMarker = null;
let searchResults = [];

/** The place dialog doubles as the hotel dialog (kind = 'hotel'). */
function openPlaceDialog({ id = null, dayId = null, kind = 'place' } = {}) {
  const t = trip();
  const f = $('#placeForm');
  const F = f.elements;
  f.reset();
  dlgKind = kind;
  f.dataset.kind = kind;
  $('#locQuery').value = '';
  $('#locResults').innerHTML = '';
  F.dayId.innerHTML = t.days.map((d, i) => `<option value="${d.id}">วันที่ ${i + 1}${d.title ? ' – ' + esc(d.title) : ''}</option>`).join('');
  F.hDay.innerHTML = t.days.map((d, i) => `<option value="${d.id}">${dayLabelAt(t, i)}</option>`).join('');
  F.category.innerHTML = catOptions();
  editingPlaceId = id;
  placeDraftId = id || uid();
  placeSaved = false;
  let cur = t.localCurrency || t.currency;
  $('#nameLbl').textContent = kind === 'hotel' ? 'ชื่อที่พัก' : 'ชื่อสถานที่';
  $('#costLbl').textContent = kind === 'hotel' ? 'ราคาที่พักรวมทุกคืน' : 'ค่าใช้จ่ายประมาณ';
  F.pname.placeholder = kind === 'hotel' ? 'เช่น โรงแรม ABC นิมมาน' : 'เช่น วัดพระธาตุดอยสุเทพ';
  if (kind === 'hotel') {
    $('#placeDlgTitle').textContent = id ? 'แก้ไขที่พัก' : 'เพิ่มที่พัก';
    $('#delPlaceBtn').hidden = !id;
    const h = id && findHotel(id, t);
    if (h) {
      F.pname.value = h.name;
      F.hDay.value = findDay(h.dayId, t) ? h.dayId : t.days[0].id;
      F.nights.value = hotelNights(h);
      F.cost.value = +h.cost ? h.cost : '';
      F.note.value = h.note || '';
      cur = h.cur || t.currency;
      pick = hasLL(h) ? { lat: h.lat, lng: h.lng } : null;
    } else {
      // default: first night without a hotel (or the requested day), covering the following free nights
      const n = nightsCount(t);
      let s = dayId ? t.days.findIndex((d) => d.id === dayId) : -1;
      if (s < 0) { s = 0; while (s < n && hotelForNight(t, s)) s++; if (s >= n) s = 0; }
      let len = 1;
      while (s + len < n && !hotelForNight(t, s + len)) len++;
      F.hDay.value = t.days[s].id;
      F.nights.value = len;
      pick = null;
    }
    F.cur.innerHTML = tripCurOptions(t, cur);
    renderPlaceFiles();
    updateConvHint('placeForm', 'cost', 'placeConv');
    $('#placeDlg').showModal();
    setTimeout(() => { ensurePickMap(); pickMap.invalidateSize(); refreshPick({ initial: true }); }, 60);
    return;
  }
  if (id) {
    const { p, d } = findPlace(id);
    F.pname.value = p.name;
    F.dayId.value = d.id;
    F.time.value = p.time || '';
    F.category.value = p.category || 'other';
    F.cost.value = +p.cost ? p.cost : '';
    F.note.value = p.note || '';
    cur = p.cur || t.currency;
    pick = hasLL(p) ? { lat: p.lat, lng: p.lng } : null;
  } else {
    F.dayId.value = dayId || t.days[0].id;
    F.category.value = 'attraction';
    pick = null;
  }
  F.cur.innerHTML = tripCurOptions(t, cur);
  $('#placeDlgTitle').textContent = id ? 'แก้ไขที่เที่ยว' : 'เพิ่มที่เที่ยว';
  $('#delPlaceBtn').hidden = !id;
  renderPlaceFiles();
  updateConvHint('placeForm', 'cost', 'placeConv');
  $('#placeDlg').showModal();
  setTimeout(() => {
    ensurePickMap();
    pickMap.invalidateSize();
    refreshPick({ initial: true });
  }, 60);
}
function renderPlaceFiles() {
  const t = trip();
  const box = $('#placeFiles');
  box.innerHTML = filesHtml(t, t.files.filter((f) => f.ownerId === placeDraftId), { type: dlgKind, id: placeDraftId });
  hydrateThumbs(box);
}

function updateConvHint(formId, amountName, hintId) {
  const F = $('#' + formId).elements;
  const t = trip();
  const a = +F[amountName].value;
  const cur = F.cur.value;
  const el = $('#' + hintId);
  if (!a || !cur || cur === t.currency) { el.textContent = ''; return; }
  const r = rateToHome(cur, t);
  el.textContent = r != null ? `≈ ${money(a * r, t)}` : 'กำลังโหลดอัตราแลกเปลี่ยน…';
}

function ensurePickMap() {
  if (pickMap) return;
  pickMap = L.map('pickMap').setView(DEFAULT_CENTER, 5);
  L.tileLayer(TILE_URL, TILE_OPTS).addTo(pickMap);
  pickMap.on('click', (e) => setPick(e.latlng.lat, e.latlng.lng, { pan: false }));
}
function setPick(lat, lng, { pan = true, zoom = 16 } = {}) {
  pick = { lat: +(+lat).toFixed(6), lng: +(+lng).toFixed(6) };
  refreshPick({ pan, zoom });
}
function refreshPick({ initial = false, pan = true, zoom = 16 } = {}) {
  if (pick) {
    if (!pickMarker) {
      pickMarker = L.marker([pick.lat, pick.lng], { draggable: true, icon: pinIcon('#0f766e', '★') });
      pickMarker.on('dragend', () => {
        const ll = pickMarker.getLatLng();
        pick = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) };
        updatePickInfo();
      });
    }
    pickMarker.setLatLng([pick.lat, pick.lng]);
    if (!pickMap.hasLayer(pickMarker)) pickMarker.addTo(pickMap);
    if (initial) pickMap.setView([pick.lat, pick.lng], 15);
    else if (pan) pickMap.setView([pick.lat, pick.lng], zoom);
  } else {
    if (pickMarker) pickMarker.remove();
    if (initial) {
      const pts = [];
      trip().days.forEach((d) => d.places.forEach((p) => hasLL(p) && pts.push([p.lat, p.lng])));
      if (pts.length) pickMap.fitBounds(L.latLngBounds(pts), { padding: [20, 20], maxZoom: 13 });
      else pickMap.setView(DEFAULT_CENTER, 5);
    }
  }
  updatePickInfo();
}
function updatePickInfo() {
  $('#pickInfo').innerHTML = pick
    ? `📌 ${pick.lat}, ${pick.lng} <span class="muted">(ลากหมุดเพื่อปรับได้)</span>`
    : 'แตะบนแผนที่เพื่อปักหมุด หรือค้นหาด้านบน';
}

function parseCoords(s) {
  const str = String(s || '');
  const m = str.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/)
    || str.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
    || str.match(/[?&](?:q|query|ll|destination|center|daddr)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i)
    || str.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, name: nameFromUrl(str) };
}
function nameFromUrl(s) {
  const m = String(s || '').match(/\/place\/([^/@?]+)/);
  if (!m) return '';
  try { return decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { return ''; }
}
function applyFound(c) {
  setPick(c.lat, c.lng);
  const nameInput = $('#placeForm').elements.pname;
  if (c.name && !nameInput.value.trim()) nameInput.value = c.name;
  $('#locResults').innerHTML = '';
}

async function locSearch() {
  const q = $('#locQuery').value.trim();
  if (!q) return toast('พิมพ์ชื่อสถานที่ หรือวางลิงก์ Google Maps ก่อน');
  const direct = parseCoords(q);
  if (direct) return applyFound(direct);

  if (/^https?:\/\//i.test(q)) {
    toast('กำลังอ่านลิงก์…');
    try {
      const r = await fetch('/api/resolve?url=' + encodeURIComponent(q));
      if (r.ok) {
        const d = await r.json();
        let c = parseCoords(d.url || '');
        if (!c && typeof d.lat === 'number') c = { lat: d.lat, lng: d.lng, name: nameFromUrl(d.url) };
        if (c) { if (!c.name) c.name = nameFromUrl(d.url); return applyFound(c); }
      }
    } catch (e) { /* fall through */ }
    return toast('อ่านพิกัดจากลิงก์นี้ไม่ได้ — ลองค้นหาด้วยชื่อ หรือแตะบนแผนที่');
  }

  const list = $('#locResults');
  list.innerHTML = '<li class="muted sm">กำลังค้นหา…</li>';
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=th,en&q=${encodeURIComponent(q)}`;
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    searchResults = await r.json();
    if (!searchResults.length) {
      list.innerHTML = '<li class="muted sm">ไม่พบสถานที่ ลองพิมพ์ชื่อให้ละเอียดขึ้น (เช่น ใส่ชื่อจังหวัด/เมือง) หรือวางลิงก์ Google Maps</li>';
      return;
    }
    list.innerHTML = searchResults.map((x, i) => `
      <li><button type="button" data-action="loc-pick" data-i="${i}">
        <b>${esc(x.name || x.display_name.split(',')[0])}</b><small>${esc(x.display_name)}</small>
      </button></li>`).join('');
  } catch (e) {
    list.innerHTML = '<li class="muted sm">ค้นหาไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่</li>';
  }
}

function savePlace() {
  const t = trip();
  const F = $('#placeForm').elements;
  const name = F.pname.value.trim();
  if (!name) { F.pname.focus(); return toast(dlgKind === 'hotel' ? 'กรุณาใส่ชื่อที่พัก' : 'กรุณาใส่ชื่อสถานที่'); }
  if (dlgKind === 'hotel') return saveHotel(t, F, name);
  const targetDay = findDay(F.dayId.value, t) || t.days[0];
  let p;
  if (editingPlaceId) {
    const r = findPlace(editingPlaceId, t);
    if (!r) { $('#placeDlg').close(); return toast('สถานที่นี้ถูกลบไปแล้ว'); }
    p = r.p;
    if (r.d.id !== targetDay.id) { r.d.places.splice(r.pi, 1); targetDay.places.push(p); }
  } else {
    p = { id: placeDraftId, done: false };
    targetDay.places.push(p);
  }
  Object.assign(p, {
    name,
    time: F.time.value,
    category: F.category.value,
    cost: F.cost.value ? Math.max(0, +F.cost.value) : 0,
    cur: F.cur.value,
    note: F.note.value.trim(),
    lat: pick ? pick.lat : null,
    lng: pick ? pick.lng : null,
  });
  placeSaved = true;
  save();
  $('#placeDlg').close();
  renderAll();
  if (hasLL(p) && isDesktop()) {
    if (!markers[p.id]) { ui.mapFilter = 'all'; renderMap(); }
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 14));
  }
  toast(editingPlaceId ? 'บันทึกแล้ว' : 'เพิ่มที่เที่ยวแล้ว');
}

function saveHotel(t, F, name) {
  let h = editingPlaceId && findHotel(editingPlaceId, t);
  if (!h) { h = { id: placeDraftId }; t.hotels.push(h); }
  Object.assign(h, {
    name,
    dayId: F.hDay.value,
    nights: Math.max(1, Math.min(60, parseInt(F.nights.value, 10) || 1)),
    cost: F.cost.value ? Math.max(0, +F.cost.value) : 0,
    cur: F.cur.value,
    note: F.note.value.trim(),
    lat: pick ? pick.lat : null,
    lng: pick ? pick.lng : null,
  });
  placeSaved = true;
  save();
  $('#placeDlg').close();
  renderAll();
  if (hasLL(h) && isDesktop()) map.setView([h.lat, h.lng], Math.max(map.getZoom(), 14));
  toast(editingPlaceId ? 'บันทึกที่พักแล้ว' : 'เพิ่มที่พักแล้ว 🏨');
}

/* =========================================================
   TRIP DIALOG
   ========================================================= */
let tripDlgMode = 'edit';
function openTripDialog(mode) {
  tripDlgMode = mode;
  const f = $('#tripForm');
  const F = f.elements;
  f.reset();
  const t = mode === 'edit' ? trip() : newTrip();
  F.currency.innerHTML = curOptions(t.currency);
  F.localCurrency.innerHTML = '<option value="">— ไม่มี (เที่ยวในประเทศ) —</option>' + curOptions(t.localCurrency);
  F.travelMode.innerHTML = Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === t.travelMode ? 'selected' : ''}>${m.icon} ${m.label}</option>`).join('');
  if (mode === 'edit') {
    F.tname.value = t.name;
    F.startDate.value = t.startDate || '';
    F.days.value = t.days.length;
    F.budget.value = +t.budget ? t.budget : '';
    F.people.value = t.people || 1;
    F.rateManual.value = +t.rateManual ? t.rateManual : '';
  }
  updateTripDlgHints();
  $('#tripDlgTitle').textContent = mode === 'new' ? 'สร้างทริปใหม่' : 'แก้ไขข้อมูลทริป';
  $('#tripDlg').showModal();
  setTimeout(() => F.tname.focus(), 50);
}
function updateTripDlgHints() {
  const F = $('#tripForm').elements;
  const home = F.currency.value, local = F.localCurrency.value;
  $('#rateWrap').hidden = !local || local === home;
  $('#rateLabel').textContent = `อัตราแลกเปลี่ยนเอง: 1 ${local} = ? ${home}`;
  const c = fxCache[local];
  const auto = c && c.rates && c.rates[home];
  $('#rateHint').textContent = auto ? `ไม่ใส่ = ใช้อัตราอัตโนมัติ (ตอนนี้ 1 ${local} ≈ ${fmtRate(auto)} ${home})` : 'ไม่ใส่ = ใช้อัตราอัตโนมัติจากอินเทอร์เน็ต';
  if (local && local !== home && !auto) ensureFx({ localCurrency: local, currency: home }).then(() => { if ($('#tripDlg').open) updateTripDlgHints(); });
  $('#peopleWrap').hidden = tripDlgMode === 'edit' && trip().members.length > 0;
}

function saveTrip() {
  const F = $('#tripForm').elements;
  const name = F.tname.value.trim();
  if (!name) { F.tname.focus(); return toast('กรุณาใส่ชื่อทริป'); }
  const nDays = Math.min(60, Math.max(1, parseInt(F.days.value, 10) || 1));
  let t;
  if (tripDlgMode === 'new') {
    t = newTrip(name, nDays);
    state.trips.push(t);
    state.currentId = t.id;
    ui.mapFilter = 'all';
  } else {
    t = trip();
    if (nDays < t.days.length) {
      const removed = t.days.slice(nDays);
      const moving = removed.reduce((a, d) => a + d.places.length, 0);
      if (moving && !confirm(`ลดเหลือ ${nDays} วัน — ที่เที่ยว ${moving} แห่งจากวันที่ถูกลบจะย้ายไปวันที่ ${nDays} ตกลงไหม?`)) return;
      const last = t.days[nDays - 1];
      removed.forEach((d) => { last.places.push(...d.places); });
      const removedIds = new Set(removed.map((d) => d.id));
      t.expenses.forEach((e) => { if (removedIds.has(e.dayId)) e.dayId = last.id; });
      rehomeHotels(t, removedIds, last.id);
      t.days = t.days.slice(0, nDays);
      if (removedIds.has(ui.mapFilter)) ui.mapFilter = 'all';
    }
    while (t.days.length < nDays) t.days.push({ id: uid(), title: '', places: [] });
  }
  const home = F.currency.value;
  const local = F.localCurrency.value === home ? '' : F.localCurrency.value;
  Object.assign(t, {
    name,
    startDate: F.startDate.value,
    budget: F.budget.value ? Math.max(0, +F.budget.value) : 0,
    people: Math.max(1, parseInt(F.people.value, 10) || 1),
    currency: home,
    localCurrency: local,
    rateManual: local && +F.rateManual.value > 0 ? +F.rateManual.value : 0,
    travelMode: F.travelMode.value,
  });
  save();
  $('#tripDlg').close();
  renderAll(tripDlgMode === 'new');
  toast(tripDlgMode === 'new' ? 'สร้างทริปแล้ว 🎉' : 'บันทึกแล้ว');
}

/* =========================================================
   EXPENSE DIALOG
   ========================================================= */
let editingExpId = null, expDraftId = null, expSaved = false, expPlaceId = null, expHotelId = null;
function openExpenseDialog({ id = null, prefill = null } = {}) {
  const t = trip();
  const f = $('#expForm');
  const F = f.elements;
  f.reset();
  F.category.innerHTML = catOptions();
  F.dayId.innerHTML = '<option value="">ไม่ระบุวัน</option>' +
    t.days.map((d, i) => `<option value="${d.id}">วันที่ ${i + 1}${d.title ? ' – ' + esc(d.title) : ''}</option>`).join('');
  F.paidBy.innerHTML = '<option value="">— ไม่ระบุ —</option>' + t.members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  editingExpId = id;
  expDraftId = id || uid();
  expSaved = false;
  const e = id ? t.expenses.find((x) => x.id === id) : prefill;
  expPlaceId = (e && e.placeId) || null;
  expHotelId = (e && e.hotelId) || null;
  F.cur.innerHTML = tripCurOptions(t, e && e.cur ? e.cur : (t.localCurrency || t.currency));
  if (e) {
    F.title.value = e.title || '';
    F.amount.value = +e.amount ? e.amount : '';
    F.category.value = e.category || 'other';
    F.dayId.value = e.dayId && findDay(e.dayId, t) ? e.dayId : '';
  } else {
    F.category.value = 'food';
  }
  const defPayer = ui.lastPayer && t.members.some((m) => m.id === ui.lastPayer) ? ui.lastPayer : (t.members[0] ? t.members[0].id : '');
  F.paidBy.value = id ? (e.paidBy && t.members.some((m) => m.id === e.paidBy) ? e.paidBy : '') : defPayer;
  const split = e && e.split && e.split.length ? e.split : t.members.map((m) => m.id);
  $('#splitBox').innerHTML = t.members.map((m) => `<label class="chip-check"><input type="checkbox" name="split" value="${m.id}" ${split.includes(m.id) ? 'checked' : ''}><span>${esc(m.name)}</span></label>`).join('');
  $('#paidByWrap').hidden = !t.members.length;
  $('#splitField').hidden = t.members.length < 2;
  $('#memberHint').hidden = t.members.length >= 2;
  $('#expDlgTitle').textContent = id ? 'แก้ไขค่าใช้จ่าย' : 'บันทึกค่าใช้จ่าย';
  $('#delExpBtn').hidden = !id;
  renderExpFiles();
  updateConvHint('expForm', 'amount', 'expConv');
  $('#expDlg').showModal();
  setTimeout(() => (e ? F.amount : F.title).focus(), 50);
}
function renderExpFiles() {
  const t = trip();
  const box = $('#expFiles');
  box.innerHTML = filesHtml(t, t.files.filter((f) => f.ownerId === expDraftId), { type: 'expense', id: expDraftId });
  hydrateThumbs(box);
}

function saveExpense() {
  const t = trip();
  const F = $('#expForm').elements;
  const title = F.title.value.trim();
  const amount = +F.amount.value;
  if (!title) { F.title.focus(); return toast('กรุณาใส่ชื่อรายการ'); }
  if (F.amount.value === '' || !(amount >= 0)) { F.amount.focus(); return toast('กรุณาใส่จำนวนเงิน'); }
  const split = t.members.length >= 2 ? $$('#splitBox input:checked').map((i) => i.value) : [];
  if (t.members.length >= 2 && F.paidBy.value && !split.length) return toast('เลือกคนที่หารอย่างน้อย 1 คน');
  const data = {
    title, amount, cur: F.cur.value, category: F.category.value, dayId: F.dayId.value,
    placeId: expPlaceId, hotelId: expHotelId, paidBy: F.paidBy.value, split,
  };
  if (data.paidBy) ui.lastPayer = data.paidBy;
  const existing = editingExpId && t.expenses.find((x) => x.id === editingExpId);
  if (existing) Object.assign(existing, data);
  else t.expenses.push({ id: expDraftId, createdAt: Date.now(), ...data });
  expSaved = true;
  save();
  $('#expDlg').close();
  renderAll();
  toast('บันทึกค่าใช้จ่ายแล้ว');
}

/* =========================================================
   SHARE DIALOG
   ========================================================= */
function renderShare() {
  const t = trip();
  const el = $('#shareBody');
  if (!t.cloud) {
    el.innerHTML = `
      <p>เปิดซิงก์ออนไลน์เพื่อ</p>
      <ul class="bullets">
        <li>เปิดทริปนี้ได้ทุกเครื่อง (มือถือ / แท็บเล็ต / คอม)</li>
        <li>ส่งลิงก์ให้เพื่อนเข้ามาดูและแก้ไขพร้อมกัน</li>
        <li>ไฟล์แนบ (ตั๋ว ใบจอง ใบเสร็จ) ซิงก์ไปด้วย</li>
      </ul>
      <p class="muted sm">⚠️ ใครมีลิงก์ก็เปิดและแก้ไขทริปนี้ได้ ส่งให้เฉพาะคนที่ไว้ใจ</p>
      <button type="button" class="btn primary block" data-action="enable-sync">☁️ เปิดซิงก์ออนไลน์</button>`;
    return;
  }
  const s = ui.sync.state;
  const status = { ok: '☁️ ซิงก์ล่าสุดเรียบร้อย', syncing: '🔄 กำลังซิงก์…', offline: '📴 ออฟไลน์ — จะซิงก์เมื่อกลับมาออนไลน์', error: `⚠️ ${ui.sync.msg || 'ซิงก์ไม่สำเร็จ'}` }[s];
  el.innerHTML = `
    <p>ส่งลิงก์นี้ให้เพื่อน หรือเปิดในเครื่องอื่นของคุณ</p>
    <div class="search-row"><input id="shareLinkInput" readonly value="${esc(shareLink(t))}"><button type="button" class="btn primary" data-action="copy-link">คัดลอก</button></div>
    ${navigator.share ? '<button type="button" class="btn block" data-action="native-share">📤 แชร์ผ่านแอปอื่น…</button>' : ''}
    <div class="sync-state">${status}${t.cloud.dirty ? ' · มีการแก้ไขรอส่ง' : ''}</div>
    <p class="muted sm">ข้อมูลอัปเดตอัตโนมัติทุกไม่กี่วินาทีขณะเปิดหน้าเว็บ · ⚠️ ใครมีลิงก์ก็แก้ไขทริปนี้ได้</p>
    <div class="row">
      <button type="button" class="btn ghost sm" data-action="sync-now">🔄 ซิงก์ตอนนี้</button>
      <button type="button" class="btn ghost sm danger-text" data-action="unlink">หยุดซิงก์ในเครื่องนี้</button>
    </div>`;
}

function refreshOpenDialogs() {
  if ($('#placeDlg').open) renderPlaceFiles();
  if ($('#expDlg').open) renderExpFiles();
  if ($('#shareDlg').open) renderShare();
}

/* =========================================================
   IMPORT / EXPORT
   ========================================================= */
function exportTrip() {
  const t = trip();
  const blob = new Blob([JSON.stringify({ app: 'sun-travel', version: 2, trip: docOf(t) }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${t.name.replace(/[\\/:*?"<>|]+/g, '_')}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('ส่งออกไฟล์แล้ว (ไม่รวมไฟล์แนบ)');
}
function importFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const list = data.trips || (data.trip ? [data.trip] : data.days ? [data] : null);
      if (!Array.isArray(list) || !list.length) throw new Error('bad');
      const added = list.map((x) => { const n = normalizeTrip(x); n.id = uid(); n.cloud = null; return n; });
      state.trips.push(...added);
      state.currentId = added[0].id;
      added.forEach(snapshot);
      ui.mapFilter = 'all';
      persist();
      renderAll(true);
      toast(`นำเข้า ${added.length} ทริปแล้ว`);
    } catch (e) {
      toast('ไฟล์ไม่ถูกต้อง');
    }
  };
  reader.readAsText(file);
}

/* =========================================================
   ACTIONS
   ========================================================= */
function handleAction(el, ev) {
  const a = el.dataset.action;
  const t = trip();
  const id = el.dataset.id;
  const day = el.dataset.day && findDay(el.dataset.day, t);

  switch (a) {
    case 'view': setView(el.dataset.view); break;
    case 'trip-menu': $('#tripMenu').hidden = !$('#tripMenu').hidden; return;
    case 'new-trip': openTripDialog('new'); break;
    case 'edit-trip': openTripDialog('edit'); break;
    case 'export-trip': exportTrip(); break;
    case 'import-trip': $('#importFile').click(); break;
    case 'delete-trip': {
      const msg = t.cloud
        ? `ลบทริป “${t.name}” ออกจากเครื่องนี้? (คนอื่นที่มีลิงก์ยังเปิดได้)`
        : `ลบทริป “${t.name}” ทั้งหมด? (กู้คืนไม่ได้)`;
      if (!confirm(msg)) break;
      if (!t.cloud) t.files.forEach((f) => fileDB.del(f.id).catch(() => {}));
      state.trips = state.trips.filter((x) => x.id !== t.id);
      if (!state.trips.length) state.trips.push(newTrip());
      state.currentId = state.trips[0].id;
      ui.mapFilter = 'all';
      save(); renderAll(true); toast('ลบทริปแล้ว');
      break;
    }
    case 'close-dlg': el.closest('dialog').close(); break;

    case 'share': renderShare(); $('#shareDlg').showModal(); break;
    case 'enable-sync': enableSharing().then(() => { renderShare(); renderAll(); }); break;
    case 'copy-link': {
      const input = $('#shareLinkInput');
      (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject())
        .then(() => toast('คัดลอกลิงก์แล้ว'))
        .catch(() => { input.select(); document.execCommand('copy'); toast('คัดลอกลิงก์แล้ว'); });
      break;
    }
    case 'native-share':
      navigator.share({ title: t.name, text: `มาวางแผนทริป “${t.name}” ด้วยกัน`, url: shareLink(t) }).catch(() => {});
      break;
    case 'sync-now': syncTrip(t.id).then(renderShare); break;
    case 'unlink':
      if (!confirm('หยุดซิงก์ทริปนี้ในเครื่องนี้? (เก็บสำเนาไว้ในเครื่อง แต่จะไม่อัปเดตกับเพื่อนอีก)')) break;
      t.cloud = null; persist(); renderAll(); renderShare(); toast('หยุดซิงก์แล้ว');
      break;

    case 'add-day':
      t.days.push({ id: uid(), title: '', places: [] });
      save(); renderAll();
      setTimeout(() => { const s = $$('.day'); s[s.length - 1].scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 30);
      break;
    case 'del-day': {
      if (t.days.length <= 1) { toast('ทริปต้องมีอย่างน้อย 1 วัน'); break; }
      const n = day.places.length;
      if (n && !confirm(`ลบวันนี้พร้อมที่เที่ยว ${n} แห่ง?`)) break;
      day.places.forEach((p) => deleteFilesOf(p.id));
      const di = t.days.indexOf(day);
      rehomeHotels(t, new Set([day.id]), (t.days[di - 1] || t.days[di + 1]).id);
      t.days = t.days.filter((d) => d.id !== day.id);
      t.expenses.forEach((e) => { if (e.dayId === day.id) e.dayId = ''; });
      if (ui.mapFilter === day.id) ui.mapFilter = 'all';
      save(); renderAll(); break;
    }
    case 'map-day':
      ui.mapFilter = day.id;
      if (!isDesktop()) setView('map');
      renderMap(true);
      break;
    case 'nav-day': navDay(day); break;
    case 'sort-day':
      day.places.sort((x, y) => (x.time || '99:99').localeCompare(y.time || '99:99'));
      save(); renderAll(); toast('เรียงตามเวลาแล้ว'); break;

    case 'add-place': openPlaceDialog({ dayId: day && day.id }); break;
    case 'edit-place': map.closePopup(); openPlaceDialog({ id }); break;
    case 'add-hotel': openPlaceDialog({ kind: 'hotel', dayId: day && day.id }); break;
    case 'edit-hotel': map.closePopup(); openPlaceDialog({ kind: 'hotel', id }); break;
    case 'focus-hotel': focusHotel(id); break;
    case 'pay-hotel': {
      const h = findHotel(id, t);
      const existing = t.expenses.find((e) => e.hotelId === id);
      if (existing) openExpenseDialog({ id: existing.id });
      else openExpenseDialog({ prefill: { title: `ที่พัก: ${h.name}`, amount: h.cost || '', cur: h.cur, category: 'hotel', dayId: h.dayId, hotelId: id } });
      break;
    }
    case 'del-place': {
      if (dlgKind === 'hotel') {
        const h = findHotel(editingPlaceId, t);
        if (!h || !confirm(`ลบที่พัก “${h.name}”?`)) break;
        t.hotels = t.hotels.filter((x) => x.id !== h.id);
        deleteFilesOf(h.id);
        t.expenses.forEach((e) => { if (e.hotelId === h.id) e.hotelId = null; });
        placeSaved = true;
        save(); $('#placeDlg').close(); renderAll(); toast('ลบที่พักแล้ว');
        break;
      }
      const r = findPlace(editingPlaceId, t);
      if (!r || !confirm(`ลบ “${r.p.name}”?`)) break;
      r.d.places.splice(r.pi, 1);
      deleteFilesOf(r.p.id);
      t.expenses.forEach((e) => { if (e.placeId === r.p.id) e.placeId = null; });
      placeSaved = true;
      save(); $('#placeDlg').close(); renderAll(); toast('ลบแล้ว');
      break;
    }
    case 'focus': focusPlace(id); break;
    case 'toggle-done': {
      const r = findPlace(id, t);
      r.p.done = !r.p.done;
      save(); renderAll(); break;
    }
    case 'pay-place': {
      const r = findPlace(id, t);
      const existing = t.expenses.find((e) => e.placeId === id);
      if (existing) openExpenseDialog({ id: existing.id });
      else openExpenseDialog({ prefill: { title: r.p.name, amount: r.p.cost || '', cur: r.p.cur, category: r.p.category, dayId: r.d.id, placeId: id } });
      break;
    }

    case 'loc-search': locSearch(); break;
    case 'loc-pick': {
      const x = searchResults[+el.dataset.i];
      if (x) applyFound({ lat: +x.lat, lng: +x.lon, name: x.name || x.display_name.split(',')[0] });
      break;
    }
    case 'loc-me': locateMe((lat, lng) => setPick(lat, lng)); break;
    case 'loc-clear': pick = null; refreshPick(); break;

    case 'map-filter': ui.mapFilter = el.dataset.day; renderMap(true); break;
    case 'map-fit': fitMap(); break;
    case 'map-locate':
      locateMe((lat, lng) => {
        if (meMarker) meMarker.remove();
        meMarker = L.circleMarker([lat, lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 })
          .addTo(map).bindPopup('คุณอยู่ที่นี่');
        map.setView([lat, lng], 15);
      });
      break;

    case 'add-expense': openExpenseDialog(); break;
    case 'edit-expense': openExpenseDialog({ id }); break;
    case 'del-expense':
      if (!confirm('ลบรายการนี้?')) break;
      deleteFilesOf(editingExpId);
      t.expenses = t.expenses.filter((e) => e.id !== editingExpId);
      expSaved = true;
      save(); $('#expDlg').close(); renderAll(); break;

    case 'del-member': {
      const used = t.expenses.some((e) => e.paidBy === id || e.to === id || (e.split || []).includes(id));
      if (used) { toast('ลบไม่ได้ — มีรายการค่าใช้จ่ายที่เกี่ยวกับคนนี้'); break; }
      t.members = t.members.filter((m) => m.id !== id);
      save(); renderAll(); break;
    }
    case 'settle': {
      const amount = +el.dataset.amount;
      if (!confirm(`${memberName(el.dataset.from, t)} โอนให้ ${memberName(el.dataset.to, t)} ${money(amount, t)} แล้วใช่ไหม?`)) break;
      t.expenses.push({ id: uid(), kind: 'settle', title: 'โอนคืน', amount, cur: t.currency, paidBy: el.dataset.from, to: el.dataset.to, createdAt: Date.now() });
      save(); renderAll(); toast('บันทึกการโอนแล้ว');
      break;
    }
    case 'del-settle':
      t.expenses = t.expenses.filter((e) => e.id !== id);
      save(); renderAll(); break;

    case 'add-file':
      fileTarget = { type: el.dataset.otype, id: el.dataset.oid };
      $('#fileInput').click();
      break;
    case 'open-file': openFile(id); break;
    case 'del-file': {
      const f = t.files.find((x) => x.id === viewingFileId);
      if (!f || !confirm(`ลบไฟล์ “${f.name}”?`)) break;
      deleteFileData(t, f);
      t.files = t.files.filter((x) => x.id !== f.id);
      save(); $('#fileDlg').close(); renderAll(); toast('ลบไฟล์แล้ว');
      break;
    }

    case 'check-del':
      t.checklist = t.checklist.filter((c) => c.id !== id);
      save(); renderPrep(); break;
    case 'check-preset': {
      const have = new Set(t.checklist.map((c) => c.text));
      CHECK_PRESET.filter((x) => !have.has(x)).forEach((text) => t.checklist.push({ id: uid(), text, done: false }));
      save(); renderPrep(); break;
    }
    case 'check-clear':
      t.checklist = t.checklist.filter((c) => !c.done);
      save(); renderPrep(); break;
  }
  $('#tripMenu').hidden = true;
}

/* ---------- global listeners ---------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) {
    if (!e.target.closest('#tripMenu')) $('#tripMenu').hidden = true;
    return;
  }
  if (el.tagName === 'A') return;
  handleAction(el, e);
});

document.addEventListener('change', (e) => {
  const t = trip();
  if (e.target.matches('.day-title')) {
    const d = findDay(e.target.dataset.day, t);
    if (d) { d.title = e.target.value.trim(); save(); renderDayFilter(); }
  } else if (e.target.dataset.check) {
    const c = t.checklist.find((x) => x.id === e.target.dataset.check);
    if (c) { c.done = e.target.checked; save(); renderPrep(); }
  } else if (e.target.closest('#tripForm') && ['currency', 'localCurrency'].includes(e.target.name)) {
    updateTripDlgHints();
  }
});

document.addEventListener('input', (e) => {
  const id = e.target.id;
  if (id === 'convLocal' || id === 'convHome') {
    const r = +e.target.closest('.conv-row').dataset.rate;
    if (!r) return;
    const v = +e.target.value;
    const other = $(id === 'convLocal' ? '#convHome' : '#convLocal');
    other.value = e.target.value === '' ? '' : String(Math.round((id === 'convLocal' ? v * r : v / r) * 100) / 100);
  } else if (e.target.closest('#placeForm') && ['cost', 'cur'].includes(e.target.name)) {
    updateConvHint('placeForm', 'cost', 'placeConv');
  } else if (e.target.closest('#expForm') && ['amount', 'cur'].includes(e.target.name)) {
    updateConvHint('expForm', 'amount', 'expConv');
  }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const id = e.target.id;
  if (id === 'placeForm') savePlace();
  else if (id === 'tripForm') saveTrip();
  else if (id === 'expForm') saveExpense();
  else if (id === 'checkForm') {
    const text = e.target.elements.text.value.trim();
    if (!text) return;
    trip().checklist.push({ id: uid(), text, done: false });
    save(); renderPrep();
    setTimeout(() => $('#checkForm input').focus(), 0);
  } else if (id === 'memberForm') {
    const name = e.target.elements.mname.value.trim();
    if (!name) return;
    trip().members.push({ id: uid(), name });
    save(); renderAll();
    setTimeout(() => $('#memberForm input').focus(), 0);
  }
});

$('#placeDlg').addEventListener('close', () => {
  if (!placeSaved && !editingPlaceId && deleteFilesOf(placeDraftId)) { save(); renderAll(); }
});
$('#expDlg').addEventListener('close', () => {
  if (!expSaved && !editingExpId && deleteFilesOf(expDraftId)) { save(); renderAll(); }
});
$('#fileDlg').addEventListener('close', () => { viewingFileId = null; $('#fileDlgBody').innerHTML = ''; });

$('#locQuery').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); locSearch(); }
});
$('#locQuery').addEventListener('paste', () => {
  setTimeout(() => { if (/^https?:\/\//i.test($('#locQuery').value.trim())) locSearch(); }, 0);
});

$('#tripSelect').addEventListener('change', (e) => {
  state.currentId = e.target.value;
  ui.mapFilter = 'all';
  persist();
  setSyncStatus('ok');
  renderAll(true);
  if (trip().cloud) syncTrip(trip().id);
});

$('#importFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (f) importFile(f);
  e.target.value = '';
});
$('#fileInput').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length && fileTarget) addFiles(files, fileTarget);
});

window.addEventListener('resize', () => map && map.invalidateSize());
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (h.startsWith('join=')) { history.replaceState(null, '', location.pathname); joinTrip(decodeURIComponent(h.slice(5))); }
});

/* ---------- boot ---------- */
if (!state.trips.some((t) => t.id === state.currentId)) state.currentId = state.trips[0].id;
state.trips.forEach(snapshot);
persist();
initMap();
renderAll(true);
(function route() {
  const h = location.hash.slice(1);
  if (h.startsWith('join=')) {
    history.replaceState(null, '', location.pathname);
    setView('plan');
    joinTrip(decodeURIComponent(h.slice(5)));
  } else {
    setView(['plan', 'map', 'hotel', 'budget', 'check'].includes(h) ? h : 'plan');
  }
})();
state.trips.forEach((t) => { if (t.cloud) syncTrip(t.id); });
startPolling();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
