// Torre de bolsillo · app del iPad para La Torre del Éter.
// La Torre del PC manda: deja estado.json en Google Drive (La Torre iPad) y aquí solo se registran intentos.
// Los intentos vuelven al PC como intentos-*.json; la Torre los aplica con sus reglas, una sola vez y en orden.
'use strict';

const FORMAT = 1;
const APPLIED = 'INCORPORADO';
const ERRORS = ['Signos', 'Exponentes', 'Constantes', 'Símbolos', 'Hipótesis', 'Unidades', 'Derivación', 'Aplicación', 'Selección', 'Cálculo', 'No recordada'];
const APPLICATION_ERRORS = ['Aplicación', 'Selección', 'Cálculo'];
const APPLICATION = [['NO_EVALUADA', 'Sin evaluar'], ['CORRECTA', 'Correcta'], ['PARCIAL', 'Parcial'], ['INCORRECTA', 'Incorrecta']];
const RATING = { COMPLETA: 'Completa', PARCIAL: 'Parcial', FALLO: 'No recordada o incorrecta' };

// ---------- Almacenamiento local (IndexedDB) ----------
const db = (() => {
  let open;
  const conn = () => open || (open = new Promise((resolve, reject) => {
    const req = indexedDB.open('torre-bolsillo', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const run = (mode, fn) => conn().then(d => new Promise((resolve, reject) => {
    const tx = d.transaction('kv', mode); const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req && req.result); tx.onerror = () => reject(tx.error);
  }));
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)) };
})();

const state = { snap: null, events: [], drafts: {}, notices: [] };
async function load() {
  state.snap = (await db.get('snap')) || null;
  state.events = (await db.get('events')) || [];
  state.drafts = (await db.get('drafts')) || {};
  state.notices = (await db.get('notices')) || [];
}
const save = () => Promise.all([db.set('events', state.events), db.set('drafts', state.drafts), db.set('notices', state.notices)]);

// ---------- Fechas ----------
const pad = n => String(n).padStart(2, '0');
const isoDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => isoDay(new Date());
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
const longDay = s => parseDay(s).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const stamp = () => { const d = new Date(); return isoDay(d).replace(/-/g, '') + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

function isRest(day) {
  const s = state.snap; if (!s) return false;
  if (s.RestDates.includes(day)) return true;
  const first = s.GeneratedAt.slice(0, 10);
  return day > addDays(first, 89) && parseDay(day).getDay() === 0;
}
function workday(day) { let d = day; for (let i = 0; i < 30 && isRest(d); i++) d = addDays(d, 1); return d; }

// ---------- Lo que se ve: estado del PC + intentos aún no incorporados ----------
const formula = ref => state.snap.Formulas.find(f => f.Ref === ref);
const pendingReview = key => state.events.some(e => e.Type === 'REVIEW' && e.Key === key);
const localStart = key => state.events.find(e => e.Type === 'START' && e.Key === key);

function catalogMode(key) {
  for (const f of state.snap.Formulas) for (const m of f.Modes) if (m.Key === key) return { f, m };
  return null;
}
function started(key) { return state.snap.Runes.some(r => r.Key === key) || !!localStart(key) || (catalogMode(key) || { m: {} }).m.Started; }

function runes() {
  const list = state.snap.Runes.map(r => ({ key: r.Key, mode: r.Mode, f: formula(r.Formula), root: r.Root, next: r.NextDate, steps: r.Steps }));
  for (const e of state.events.filter(e => e.Type === 'START')) {
    if (list.some(r => r.key === e.Key)) continue;
    const found = catalogMode(e.Key); if (!found) continue;
    list.push({ key: e.Key, mode: e.Mode, f: found.f, root: found.f.Root, next: workday(addDays(isoDay(new Date(e.At)), 1)), steps: 0, local: true });
  }
  return list.filter(r => r.f && r.steps < 3);
}
function dueRunes() {
  if (isRest(today())) return [];
  return runes().filter(r => r.next && r.next <= today() && !pendingReview(r.key))
    .sort((a, b) => a.next.localeCompare(b.next) || a.f.Formula.Priority.localeCompare(b.f.Formula.Priority));
}
// ---------- Hojas de Runas por tema (Torre 0.10.62) ----------
// La hoja entera vuelve en las fechas que pone la Torre del PC; aquí se recorre Runa a Runa y se devuelve en un solo intento.
const sheets = () => (state.snap && state.snap.Sheets) || [];
const sheetSent = topic => state.events.some(e => e.Type === 'SHEET' && e.Topic === topic);
const sheetDraft = topic => state.drafts['sheet:' + topic];
// El PC marca las hojas de hoy (dos como mucho). Si el estado es de otro día, se calculan aquí con la misma regla:
// las que ya han llegado a su fecha, Meteorología primero. En descanso no se propone ninguna, pero se pueden hacer.
const SHEETS_PER_DAY = 2;
function sheetsDoneToday() { const d = state.drafts['sheets-done']; return d && d.Day === today() ? d.Count : 0; }
function dueSheets() {
  if (isRest(today())) return [];
  const order = h => (h.Topic.includes('-MET-') ? '0' : '1') + h.Topic;
  const fresh = isoDay(new Date(state.snap.GeneratedAt)) === today();
  const open = sheets().filter(h => !sheetSent(h.Topic) && (h.Due || (!fresh && h.NextDate && h.NextDate <= today())));
  if (fresh) return open;
  return open.sort((a, b) => order(a).localeCompare(order(b))).slice(0, Math.max(0, SHEETS_PER_DAY - sheetsDoneToday()));
}

function blocked(f, m) {
  if (!m.Blocked) return null;
  // Una derivación desde P0 solo pide haber empezado la raíz: si la empezaste aquí, ya vale.
  if (f.Formula.Strategy === 'DERIVAR_DESDE_P0' && f.Root) {
    const root = formula(f.Root); const rm = root && root.Modes.find(x => x.Mode === m.Mode);
    if (rm && started(rm.Key)) return null;
  }
  return m.Blocked;
}

// ---------- Pintar ----------
const view = document.getElementById('view');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; }
function show(html, handlers) {
  view.replaceChildren(el(html));
  for (const [id, fn] of Object.entries(handlers || {})) { const node = view.querySelector('#' + id); if (node) node.addEventListener('click', guard(fn)); }
  window.scrollTo(0, 0); view.focus({ preventScroll: true });
}
function guard(fn) { return async ev => { try { await fn(ev); } catch (err) { alert(err.message || String(err)); } }; }
const button = (id, text, cls = '') => `<button type="button" class="action ${cls}" id="${id}">${esc(text)}</button>`;

function reference(f) {
  const d = f.Formula;
  return `<div class="reference"><img src="${f.Image}" alt="${esc(d.Expression)}"></div>
    <p class="muted small">Recorte original · ${esc(d.Source)} · ${esc(d.Locator)}</p>
    <p class="expression">${esc(d.Expression)}</p>
    <p class="guide">Condiciones: ${esc(d.Conditions)}
Variables y unidades: ${esc(d.Variables)}${d.Notes ? '\n' + esc(d.Notes) : ''}</p>`;
}

// ---------- Lienzo para el Apple Pencil ----------
// Tinta = { H: alto, S: [trazo] }, y cada trazo = [x, y, presión, x, y, presión…]. El ancho siempre son INK_W unidades,
// así el dibujo encaja igual con el iPad en vertical o en horizontal. Vive en el borrador y se borra al valorar la Runa.
// Lienzo oscuro, como el fondo de la app: tinta clara (--text) y cian de la Torre (--cyan). Un trazo cian lleva color = 1.
const INK_COLORS = ['#e9eff5', '#73d9e4'];
const INK_GRID = 24; // lado de los cuadritos del fondo (las líneas están en styles.css)
const INK_HOLD = 600; // milisegundos con el lápiz quieto para convertir el trazo en una recta
const INK_LAG = 6; // lo máximo que el trazo se queda por detrás del lápiz
const INK_STEADY = .28; // estabilización: 1 = sin filtro; cuanto más bajo, más firme y con más retraso
const INK_W = 720, INK_H = 420, INK_MORE = 240;
const hasInk = ink => !!ink && ink.S.length > 0;
const inkPad = () => `<div class="ink-tools" role="toolbar" aria-label="Herramientas del lienzo">
    <button type="button" class="chip" id="ink-pen" aria-pressed="true"><i class="swatch"></i>Lápiz</button>
    <button type="button" class="chip" id="ink-second" aria-pressed="false"><i class="swatch second"></i>Cian</button>
    <button type="button" class="chip" id="ink-eraser" aria-pressed="false">Goma</button>
    <button type="button" class="chip" id="ink-undo">Deshacer</button>
    <button type="button" class="chip" id="ink-clear">Borrar todo</button>
    <button type="button" class="chip" id="ink-more">Más espacio</button>
  </div><canvas class="ink" id="ink" role="img" aria-label="Lienzo para escribir la fórmula con el lápiz"></canvas>`;
const inkCopy = () => '<canvas class="ink still" id="ink-copy" role="img" aria-label="Lo que has escrito con el lápiz"></canvas>';

// Círculo relleno: Safari puede no pintar un trazo de longitud cero.
function inkDot(ctx, s, radius) { ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(s[0], s[1], radius, 0, 2 * Math.PI); ctx.fill(); }
// Un toque (el punto de una derivada, de una i, de un producto) casi no tiene recorrido ni presión: se guarda como un solo punto bien visible.
function inkTap(s) {
  let press = .5;
  for (let i = 0; i < s.length; i += 3) { if (Math.hypot(s[i] - s[0], s[i + 1] - s[1]) > 4) return s; press = Math.max(press, s[i + 2]); }
  return [s[0], s[1], press];
}
// Suavizado: curvas que pasan por los puntos medios, en vez de rectas de punto a punto.
function inkSegment(ctx, s, i) {
  const a = Math.max(0, i - 6), b = Math.max(0, i - 3);
  ctx.lineWidth = 1.2 + 2.6 * s[i + 2];
  if (!i) return inkDot(ctx, s, ctx.lineWidth / 2);
  ctx.beginPath(); ctx.moveTo((s[a] + s[b]) / 2, (s[a + 1] + s[b + 1]) / 2);
  ctx.quadraticCurveTo(s[b], s[b + 1], (s[b] + s[i]) / 2, (s[b + 1] + s[i + 1]) / 2); ctx.stroke();
}
// El último medio tramo, hasta donde se levantó el lápiz.
function inkTail(ctx, s) {
  const i = s.length - 3, b = Math.max(0, i - 3);
  ctx.beginPath(); ctx.moveTo((s[b] + s[i]) / 2, (s[b + 1] + s[i + 1]) / 2); ctx.lineTo(s[i], s[i + 1]); ctx.stroke();
}
function inkPaint(canvas, strokes, height) {
  const width = canvas.clientWidth; if (!width) return null;
  const scale = width / INK_W, dpr = window.devicePixelRatio || 1;
  canvas.style.height = height * scale + 'px'; const cell = Math.round(INK_GRID * scale * dpr) / dpr + 'px'; canvas.style.backgroundSize = cell + ' ' + cell;
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * scale * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = INK_COLORS[0];
  for (const s of strokes) { ctx.strokeStyle = INK_COLORS[s.color || 0]; if (s.length === 3) { inkDot(ctx, s, 1.4 + 1.6 * s[2]); continue; } for (let i = 0; i < s.length; i += 3) inkSegment(ctx, s, i); inkTail(ctx, s); }
  return ctx;
}
function inkWatch(canvas, paint) {
  let width = 0;
  new ResizeObserver(() => { if (canvas.clientWidth && canvas.clientWidth !== width) { width = canvas.clientWidth; paint(); } }).observe(canvas);
  paint();
}
function inkStill(ink) {
  const canvas = view.querySelector('#ink-copy'); if (!canvas) return;
  let bottom = 0;
  for (const s of ink.S) for (let i = 1; i < s.length; i += 3) bottom = Math.max(bottom, s[i]);
  inkWatch(canvas, () => inkPaint(canvas, ink.S, Math.min(ink.H, Math.max(80, bottom + 24))));
}
// Distancia del punto p al segmento a-b, para que la goma quite el trazo aunque pase entre dos puntos.
function inkDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function inkHit(s, x, y, radius) {
  for (let i = 0; i < s.length; i += 3) { const a = Math.max(0, i - 3); if (inkDistance(x, y, s[a], s[a + 1], s[i], s[i + 1]) <= radius) return true; }
  return false;
}

function inkEdit(draft, changed) {
  const canvas = view.querySelector('#ink'), tool = id => view.querySelector('#ink-' + id);
  const ink = draft.Ink || (draft.Ink = { H: INK_H, S: [] });
  const past = [];
  let ctx, color = 0, erasing = false, active = null, stroke = null, before = null, rubbed = null, raw = null, penAt = 0;
  let holdAt = null, holdTimer, freehand = null;
  const paint = () => { ctx = inkPaint(canvas, ink.S, ink.H) || ctx; };
  const sync = () => {
    tool('undo').disabled = !past.length && !ink.S.length; tool('clear').disabled = !ink.S.length;
    tool('pen').setAttribute('aria-pressed', !erasing && !color); tool('second').setAttribute('aria-pressed', !erasing && !!color); tool('eraser').setAttribute('aria-pressed', erasing);
    changed();
  };
  const commit = () => { sync(); return save(); };
  const spot = ev => {
    const box = canvas.getBoundingClientRect(), k = INK_W / box.width;
    return [Math.round((ev.clientX - box.left) * k * 10) / 10, Math.round((ev.clientY - box.top) * k * 10) / 10];
  };
  // Recta entre el principio y el final: se hace al dejar el lápiz quieto sin levantarlo, y después el extremo lo sigue.
  const lineTo = (x, y) => {
    const p = freehand[2 + 3 * Math.floor(freehand.length / 6)];
    stroke = [freehand[0], freehand[1], p, x, y, p]; raw.x = x; raw.y = y;
    paint(); ctx.strokeStyle = INK_COLORS[color]; inkSegment(ctx, stroke, 0); inkSegment(ctx, stroke, 3); inkTail(ctx, stroke);
  };
  const straighten = () => {
    if (!stroke || freehand || stroke.length < 6) return;
    let length = 0;
    for (let i = 3; i < stroke.length; i += 3) length = Math.max(length, Math.hypot(stroke[i] - stroke[0], stroke[i + 1] - stroke[1]));
    // Un punto, una coma o un trazo cerrado (un cero, una letra) no son una recta.
    if (length < 30 || Math.hypot(raw.x - stroke[0], raw.y - stroke[1]) < length / 2) return;
    freehand = stroke.concat([raw.x, raw.y, stroke[stroke.length - 1]]); lineTo(raw.x, raw.y);
  };
  const put = ev => {
    const [x, y] = spot(ev);
    if (erasing) {
      // La goma recorre también lo que hay entre dos posiciones, por si el lápiz va rápido.
      const [fx, fy] = rubbed || [x, y], steps = Math.max(1, Math.ceil(Math.hypot(x - fx, y - fy) / 6));
      let left = ink.S;
      for (let i = 1; i <= steps; i++) left = left.filter(s => !inkHit(s, fx + (x - fx) * i / steps, fy + (y - fy) * i / steps, 10));
      rubbed = [x, y];
      if (left.length !== ink.S.length) { ink.S = left; paint(); }
      return;
    }
    if (!holdAt || Math.hypot(x - holdAt[0], y - holdAt[1]) > 5) { holdAt = [x, y]; clearTimeout(holdTimer); holdTimer = setTimeout(straighten, INK_HOLD); }
    // Estabilización: cada punto avanza solo una parte hacia el lápiz, y así se filtra el temblor.
    const press = ev.pressure || .5, r = (v, m) => Math.round(v * m) / m;
    if (!raw) raw = { sx: x, sy: y, sp: press };
    raw.x = x; raw.y = y;
    // Nunca se queda a más de INK_LAG unidades del lápiz: así no redondea las letras escritas deprisa.
    const gap = Math.hypot(x - raw.sx, y - raw.sy), go = gap ? Math.max(INK_STEADY, 1 - INK_LAG / gap) : 0;
    raw.sx += (x - raw.sx) * go; raw.sy += (y - raw.sy) * go; raw.sp += (press - raw.sp) * INK_STEADY;
    const n = stroke.length;
    if (n && Math.hypot(raw.sx - stroke[n - 3], raw.sy - stroke[n - 2]) < .6) return;
    stroke.push(r(raw.sx, 10), r(raw.sy, 10), r(raw.sp, 100));
    inkSegment(ctx, stroke, n);
  };
  // Escriben el lápiz (y el ratón, en el PC). El dedo y la palma no pintan: el dedo desplaza la página.
  canvas.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'touch' || ev.button !== 0 || active !== null) return;
    ev.preventDefault(); active = ev.pointerId; penAt = Date.now(); before = ink.S; rubbed = raw = holdAt = freehand = null; stroke = erasing ? null : []; ctx.strokeStyle = INK_COLORS[color];
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* sin captura también se puede escribir */ }
    put(ev);
  });
  canvas.addEventListener('pointermove', ev => {
    if (ev.pointerId !== active) return;
    penAt = Date.now();
    if (freehand) return lineTo(...spot(ev));
    const all = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
    (all.length ? all : [ev]).forEach(put);
  });
  const end = guard(async ev => {
    if (ev.pointerId !== active) return;
    active = null; penAt = Date.now(); clearTimeout(holdTimer);
    if (stroke && stroke.length) {
      if (!freehand && stroke.length > 3) stroke.push(raw.x, raw.y, stroke[stroke.length - 1]);
      const done = inkTap(stroke);
      if (color) { done.color = color; if (freehand) freehand.color = color; }
      ink.S = ink.S.concat([done]); paint();
    }
    stroke = null;
    if (ink.S !== before) { past.push(before); if (freehand) past.push(before.concat([freehand])); await commit(); }
  });
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  // Safari no separa lápiz y dedo en touch-action: hay que frenar aquí el desplazamiento del lápiz y el de la palma mientras se escribe.
  const hold = ev => {
    const pen = Array.from(ev.changedTouches).some(t => t.touchType === 'stylus');
    if (ev.cancelable && (pen || active !== null || Date.now() - penAt < 1000)) ev.preventDefault();
  };
  canvas.addEventListener('touchstart', hold, { passive: false }); canvas.addEventListener('touchmove', hold, { passive: false });
  canvas.addEventListener('contextmenu', ev => ev.preventDefault());

  const click = (id, fn) => tool(id).addEventListener('click', guard(fn));
  click('pen', () => { erasing = false; color = 0; sync(); });
  click('second', () => { erasing = false; color = 1; sync(); });
  click('eraser', () => { erasing = true; sync(); });
  const undo = () => { if (!past.length && !ink.S.length) return; ink.S = past.length ? past.pop() : ink.S.slice(0, -1); paint(); return commit(); };
  click('undo', undo);
  // Toque con dos dedos = deshacer, como en Procreate. Tiene que ser corto y sin mover los dedos: si no, es desplazar, ampliar o la palma.
  const fingers = new Map();
  let tapAt = 0, tapMax = 0, tapOk = false;
  canvas.addEventListener('touchstart', ev => {
    if (!fingers.size) { tapAt = Date.now(); tapMax = 0; tapOk = active === null && tapAt - penAt > 150; }
    for (const t of ev.changedTouches) { if (t.touchType === 'stylus') tapOk = false; fingers.set(t.identifier, [t.clientX, t.clientY]); }
    tapMax = Math.max(tapMax, fingers.size);
  }, { passive: true });
  canvas.addEventListener('touchmove', ev => {
    for (const t of ev.changedTouches) { const p = fingers.get(t.identifier); if (p && Math.hypot(t.clientX - p[0], t.clientY - p[1]) > 12) tapOk = false; }
  }, { passive: true });
  canvas.addEventListener('touchend', guard(ev => {
    for (const t of ev.changedTouches) fingers.delete(t.identifier);
    if (!fingers.size && tapOk && tapMax === 2 && active === null && Date.now() - tapAt < 350) return undo();
  }));
  canvas.addEventListener('touchcancel', ev => { tapOk = false; for (const t of ev.changedTouches) fingers.delete(t.identifier); });
  click('clear', () => { past.push(ink.S); ink.S = []; paint(); return commit(); });
  click('more', () => { ink.H += INK_MORE; paint(); return commit(); });
  inkWatch(canvas, paint); sync();
}

function home() {
  document.getElementById('today').textContent = longDay(today());
  const s = state.snap;
  let html = '<h1>Hoy</h1>';
  for (const n of state.notices) html += `<div class="note bad"><strong>La Torre del PC no ha podido incorporar un intento</strong><br>${esc(n.what)}: ${esc(n.reason)}</div>`;
  if (state.notices.length) html += button('clear-notices', 'Entendido, quitar estos avisos', 'quiet');
  if (!s) {
    html += `<div class="note">Para empezar, carga tu estado. La Torre del PC lo deja en Google Drive, en la carpeta <strong>Opos › La Torre iPad</strong>, con el nombre <strong>estado.json</strong>, cada vez que se abre o se cierra.</div>`
      + button('load', 'CARGAR ESTADO', 'primary');
    return show(html, { load: pick });
  }
  const age = Math.round((parseDay(today()) - parseDay(isoDay(new Date(s.GeneratedAt)))) / 86400000);
  if (age >= 2) html += `<div class="note warn">Tu estado es del ${esc(longDay(isoDay(new Date(s.GeneratedAt))))}. Si has repasado Runas en el PC desde entonces, carga el estado nuevo para no repetir repasos.</div>`;
  if (isRest(today())) html += `<div class="note">Hoy es tu día de descanso, así que no te toca nada. Si te apetece, puedes hacer una hoja de Runas: cuenta igual.</div>`;

  const due = dueRunes();
  html += '<h2>Repasos de Runas</h2>';
  const drafted = due.find(r => state.drafts[r.key]);
  if (drafted) html += button('continue', 'CONTINUAR EL RECUERDO GUARDADO · ' + drafted.f.Formula.Name, 'primary');
  if (!due.length) html += `<p class="muted">${isRest(today()) ? 'Hoy no hay repasos.' : 'No te queda ningún repaso para hoy.'}</p>`;
  due.forEach((r, i) => { html += button('due-' + i, 'Recordar · ' + r.f.Formula.Name + ' · ' + r.mode); });
  const later = runes().filter(r => !due.some(d => d.key === r.key) && !pendingReview(r.key)).sort((a, b) => (a.next || '').localeCompare(b.next || ''));
  if (later.length) html += `<p class="muted small">Próximos: ${later.slice(0, 6).map(r => esc(r.f.Formula.Name) + ' (' + esc(r.mode) + ', ' + esc(longDay(r.next)) + ')').join(' · ')}</p>`;

  const due2 = dueSheets(), handlers2 = {};
  html += '<h2>Hojas de Runas por tema</h2>';
  if (!due2.length) html += `<p class="muted">${isRest(today()) ? 'Hoy no hay hojas.' : 'Hoy no te toca ninguna hoja.'}</p>`;
  due2.forEach((h, i) => { html += button('sheet-' + i, (sheetDraft(h.Topic) ? 'CONTINUAR LA HOJA · ' : 'HOJA DE RUNAS · ') + h.Name + ' · ' + h.Runes.length + ' Runas', 'primary'); handlers2['sheet-' + i] = () => sheet(h); });
  const others = sheets().filter(h => !due2.includes(h) && !sheetSent(h.Topic));
  if (others.length) {
    html += '<details><summary class="muted small">Hacer la hoja de otro tema ahora (cuenta como repaso de su hoja)</summary>';
    others.forEach((h, i) => { html += button('other-' + i, h.Name + ' · ' + h.Runes.length + ' Runas' + (h.NextDate ? (h.NextDate <= today() ? ' · te tocaba el ' : ' · vuelve el ') + longDay(h.NextDate) : '')); handlers2['other-' + i] = () => sheet(h); });
    html += '</details>';
  }

  if (!isRest(today())) html += '<h2>Estudiar</h2>' + button('catalog', 'Elegir fórmula · estudio libre');

  html += '<h2>Pasar al PC</h2>';
  const unsent = state.events.filter(e => !e.Exported).length, waiting = state.events.length - unsent;
  if (!state.events.length) html += '<p class="muted">No tienes intentos por pasar.</p>';
  else {
    html += `<p>${state.events.length === 1 ? 'Tienes 1 intento' : 'Tienes ' + state.events.length + ' intentos'} por incorporar a la Torre del PC.</p>`;
    if (waiting && !unsent) html += '<p class="muted small">Ya los guardaste en Drive. Cuando la Torre del PC los incorpore y cargues aquí el estado nuevo, desaparecerán. Puedes volver a guardarlos sin miedo: no se duplican.</p>';
    html += button('export', 'GUARDAR INTENTOS EN DRIVE', unsent ? 'primary' : '');
    html += '<p class="muted small">En el menú de compartir, elige «Guardar en Archivos» y la carpeta <strong>Google Drive › Mi unidad › Opos › La Torre iPad</strong>. La Torre del PC los incorpora al abrirse o con «Sincronizar con el iPad» en el Archivo de Runas.</p>';
  }

  html += '<h2>Estado</h2>' + `<p class="muted small">Estado del PC: ${esc(new Date(s.GeneratedAt).toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' }))}</p>` + button('load', 'Cargar estado nuevo');

  const handlers = { load: pick, catalog: catalog, export: exportEvents, 'clear-notices': async () => { state.notices = []; await save(); home(); } };
  Object.assign(handlers, handlers2);
  if (drafted) handlers.continue = () => recall(drafted);
  due.forEach((r, i) => { handlers['due-' + i] = () => recall(r); });
  show(html, handlers);
}

function catalog() {
  if (isRest(today())) return home();
  const list = state.snap.Formulas.filter(f => f.InCatalog)
    .sort((a, b) => a.Formula.Priority.localeCompare(b.Formula.Priority) || a.Formula.Area.localeCompare(b.Formula.Area) || a.Formula.Topic - b.Formula.Topic);
  let html = '<h1>Elegir fórmula</h1><p class="muted">Elige las fórmulas que quieras estudiar. Los repasos empiezan cuando confirmas que la has estudiado. La prioridad es una guía de estudio, no una predicción del examen.</p>';
  const handlers = {};
  list.forEach((f, i) => {
    const d = f.Formula;
    html += `<div class="card"><h3>${esc(d.Name)}</h3><p class="muted small"><span class="tag">${esc(d.Priority)}</span>${esc(d.Area)} ${esc(d.Topic)}</p>`;
    for (const m of f.Modes) {
      const id = 'f' + i + '-' + m.Mode, why = blocked(f, m);
      if (started(m.Key)) html += `<p class="muted small">${esc(m.Mode)}: ya está en tu estudio.</p>`;
      else if (why) html += `<p class="muted small">${esc(m.Mode)}: ${esc(why)}</p>`;
      else { html += button(id, 'Estudiar · ' + m.Mode); handlers[id] = () => study(f, m); }
    }
    html += '</div>';
  });
  html += button('back', 'Volver a Hoy', 'quiet'); handlers.back = home;
  show(html, handlers);
}

function study(f, m) {
  const d = f.Formula;
  let html = `<h1><span class="formula-name">${esc(d.Name)}</span> · ${esc(m.Mode)}</h1>` + reference(f)
    + `<p class="guide">Guía de estudio · ${esc(d.Priority)} · ${esc(d.Strategy.replace(/_/g, ' ').toLowerCase())}\nObjetivo: ${esc(d.Objective)}</p>`;
  const handlers = { back: catalog };
  if (started(m.Key)) html += '<div class="note">Ya está en tu estudio. Consultarla ahora no cuenta como repaso.</div>';
  else {
    html += '<div class="note">Cuando confirmes que la has estudiado, se programan los repasos a 1, 3 y 7 días. Si cae en descanso, pasa al siguiente día de estudio. Si fallas, el ciclo vuelve a empezar.</div>'
      + button('confirm', 'HE ESTUDIADO ESTA FÓRMULA · activar repasos', 'primary');
    handlers.confirm = async () => {
      state.events.push({ Id: uid(), Type: 'START', At: new Date().toISOString(), Key: m.Key, FormulaId: d.Id, Mode: m.Mode });
      await save(); home();
    };
  }
  html += button('back', 'Volver al catálogo', 'quiet');
  show(html, handlers);
}

function draftOf(r) { return state.drafts[r.key] || (state.drafts[r.key] = { Response: '', OnPaper: false, Help: false, Revealed: false, Errors: [], ApplicationRating: 'NO_EVALUADA' }); }

function recallHeader(r) {
  const d = r.f.Formula;
  let html = `<h1><span class="formula-name">${esc(d.Name)}</span> · ${esc(r.mode)}</h1><p class="muted">${esc(d.Strategy.replace(/_/g, ' ').toLowerCase())} · repasos: ${r.steps} de 3</p><p>${esc(r.f.Instruction)}</p>`;
  const root = r.root && formula(r.root);
  if (root) html += '<h2>Raíz de la derivación</h2>' + reference(root);
  html += `<p>${r.mode === 'TEST' ? 'Escribe de memoria la expresión, qué significa cada símbolo y cuándo se puede usar.'
    : 'Reconstruye la expresión y explica cómo la aplicarías a un caso de ' + esc(d.Family) + '. Indica hipótesis, variables y comprueba las unidades. Es un ejercicio abierto de planteamiento.'}</p>`;
  return html;
}

function recall(r) {
  if (isRest(today())) return home();
  const draft = draftOf(r);
  if (draft.Revealed) return compare(r);
  let html = recallHeader(r)
    + '<p class="muted">Escríbela aquí con el lápiz, o en papel y marca la casilla.</p>' + inkPad()
    + `<details ${draft.Response ? 'open' : ''}><summary class="muted">Prefiero teclearla</summary><textarea id="answer" aria-label="Tu recuerdo de la fórmula">${esc(draft.Response)}</textarea></details>`
    + `<label class="check"><input type="checkbox" id="paper" ${draft.OnPaper ? 'checked' : ''}> Lo he intentado en papel (también si no la recordé)</label>`
    + '<p class="error-box" id="problem"></p>'
    + button('reveal', 'COMPARAR CON LA REFERENCIA', 'primary')
    + (draft.Help ? '<div class="note bad">Has consultado la referencia: este intento cuenta con ayuda.</div>' + reference(r.f) : button('help', 'Ver la fórmula de referencia · cuenta como ayuda'))
    + button('later', 'Guardar y volver a Hoy', 'quiet');
  show(html, {
    reveal: async () => {
      keep(draft);
      if (!hasInk(draft.Ink) && !draft.OnPaper && !draft.Response.trim()) { view.querySelector('#problem').textContent = 'Intenta recordarla primero. Si no te sale, escribe «no la recuerdo».'; return; }
      draft.Revealed = true; await save(); compare(r);
    },
    help: async () => { keep(draft); draft.Help = true; await save(); recall(r); },
    later: async () => { keep(draft); await save(); home(); }
  });
  const answer = view.querySelector('#answer'), paper = view.querySelector('#paper');
  let timer;
  const autosave = () => { keep(draft); clearTimeout(timer); timer = setTimeout(save, 400); };
  answer.addEventListener('input', autosave); paper.addEventListener('change', autosave);
  inkEdit(draft, () => {});
}
function keep(draft) {
  const answer = view.querySelector('#answer'), paper = view.querySelector('#paper');
  if (answer) draft.Response = answer.value; if (paper) draft.OnPaper = paper.checked;
}

function compare(r) {
  const draft = draftOf(r);
  let html = recallHeader(r)
    + (hasInk(draft.Ink) ? '<h2>Tu respuesta</h2>' + inkCopy() : '')
    + (draft.OnPaper || draft.Response.trim() ? `<div class="note"><strong>Tu respuesta</strong> · ${draft.OnPaper ? 'Intento en papel. ' : ''}${esc(draft.Response)}</div>` : '')
    + '<h2>Referencia</h2>' + reference(r.f)
    + (draft.Help ? '<div class="note bad">Has consultado la referencia: este intento cuenta con ayuda.</div>' : '')
    + '<h2>Autoevaluación</h2><p class="muted">Compara la expresión, las hipótesis y el razonamiento. Tu valoración se guarda tal cual: la Torre no comprueba equivalencias algebraicas ni lo que hiciste en papel. Si la recordaste en parte o fallaste, marca qué tipo de error fue.</p>'
    + '<div class="chips" id="errors">' + ERRORS.map(e => `<button type="button" class="chip" aria-pressed="${draft.Errors.includes(e)}" data-error="${esc(e)}">${esc(e)}</button>`).join('') + '</div>';
  if (r.mode === 'PROBLEMAS') html += '<p>Aplicación al problema · se valora aparte del recuerdo de la fórmula</p><select id="application">'
    + APPLICATION.map(([code, text]) => `<option value="${code}" ${draft.ApplicationRating === code ? 'selected' : ''}>${text}</option>`).join('') + '</select>';
  html += '<p class="error-box" id="problem"></p>'
    + button('full', 'La recordé completa', 'primary') + button('part', 'La recordé en parte') + button('fail', 'No la recordé o me equivoqué')
    + button('later', 'Guardar la comparación para después', 'quiet');
  const finish = rating => async () => {
    const errors = draft.Errors;
    const ok = rating === 'COMPLETA' ? errors.every(e => APPLICATION_ERRORS.includes(e)) : errors.length > 0;
    if (!ok) {
      view.querySelector('#problem').textContent = rating === 'COMPLETA'
        ? 'Si la recordaste completa, solo puedes marcar errores de aplicación, selección o cálculo.'
        : 'Marca al menos un tipo de error.';
      return;
    }
    state.events.push({ Id: uid(), Type: 'REVIEW', At: new Date().toISOString(), Key: r.key, Response: draft.Response, OnPaper: draft.OnPaper || hasInk(draft.Ink), Help: draft.Help, Errors: errors.slice(), Rating: rating, ApplicationRating: draft.ApplicationRating });
    delete state.drafts[r.key]; await save(); result(r, rating, draft.Help);
  };
  show(html, { full: finish('COMPLETA'), part: finish('PARCIAL'), fail: finish('FALLO'), later: async () => { await save(); home(); } });
  if (hasInk(draft.Ink)) inkStill(draft.Ink);
  view.querySelectorAll('#errors .chip').forEach(chip => chip.addEventListener('click', async () => {
    const e = chip.dataset.error, on = !draft.Errors.includes(e);
    draft.Errors = on ? draft.Errors.concat(e) : draft.Errors.filter(x => x !== e);
    chip.setAttribute('aria-pressed', on); await save();
  }));
  const app = view.querySelector('#application');
  if (app) app.addEventListener('change', async () => { draft.ApplicationRating = app.value; await save(); });
}

function result(r, rating, help) {
  const cls = rating === 'COMPLETA' ? 'good' : 'bad';
  show(`<h1>Recuerdo registrado</h1><div class="note ${cls}">Autoevaluación: ${esc(RATING[rating])}${help ? ' · con ayuda' : ''}</div>
    <p>${rating === 'COMPLETA' && !help ? 'Si la Torre del PC lo confirma, sumará un repaso de 3.' : 'El ciclo de esta fórmula volverá a empezar.'} El próximo repaso lo calcula la Torre del PC cuando le pases tus intentos.</p>
    <p class="muted small">Este registro no da sellos ni cuenta para el dominio de los temas.</p>`
    + button('home', 'Volver a Hoy', 'primary'), { home });
}

function sheet(h) {
  const d = state.drafts['sheet:' + h.Topic] || (state.drafts['sheet:' + h.Topic] = { Index: 0, Revealed: false, Ratings: [] });
  if (d.Index >= h.Runes.length) return sheetEnd(h, d);
  const f = formula(h.Runes[d.Index]);
  if (!f) { d.Index++; save(); return sheet(h); }
  let html = `<h1>Hoja de Runas · ${esc(h.Name)}</h1><p class="muted">${d.Index + 1} de ${h.Runes.length}</p>`
    + `<h2><span class="formula-name">${esc(f.Formula.Name)}</span> · ${esc(f.Formula.Priority)}</h2>`;
  if (h.Failed.includes(f.Formula.Id)) html += '<div class="note bad">La fallaste en la hoja anterior.</div>';
  const handlers = { later: async () => { await save(); home(); } };
  if (!d.Revealed) {
    html += '<p class="muted">Escríbela aquí con el lápiz o en papel, con sus condiciones. Después compárala con la original. Si no la recuerdas, compárala igualmente.</p>' + inkPad()
      + button('reveal', 'LA HE ESCRITO EN PAPEL · COMPARAR', 'primary');
    handlers.reveal = async () => { d.Revealed = true; await save(); sheet(h); };
  } else {
    html += (hasInk(d.Ink) ? '<h2>Tu respuesta</h2>' + inkCopy() + '<h2>Original</h2>' : '<p>Compara lo que has escrito en papel con la original:</p>') + reference(f)
      + button('full', 'La recordé completa', 'primary') + button('part', 'La recordé en parte') + button('fail', 'No la recordé o me equivoqué');
    const rate = rating => async () => { d.Ratings.push({ FormulaId: f.Formula.Id, Rating: rating }); d.Index++; d.Revealed = false; delete d.Ink; await save(); sheet(h); };
    handlers.full = rate('COMPLETA'); handlers.part = rate('PARCIAL'); handlers.fail = rate('FALLO');
  }
  html += button('later', 'Guardar y volver a Hoy', 'quiet');
  show(html, handlers);
  if (d.Revealed) { if (hasInk(d.Ink)) inkStill(d.Ink); }
  else inkEdit(d, () => { view.querySelector('#reveal').textContent = hasInk(d.Ink) ? 'COMPARAR CON LA ORIGINAL' : 'LA HE ESCRITO EN PAPEL · COMPARAR'; });
}

async function sheetEnd(h, d) {
  state.events.push({ Id: uid(), Type: 'SHEET', At: new Date().toISOString(), Topic: h.Topic, Ratings: d.Ratings.slice() });
  state.drafts['sheets-done'] = { Day: today(), Count: sheetsDoneToday() + 1 };
  delete state.drafts['sheet:' + h.Topic]; await save();
  const failed = d.Ratings.filter(r => r.Rating !== 'COMPLETA');
  const name = id => { const f = state.snap.Formulas.find(x => x.Formula.Id === id); return f ? f.Formula.Name : id; };
  show(`<h1>Hoja de Runas · ${esc(h.Name)} · terminada</h1><p>${d.Ratings.length - failed.length} de ${d.Ratings.length} Runas recordadas completas.</p>`
    + (failed.length ? `<div class="note bad">Por repasar: ${failed.map(r => esc(name(r.FormulaId))).join(', ')}. La hoja volverá antes y estas Runas saldrán marcadas.</div>`
      : '<div class="note good">Todas completas.</div>')
    + '<p class="muted small">La fecha de la próxima hoja la pone la Torre del PC cuando le pases tus intentos.</p>'
    + button('home', 'Volver a Hoy', 'primary'), { home });
}

// ---------- Intercambio con Drive ----------
const picker = document.getElementById('picker');
function pick() { picker.value = ''; picker.click(); }
picker.addEventListener('change', guard(async () => {
  const file = picker.files[0]; if (!file) return;
  let snap;
  try { snap = JSON.parse(await file.text()); } catch { throw new Error('Este archivo no se puede leer. Elige el estado.json de la carpeta La Torre iPad.'); }
  if (snap && Array.isArray(snap.Events)) throw new Error('Este es un archivo de intentos. Elige el estado.json.');
  if (!snap || snap.Format !== FORMAT || !Array.isArray(snap.Formulas) || !Array.isArray(snap.Runes)) throw new Error('Este archivo no es un estado de la Torre, o es de otra versión.');
  if (state.snap && snap.GeneratedAt < state.snap.GeneratedAt && !confirm('Este estado es más antiguo que el que ya tienes. ¿Cargarlo de todos modos?')) return;
  const receipts = new Map((snap.Receipts || []).map(x => [x.Id, x.Result]));
  const names = new Map(snap.Formulas.flatMap(f => f.Modes.map(m => [m.Key, f.Formula.Name + ' · ' + m.Mode])).concat(snap.Runes.map(x => [x.Key, (snap.Formulas.find(f => f.Ref === x.Formula) || { Formula: { Name: x.Key } }).Formula.Name + ' · ' + x.Mode])));
  for (const e of state.events) {
    const res = receipts.get(e.Id);
    const sheetName = e.Type === 'SHEET' && (snap.Sheets || []).find(x => x.Topic === e.Topic);
    if (res && res !== APPLIED) state.notices.push({ what: (e.Type === 'SHEET' ? 'Hoja de Runas de ' + (sheetName ? sheetName.Name : e.Topic) : (e.Type === 'START' ? 'Empezar ' : 'Repaso de ') + (names.get(e.Key) || e.Key)) + ' (' + new Date(e.At).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) + ')', reason: res });
  }
  state.events = state.events.filter(e => !receipts.has(e.Id));
  state.snap = snap;
  await db.set('snap', snap); await save(); home();
}));

async function exportEvents() {
  if (!state.events.length) return;
  const batch = { Format: FORMAT, Device: 'iPad', ExportedAt: new Date().toISOString(), Events: state.events.map(({ Exported, ...e }) => e) };
  const name = 'intentos-' + stamp() + '.json';
  const file = new File([JSON.stringify(batch, null, 1)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); }
    catch (err) { if (err.name === 'AbortError') return; throw err; }
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  state.events.forEach(e => { e.Exported = true; }); await save(); home();
}

// ---------- Arranque ----------
document.getElementById('home-link').addEventListener('click', () => state.snap ? home() : null);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
load().then(home).catch(err => { view.textContent = 'No se ha podido abrir el almacenamiento del iPad: ' + err.message; });
