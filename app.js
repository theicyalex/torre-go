// La Torre Go (antes, Torre de bolsillo) · app del iPad para La Torre del Éter.
// La Torre del PC manda: deja estado.json en Google Drive (Opos › La Torre Go) y aquí solo se registran intentos.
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
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), del: k => run('readwrite', s => s.delete(k)) };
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

// torre-go-22 · «Hoy quiero estudiar»: lo elegido aquí manda hasta que la Torre lo recoja (entonces ya viene en RestDates).
const restChoice = day => state.events.filter(e => e.Type === 'DAY' && e.Day === day).slice(-1)[0];
function isRest(day) {
  const s = state.snap; if (!s) return false;
  const mine = restChoice(day); if (mine) return mine.Response === 'REST';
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
  const fresh = isoDay(new Date(state.snap.GeneratedAt)) === today() && !state.snap.RestDates.includes(today());  // preparado en descanso, el estado no trae hojas para hoy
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
// onLeave: al cambiar de pantalla. onHide: al salir de la app o bloquear el iPad.
let onLeave = null, onHide = null, atHome = false;
function showWork(html, handlers) {
  const top = window.scrollY, same = document.body.classList.contains('working');
  onLeave = null; show(html, handlers); document.body.classList.add('working');
  if (same) window.scrollTo(0, top);
}
function show(html, handlers) {
  const leave = onLeave; onLeave = onHide = null; atHome = false; if (leave) leave();
  document.body.classList.remove('working', 'wide', 'dashboard');
  uiNav();
  view.replaceChildren(el(html));
  // Con un lienzo delante, la barra de abajo queda bajo la mano: se quita para que un roce no te saque de la pantalla.
  document.body.classList.toggle('writing', !!view.querySelector('#ink')); palm.wrote = false;
  for (const [id, fn] of Object.entries(handlers || {})) { const node = view.querySelector('#' + id); if (node) node.addEventListener('click', guard(fn)); }
  window.scrollTo(0, 0); view.focus({ preventScroll: true });
}
function guard(fn) { return async ev => { try { await fn(ev); } catch (err) { alert(err.message || String(err)); } }; }
// torre-go-24 · Al escribir, la mano se apoya en la pantalla y rozaba los botones de debajo del lienzo (aviso del usuario, 20/12).
// Si en esta pantalla hay algo escrito con el lápiz, esos botones se pulsan con el lápiz; con el dedo, antes preguntan. Sin lápiz todo sigue igual.
const palm = { wrote: false, pen: 0, down: new WeakMap() };
const PALM_WAIT = 700; // milisegundos tras el último contacto del lápiz en los que un toque de la mano no cuenta
const palmButton = ev => document.body.classList.contains('writing') && ev.target.closest ? ev.target.closest('#view button.action, #view a.action') : null;
for (const type of ['pointerdown', 'pointermove', 'pointerup']) document.addEventListener(type, ev => {
  if (ev.pointerType === 'pen' && (type !== 'pointermove' || ev.buttons)) { palm.pen = Date.now(); if (type === 'pointerdown' && ev.target.id === 'ink') palm.wrote = true; }
  if (type === 'pointerdown') { const b = palmButton(ev); if (b) palm.down.set(b, { touch: ev.pointerType === 'touch', busy: Date.now() - palm.pen < PALM_WAIT }); }
}, { capture: true, passive: true });
document.addEventListener('click', ev => {
  const b = palmButton(ev), down = b && palm.down.get(b); if (!down) return;
  palm.down.delete(b);
  if (!palm.wrote || !down.touch || b.id === 'doubt-save') return;
  if (!down.busy && Date.now() - palm.pen >= PALM_WAIT && confirm('Has tocado «' + b.textContent.trim() + '» con el dedo o con la mano. ¿Seguir?')) return;
  ev.preventDefault(); ev.stopImmediatePropagation();
}, true);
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
// Lienzo oscuro, como el fondo de la app: tinta clara (--text) y cian de la Torre (--cyan). Un trazo cian lleva color = 1; la corrección de un problema, en carmesí, color = 2.
const INK_COLORS = ['#e9eff5', '#73d9e4', '#f0627c'];
const INK_GRID = 24; // lado de los cuadritos del fondo (las líneas están en styles.css)
const INK_HOLD = 600; // milisegundos con el lápiz quieto para convertir el trazo en una recta, un círculo o una elipse
const INK_LAG = 6; // lo máximo que el trazo se queda por detrás del lápiz
const INK_STEADY = .28; // estabilización: 1 = sin filtro; cuanto más bajo, más firme y con más retraso
const INK_W = 720, INK_H = 420, INK_MORE = 240;
const hasInk = ink => !!ink && ink.S.length > 0;
const inkCanvas = '<canvas class="ink" id="ink" role="img" aria-label="Lienzo para escribir con el lápiz"></canvas>';
// mode: «rune» (una Runa), «problem» (hojas de un problema) o «fix» (corregir encima, solo en carmesí).
const inkTools = mode => `<div class="ink-tools" role="toolbar" aria-label="Herramientas del lienzo">
    ${mode === 'fix' ? '<button type="button" class="chip" id="ink-pen" aria-pressed="true"><i class="swatch fix"></i>Corregir</button>' : `<button type="button" class="chip" id="ink-pen" aria-pressed="true"><i class="swatch"></i>Lápiz</button>
    <button type="button" class="chip" id="ink-second" aria-pressed="false"><i class="swatch second"></i>Cian</button>`}
    <button type="button" class="chip" id="ink-eraser" aria-pressed="false">Goma</button>
    <button type="button" class="chip" id="ink-lasso" aria-pressed="false">Lazo</button>
    <button type="button" class="chip" id="ink-undo">Deshacer</button>
    <button type="button" class="chip" id="ink-clear">${mode === 'rune' ? 'Borrar todo' : mode === 'fix' ? 'Borrar la corrección' : 'Borrar la hoja'}</button>
  </div>`;
// Debajo del lienzo, que es donde te quedas sin sitio (petición del usuario, 20/12/2026): en las Runas y en todas las correcciones.
const inkMore = '<button type="button" class="chip ink-more" id="ink-more">+ Más espacio para escribir</button>';
const inkPad = () => inkTools('rune') + inkCanvas + inkMore;
const inkFix = () => '<p class="muted">Corrige en carmesí sobre lo que has escrito.</p>' + inkTools('fix') + inkCanvas + inkMore;
// Corrección de una Runa: lo que escribiste, con carmesí encima, igual que en los problemas (idea del 19/12/2026).
const runeFix = ink => hasInk(ink) ? '<h2>Tu respuesta</h2>' + inkFix() : '';
const runeFixWire = draft => { if (hasInk(draft.Ink)) inkEdit(draft, () => {}, { fix: true }); };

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
function inkPaint(canvas, strokes, height, units = INK_W) {
  const width = canvas.clientWidth; if (!width) return null;
  const scale = width / units, dpr = window.devicePixelRatio || 1;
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

// opt.save: cómo se guarda; opt.fix: se escribe en carmesí y no se puede tocar lo que ya había.
function inkEdit(draft, changed, opt = {}) {
  const canvas = view.querySelector('#ink'), tool = id => view.querySelector('#ink-' + id); if (hasInk(draft.Ink)) palm.wrote = true;
  const ink = draft.Ink || (draft.Ink = { H: INK_H, S: [] });
  const past = [], units = ink.W || INK_W, store = opt.save || save, mine = s => !opt.fix || s.color === 2;
  let ctx, color = opt.fix ? 2 : 0, erasing = false, active = null, stroke = null, before = null, rubbed = null, raw = null, penAt = 0;
  let holdAt = null, holdTimer, freehand = null, still = null, shape = null;
  // Lazo: loop, lo que se está rodeando; chosen, los trazos elegidos; drag, el movimiento en curso.
  let lasso = false, loop = null, chosen = [], drag = null;
  const dashed = (points, close) => { ctx.save(); ctx.strokeStyle = '#c9a0ff'; ctx.lineWidth = 1.6; ctx.setLineDash([7, 5]); ctx.beginPath(); points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); if (close) ctx.closePath(); ctx.stroke(); ctx.restore(); };
  const frame = (dx = 0, dy = 0) => { const b = strokesBox(chosen), m = 10; dashed([[b.x0 - m + dx, b.y0 - m + dy], [b.x1 + m + dx, b.y0 - m + dy], [b.x1 + m + dx, b.y1 + m + dy], [b.x0 - m + dx, b.y1 + m + dy]], true); };
  const paint = () => { ctx = inkPaint(canvas, ink.S, ink.H, units) || ctx; if (ctx && chosen.length) frame(); };
  const copyOf = () => { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; c.getContext('2d').drawImage(canvas, 0, 0); return c; };
  const stamp = (img, dx = 0, dy = 0, wipe) => { const k = canvas.width / units; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); if (wipe) ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, dx * k, dy * k); ctx.restore(); };
  const drop = () => { const had = chosen.length; chosen = []; loop = drag = null; if (had) paint(); };
  const sync = () => {
    tool('undo').disabled = !past.length && !ink.S.some(mine); tool('clear').disabled = !ink.S.some(mine);
    tool('pen').setAttribute('aria-pressed', !erasing && !lasso && color !== 1); if (tool('second')) tool('second').setAttribute('aria-pressed', !erasing && !lasso && color === 1); tool('eraser').setAttribute('aria-pressed', erasing);
    tool('lasso').setAttribute('aria-pressed', lasso); tool('lasso').disabled = !lasso && !ink.S.some(mine); canvas.classList.toggle('lasso', lasso);
    changed();
  };
  const commit = () => { sync(); return store(); };
  const spot = ev => {
    const box = canvas.getBoundingClientRect(), k = units / box.width;
    return [Math.round((ev.clientX - box.left) * k * 10) / 10, Math.round((ev.clientY - box.top) * k * 10) / 10];
  };
  // Recta entre el principio y el final: se hace al dejar el lápiz quieto sin levantarlo, y después el extremo lo sigue.
  const pressOf = () => freehand[2 + 3 * Math.floor(freehand.length / 6)];
  const replace = next => {
    stroke = next;
    // La hoja se pinta una vez y después se copia: con una hoja llena, repintarla en cada movimiento iría a tirones.
    if (!still) { paint(); still = copyOf(); }
    stamp(still, 0, 0, true);
    ctx.strokeStyle = INK_COLORS[color]; for (let i = 0; i < stroke.length; i += 3) inkSegment(ctx, stroke, i); inkTail(ctx, stroke);
  };
  const lineTo = (x, y) => { const p = pressOf(); raw.x = x; raw.y = y; replace([freehand[0], freehand[1], p, x, y, p]); };
  // Círculo o elipse: al dejar el lápiz quieto sobre una curva cerrada. Si después lo mueves sin levantarlo, crece o encoge desde su centro.
  const roundTo = (x, y) => {
    raw.x = x; raw.y = y; const k = Math.max(.3, Math.min(4, Math.hypot(x - shape.x, y - shape.y) / shape.reach));
    replace(shapeStroke({ ...shape, a: shape.a * k, b: shape.b * k }, pressOf()));
  };
  const straighten = () => {
    if (!stroke || freehand || stroke.length < 6) return;
    const round = shapeEllipse(stroke.concat([raw.x, raw.y, stroke[stroke.length - 1]]));
    if (round) {
      freehand = stroke.concat([raw.x, raw.y, stroke[stroke.length - 1]]);
      shape = { ...round, reach: Math.max(8, Math.hypot(raw.x - round.x, raw.y - round.y)) }; return roundTo(raw.x, raw.y);
    }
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
      for (let i = 1; i <= steps; i++) left = left.filter(s => !mine(s) || !inkHit(s, fx + (x - fx) * i / steps, fy + (y - fy) * i / steps, 10));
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
  // Lazo: rodear elige; arrastrar desde dentro de lo elegido lo mueve; rodear otra cosa o tocar fuera lo cambia.
  const lassoDown = ev => {
    const [x, y] = spot(ev), b = strokesBox(chosen);
    if (chosen.length && x >= b.x0 - 14 && x <= b.x1 + 14 && y >= b.y0 - 14 && y <= b.y1 + 14) {
      const lifted = chosen, rest = ink.S.filter(s => !lifted.includes(s));
      ctx = inkPaint(canvas, lifted, ink.H, units); const lift = copyOf();
      ctx = inkPaint(canvas, rest, ink.H, units); drag = { x, y, dx: 0, dy: 0, b, lift, rest: copyOf() };
      stamp(lift); frame(); return;
    }
    drop(); still = null; loop = [[x, y]]; still = copyOf();
  };
  const lassoMove = ev => {
    const [x, y] = spot(ev);
    if (drag) {
      // Nunca se sale de la hoja.
      drag.dx = Math.max(-drag.b.x0, Math.min(units - drag.b.x1, x - drag.x)); drag.dy = Math.max(-drag.b.y0, Math.min(ink.H - drag.b.y1, y - drag.y));
      stamp(drag.rest, 0, 0, true); stamp(drag.lift, drag.dx, drag.dy); frame(drag.dx, drag.dy); return;
    }
    if (!loop) return; const last = loop[loop.length - 1]; if (Math.hypot(x - last[0], y - last[1]) < 3) return;
    loop.push([x, y]); stamp(still, 0, 0, true); dashed(loop);
  };
  const lassoUp = () => {
    if (drag) {
      const { dx, dy } = drag; drag = null;
      if (Math.hypot(dx, dy) >= 1) { const moved = new Map(chosen.map(s => [s, strokeMoved(s, dx, dy)])); ink.S = ink.S.map(s => moved.get(s) || s); chosen = Array.from(moved.values()); }
    } else if (loop) { if (loop.length > 3) chosen = ink.S.filter(s => mine(s) && lassoTakes(loop, s)); loop = null; }
    still = null; paint();
  };
  // Escriben el lápiz (y el ratón, en el PC). El dedo y la palma no pintan: el dedo desplaza la página.
  canvas.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'touch' || ev.button !== 0 || active !== null) return;
    ev.preventDefault(); active = ev.pointerId; penAt = Date.now(); before = ink.S; rubbed = raw = holdAt = freehand = still = shape = null; stroke = erasing || lasso ? null : []; ctx.strokeStyle = INK_COLORS[color];
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* sin captura también se puede escribir */ }
    if (lasso) return lassoDown(ev);
    put(ev);
  });
  canvas.addEventListener('pointermove', ev => {
    if (ev.pointerId !== active) return;
    penAt = Date.now();
    if (lasso) return lassoMove(ev);
    if (freehand) return shape ? roundTo(...spot(ev)) : lineTo(...spot(ev));
    const all = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
    (all.length ? all : [ev]).forEach(put);
  });
  const end = guard(async ev => {
    if (ev.pointerId !== active) return;
    active = null; penAt = Date.now(); clearTimeout(holdTimer);
    if (lasso) lassoUp();
    if (stroke && stroke.length) {
      if (!freehand && stroke.length > 3) stroke.push(raw.x, raw.y, stroke[stroke.length - 1]);
      const done = inkTap(stroke);
      if (color) { done.color = color; if (freehand) freehand.color = color; }
      ink.S = ink.S.concat([done]); still = null;
      // Solo falta rematar lo último: repintar la hoja entera en cada trazo la haría más lenta cuanto más escribes.
      ctx.strokeStyle = INK_COLORS[color]; if (done.length === 3) inkDot(ctx, done, 1.4 + 1.6 * done[2]); else if (!freehand) { inkSegment(ctx, done, done.length - 3); inkTail(ctx, done); }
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
  click('pen', () => { erasing = lasso = false; drop(); color = opt.fix ? 2 : 0; sync(); });
  if (tool('second')) click('second', () => { erasing = lasso = false; drop(); color = 1; sync(); });
  click('eraser', () => { erasing = true; lasso = false; drop(); sync(); });
  click('lasso', () => { lasso = true; erasing = false; sync(); });
  const undo = () => { if (!past.length && !ink.S.some(mine)) return; ink.S = past.length ? past.pop() : ink.S.filter((s, i) => i !== ink.S.map(mine).lastIndexOf(true)); chosen = []; paint(); return commit(); };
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
  click('clear', () => { chosen = []; past.push(ink.S); ink.S = ink.S.filter(s => !mine(s)); paint(); return commit(); });
  // Una hoja de problema crece como mucho la mitad: en el cuaderno en PDF cada hoja va en una página y, más larga, saldría diminuta.
  const more = tool('more'), top = ink.W ? SHEET_H * 1.5 : Infinity;
  if (more) {
    let palmTouch = false; more.hidden = ink.H >= top;
    more.addEventListener('pointerdown', ev => { palmTouch = ev.pointerType === 'touch' && Date.now() - palm.pen < PALM_WAIT; });
    click('more', () => { if (palmTouch) return; ink.H = Math.min(top, ink.H + (ink.W ? SHEET_H / 4 : INK_MORE)); more.hidden = ink.H >= top; paint(); return commit(); });
  }
  inkWatch(canvas, paint); sync();
}

// ---------- Problemas (Torre 0.10.118) ----------
// Enunciado → «EMPEZAR» → lienzo por hojas con cronómetro → solución → corrección en carmesí → resultado.
// Lo escrito vive aparte del resto (clave p:<problema> mientras está a medias, e:<intento> hasta pasar al PC), porque pesa más.
const SHEET_W = 1000, SHEET_H = 1360, MAX_SHEETS = 12;
const problems = () => (state.snap && state.snap.Problems) || [];
const problemSent = id => state.events.some(e => e.Type === 'PROBLEM' && e.Problem === id);
const problemOpen = id => !!state.drafts['problem:' + id];
const echoDue = p => p.Kind === 'ECO' && !isRest(today()) && p.NextDate <= today();
// Un Eco solo se hace cuando toca; lo demás, cualquier día.
const problemReady = p => !problemSent(p.Id) && (problemOpen(p.Id) || p.Kind !== 'ECO' || echoDue(p));
const clockText = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600); return (h ? h + ':' + pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + pad(s % 60); };
function badge(p) {
  if (p.Kind === 'ECO') return `<span class="badge echo">ECO · repaso ${Math.min(3, p.Step + 1)}/3</span>`;
  if (p.Kind === 'ADICIONAL') return '<span class="badge extra">ADICIONAL</span>';
  if (p.Kind === 'LIBRE') return '<span class="badge extra">PRÁCTICA LIBRE</span>';
  return p.Kind === 'REPETIR' ? '<span class="badge repeat">POR REPETIR</span>' : '<span class="badge new">PRIMERA VEZ</span>';
}
// ---------- Todos los problemas (Torre 0.10.140, petición del usuario del 20/12/2026) ----------
// La lista viene en el estado; las imágenes, en problemas.json, que se descarga una vez y solo se repite si cambia (clave bank:<tema>).
const bankItems = () => (state.snap && state.snap.AllProblems) || [];
// Último resultado, contando lo que la Torre aún no ha recogido.
const bankLast = x => { const e = state.events.filter(e => e.Type === 'PROBLEM' && e.Problem === x.Id).slice(-1)[0]; return e ? e.Rating : x.Last; };
const BANK_STATES = [['', 'Todos'], ['new', 'Sin hacer'], ['again', 'Por repetir'], ['good', 'Bien']];
const bankState = x => { const r = bankLast(x); return !r ? 'new' : r === 'CORRECTA' || r === 'INTENTADO' ? 'good' : 'again'; };
const problemKnown = id => problems().find(p => p.Id === id) || bankItems().find(p => p.Id === id);
// El problema con sus imágenes. Si es de los que tocan hoy, conserva su tipo; si no, es práctica libre: cuenta en la Sala, pero no adelanta un Eco.
async function problemFull(id) {
  const p = problems().find(x => x.Id === id); if (p) return problemReady(p) ? p : { ...p, Kind: 'LIBRE', Step: 0 };
  const x = bankItems().find(b => b.Id === id); if (!x) return null;
  const crop = ((await db.get('bank:' + x.Topic)) || {})[id];
  return crop ? { ...x, Kind: 'LIBRE', Step: 0, Statement: crop.S, Solution: crop.A } : null;
}
async function problemById(id) {
  const p = await problemFull(id);
  if (!p) throw new Error('Las imágenes de este problema aún no han llegado a este iPad. La Torre del PC las deja en la siguiente sincronización; después, sincroniza aquí.');
  return problem(p);
}
function bankAll(topic, filter = state.drafts['bank-filter'] || '') {
  const list = bankItems().filter(x => x.Topic === topic); if (!list.length) return practice('Problemas');
  const count = key => key ? list.filter(x => bankState(x) === key).length : list.length, handlers = { back: () => practice('Problemas') };
  let html = `<h1>${esc(list[0].TopicName)}</h1><p class="muted">Todos los problemas del tema. Los básicos son los que cuentan para llegar al sello; el resto es práctica extra. Los reservados para el reto del sello no salen hasta que lo apruebes.</p>`
    + `<div class="chips" role="toolbar" aria-label="Filtrar los problemas">${BANK_STATES.map(([key, name]) => `<button type="button" class="chip" data-bank="${key}" aria-pressed="${key === filter}">${name} · ${count(key)}</button>`).join('')}</div>`;
  const shown = list.filter(x => !filter || bankState(x) === filter), mark = { new: '<span class="badge new">SIN HACER</span>', again: '<span class="badge repeat">POR REPETIR</span>', good: '<span class="badge echo">BIEN</span>' };
  if (!shown.length) html += '<p class="muted">Ninguno con este filtro.</p>';
  for (const [title, mine] of [['Básicos', x => x.Basic], ['De la hoja de problemas', x => !x.Basic && x.Origin === 'HOJA'], ['De los apuntes', x => !x.Basic && x.Origin !== 'HOJA']]) {
    const part = shown.filter(mine); if (!part.length) continue;
    html += `<h2>${title} · ${part.length}</h2>`;
    part.forEach(x => { const id = 'all-' + list.indexOf(x); html += `<button type="button" class="action" id="${id}">${mark[bankState(x)]}${problemOpen(x.Id) ? '<strong>A medias · </strong>' : ''}${esc(x.Label)}${x.Exam ? ' · ' + esc(x.Exam) : ''}${x.HasSolution ? '' : ' · sin solución'}</button>`; handlers[id] = () => problemById(x.Id); });
  }
  show(html + button('back', 'Volver a Práctica', 'quiet'), handlers);
  view.querySelectorAll('[data-bank]').forEach(b => b.addEventListener('click', guard(async () => { state.drafts['bank-filter'] = b.dataset.bank; await save(); bankAll(topic, b.dataset.bank); })));
}
function bankHome(handlers) {
  const topics = [...new Set(bankItems().map(x => x.Topic))]; if (!topics.length) return '';
  let html = '<details><summary>Todos los problemas, por tema</summary>';
  topics.forEach((t, i) => { const mine = bankItems().filter(x => x.Topic === t), done = mine.filter(x => bankState(x) !== 'new').length; html += button('bank-' + i, mine[0].TopicName + ' · ' + done + ' intentados de ' + mine.length); handlers['bank-' + i] = () => bankAll(t); });
  return html + '</details>';
}
// Descarga de problemas.json. El archivo lo crea la app, porque en Drive solo ve los suyos, y la Torre lo rellena.
async function bankPull() {
  if (!cloud.bank) { const file = (await driveFind(`name = 'problemas.json' and '${cloud.folder}' in parents`)) || (await driveCreate('problemas.json', cloud.folder, '{}')); cloud.bank = file.id; cloud.bankMd5 = null; keepCloud(); }
  let info; try { info = await (await drive('drive/v3/files/' + cloud.bank + '?fields=md5Checksum,size,trashed')).json(); } catch (err) { if (err.status !== 404) throw err; }
  if (!info || info.trashed) { cloud.bank = null; keepCloud(); return; }
  if (Number(info.size) < 100 || info.md5Checksum === cloud.bankMd5) return;
  sync.text = 'Descargando los problemas…'; cloudPaint();
  const data = await (await drive('drive/v3/files/' + cloud.bank + '?alt=media')).json(); if (!data.Topics || data.Hash !== data.End) return;
  for (const t of Object.keys(data.Topics)) await db.set('bank:' + t, data.Topics[t]);
  cloud.bankMd5 = info.md5Checksum; keepCloud();
}
const shortTopic = p => p.TopicName.split(' · ')[0];   // «Física 3»
const problemButton = (id, p, topic) => `<button type="button" class="action" id="${id}">${badge(p)}${problemOpen(p.Id) ? '<strong>A medias · </strong>' : ''}${esc((topic ? shortTopic(p) + ' · ' : '') + p.Label)}</button>`;

function problemsHome(handlers) {
  const list = problems().filter(problemReady); let html = '<h2>Problemas</h2>';
  const open = list.filter(p => problemOpen(p.Id)).concat(bankItems().filter(x => problemOpen(x.Id) && !list.some(p => p.Id === x.Id)).map(x => ({ ...x, Kind: 'LIBRE', Step: 0 }))), echoes = list.filter(p => p.Kind === 'ECO' && !problemOpen(p.Id));
  open.concat(echoes).forEach((p, i) => { html += problemButton('now-' + i, p, true); handlers['now-' + i] = () => p.Statement ? problem(p) : problemById(p.Id); });
  const extras = list.filter(p => p.Kind === 'ADICIONAL' && !problemOpen(p.Id)), basic = p => p.Kind === 'NUEVO' || p.Kind === 'REPETIR';
  const topics = [...new Set(list.filter(basic).map(p => p.Topic))];
  topics.forEach((t, i) => {
    const mine = list.filter(p => p.Topic === t && basic(p)), first = mine.filter(p => p.Kind === 'NUEVO' && p.Ready !== false).length, again = mine.filter(p => p.Kind === 'REPETIR').length, wait = mine.length - first - again;
    html += button('topic-' + i, mine[0].TopicName + ' · ' + [first ? first + ' por primera vez' : '', again ? again + ' por repetir' : '', wait ? wait + ' tras sus retos' : ''].filter(Boolean).join(' · '));
    handlers['topic-' + i] = () => problemTopic(t);
  });
  if (extras.length) { html += button('extra', 'Problemas adicionales mezclados · ' + extras.length); handlers.extra = () => problem(extras[0]); }
  if (!list.length && !open.length) html += '<p class="muted">No te queda ningún problema básico por hacer.</p>';
  html += bankHome(handlers);
  // Los que aún no se han enviado se pueden volver a abrir. En cuanto salen hacia la Torre, ya no.
  const unsent = state.events.filter(e => e.Type === 'PROBLEM' && !e.Exported).map(e => ({ e, p: problemKnown(e.Problem) })).filter(x => x.p);
  if (unsent.length) html += '<details><summary class="muted small">Terminados sin enviar · volver a la corrección</summary>' + unsent.map((x, i) => button('reopen-' + i, shortTopic(x.p) + ' · ' + x.p.Label, 'quiet')).join('') + '</details>';
  unsent.forEach((x, i) => { handlers['reopen-' + i] = () => problemReopen(x.e.Id); });
  const later = problems().filter(p => p.Kind === 'ECO' && !problemSent(p.Id) && !problemReady(p)).sort((a, b) => a.NextDate.localeCompare(b.NextDate));
  if (later.length) html += `<p class="muted small">Próximos repasos de Ecos: ${later.slice(0, 4).map(p => esc(shortTopic(p) + ', ' + p.Label) + ' (' + (p.NextDate <= today() ? 'pendiente; hoy descansas' : esc(longDay(p.NextDate))) + ')').join('; ')}${later.length > 4 ? ' y ' + (later.length - 4) + ' más' : ''}.</p>`;
  return html;
}
function problemTopic(topic) {
  const list = problems().filter(p => p.Topic === topic && problemReady(p)), handlers = { back: home };
  if (!list.length) return home();
  let html = `<h1>${esc(list[0].TopicName)}</h1><p class="muted">Problemas básicos del tema.</p>`;
  for (const [kind, title] of [['ECO', 'Repasos de Ecos'], ['REPETIR', 'Por repetir'], ['NUEVO', 'Por primera vez']]) {
    const all = list.filter(p => p.Kind === kind), mine = all.filter(p => p.Ready !== false), wait = all.filter(p => p.Ready === false);
    const add = p => { const id = 'p' + list.indexOf(p); html += problemButton(id, p); handlers[id] = () => problem(p); };
    if (mine.length) { html += `<h2>${title}</h2>`; mine.forEach(add); }
    // Como en el estudio del tema: primero los retos del apartado y después sus problemas.
    if (wait.length) { html += `<details><summary class="muted">Más adelante · ${wait.length} que van después de los retos de su apartado</summary>`; wait.forEach(add); html += '</details>'; }
  }
  const all = bankItems().filter(x => x.Topic === topic).length;
  if (all) { html += button('all', 'Todos los problemas del tema · ' + all); handlers.all = () => bankAll(topic); }
  show(html + button('back', 'Volver a Hoy', 'quiet'), handlers);
}

// Cronómetro: solo suma mientras el problema está abierto y en marcha. Al salir, bloquear el iPad o cambiar de app, se pausa solo.
const clock = { work: null, since: 0, timer: null, lock: null };
const clockMs = work => work.Ms + (clock.work === work ? performance.now() - clock.since : 0);
function clockFold() { if (!clock.work) return; const now = performance.now(); clock.work.Ms += now - clock.since; clock.since = now; }
async function clockStart(work, tick) {
  clockStop(); clock.work = work; clock.since = performance.now();
  let n = 0; clock.timer = setInterval(() => { tick(); if (++n % 15 === 0) { clockFold(); saveWork(work); } }, 1000);
  try { const lock = await navigator.wakeLock.request('screen'); if (clock.work === work) clock.lock = lock; else lock.release(); } catch { /* sin bloqueo de pantalla, el cronómetro funciona igual */ }
}
function clockStop() {
  clockFold(); clearInterval(clock.timer); clock.work = null;
  if (clock.lock) { clock.lock.release().catch(() => {}); clock.lock = null; }
}
const saveWork = work => db.set('p:' + work.Id, work);
const newSheet = () => ({ W: SHEET_W, H: SHEET_H, S: [] });

async function problem(p) {
  const work = (await db.get('p:' + p.Id)) || { Id: p.Id, Ms: 0, StartedAt: null, Sheets: [newSheet()], Cur: 0, Revealed: false, Declared: false, Kind: p.Kind, Step: p.Step };
  if (work.Revealed) return problemFix(p, work);
  return work.StartedAt ? problemSolve(p, work) : problemIntro(p, work);
}
const crops = (list, alt) => list.map(src => `<div class="reference"><img src="${src}" alt="${esc(alt)}"></div>`).join('');
function problemHead(p, work) {
  return `<h1>${badge(Object.assign({}, p, { Kind: work.Kind, Step: work.Step }))}<span class="formula-name">${esc(p.Label)}</span></h1><p class="muted">${esc(p.TopicName)}${p.Exam ? ' · ' + esc(p.Exam) : ''}</p>`;
}
function problemIntro(p, work) {
  const plan = p.Origin === 'APUNTES';
  let html = problemHead(p, work) + crops(p.Statement, 'Enunciado') + (p.Note ? `<div class="note">${esc(p.Note)}</div>` : '')
    + (plan ? '<div class="note">Solo el planteamiento: está resuelto en los apuntes. Escribe el método y las ecuaciones de partida, sin hacer las cuentas.</div>' : '')
    + `<p class="muted">Léelo con calma: el tiempo empieza cuando pulses el botón. Referencia: ${p.Minutes} minutos.</p>`
    + button('start', 'EMPEZAR', 'primary') + (p.HasSolution ? button('peek', 'Ver la solución sin intentarlo', 'quiet') + ' ' : '') + button('back', 'Volver', 'quiet');
  show(html, {
    start: async () => { work.StartedAt = new Date().toISOString(); state.drafts['problem:' + p.Id] = true; await Promise.all([saveWork(work), save()]); problemSolve(p, work, true); },
    peek: async () => { work.Revealed = true; state.drafts['problem:' + p.Id] = true; await Promise.all([saveWork(work), save()]); problemFix(p, work); },
    back: () => p.Kind === 'ADICIONAL' ? home() : p.Kind === 'LIBRE' ? bankAll(p.Topic) : problemTopic(p.Topic)
  });
}
const sheetTabs = (work, add) => `<div class="ink-tools sheets">${work.Sheets.map((s, i) => `<button type="button" class="chip" data-sheet="${i}" aria-pressed="${i === work.Cur}">Hoja ${i + 1}</button>`).join('')}${add && work.Sheets.length < MAX_SHEETS ? '<button type="button" class="chip" id="sheet-add">Añadir hoja</button>' : ''}</div>`;
function wireSheets(work, again) {
  view.querySelectorAll('[data-sheet]').forEach(b => b.addEventListener('click', guard(async () => { work.Cur = Number(b.dataset.sheet); await saveWork(work); again(); })));
  const add = view.querySelector('#sheet-add');
  if (add) add.addEventListener('click', guard(async () => { work.Sheets.push(newSheet()); work.Cur = work.Sheets.length - 1; await saveWork(work); again(); }));
}
// Botones que enseñan u ocultan un panel de la barra fija (enunciado, solución).
function wirePanels(work) {
  view.querySelectorAll('[data-panel]').forEach(b => b.addEventListener('click', () => {
    const panel = view.querySelector('#' + b.dataset.panel), open = panel.hidden;
    view.querySelectorAll('.panel').forEach(x => { x.hidden = true; }); panel.hidden = !open;
    view.querySelectorAll('[data-panel]').forEach(x => x.setAttribute('aria-pressed', !view.querySelector('#' + x.dataset.panel).hidden));
    work.Panel = open ? b.dataset.panel : '';
  }));
}

function problemSolve(p, work, run) {
  studying(work.Kind === 'ECO' ? 'REPASO' : 'PROBLEMA');
  const running = run || clock.work === work;
  const paint = () => { const c = view.querySelector('#clock'); if (!c) return; const ms = clockMs(work); c.textContent = clockText(ms); c.classList.toggle('over', ms > p.Minutes * 60000); };
  const shown = work.Panel !== '';
  const html = `<div class="workbar"><div class="ink-tools"><span class="clock" id="clock"></span>
      <button type="button" class="chip" id="pause">${running ? 'Pausa' : 'CONTINUAR'}</button>
      <button type="button" class="chip" data-panel="statement" aria-pressed="${shown}">Enunciado</button>
      <span class="what">${badge(Object.assign({}, p, { Kind: work.Kind, Step: work.Step }))}${esc(p.Label)}</span></div>
    ${inkTools('problem')}<div class="panel" id="statement" ${shown ? '' : 'hidden'}>${crops(p.Statement, 'Enunciado')}${p.Note ? `<p class="muted small">${esc(p.Note)}</p>` : ''}</div></div>`
    + (running ? '' : '<div class="note">En pausa. Pulsa «CONTINUAR» para seguir escribiendo.</div>')
    + sheetTabs(work, true) + `<div class="${running ? '' : 'paused'}">${inkCanvas}</div>`
    + button('done', p.HasSolution ? 'HE TERMINADO · VER LA SOLUCIÓN' : 'HE TERMINADO · este problema no tiene solución en el material', 'primary')
    + button('leave', 'Guardar y salir', 'quiet');
  const again = () => problemSolve(p, work);
  showWork(html, {
    pause: async () => { if (clock.work === work) clockStop(); else await Promise.resolve(clockStart(work, paint)); await saveWork(work); again(); },
    done: async () => {
      clockStop(); work.Declared = true;
      if (!p.HasSolution) return finishProblem(p, work, 'INTENTADO', null);
      work.Revealed = true; work.Panel = 'solution'; await saveWork(work); problemFix(p, work);
    },
    leave: async () => { clockStop(); await saveWork(work); home(); }
  });
  if (running && clock.work !== work) clockStart(work, paint);
  else if (running) { clearInterval(clock.timer); clockStart(work, paint); }
  onLeave = () => { if (clock.work === work) { clockStop(); saveWork(work); } };
  onHide = () => { if (clock.work === work) { clockStop(); saveWork(work); again(); } };
  paint(); wirePanels(work); wireSheets(work, again);
  inkEdit({ Ink: work.Sheets[work.Cur] }, () => {}, { save: () => saveWork(work) });
}

function problemFix(p, work) {
  studying(work.Kind === 'ECO' ? 'REPASO' : 'PROBLEMA');
  const panel = work.Panel === undefined ? 'solution' : work.Panel, chip = (id, text) => `<button type="button" class="chip" data-panel="${id}" aria-pressed="${panel === id}">${text}</button>`;
  const written = work.Declared && work.Sheets.some(hasInk);
  const html = `<div class="workbar"><div class="ink-tools">${work.Ms ? `<span class="clock">${clockText(work.Ms)}</span>` : ''}${chip('solution', 'Solución')}${chip('statement', 'Enunciado')}
      <span class="what">${badge(Object.assign({}, p, { Kind: work.Kind, Step: work.Step }))}${esc(p.Label)}</span></div>
    ${written ? inkTools('fix') : ''}
    <div class="panel" id="solution" ${panel === 'solution' ? '' : 'hidden'}>${crops(p.Solution, 'Solución')}${p.Errata ? `<div class="note bad"><strong>Errata en la solución de TECAD</strong> · ${esc(p.Errata)}</div>` : ''}</div>
    <div class="panel" id="statement" ${panel === 'statement' ? '' : 'hidden'}>${crops(p.Statement, 'Enunciado')}</div></div>`
    + (written ? '<p class="muted">Compara y corrige en carmesí sobre lo que has escrito. Si te falta sitio, alarga la hoja o añade otra.</p>' + sheetTabs(work, true) + inkCanvas + inkMore : work.Declared ? '<p class="muted">No has escrito nada en el iPad. Compara con lo que hayas hecho en papel.</p>' : '')
    + (work.Declared ? '<h2>¿Cómo te ha salido?</h2>' + button('ok', 'Correcta', 'primary') + button('part', 'Parcial') + button('fail', 'Incorrecta') : button('seen', 'REGISTRAR · solución vista sin intentarlo', 'primary'))
    + doubtBox() + button('leave', 'Guardar y decidir después', 'quiet');
  const rate = rating => () => problemCause(p, work, rating);
  showWork(html, { ok: () => finishProblem(p, work, 'CORRECTA', null), part: rate('PARCIAL'), fail: rate('INCORRECTA'), seen: rate('VISTA'), leave: async () => { await saveWork(work); home(); } });
  wirePanels(work); wireSheets(work, () => problemFix(p, work));
  if (written) inkEdit({ Ink: work.Sheets[work.Cur] }, () => {}, { save: () => saveWork(work), fix: true });
  doubtWire(p.TopicName + ' · ' + p.Label + ' (' + p.Id + ')');
}
function problemCause(p, work, rating) {
  const list = (state.snap && state.snap.Causes) || [], handlers = { none: () => finishProblem(p, work, rating, null), back: () => problemFix(p, work) };
  let html = `<h1>¿Por qué no ha salido?</h1><p class="muted">${esc(p.Label)}. La causa ajusta su Eco.</p>`;
  list.forEach((c, i) => { html += button('cause-' + i, c.Name); handlers['cause-' + i] = () => finishProblem(p, work, rating, c.Code); });
  show(html + button('none', 'Prefiero no indicar la causa', 'quiet') + ' ' + button('back', 'Volver a la corrección', 'quiet'), handlers);
}
const plainSheet = s => ({ W: s.W, H: s.H, S: s.S.map(t => ({ C: t.color || 0, P: Array.from(t) })) });
// Deshace un problema registrado que aún no ha salido del iPad: vuelve a estar a medias, con lo escrito, para seguir con la corrección.
async function problemReopen(id) {
  const e = state.events.find(x => x.Id === id), p = e && (problems().find(x => x.Id === e.Problem) || await problemFull(e.Problem));
  if (!p || e.Exported || sync.running) throw new Error('Este problema ya se está enviando a la Torre y no se puede volver a abrir aquí.');
  const sheets = ((await db.get('e:' + id)) || []).map(s => ({ W: s.W, H: s.H, S: s.S.map(t => t.C ? Object.assign(t.P.slice(), { color: t.C }) : t.P.slice()) }));
  const work = { Id: p.Id, Ms: e.Seconds * 1000, StartedAt: e.StartedAt, Sheets: sheets.length ? sheets : [newSheet()], Cur: 0, Revealed: e.Rating !== 'INTENTADO', Declared: e.Rating !== 'VISTA' && e.Rating !== 'INTENTADO', Kind: e.Kind, Step: e.Step, Panel: e.Rating === 'INTENTADO' ? 'statement' : 'solution' };
  await saveWork(work);   // primero lo escrito: si algo falla después, no se pierde
  state.drafts['problem:' + p.Id] = true; state.events = state.events.filter(x => x !== e); await save(); await db.del('e:' + id);
  return problem(p);
}
async function finishProblem(p, work, rating, cause) {
  const id = uid(), seconds = rating === 'VISTA' ? 0 : Math.round(work.Ms / 1000);
  const ink = work.Sheets.filter(hasInk).map(plainSheet);
  await db.set('e:' + id, ink);   // primero lo escrito: si algo falla después, no se pierde
  state.events.push({ Id: id, Type: 'PROBLEM', At: new Date().toISOString(), StartedAt: work.StartedAt, Problem: p.Id, Topic: p.Topic, Rating: rating, Cause: cause, Kind: work.Kind, Step: work.Step, Seconds: seconds });
  delete state.drafts['problem:' + p.Id]; await save(); await db.del('p:' + p.Id);
  const name = { CORRECTA: 'Correcta', PARCIAL: 'Parcial', INCORRECTA: 'Incorrecta', VISTA: 'Solución vista', INTENTADO: 'Intentado' }[rating];
  const free = work.Kind === 'LIBRE', extra = work.Kind === 'ADICIONAL' && problems().find(x => x.Kind === 'ADICIONAL' && problemReady(x));
  const more = free ? true : work.Kind === 'ADICIONAL' ? !!extra : problems().some(x => x.Topic === p.Topic && x.Kind !== 'ADICIONAL' && problemReady(x));
  show(`<h1>Problema registrado</h1><div class="note ${rating === 'CORRECTA' || rating === 'INTENTADO' ? 'good' : 'bad'}">${esc(p.Label)} · ${name}${seconds ? ' · ' + clockText(seconds * 1000) : ''}</div>
    <p class="muted">Cuando pases tus intentos al PC, la Torre lo apuntará en la Sala de problemas y lo añadirá a tu cuaderno en PDF.</p>`
    + (more ? button('next', free ? 'Volver a todos los problemas' : extra ? 'Otro problema adicional' : 'Otro problema de ' + shortTopic(p), 'primary') : '') + button('home', 'Volver a Hoy', more ? '' : 'primary')
    + button('reopen', rating === 'INTENTADO' ? 'Aún no había terminado · volver al problema' : 'Aún no había terminado · volver a la corrección', 'quiet'), { next: () => free ? bankAll(p.Topic) : extra ? problem(extra) : problemTopic(p.Topic), home, reopen: () => problemReopen(id) });
}

// ---------- Retos de test (Torre 0.10.119) ----------
const retos = () => (state.snap && state.snap.Retos) || [];
const retoSent = r => r.Kind === 'NUEVO' && state.events.some(e => e.Type === 'LEG' && !e.Before && isReading(e.Unit) && e.Question === r.Question) || state.events.some(e => e.Type === 'RETO' && (e.Kind === 'TALLER') === (r.Kind === 'TALLER') && e.Question === r.Question && (e.EchoId || null) === (r.EchoId || null));
const retoReady = r => !retoSent(r) && (r.Kind !== 'ECO' || echoDue(r));
const retoGroup = r => r.Topic + '|' + (r.Apartado || '');
function retosHome(handlers) {
  const list = retos().filter(retoReady), echoes = list.filter(r => r.Kind === 'ECO'), fresh = list.filter(r => r.Kind === 'NUEVO'), workshop = list.filter(r => r.Kind === 'TALLER');
  let html = '<h2>Retos de test</h2>', later = '';
  if (echoes.length) { html += `<button type="button" class="action" id="reto-echo"><span class="badge echo">ECO</span>${echoes.length === 1 ? '1 pregunta que toca repasar' : echoes.length + ' preguntas que toca repasar'}</button>`; handlers['reto-echo'] = () => reto(() => retos().filter(r => r.Kind === 'ECO' && retoReady(r))); }
  [...new Set(fresh.map(retoGroup))].forEach((g, i) => {
    const mine = fresh.filter(r => retoGroup(r) === g);
    const line = button('reto-' + i, shortTopic(mine[0]) + ' · ' + mine[0].Title + ' · ' + (mine.length === 1 ? '1 reto' : mine.length + ' retos'));
    if (mine[0].Open === false) later += line; else html += line;
    handlers['reto-' + i] = () => { const next = () => retos().filter(r => retoGroup(r) === g && r.Kind === 'NUEVO' && retoReady(r)); return mine[0].Read || state.events.some(e => e.Type === 'RETO' && e.Kind === 'NUEVO' && retoGroup(e) === g) ? reto(next) : retoIntro(mine[0], mine.length, next); };
  });
  if (workshop.length) { html += button('taller', 'Taller de transferencia · ' + (workshop.length === 1 ? '1 pregunta mezclada' : workshop.length + ' preguntas mezcladas') + ', sin decir el tema'); handlers.taller = () => reto(() => retos().filter(r => r.Kind === 'TALLER' && retoReady(r))); }
  if (later) html += '<details><summary class="muted small">Apartados siguientes · se abren al cerrar el anterior, pero puedes adelantarlos</summary>' + later + '</details>';
  if (!list.length) html += '<p class="muted">No te queda ningún reto.</p>';
  return html;
}
function retoIntro(r, count, next) {
  show(`<h1>${esc(shortTopic(r))}</h1><h2>${esc(r.Title)}</h2><div class="note">Antes de los retos va la teoría: lee este apartado en el Grimorio de la Torre o en tus apuntes. Si los haces sin haberlo leído, los fallos no te dirán nada.</div>`
    + button('go', 'YA LO HE LEÍDO · hacer ' + (count === 1 ? 'el reto' : 'los ' + count + ' retos'), 'primary') + button('back', 'Volver a Hoy', 'quiet'), { go: () => reto(next), back: home });
}
// next: los que quedan por hacer del grupo; se vuelve a calcular después de cada respuesta.
function reto(next) {
  const left = next(), r = left[0]; if (!r) return home();
  studying(r.Kind === 'ECO' ? 'REPASO' : 'RETO');
  let pick = null; const work = {};   // lo escrito con el lápiz: se enseña en la corrección (petición del usuario, 17/12/2026)
  const workshop = r.Kind === 'TALLER';
  const html = `<h1>${workshop ? 'Taller de transferencia' : badge(r) + esc(shortTopic(r))}</h1><p class="muted">${workshop ? 'Reconoce tú qué herramienta necesitas' : esc(r.Kind === 'ECO' ? r.Label : r.Title + ' · ' + r.Label)}${r.Exam && !workshop && r.Exam !== r.Label ? ' · ' + esc(r.Exam) : ''} · ${left.length === 1 ? 'el último' : 'quedan ' + left.length}</p>`
    + crops(r.Image, 'Pregunta') + `<div class="choices" role="radiogroup" aria-label="Respuesta">${r.Choices.map((c, i) => `<button type="button" class="chip choice" role="radio" aria-checked="false" data-choice="${i}">${esc(c)}</button>`).join('')}</div>`
    + '<p class="error-box" id="problem"></p>' + button('check', 'COMPROBAR', 'primary')
    + '<p class="muted small">Para operar, si lo necesitas. Lo verás en la corrección.</p>' + inkPad() + button('back', 'Volver a Hoy', 'quiet');
  show(html, {
    check: async () => {
      if (pick === null) { view.querySelector('#problem').textContent = 'Elige una opción.'; return; }
      const event = { Id: uid(), Type: 'RETO', At: new Date().toISOString(), Topic: r.Topic, Apartado: r.Apartado || null, Question: r.Question, Kind: r.Kind, EchoId: r.EchoId || null, Mission: r.Mission || null, Response: r.Choices[pick], Cause: null };
      state.events.push(event); if (workshop && left.length === 1) finished('TRANSFER'); await save(); retoResult(r, event, next, work);
    },
    back: home
  });
  view.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => {
    pick = Number(b.dataset.choice); view.querySelectorAll('[data-choice]').forEach(x => x.setAttribute('aria-checked', x === b)); view.querySelector('#problem').textContent = '';
  }));
  inkEdit(work, () => {}, { save: async () => {} });
}
// Lo que escribiste con el lápiz antes de comprobar, encima de la solución. Se puede corregir en carmesí; no se guarda.
const inkShown = work => work && hasInk(work.Ink) ? '<h2>Lo que escribiste</h2>' + inkFix() : '';
// El aviso de «has tocado con la mano» solo hace falta si corriges algo aquí, no por lo escrito antes de comprobar.
const inkShownWire = work => { if (!inkShown(work)) return; inkEdit(work, () => {}, { save: async () => {}, fix: true }); palm.wrote = false; };
function retoResult(r, event, next, work) {
  const ok = event.Response === r.Answer, causes = (state.snap && state.snap.Causes) || [], more = next().length;
  let html = `<h1>${ok ? 'Respuesta correcta' : 'Respuesta incorrecta'}</h1><div class="note ${ok ? 'good' : 'bad'}">${ok ? 'La correcta es ' + esc(r.Answer) + '.' : 'Has elegido ' + esc(event.Response) + ' La correcta es ' + esc(r.Answer)}</div>` + (r.Kind === 'TALLER' ? `<p class="muted">Venía de ${esc(shortTopic(r))} · ${esc(r.Title || '')}</p>` : '') + crops(r.Image, 'Pregunta')
    + inkShown(work) + (r.Solution.length ? '<h2>Solución</h2>' + crops(r.Solution, 'Solución') : '');
  if (!ok) html += '<h2>¿Por qué la has fallado?</h2><p class="muted">Es opcional. La causa ajusta su Eco.</p><div class="chips" id="causes">' + causes.map(c => `<button type="button" class="chip" aria-pressed="${event.Cause === c.Code}" data-cause="${esc(c.Code)}">${esc(c.Name)}</button>`).join('') + '</div>';
  html += doubtBox() + (more ? button('next', 'SIGUIENTE', 'primary') + button('home', 'Volver a Hoy', 'quiet') : button('home', 'HECHO · volver a Hoy', 'primary'));
  show(html, { next: () => reto(next), home }); inkShownWire(work);
  doubtWire([shortTopic(r), r.Title, r.Label, r.Exam && r.Exam !== r.Label ? r.Exam : ''].filter(Boolean).join(' · ') + ' (' + r.Question + ')');
  openEvent = event; onLeave = () => { openEvent = null; };
  view.querySelectorAll('[data-cause]').forEach(b => b.addEventListener('click', guard(async () => {
    event.Cause = event.Cause === b.dataset.cause ? null : b.dataset.cause; await save();
    view.querySelectorAll('[data-cause]').forEach(x => x.setAttribute('aria-pressed', x.dataset.cause === event.Cause));
  })));
}

// ---------- Legislación (Torre 0.10.121) ----------
// Reto acumulativo de lo ya leído y tests antes y después de leer, con las reglas del PC. Antes de leer, un fallo no dice cuál era la buena.
// torre-go-27 · Lecturas de los apuntes (unidades 20 a 97, Torre 0.10.141): la teoría de otras asignaturas, con el mismo método. Antes de leer
// salen preguntas escritas desde los apuntes; después, las oficiales, que cuentan también como retos del tema.
const LEG_RETO = 98, LEG_ALL = 99, READING_FROM = 20;
const isReading = unit => unit >= READING_FROM && unit < LEG_RETO;
const readingOf = unit => (leg().Readings || []).find(r => r.Unit === unit);
const legSubject = unit => { const r = readingOf(unit); return r ? r.Subject : unit === LEG_RETO ? 'Reto acumulativo' : 'Legislación'; };
const leg = () => (state.snap && state.snap.Leg) || { Items: [], Read: [], Units: [], Tasks: [] };
const legItem = id => leg().Items.find(i => i.Id === id);
const legLocal = id => state.events.filter(e => e.Type === 'LEG' && e.Question === id).pop();
const legLast = i => { const e = legLocal(i.Id); return e ? e.Response === i.Answer : i.Last; };
function legReto() {
  const read = new Set(leg().Read.concat(state.events.filter(e => e.Type === 'LEG' && !e.Before && e.Unit < LEG_RETO).map(e => e.Unit)));
  const rank = i => { const last = legLast(i); return last === false ? 0 : last === true ? 2 : 1; };
  return leg().Items.filter(i => read.has(i.Unit) && !legLocal(i.Id) && (!i.NextDate || i.NextDate <= today())).sort((a, b) => rank(a) - rank(b));
}
function legTest(unit, before) {
  if (unit === LEG_ALL) return leg().Items.filter(i => !isReading(i.Unit));
  const rank = i => { const last = legLast(i); return last === false ? 1 : last === true ? 2 : 0; };
  return leg().Items.filter(i => i.Unit === unit && (!isReading(unit) || !!i.Before === before)).sort((a, b) => rank(a) - rank(b)).slice(0, before ? 10 : 15);
}
const legPhase = s => s.Unit === LEG_RETO ? 'Reto acumulativo' : s.Unit === LEG_ALL ? 'Test completo' : s.Before ? 'Antes de leer' : 'Después de leer';
const legDoneToday = (unit, before) => { const d = state.drafts['leg-done']; return !!d && d.Day === today() && d.List.includes(unit + '|' + before); };
function legHome(handlers) {
  let html = `<h2>${(leg().Readings || []).length ? 'Legislación y lecturas' : 'Legislación'}</h2>`, n = 0; const open = state.drafts.leg;
  const add = (text, fn, primary) => { const id = 'leg-' + n++; html += button(id, text, primary ? 'primary' : ''); handlers[id] = fn; };
  if (open) add(`SEGUIR · ${legPhase(open)} · pregunta ${open.Index + 1} de ${open.Ids.length}`, () => legQuestion(), true);
  const reto = legReto(); if (reto.length) add(`Reto acumulativo · ${reto.length === 1 ? '1 pregunta' : reto.length + ' preguntas'} de lo que ya has leído`, () => legStart(LEG_RETO, false, 'Reto acumulativo · lo que ya has leído', reto));
  for (const t of leg().Tasks.filter(t => t.Date === today() && t.Unit !== LEG_RETO && !legDoneToday(t.Unit, t.Before))) {
    const list = legTest(t.Unit, t.Before); if (list.length) add(`Hoy · ${t.Title.replace(/^Legislación · /, '')} · ${list.length} preguntas`, () => legStart(t.Unit, t.Before, t.Title.replace(/^Legislación · /, ''), list));
  }
  if (!n) html += '<p class="muted">Hoy no te toca ninguna pregunta.</p>';
  const choose = (name, unit, size) => {
    html += `<p class="muted small">${esc(name)} · ${size}</p><div class="row">`;
    for (const before of [true, false]) { const id = 'leg-' + n++; html += `<button type="button" class="chip" id="${id}">${before ? 'Antes de leer' : 'Después de leer'}</button>`; handlers[id] = () => legStart(unit, before, name, legTest(unit, before)); }
    html += '</div>';
  };
  if ((leg().Readings || []).length) {
    html += '<details><summary class="muted small">Elegir una lectura de los apuntes</summary>';
    for (const r of leg().Readings) choose(r.Subject + ' · ' + r.Title, r.Unit, `${legTest(r.Unit, true).length} antes y ${legTest(r.Unit, false).length} después<br>${esc(r.Pages)}`);
    html += '</details>';
  }
  html += '<details><summary class="muted small">Elegir los artículos</summary>';
  leg().Units.forEach((name, unit) => {
    const total = leg().Items.filter(i => i.Unit === unit).length; if (!total) return;
    choose(name, unit, total === 1 ? '1 pregunta' : total + ' preguntas');
  });
  return html + '</details>';
}
async function legStart(unit, before, title, list) {
  if (state.drafts.leg && !confirm('Tienes otro test de lectura a medias. Lo respondido se conserva. ¿Empezar este?')) return;
  state.drafts.leg = { Unit: unit, Before: before, Title: title, Ids: list.map(i => i.Id), Index: 0, Wrong: [] }; await save(); legQuestion();
}
const legBody = i => i.Extra ? `<div class="note law">${esc(i.Text)}</div>` : crops(i.Image, 'Pregunta');
function legQuestion() {
  const s = state.drafts.leg; if (!s) return home();
  while (s.Index < s.Ids.length && !legItem(s.Ids[s.Index])) s.Index++;
  if (s.Index >= s.Ids.length) return legEnd();
  studying('LEG');
  const i = legItem(s.Ids[s.Index]); let pick = null;
  show(`<h1>${esc(legSubject(i.Unit))}</h1><p class="muted">${esc(legPhase(s))} · ${esc(s.Title)} · ${s.Index + 1} de ${s.Ids.length}</p><p class="muted small">${esc(i.Label)}</p>` + legBody(i)
    + `<div class="choices ${i.Extra ? 'long' : ''}" role="radiogroup" aria-label="Respuesta">${'abcd'.slice(0, i.Options).split('').map((c, k) => `<button type="button" class="chip choice" role="radio" aria-checked="false" data-choice="${c}">${c})${i.Extra ? ' ' + esc(i.Choices[k]) : ''}</button>`).join('')}</div><p class="error-box" id="problem"></p>`
    + button('check', 'COMPROBAR', 'primary') + button('back', 'Dejarlo para luego', 'quiet'), {
    check: async () => {
      if (!pick) { view.querySelector('#problem').textContent = 'Elige una opción.'; return; }
      state.events.push({ Id: uid(), Type: 'LEG', At: new Date().toISOString(), Question: i.Id, Unit: s.Unit, Before: s.Before, Response: pick });
      if (pick !== i.Answer) s.Wrong.push(i.Id); s.Index++; await save(); legResult(s, i, pick);
    }, back: home });
  wireChoices(v => { pick = v; });
}
function wireChoices(fn) {
  view.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => { view.querySelectorAll('[data-choice]').forEach(x => x.setAttribute('aria-checked', x === b)); const box = view.querySelector('#problem'); if (box) box.textContent = ''; fn(b.dataset.choice); }));
}
function legResult(s, i, pick) {
  const ok = pick === i.Answer, text = c => c + ')' + (i.Extra ? ' ' + i.Choices['abcd'.indexOf(c)] : '');
  const line = ok ? 'La correcta es ' + text(i.Answer) : s.Before ? 'Has elegido ' + text(pick) : 'Has elegido ' + text(pick) + ' La correcta es ' + text(i.Answer);
  const where = ok ? 'Está en ' + i.Article + '.' : s.Before ? 'No te digo cuál es: búscalo al leer en ' + i.Article + '.' : 'Búscalo en el texto (' + i.Article + '), márcalo y entiende por qué has fallado.';
  show(`<h1>${ok ? 'Respuesta correcta' : 'Respuesta incorrecta'}</h1><div class="note ${ok ? 'good' : 'bad'}">${esc(line)}</div><p>${esc(where)}</p>` + (i.Explain && !s.Before ? `<div class="note">${esc(i.Explain)}</div>` : '') + legBody(i) + doubtBox() + button('next', s.Index < s.Ids.length ? 'SIGUIENTE' : 'VER EL RESULTADO', 'primary') + button('home', 'Dejarlo para luego', 'quiet'), { next: legQuestion, home });
  doubtWire(legSubject(i.Unit) + ' · ' + i.Label + ' · ' + i.Article + ' (' + i.Id + ')');
}
async function legEnd() {
  const s = state.drafts.leg, wrong = s.Wrong.map(legItem).filter(Boolean), done = state.drafts['leg-done'];
  state.drafts['leg-done'] = { Day: today(), List: (done && done.Day === today() ? done.List : []).concat(s.Unit + '|' + s.Before) }; delete state.drafts.leg;
  finished(s.Unit === LEG_RETO ? 'L:reto' : s.Unit === LEG_ALL ? 'L:completo' : 'L:' + s.Unit + (s.Before ? ':antes' : '')); await save();
  show(`<h1>${esc(legPhase(s))} · hecho</h1><p>${esc(s.Title)}</p><div class="note ${wrong.length ? '' : 'good'}">${s.Ids.length - wrong.length} de ${s.Ids.length} correctas</div>`
    + (wrong.length ? `<h2>${s.Before ? 'Al leer, fíjate en' : 'Busca cada fallo en el texto'}</h2><ul>${wrong.map(i => `<li>${esc(i.Article)} · ${esc(i.Extra && isReading(i.Unit) ? i.Text : i.Label)}${s.Before ? '' : ' · correcta: ' + esc(i.Answer)}</li>`).join('')}</ul>` : '')
    + `<p class="muted small">${state.snap && state.snap.Study ? 'Si es una tarea del plan, la Torre la marcará como hecha al sincronizar.' : 'Si es una tarea del plan, márcala como hecha en la Torre.'}</p>` + button('home', 'Volver a Hoy', 'primary'), { home });
}

// ---------- Repaso antes del sello ----------
const repasos = () => ((state.snap && state.snap.Repasos) || []).filter(r => !state.events.some(e => e.Type === 'REPASO' && e.Topic === r.Topic));
function repaso(r, index = 0, right = 0) {
  if (index >= r.Items.length) return repasoEnd(r, right);
  studying('REPASO');
  const q = r.Items[index]; let pick = null;
  show(`<h1>Repaso antes del sello</h1><p class="muted">${esc(shortTopic(r))} · ${index + 1} de ${r.Items.length} · Sin releer: contesta de memoria. No abre Ecos.</p>` + crops(q.Image, 'Pregunta')
    + `<div class="choices" role="radiogroup" aria-label="Respuesta">${q.Choices.map(c => `<button type="button" class="chip choice" role="radio" aria-checked="false" data-choice="${esc(c)}">${esc(c)}</button>`).join('')}</div><p class="error-box" id="problem"></p>` + button('check', 'COMPROBAR', 'primary') + button('back', 'Dejarlo para luego · no cuenta', 'quiet'), {
    check: () => {
      if (!pick) { view.querySelector('#problem').textContent = 'Elige una opción.'; return; }
      const ok = pick === q.Answer;
      show(`<h1>${ok ? 'Respuesta correcta' : 'Respuesta incorrecta'}</h1><div class="note ${ok ? 'good' : 'bad'}">${ok ? 'La correcta es ' + esc(q.Answer) : 'Has elegido ' + esc(pick) + ' La correcta es ' + esc(q.Answer)}</div>` + (ok ? '' : `<p>Es del ${esc((q.Title || '').replace(/^A/, 'a'))}. Repásalo antes del sello.</p>` + crops(q.Solution, 'Solución')) + doubtBox() + button('next', index + 1 < r.Items.length ? 'SIGUIENTE' : 'TERMINAR EL REPASO', 'primary'), { next: () => repaso(r, index + 1, right + (ok ? 1 : 0)) });
      doubtWire(shortTopic(r) + ' · repaso antes del sello, pregunta ' + (index + 1) + (q.Question ? ' (' + q.Question + ')' : ''));
    }, back: home });
  wireChoices(v => { pick = v; });
}
async function repasoEnd(r, right) {
  state.events.push({ Id: uid(), Type: 'REPASO', At: new Date().toISOString(), Topic: r.Topic, Right: right, Total: r.Items.length }); await save();
  show(`<h1>Repaso hecho</h1><div class="note ${right === r.Items.length ? 'good' : ''}">${right} de ${r.Items.length} retos recordados</div><p>Ahora, la hoja de Runas del tema, si tiene. El sello, mañana o pasado.</p>` + button('home', 'Volver a Hoy', 'primary'), { home });
}

// ---------- Consolidar el sello y repasos largos (Torre 0.10.122) ----------
// Cada repaso se hace entero y vuelve en un solo intento. Si se deja a medias, sigue donde estaba.
const longDue = x => !isRest(today()) && x.NextDate <= today();
const units = () => ((state.snap && state.snap.Units) || []).filter(u => !state.events.some(e => e.Type === 'UNIT' && e.Key === u.Id));
const longRunes = () => ((state.snap && state.snap.LongRunes) || []).filter(r => formula(r.Formula) && !state.events.some(e => e.Type === 'LONGRUNE' && e.Key === r.Key));
const unitKey = u => 'unit:' + u.Id + ':' + u.Token;
const unitTitle = u => u.Hidden ? 'sin indicar el tema' : u.Title.replace(/ · sello del tema$/, '');
function retentionHome(handlers) {
  const now = units().filter(longDue), runes = longRunes().filter(longDue); let html = '';
  now.forEach((u, i) => {
    html += `<button type="button" class="action" id="unit-${i}"><span class="badge echo">REPASO</span>${state.drafts[unitKey(u)] ? '<strong>A medias · </strong>' : ''}Sello de ${esc(unitTitle(u))} · ${esc(u.Label)} · ${u.Items.length === 1 ? '1 pregunta' : u.Items.length + ' preguntas'}</button>`;
    handlers['unit-' + i] = () => unitQuestion(u);
  });
  if (runes.length) { html += `<button type="button" class="action" id="long-runes"><span class="badge echo">REPASO</span>Runas a largo plazo · ${runes.length === 1 ? '1 Runa' : runes.length + ' Runas'}</button>`; handlers['long-runes'] = () => longRune(); }
  const later = units().filter(u => !longDue(u)).sort((a, b) => a.NextDate.localeCompare(b.NextDate))[0];
  if (later) html += `<p class="muted small">Próximo repaso de un sello: ${esc(unitTitle(later))}, ${later.NextDate <= today() ? 'pendiente; hoy descansas' : esc(longDay(later.NextDate))}.</p>`;
  return html ? '<h2>Repasos a largo plazo</h2>' + html : '';
}
function unitQuestion(u) {
  const d = state.drafts[unitKey(u)] || { Answers: [] }, q = u.Items[d.Answers.length];
  if (!q) return unitEnd(u, d);
  studying('REPASO');
  let pick = null; const work = {};
  show(`<h1>${u.Phase === 'LARGO' ? 'Repaso largo' : 'Consolidar el sello'}</h1><p class="muted">${esc(unitTitle(u))} · ${esc(u.Label)} · ${d.Answers.length + 1} de ${u.Items.length} · sin pistas</p>` + crops(q.Image, 'Pregunta')
    + `<div class="choices" role="radiogroup" aria-label="Respuesta">${q.Choices.map(c => `<button type="button" class="chip choice" role="radio" aria-checked="false" data-choice="${esc(c)}">${esc(c)}</button>`).join('')}</div><p class="error-box" id="problem"></p>`
    + button('check', 'COMPROBAR', 'primary') + '<p class="muted small">Para operar, si lo necesitas. Lo verás en la corrección.</p>' + inkPad() + button('back', 'Dejarlo para luego', 'quiet'), {
    check: async () => {
      if (!pick) { view.querySelector('#problem').textContent = 'Elige una opción.'; return; }
      const ok = pick === q.Answer, a = { Question: q.Question, Response: pick, Cause: null, Outcome: ok || u.Phase !== 'LARGO' ? null : 'SIGNIFICATIVO' };
      d.Answers.push(a); state.drafts[unitKey(u)] = d; await save(); unitResult(u, q, a, ok, work);
    }, back: home });
  wireChoices(v => { pick = v; }); inkEdit(work, () => {}, { save: async () => {} });
}
function unitResult(u, q, a, ok, work) {
  const last = state.drafts[unitKey(u)].Answers.length >= u.Items.length, options = u.Phase === 'LARGO' ? [['SIGNIFICATIVO', 'Olvido o confusión de concepto'], ['MENOR', 'Descuido: cálculo, lectura o errata']] : ((state.snap && state.snap.Causes) || []).map(c => [c.Code, c.Name]);
  const field = u.Phase === 'LARGO' ? 'Outcome' : 'Cause';
  show(`<h1>${ok ? 'Respuesta correcta' : 'Respuesta incorrecta'}</h1><div class="note ${ok ? 'good' : 'bad'}">${ok ? 'La correcta es ' + esc(q.Answer) : 'Has elegido ' + esc(a.Response) + ' La correcta es ' + esc(q.Answer)}</div>` + crops(q.Image, 'Pregunta') + inkShown(work) + (q.Solution.length ? '<h2>Solución</h2>' + crops(q.Solution, 'Solución') : '')
    + (ok ? '' : `<h2>¿Por qué la has fallado?</h2><p class="muted">${u.Phase === 'LARGO' ? 'Un descuido no reinicia nada. Un olvido abre el Eco de esta pregunta.' : 'Es opcional.'}</p><div class="chips">${options.map(([code, name]) => `<button type="button" class="chip" aria-pressed="${a[field] === code}" data-why="${esc(code)}">${esc(name)}</button>`).join('')}</div>`)
    + doubtBox() + button('next', last ? 'TERMINAR EL REPASO' : 'SIGUIENTE', 'primary') + button('home', 'Dejarlo para luego', 'quiet'), { next: () => unitQuestion(u), home }); inkShownWire(work);
  doubtWire(unitTitle(u) + ' · ' + u.Label + ', pregunta ' + (u.Items.indexOf(q) + 1) + ' (' + q.Question + ')');
  view.querySelectorAll('[data-why]').forEach(b => b.addEventListener('click', guard(async () => {
    a[field] = a[field] === b.dataset.why && field === 'Cause' ? null : b.dataset.why; await save(); view.querySelectorAll('[data-why]').forEach(x => x.setAttribute('aria-pressed', x.dataset.why === a[field]));
  })));
}
async function unitEnd(u, d) {
  const right = d.Answers.filter((a, i) => a.Response === u.Items[i].Answer).length, all = right === u.Items.length;
  state.events.push({ Id: uid(), Type: 'UNIT', At: new Date().toISOString(), Key: u.Id, Kind: u.Phase, Token: u.Token, Answered: d.Answers }); delete state.drafts[unitKey(u)]; await save();
  const text = u.Phase === 'LARGO' ? (all ? 'Recordado sin ayuda.' : 'Volverás a practicarlo pronto. Conservas el sello.') : all ? (u.Step >= 2 ? 'Has completado los tres primeros repasos.' : 'Pasas al repaso siguiente.') : 'Como has fallado alguna, la serie de repasos vuelve a empezar. Conservas el sello.';
  show(`<h1>Repaso hecho</h1><div class="note ${all ? 'good' : 'bad'}">${right} de ${u.Items.length} correctas</div><p>${text}</p><p class="muted small">La fecha del siguiente la pone la Torre del PC al sincronizar.</p>` + button('home', 'Volver a Hoy', 'primary'), { home });
}
const LONG_TASK = { RECORDAR: 'Escribe de memoria la expresión, qué significa cada símbolo y cuándo se puede usar.', SELECCIONAR: 'Sin mirar: ¿en qué situación la usarías y con qué hipótesis? Escribe también la expresión.', APLICAR: 'Plantea un caso breve que se resuelva con ella: qué fórmula eliges y por qué, cómo la aplicas y cómo compruebas las unidades.' };
function longRune() {
  const list = longRunes().filter(longDue), r = list[0]; if (!r) return home();
  studying('REPASO');
  const key = 'long:' + r.Key + ':' + r.Token, d = state.drafts[key] || (state.drafts[key] = { Revealed: false, Errors: [] }), f = formula(r.Formula), hide = r.Mode === 'APLICAR' && !d.Revealed;
  const head = `<h1><span class="badge echo">REPASO</span>${hide ? 'Familia: ' + esc(f.Formula.Family) : `<span class="formula-name">${esc(f.Formula.Name)}</span>`}</h1><p class="muted">${esc(r.Label)} · ${list.length === 1 ? 'la última' : 'quedan ' + list.length}</p><p>${LONG_TASK[r.Mode] || LONG_TASK.RECORDAR}</p>`;
  const later = async () => { await save(); home(); };
  if (!d.Revealed) {
    show(head + inkPad() + button('reveal', 'LA HE ESCRITO EN PAPEL · COMPARAR', 'primary') + button('later', 'Dejarlo para luego', 'quiet'), { later, reveal: async () => { d.Revealed = true; await save(); longRune(); } });
    return inkEdit(d, () => { view.querySelector('#reveal').textContent = hasInk(d.Ink) ? 'COMPARAR CON LA ORIGINAL' : 'LA HE ESCRITO EN PAPEL · COMPARAR'; });
  }
  const rate = rating => async () => {
    if (rating !== 'COMPLETA' && !d.Errors.length) { view.querySelector('#problem').textContent = 'Marca al menos un tipo de error.'; return; }
    state.events.push({ Id: uid(), Type: 'LONGRUNE', At: new Date().toISOString(), Key: r.Key, Token: r.Token, Rating: rating, Errors: rating === 'COMPLETA' ? [] : d.Errors.slice() }); delete state.drafts[key]; await save(); longRune();
  };
  show(head + (hasInk(d.Ink) ? '<h2>Original</h2>' + reference(f) + runeFix(d.Ink) : '<p>Compara lo que has escrito en papel con la original:</p>' + reference(f))
    + '<h2>¿Qué ha fallado?</h2><p class="muted">Solo si no la has recordado entera.</p><div class="chips">' + ERRORS.map(e => `<button type="button" class="chip" aria-pressed="${d.Errors.includes(e)}" data-error="${esc(e)}">${esc(e)}</button>`).join('') + '</div><p class="error-box" id="problem"></p>'
    + button('full', 'La recordé completa', 'primary') + button('part', 'La recordé en parte') + button('fail', 'No la recordé o me equivoqué') + doubtBox() + button('later', 'Dejarlo para luego', 'quiet'), { full: rate('COMPLETA'), part: rate('PARCIAL'), fail: rate('FALLO'), later });
  runeFixWire(d); doubtWire('la Runa «' + f.Formula.Name + '» (' + f.Formula.Id + ')');
  view.querySelectorAll('[data-error]').forEach(b => b.addEventListener('click', guard(async () => { const e = b.dataset.error, on = !d.Errors.includes(e); d.Errors = on ? d.Errors.concat(e) : d.Errors.filter(x => x !== e); b.setAttribute('aria-pressed', on); await save(); })));
}

// ---------- Sello del tema ----------
// El examen llega sin respuestas. Se entrega aquí y se corrige en la Torre del PC; entregarlo no da ninguna nota.
const seals = () => ((state.snap && state.snap.Seals) || []).filter(x => !state.events.some(e => e.Type === 'SEAL' && e.Topic === x.Topic));
const sealKey = x => 'sello-' + x.Topic + '-' + x.Reserve;
const sealItems = x => x.Tests.map(t => ({ ...t, Test: true })).concat(x.Problems);
function sealHome(handlers) {
  const waiting = state.events.filter(e => e.Type === 'SEAL'); let html = '';
  repasos().forEach((r, i) => { html += button('repaso-' + i, 'Repaso antes del sello · ' + shortTopic(r) + ' · ' + r.Items.length + ' retos ya acertados'); handlers['repaso-' + i] = () => repaso(r); });
  seals().forEach((x, i) => { html += button('seal-' + i, (state.drafts[sealKey(x)] ? 'CONTINUAR EL SELLO · ' : 'SELLO · ') + x.TopicName, 'primary'); handlers['seal-' + i] = () => seal(x); });
  if (waiting.length) html += '<p class="muted">Tienes un sello entregado. Cuando llegue a la Torre del PC, se podrá corregir.</p>';
  return html ? '<h2>Sello</h2>' + html : '';
}
async function seal(x) {
  const work = await db.get('p:' + sealKey(x)); if (work && state.drafts[sealKey(x)]) return sealItem(x, work);
  const n = x.Problems.length, when = !x.ReviewAt ? 'Todavía no has hecho el repaso de este tema. Lo mejor es hacerlo uno o dos días antes.' : x.ReviewAt === today() ? 'Has hecho el repaso hoy: mejor deja el sello para mañana, y así compruebas lo que de verdad se queda.' : '';
  show(`<h1>Sello del tema</h1><p>${esc(x.TopicName)}</p>` + (when ? `<div class="note warn">${when}</div>` : '')
    + `<p>${x.Platform ? 'Primero haz el ' + esc(x.PlatformName) + ' en la plataforma, completo y de una vez. Aquí resuelves ' + (n === 1 ? 'el problema' : 'los ' + n + ' problemas') + ' y, al entregar, apuntas tu porcentaje.' : x.Tests.length + ' preguntas de test y ' + n + ' problemas.'} Sin pistas ni soluciones.</p>
    <p class="muted">${x.Platform ? 'El test vale 4 puntos' : 'Test: 4 puntos; cada fallo resta un tercio y en blanco vale 0'}. ${n === 1 ? 'Problema' : 'Problemas'}: 6 puntos, por planteamiento, desarrollo y resultado. Se aprueba con ${String(x.Pass).replace('.', ',')}. La nota la pone la corrección en la Torre.</p>`
    + (x.Platform && x.PlatformUrl ? `<a class="action" href="${esc(x.PlatformUrl)}" target="_blank" rel="noopener">Abrir el test en la plataforma</a>` : '') + button('start', 'EMPEZAR EL SELLO', 'primary') + button('back', 'Volver a Hoy', 'quiet'), {
    start: async () => {
      const fresh = { Id: sealKey(x), Ms: 0, StartedAt: new Date().toISOString(), Answers: {}, Ink: {}, At: 0, Cur: 0 };
      state.drafts[sealKey(x)] = true; await Promise.all([saveWork(fresh), save()]); sealItem(x, fresh, true);
    }, back: home });
}
function sealItem(x, work, run) {
  studying('SELLO');
  const items = sealItems(x), q = items[work.At], running = run || clock.work === work, shown = work.Panel !== '';
  const ink = work.Ink[q.Id] || (work.Ink[q.Id] = [newSheet()]); work.Sheets = ink; if (work.Cur >= ink.length) work.Cur = 0;
  const paint = () => { const c = view.querySelector('#clock'); if (c) c.textContent = clockText(clockMs(work)); };
  const full = i => i.Test ? !!work.Answers[i.Id] : (work.Ink[i.Id] || []).some(hasInk);
  const html = `<div class="workbar"><div class="ink-tools"><span class="clock" id="clock"></span><button type="button" class="chip" id="pause">${running ? 'Pausa' : 'CONTINUAR'}</button>
      <button type="button" class="chip" data-panel="statement" aria-pressed="${shown}">${q.Test ? 'Pregunta' : 'Enunciado'}</button></div>
    <div class="ink-tools">${items.map((i, k) => `<button type="button" class="chip item ${full(i) ? 'full' : ''}" data-item="${k}" aria-pressed="${k === work.At}">${i.Test ? k + 1 : 'P' + (k + 1 - x.Tests.length)}</button>`).join('')}</div>
    ${inkTools('problem')}<div class="panel" id="statement" ${shown ? '' : 'hidden'}>${crops(q.Image, 'Enunciado')}</div></div>`
    + (running ? '' : '<div class="note">En pausa. Pulsa «CONTINUAR» para seguir.</div>') + `<div class="${running ? '' : 'paused'}">`
    + (q.Test ? `<div class="choices" role="radiogroup" aria-label="Respuesta">${q.Choices.map(c => `<button type="button" class="chip choice" role="radio" aria-checked="${work.Answers[q.Id] === c}" data-choice="${esc(c)}">${esc(c)}</button>`).join('')}<button type="button" class="chip choice" role="radio" aria-checked="${!work.Answers[q.Id]}" data-choice="">En blanco</button></div><p class="muted small">Para operar. Esto no se entrega.</p>` : `<p><strong>Se pide:</strong> ${esc(q.Ask)}${q.Unit ? ' (' + esc(q.Unit) + ')' : ''}</p>`)
    + sheetTabs(work, true) + inkCanvas + '</div><div class="row">' + (work.At ? button('prev', 'Anterior', 'quiet') : '') + (work.At + 1 < items.length ? button('next', 'Siguiente', 'quiet') : '') + '</div>'
    + button('deliver', 'TERMINAR Y ENTREGAR', work.At + 1 === items.length ? 'primary' : '') + button('leave', 'Guardar y salir', 'quiet');
  const again = () => sealItem(x, work), go = k => async () => { work.At = k; work.Cur = 0; await saveWork(work); again(); window.scrollTo(0, 0); };
  showWork(html, {
    pause: async () => { if (clock.work === work) clockStop(); else await Promise.resolve(clockStart(work, paint)); await saveWork(work); again(); },
    prev: go(work.At - 1), next: go(work.At + 1), deliver: async () => { clockStop(); await saveWork(work); sealDeliver(x, work); }, leave: async () => { clockStop(); await saveWork(work); home(); }
  });
  if (running) clockStart(work, paint);
  onLeave = () => { if (clock.work === work) { clockStop(); saveWork(work); } };
  onHide = () => { if (clock.work === work) { clockStop(); saveWork(work); again(); } };
  paint(); wirePanels(work); wireSheets(work, again);
  view.querySelectorAll('[data-item]').forEach(b => b.addEventListener('click', guard(go(Number(b.dataset.item)))));
  wireChoices(guard(async v => { if (v) work.Answers[q.Id] = v; else delete work.Answers[q.Id]; view.querySelector(`[data-item="${work.At}"]`).classList.toggle('full', !!v); await saveWork(work); }));
  inkEdit({ Ink: work.Sheets[work.Cur] }, () => {}, { save: () => saveWork(work) });
}
function sealDeliver(x, work) {
  const blank = x.Tests.filter(t => !work.Answers[t.Id]).length, empty = x.Problems.filter(p => !(work.Ink[p.Id] || []).some(hasInk)).length;
  show(`<h1>Entregar el sello</h1><p>${esc(x.TopicName)} · ${clockText(work.Ms)}</p>` + (blank || empty ? `<div class="note warn">${[blank ? (blank === 1 ? '1 pregunta en blanco' : blank + ' preguntas en blanco') : '', empty ? (empty === 1 ? '1 problema sin nada escrito' : empty + ' problemas sin nada escrito') : ''].filter(Boolean).join(' y ')}.</div>` : '<div class="note good">Lo tienes todo contestado.</div>')
    + (x.Platform ? '<p><label for="percent">Porcentaje que te ha dado la plataforma</label></p><input type="text" inputmode="decimal" id="percent" class="number">' : '') + '<p class="muted">Después de entregar no podrás cambiar nada.</p><p class="error-box" id="problem"></p>' + button('send', 'ENTREGAR', 'primary') + button('back', 'Volver al sello', 'quiet'), {
    send: async () => {
      let percent = 0;
      if (x.Platform) { const raw = view.querySelector('#percent').value.trim().replace(',', '.').replace('%', ''); percent = Number(raw); if (!raw || !(percent >= 0 && percent <= 100)) { view.querySelector('#problem').textContent = 'Escribe el porcentaje, de 0 a 100.'; return; } }
      const id = uid(), sheets = x.Problems.map(p => ({ Id: p.Id, Sheets: (work.Ink[p.Id] || []).filter(hasInk).map(plainSheet) }));
      await db.set('e:' + id, sheets);
      state.events.push({ Id: id, Type: 'SEAL', At: new Date().toISOString(), StartedAt: work.StartedAt, Topic: x.Topic, Reserve: x.Reserve, Seconds: Math.round(work.Ms / 1000), Answers: { ...work.Answers }, Percent: percent });
      delete state.drafts[sealKey(x)]; await save(); await db.del('p:' + sealKey(x));
      show('<h1>Sello entregado</h1><div class="note good">Queda guardado, pendiente de corregir. Al llegar a la Torre del PC se crea un PDF con todo, y la corrección le pone nota.</div>' + button('home', 'Volver a Hoy', 'primary'), { home });
    }, back: () => sealItem(x, work) });
}

// ---------- Sincronización automática con Drive ----------
// Permiso «drive.file»: la app solo ve los archivos que crea ella. Crea la carpeta «La Torre Go» con un estado.json vacío, que la
// Torre del PC rellena, y deja ahí tus intentos. El identificador de cliente es público por diseño: no da acceso a nada por sí solo.
let googleClient = '811738625414-l3cciubfjuk8o3bu6u3u6l7bceb6tg3j.apps.googleusercontent.com';
const CLOUD_FOLDER = 'La Torre Go', DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file', BATCH_LIMIT = 4000000;
const cloud = Object.assign({ on: false, token: null, until: 0, folder: null, file: null, md5: null, ask: null, askAt: 0, silent: true, lastOk: null }, (() => { try { return JSON.parse(localStorage.getItem('torre-cloud')) || {}; } catch { return {}; } })());
const sync = { running: false, tried: 0, failed: false, text: '', ready: null };
const keepCloud = () => localStorage.setItem('torre-cloud', JSON.stringify(cloud));
const cloudLive = () => cloud.on && !!cloud.token && Date.now() < cloud.until;
const unsentEvents = () => state.events.filter(e => !e.Exported && e !== openEvent);
let openEvent = null;   // reto recién respondido: no sale hasta que pasas del resultado, por si indicas la causa

function cloudAsk(silent) {
  cloud.ask = uid(); cloud.askAt = Date.now(); cloud.askSilent = silent; keepCloud();
  const query = new URLSearchParams({ client_id: googleClient, redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''), response_type: 'token', scope: DRIVE_SCOPE, state: cloud.ask, include_granted_scopes: 'false' });
  if (silent) query.set('prompt', 'none');
  cloudGo('https://accounts.google.com/o/oauth2/v2/auth?' + query);
}
let cloudGo = url => { location.href = url; };
// Vuelta de Google: el permiso llega en la dirección y se quita de ahí enseguida.
function cloudReturn() {
  const back = new URLSearchParams(location.hash.slice(1)); if (!back.has('state')) return;
  history.replaceState(null, '', location.pathname);
  if (!cloud.ask || back.get('state') !== cloud.ask) return;
  const silent = cloud.askSilent; cloud.ask = null;
  if (back.get('access_token') && (back.get('scope') || '').split(' ').includes(DRIVE_SCOPE)) { cloud.on = true; if (!silent && Date.now() - (cloud.silentAt || 0) > 86400000) cloud.silent = true; cloud.token = back.get('access_token'); cloud.until = Date.now() + (Number(back.get('expires_in')) - 120) * 1000; }
  else if (silent) { cloud.silent = false; cloud.silentAt = Date.now(); }   // Safari no deja renovarlo solo: a partir de ahora, con un toque
  else sync.text = 'Google no ha dado el permiso. Puedes intentarlo otra vez.';
  keepCloud();
}
async function drive(path, options = {}) {
  const res = await fetch('https://www.googleapis.com/' + path, Object.assign({}, options, { headers: Object.assign({ Authorization: 'Bearer ' + cloud.token }, options.headers) }));
  if (res.status === 401) { cloud.token = null; keepCloud(); throw new Error('El permiso de Google ha caducado.'); }
  if (!res.ok) { const err = new Error('Drive ha respondido con un error (' + res.status + ').'); err.status = res.status; throw err; }
  return res;
}
async function driveCreate(name, parent, content) {
  if (content === null) return (await drive('drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }) })).json();
  const mark = 'torre' + uid(), meta = JSON.stringify({ name, parents: [parent], mimeType: 'application/json' });
  if (content.length > 4500000) {   // un sello entero a mano puede pasar de los 5 MB de la subida sencilla
    const start = await drive('upload/drive/v3/files?uploadType=resumable&fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: meta });
    const put = await fetch(start.headers.get('Location'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: content });
    if (!put.ok) throw new Error('Drive no ha aceptado el archivo (' + put.status + ').'); return put.json();
  }
  return (await drive('upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + mark },
    body: `--${mark}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${mark}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${mark}--` })).json();
}
async function driveFind(q) { return (await (await drive('drive/v3/files?fields=files(id)&orderBy=createdTime&q=' + encodeURIComponent(q + ' and trashed = false'))).json()).files[0]; }
async function cloudSetup() {
  const folder = (await driveFind(`name = '${CLOUD_FOLDER}' and mimeType = 'application/vnd.google-apps.folder'`)) || (await driveCreate(CLOUD_FOLDER, null, null));
  const file = (await driveFind(`name = 'estado.json' and '${folder.id}' in parents`)) || (await driveCreate('estado.json', folder.id, '{}'));
  cloud.folder = folder.id; cloud.file = file.id; cloud.md5 = cloud.bank = null; keepCloud();
}
async function cloudInfo() {
  if (cloud.file) {
    try { const info = await (await drive('drive/v3/files/' + cloud.file + '?fields=md5Checksum,size,trashed')).json(); if (!info.trashed) return info; }
    catch (err) { if (err.status !== 404) throw err; }
  }
  await cloudSetup(); return (await drive('drive/v3/files/' + cloud.file + '?fields=md5Checksum,size,trashed')).json();
}
// Los intentos salen en tandas de unos 4 MB como mucho, que es lo que admite una subida sencilla.
async function cloudPush() {
  const pending = unsentEvents(); let part = [], size = 0, n = 0;
  const send = async () => {
    if (!part.length) return;
    await driveCreate('intentos-' + stamp() + '-' + (++n) + '.json', cloud.folder, JSON.stringify({ Format: FORMAT, Device: 'iPad', ExportedAt: new Date().toISOString(), Events: part.map(x => x.full) }));
    part.forEach(x => { x.event.Exported = true; }); await save(); part = []; size = 0;
  };
  for (const event of pending) { const full = await fullEvent(event), length = JSON.stringify(full).length; if (size + length > BATCH_LIMIT) await send(); part.push({ event, full }); size += length; }
  await send(); return pending.filter(e => e.Type !== 'TIME' && e.Type !== 'FIN').length;
}
async function cloudSync(manual) {
  if (!googleClient || sync.running || !cloudLive()) return;
  if (!manual && Date.now() - sync.tried < 60000 && (sync.failed || !unsentEvents().length)) return;
  sync.running = true; sync.tried = Date.now(); sync.text = 'Sincronizando con Drive…'; cloudPaint();
  try {
    const info = await cloudInfo(), sent = await cloudPush();
    try { await notesPush(); } catch (err) { console.warn('Notas: ' + (err.message || err)); }   // las notas no paran la sincronización
    try { await boardsPush(); } catch (err) { console.warn('Pizarras: ' + (err.message || err)); }
    try { await bankPull(); } catch (err) { console.warn('Problemas: ' + (err.message || err)); }
    if (Number(info.size) < 100) sync.text = 'Conectado. Falta que la Torre del PC deje tu estado: ábrela o ciérrala una vez.';
    else {
      if (info.md5Checksum !== cloud.md5) { sync.ready = await (await drive('drive/v3/files/' + cloud.file + '?alt=media')).text(); cloud.md5 = info.md5Checksum; }
      sync.text = 'Sincronizado a las ' + new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) + (sent ? '. Intentos enviados: ' + sent : '') + '.';
    }
    cloud.lastOk = Date.now(); sync.failed = false; keepCloud();
  } catch (err) { sync.failed = true; sync.text = navigator.onLine === false ? 'Sin conexión: se sincronizará cuando vuelva.' : 'No se ha podido sincronizar. ' + (err.message || err); }
  finally { sync.running = false; }
  if (atHome) home(); else cloudPaint();
}
function cloudPaint() { const line = view.querySelector('#cloud-line'); if (line) line.textContent = sync.text; }
// Al enseñar «Hoy»: sincroniza si se puede; si el permiso ha caducado, intenta renovarlo sin molestar (como mucho, una vez cada 10 minutos).
function cloudTick() {
  if (!googleClient || !cloud.on || navigator.onLine === false) return;
  if (cloudLive()) return void cloudSync(false);
  if (cloud.silent && Date.now() - cloud.askAt > 600000) cloudAsk(true);
}
function cloudHome(handlers) {
  if (!googleClient) return '';
  if (cloudLive()) { handlers['cloud-now'] = () => cloudSync(true); return `<p class="muted" id="cloud-line">${esc(sync.text || 'Conectado con Drive.')}</p>` + button('cloud-now', 'Sincronizar ahora'); }
  handlers['cloud-on'] = () => cloudAsk(false);
  return (sync.text ? `<p class="muted">${esc(sync.text)}</p>` : '') + button('cloud-on', cloud.on ? 'SINCRONIZAR CON DRIVE' : 'CONECTAR CON GOOGLE DRIVE', cloud.on && !unsentEvents().length ? '' : 'primary')
    + (cloud.on ? '' : '<p class="muted small">Se sincronizará sola. La app solo podrá ver la carpeta que cree ella, no el resto de tu Drive.</p>');
}

// ---------- Tiempo de estudio (Torre 0.10.122) ----------
// Cuenta el rato entre un toque y el siguiente mientras hay una actividad abierta. Un hueco largo no cuenta: 5 min en un test o una Runa y
// 20 con el cronómetro de un problema en marcha, donde pensar sin escribir es normal. Al volver a «Hoy» sale hacia la Torre del PC.
const meter = { kind: null, last: 0 };
const GAP = 5 * 60000, GAP_CLOCK = 20 * 60000, MIN_STUDY = 15;
function meterTouch() {
  const now = Date.now();
  if (meter.kind && meter.last) {
    const gap = now - meter.last;
    if (gap > 0 && gap <= (clock.work ? GAP_CLOCK : GAP)) { const key = today() + '|' + meter.kind, all = state.drafts.study || (state.drafts.study = {}); all[key] = (all[key] || 0) + gap / 1000; spentAdd(key, gap / 1000); }
  }
  meter.last = now;
}
// torre-go-20 · Tiempo real de hoy por actividad. Se conserva aunque la Torre ya haya recogido el apunte, para enseñarlo en la tarea (nota del 19/12).
function spentAdd(key, seconds) {
  const all = state.drafts.spent || (state.drafts.spent = {});
  Object.keys(all).forEach(k => { if (!k.startsWith(today() + '|')) delete all[k]; });
  all[key] = (all[key] || 0) + seconds;
}
// Segundos de estudio de este iPad que la Torre aún no ha recogido, de un día y, si se pide, de una sola actividad.
function pendingStudy(day, kind) {
  const sent = state.events.filter(e => e.Type === 'TIME' && e.Day === day && (!kind || e.Kind === kind)).reduce((a, e) => a + e.Seconds, 0);
  const open = Object.entries(state.drafts.study || {}).filter(([k]) => kind ? k === day + '|' + kind : k.startsWith(day + '|')).reduce((a, x) => a + x[1], 0);
  return sent + open;
}
const spentToday = kind => Math.max((state.drafts.spent || {})[today() + '|' + kind] || 0, pendingStudy(today(), kind));
function studying(kind) { if (meter.kind !== kind) { meterTouch(); meter.kind = kind; } }
// Solo con una Torre que sepa recibirlo. Lo que aún no ha salido se junta en un solo apunte por día y actividad.
async function meterFlush() {
  const all = state.drafts.study; if (!all || !state.snap || !state.snap.Study) return;
  let changed = false;
  for (const [key, seconds] of Object.entries(all)) {
    if (seconds < MIN_STUDY) continue;
    const [day, kind] = key.split('|'), open = state.events.find(e => e.Type === 'TIME' && !e.Exported && e.Day === day && e.Kind === kind);
    if (open) open.Seconds += Math.round(seconds); else state.events.push({ Id: uid(), Type: 'TIME', At: new Date().toISOString(), Day: day, Kind: kind, Seconds: Math.round(seconds) });
    delete all[key]; changed = true;
  }
  if (changed) await save();
}
// Avisa a la Torre de que un test del plan se ha terminado; ella decide qué tarea marca.
function finished(item) { if (state.snap && state.snap.Study) state.events.push({ Id: uid(), Type: 'FIN', At: new Date().toISOString(), Key: item }); }
const answers = () => state.events.filter(e => e.Type !== 'TIME' && e.Type !== 'FIN');

// ---------- Biblioteca y clases (Torre 0.10.124) ----------
// Los PDF y los vídeos no están en el iPad: se abren en Google Drive. Las fichas de Aclaraciones sí, y se leen sin conexión.
const shelves = () => (state.snap && state.snap.Library) || [];
const lessons = () => (state.snap && state.snap.Classes) || [];
const SUBJECTS = [['FIS', 'Física', 'PHYSICS'], ['MAT', 'Matemáticas', 'MATHEMATICS'], ['MET', 'Meteorología', 'METEOROLOGY'], ['GEN', 'Legislación', 'LEGISLATION']];
const subjectOf = topic => (SUBJECTS.find(s => topic.includes('-' + s[0] + '-')) || [''])[0];
const shelfName = topic => { const s = shelves().find(x => x.Topic === topic); return s ? s.Name : topic.replace('AEMET2026-', ''); };
const SPOILERS = ['PROBLEMAS', 'TEST', 'RESUELTOS', 'RESPUESTAS'];   // tras un aviso: pueden enseñar soluciones
const lessonSeen = c => c.Seen || state.events.some(e => e.Type === 'CLASS' && e.Key === c.Class);
const driveLink = (id, what, html, cls = '') => `<a class="action ${cls}" href="https://drive.google.com/file/d/${encodeURIComponent(id)}/view" target="_blank" rel="noopener" data-open="${esc(what)}">${html}</a>`;
const lessonDay = c => parseDay(c.Day).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
const lessonButton = c => driveLink(c.Id, 'class:' + c.Class, `${lessonSeen(c) ? '<span class="badge new">VISTA</span>' : c.Started ? '<span class="badge repeat">EMPEZADA</span>' : ''}<strong>${esc(lessonDay(c))}</strong> · ${c.Kind === 'THEORY' ? 'teoría' : c.Kind === 'PROBLEMS' ? 'problemas' : c.Kind === 'TEST' ? 'test' : 'repaso'} · ${c.Minutes} min (${Math.round(c.Minutes / (c.Rate || 1))} a ${String(c.Rate || 1).replace('.', ',')}x)<span class="sub">${esc(c.Title)}</span>`);

function libraryHome(handlers) {
  let html = '';
  if (shelves().length || lessons().length) {
    html += '<h2>Biblioteca</h2>';
    if (shelves().length) { html += button('library', 'Apuntes, formularios y aclaraciones'); handlers.library = () => library(); }
    if (lessons().length) { html += button('lessons', `Clases grabadas · ${lessons().filter(c => !lessonSeen(c)).length} por ver`); handlers.lessons = () => lessonList(); }
  }
  return html;
}
const subjectTabs = (now, list) => `<div class="chips" role="toolbar" aria-label="Asignatura">${list.map(s => `<button type="button" class="chip" data-subject="${s[0]}" aria-pressed="${s[0] === now}">${s[1]}</button>`).join('')}</div>`;
function wireSubjects(fn) { view.querySelectorAll('[data-subject]').forEach(b => b.addEventListener('click', () => { state.drafts['subject'] = b.dataset.subject; save(); fn(); })); }
// Al abrir algo en Drive queda apuntado, por si al volver quieres contar ese rato o dar la clase por vista.
function wireLinks() {
  view.querySelectorAll('[data-open]').forEach(a => a.addEventListener('click', () => {
    state.drafts['reading'] = { What: a.dataset.open, At: Date.now() }; save(); setTimeout(reading, 600);
  }));
}
function library() {
  if (!shelves().length) { show('<h1>Biblioteca</h1><p class="muted">No hay materiales en este estado. Sincroniza con la Torre del PC para recibirlos.</p>', {}); uiNav('library'); return; }
  uiNav('library');
  const list = SUBJECTS.filter(s => shelves().some(x => subjectOf(x.Topic) === s[0])), now = list.some(s => s[0] === state.drafts['subject']) ? state.drafts['subject'] : list[0][0];
  const handlers = { back: home }; let html = '<h1>Biblioteca</h1>' + subjectTabs(now, list);
  shelves().filter(x => subjectOf(x.Topic) === now).forEach((x, i) => {
    const own = x.Docs.some(d => ['FORMULARIO', 'RESUMEN', 'CUADERNO'].includes(d.Kind)) || x.Notes.length;
    html += `<button type="button" class="action" id="shelf-${i}">${own ? '<span class="badge echo">TUYO</span>' : ''}${esc(x.Name)}</button>`; handlers['shelf-' + i] = () => shelf(x.Topic);
  });
  show(html + button('back', 'Volver a Hoy', 'quiet'), handlers); wireSubjects(library);
}
function shelf(topic) {
  const x = shelves().find(s => s.Topic === topic); if (!x) return library();
  const handlers = { back: library }, link = d => driveLink(d.Id, 'doc:' + x.Topic + ':' + d.Title, esc(d.Title));
  const mine = x.Docs.filter(d => ['FORMULARIO', 'RESUMEN', 'CUADERNO'].includes(d.Kind)), base = x.Docs.filter(d => ['APUNTES', 'ANEXO'].includes(d.Kind)), rest = x.Docs.filter(d => SPOILERS.includes(d.Kind));
  const classes = lessons().filter(c => c.Topics.includes(topic)).sort((a, b) => a.Day.localeCompare(b.Day));
  let html = `<h1>${esc(x.Name)}</h1><p class="muted">Los documentos y las clases se abren en Google Drive.</p>`;
  if (mine.length) html += '<h2>Formularios y resúmenes</h2>' + mine.map(link).join('');
  if (x.Notes.length) { html += '<h2>Aclaraciones</h2>'; x.Notes.forEach((n, i) => { html += `<button type="button" class="action" id="note-${i}">${esc(n.Title)}<span class="sub">${esc(n.Summary)}</span></button>`; handlers['note-' + i] = () => note(x, n); }); }
  if (base.length) html += '<h2>Apuntes</h2>' + base.map(link).join('');
  if (classes.length) html += '<h2>Clases grabadas</h2>' + classes.map(lessonButton).join('');
  if (rest.length) html += `<details><summary>Tests, problemas y soluciones (${rest.length})</summary><p class="muted small">Ábrelos solo después de intentarlo: varios llevan las soluciones dentro.</p>${rest.map(link).join('')}</details>`;
  if (x.Sealed) html += '<p class="muted small">Sus tests y problemas se hacen en Práctica. Aquí saldrán cuando consigas el sello del tema, porque guardan preguntas reservadas.</p>';
  else if (topic.includes('-MET-') && !x.Docs.some(d => d.Kind === 'TEST')) html += '<p class="muted small">El test de este tema es su sello, así que no está aquí.</p>';
  show(html + button('back', 'Volver a la biblioteca', 'quiet'), handlers); wireLinks();
}
// La ficha va en un marco aislado: no puede ejecutar nada ni tocar la app. Los enlaces a las fuentes se abren fuera.
function note(x, n) {
  show(`<iframe class="note-page" title="${esc(n.Title)}" sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"></iframe>` + button('back', 'Volver a ' + shortName(x.Name), 'quiet'), { back: () => shelf(x.Topic) });
  const frame = view.querySelector('iframe'), fit = () => { try { frame.style.height = frame.contentDocument.documentElement.scrollHeight + 'px'; } catch { /* alto fijo */ } };
  document.body.classList.add('wide'); frame.addEventListener('load', () => { fit(); frame.contentDocument.addEventListener('toggle', fit, true); new ResizeObserver(fit).observe(frame); }); frame.srcdoc = n.Html;
}
const shortName = name => name.split(' · ')[0];

function lessonList() {
  if (!lessons().length) { show('<h1>Clases grabadas</h1><p class="muted">No hay clases en este estado. Sincroniza con la Torre del PC para recibirlas.</p>', {}); uiNav('lessons'); return; }
  uiNav('lessons');
  const list = SUBJECTS.filter(s => lessons().some(c => c.Subject === s[2])), now = list.some(s => s[0] === state.drafts['subject']) ? state.drafts['subject'] : list[0][0];
  const mine = lessons().filter(c => c.Subject === SUBJECTS.find(s => s[0] === now)[2]).sort((a, b) => a.Day.localeCompare(b.Day)), open = mine.filter(c => !lessonSeen(c)), seen = mine.filter(lessonSeen);
  const row = c => lessonButton(c).replace('<span class="sub">', `<span class="sub">${c.Topics.length > 1 ? 'Temas ' : 'Tema '}${c.Topics.map(t => Number(t.split('-').pop())).join(' y ')} · `);
  show('<h1>Clases grabadas</h1>' + subjectTabs(now, list) + (open.length ? open.map(row).join('') : '<p class="muted">Has visto todas las clases de esta asignatura.</p>')
    + (seen.length ? `<details><summary>Vistas (${seen.length})</summary>${seen.map(row).join('')}</details>` : '') + button('back', 'Volver a Hoy', 'quiet'), { back: home });
  wireSubjects(lessonList); wireLinks();
}

// Al volver de Drive. El rato lo decides tú: la app no sabe lo que pasa fuera de ella.
function reading() {
  const r = state.drafts['reading']; if (!r) return home();
  const isClass = r.What.startsWith('class:'), c = isClass && lessons().find(x => x.Class === r.What.slice(6)); if (isClass && !c) { delete state.drafts['reading']; save(); return home(); }
  const [, topic, ...rest] = isClass ? [] : r.What.split(':'), back = () => isClass ? lessonList() : shelf(topic);
  const top = isClass ? c.Minutes : 240, minutes = () => Math.min(top, Math.floor((Date.now() - r.At) / 60000));
  const close = async (count, seen) => {
    const m = minutes(); delete state.drafts['reading'];
    // Pasa por el mismo contador que el resto del estudio. Solo si la Torre del PC lo entiende.
    if (count && m > 0 && state.snap.Study) state.events.push({ Id: uid(), Type: 'TIME', At: new Date().toISOString(), Day: isoDay(new Date(r.At)), Kind: isClass ? 'CLASE' : 'LECTURA', Seconds: m * 60 });
    if (seen && !lessonSeen(c)) state.events.push({ Id: uid(), Type: 'CLASS', At: new Date().toISOString(), Key: c.Class });
    await save(); back();
  };
  show(`<h1>${isClass ? 'Clase del ' + esc(lessonDay(c)) : esc(rest.join(':'))}</h1><p class="muted">${isClass ? esc(c.Title) : esc(shelfName(topic))}</p>
    <p>Lo has abierto en Google Drive. Cuando vuelvas, dime qué hago con ese rato.</p><p class="clock" id="away"></p>`
    + (isClass ? button('seen', 'LA DOY POR VISTA · contar el rato', 'primary') + button('count', 'La sigo otro día · contar el rato') : button('count', 'CONTAR EL RATO COMO ESTUDIO', 'primary'))
    + button('none', 'Volver sin contar nada', 'quiet'), { seen: () => close(true, true), count: () => close(true, false), none: () => close(false, false) });
  const paint = () => { const el = view.querySelector('#away'); if (!el) return clearInterval(timer); const m = minutes(); el.textContent = m < 1 ? 'Menos de 1 min' : m + ' min'; };
  const timer = setInterval(paint, 5000); paint();
}

function home() {
  studying(null); meterFlush().catch(() => {});
  if (sync.ready) { const text = sync.ready; sync.ready = null; loadState(text, true).catch(err => { sync.failed = true; sync.text = err.message; cloud.md5 = null; home(); }); return; }
  document.getElementById('today').textContent = longDay(today());
  renderToday(); atHome = true; cloudTick();
}
function practice(focus = '') {
  if (!state.snap) return home();
  studying(null); meterFlush().catch(() => {});
  const s = state.snap, handlers2 = {}; let html = '<h1>Práctica</h1><p class="muted">Problemas, Runas, test y sellos. Elige qué trabajar.</p>';
  const due = dueRunes();
  html += '<h2>Repasos de Runas</h2>';
  const drafted = due.find(r => state.drafts[r.key]);
  if (drafted) html += button('continue', 'CONTINUAR EL RECUERDO GUARDADO · ' + drafted.f.Formula.Name, 'primary');
  // torre-go-18 · Con hojas por tema pendientes, «ningún repaso» parecía decir que no quedaba nada de Runas (nota del 17/12).
  if (!due.length) html += `<p class="muted">${isRest(today()) ? 'Hoy no hay repasos.' : dueSheets().length ? 'No te queda ningún repaso suelto. Tus hojas de Runas de hoy están aquí debajo.' : 'No te queda ningún repaso para hoy.'}</p>`;
  due.forEach((r, i) => { html += button('due-' + i, 'Recordar · ' + r.f.Formula.Name + ' · ' + r.mode); });
  const later = runes().filter(r => !due.some(d => d.key === r.key) && !pendingReview(r.key)).sort((a, b) => (a.next || '').localeCompare(b.next || ''));
  if (later.length) html += `<p class="muted small">Próximos: ${later.slice(0, 6).map(r => esc(r.f.Formula.Name) + ' (' + esc(r.mode) + ', ' + esc(longDay(r.next)) + ')').join(' · ')}</p>`;

  const due2 = dueSheets();
  html += '<h2>Hojas de Runas por tema</h2>';
  if (!due2.length) html += `<p class="muted">${isRest(today()) ? 'Hoy no hay hojas.' : 'Hoy no te toca ninguna hoja.'}</p>`;
  due2.forEach((h, i) => { html += button('sheet-' + i, (sheetDraft(h.Topic) ? 'CONTINUAR LA HOJA · ' : 'HOJA DE RUNAS · ') + h.Name + ' · ' + h.Runes.length + ' Runas', 'primary'); handlers2['sheet-' + i] = () => sheet(h); });
  const others = sheets().filter(h => !due2.includes(h) && !sheetSent(h.Topic));
  if (others.length) {
    html += '<details><summary class="muted small">Hacer la hoja de otro tema ahora (cuenta como repaso de su hoja)</summary>';
    others.forEach((h, i) => { html += button('other-' + i, h.Name + ' · ' + h.Runes.length + ' Runas' + (h.NextDate ? (h.NextDate <= today() ? ' · te tocaba el ' : ' · vuelve el ') + longDay(h.NextDate) : '')); handlers2['other-' + i] = () => sheet(h); });
    html += '</details>';
  }

  if (s.Leg && s.Leg.Items.length) html += legHome(handlers2);
  if (s.Retos && s.Retos.length) html += retosHome(handlers2);
  if (problems().length || bankItems().length) html += problemsHome(handlers2);
  html += retentionHome(handlers2);
  html += sealHome(handlers2);

  html += boardsHome(handlers2);
  if (!isRest(today())) html += '<h2>Estudio libre</h2>' + button('catalog', 'Elegir fórmula');
  const handlers = { catalog, ...handlers2 };
  if (drafted) handlers.continue = () => recall(drafted);
  due.forEach((r, i) => { handlers['due-' + i] = () => recall(r); });
  show(html, handlers); uiNav('practice');
  if (focus) { const heading = [...view.querySelectorAll('h2')].find(h => h.textContent.includes(focus)); if (heading) heading.scrollIntoView({ block: 'start' }); }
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
  studying('RUNAS');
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
  studying('RUNAS');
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
  studying('RUNAS');
  const draft = draftOf(r);
  let html = recallHeader(r)
    + '<h2>Referencia</h2>' + reference(r.f) + runeFix(draft.Ink)
    + (draft.OnPaper || draft.Response.trim() ? `<div class="note"><strong>Tu respuesta</strong> · ${draft.OnPaper ? 'Intento en papel. ' : ''}${esc(draft.Response)}</div>` : '')
    + (draft.Help ? '<div class="note bad">Has consultado la referencia: este intento cuenta con ayuda.</div>' : '')
    + '<h2>Autoevaluación</h2><p class="muted">Compara la expresión, las hipótesis y el razonamiento. Tu valoración se guarda tal cual: la Torre no comprueba equivalencias algebraicas ni lo que hiciste en papel. Si la recordaste en parte o fallaste, marca qué tipo de error fue.</p>'
    + '<div class="chips" id="errors">' + ERRORS.map(e => `<button type="button" class="chip" aria-pressed="${draft.Errors.includes(e)}" data-error="${esc(e)}">${esc(e)}</button>`).join('') + '</div>';
  if (r.mode === 'PROBLEMAS') html += '<p>Aplicación al problema · se valora aparte del recuerdo de la fórmula</p><select id="application">'
    + APPLICATION.map(([code, text]) => `<option value="${code}" ${draft.ApplicationRating === code ? 'selected' : ''}>${text}</option>`).join('') + '</select>';
  html += '<p class="error-box" id="problem"></p>'
    + button('full', 'La recordé completa', 'primary') + button('part', 'La recordé en parte') + button('fail', 'No la recordé o me equivoqué')
    + doubtBox() + button('later', 'Guardar la comparación para después', 'quiet');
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
  runeFixWire(draft); doubtWire('la Runa «' + r.f.Formula.Name + '» (' + r.f.Formula.Id + ')');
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
  studying('RUNAS');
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
    html += (hasInk(d.Ink) ? '<h2>Original</h2>' + reference(f) + runeFix(d.Ink) : '<p>Compara lo que has escrito en papel con la original:</p>' + reference(f))
      + button('full', 'La recordé completa', 'primary') + button('part', 'La recordé en parte') + button('fail', 'No la recordé o me equivoqué') + doubtBox();
    const rate = rating => async () => { d.Ratings.push({ FormulaId: f.Formula.Id, Rating: rating }); d.Index++; d.Revealed = false; d.Prev = d.Ink; delete d.Ink; await save(); sheet(h); };
    handlers.full = rate('COMPLETA'); handlers.part = rate('PARCIAL'); handlers.fail = rate('FALLO');
  }
  // torre-go-23 · Pulsar sin querer no tenía vuelta atrás (aviso del usuario, 20/12). Se deshace paso a paso: de comparar a escribir y de una
  // Runa a la anterior. Si no queda nada escrito que comparar, la anterior vuelve sin enseñar la solución.
  if (d.Revealed) { html += button('undo', 'Aún no había terminado · seguir escribiendo', 'quiet'); handlers.undo = async () => { d.Revealed = false; await save(); sheet(h); }; }
  else if (d.Ratings.length) {
    html += button('undo', 'Volver a la Runa anterior', 'quiet');
    handlers.undo = async () => {
      if (hasInk(d.Ink) && !confirm('Lo que has escrito en esta Runa se borrará. ¿Volver a la anterior?')) return;
      const last = d.Ratings.pop(); do d.Index--; while (d.Index > 0 && (formula(h.Runes[d.Index]) || { Formula: {} }).Formula.Id !== last.FormulaId);
      d.Ink = d.Prev; delete d.Prev; if (!d.Ink) delete d.Ink; d.Revealed = hasInk(d.Ink); await save(); sheet(h);
    };
  }
  html += button('later', 'Guardar y volver a Hoy', 'quiet');
  show(html, handlers);
  if (d.Revealed) { runeFixWire(d); doubtWire('la Runa «' + f.Formula.Name + '» (' + f.Formula.Id + ')'); }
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
  const file = picker.files[0]; if (file) await loadState(await file.text(), false);
}));
async function loadState(text, auto) {
  let snap;
  try { snap = JSON.parse(text.replace(/^\ufeff/, '')); } catch { throw new Error('Este archivo no se puede leer. Elige el estado.json de la carpeta La Torre Go.'); }
  if (snap && Array.isArray(snap.Events)) throw new Error('Este es un archivo de intentos. Elige el estado.json.');
  if (!snap || snap.Format !== FORMAT || !Array.isArray(snap.Formulas) || !Array.isArray(snap.Runes)) throw new Error('Este archivo no es un estado de la Torre, o es de otra versión.');
  const older = state.snap && snap.GeneratedAt < state.snap.GeneratedAt; if (older && auto) return home();
  if (older && !confirm('Este estado es más antiguo que el que ya tienes. ¿Cargarlo de todos modos?')) return;
  const receipts = new Map((snap.Receipts || []).map(x => [x.Id, x.Result]));
  const names = new Map(snap.Formulas.flatMap(f => f.Modes.map(m => [m.Key, f.Formula.Name + ' · ' + m.Mode])).concat(snap.Runes.map(x => [x.Key, (snap.Formulas.find(f => f.Ref === x.Formula) || { Formula: { Name: x.Key } }).Formula.Name + ' · ' + x.Mode])));
  for (const e of state.events) {
    const res = receipts.get(e.Id);
    const sheetName = e.Type === 'SHEET' && (snap.Sheets || []).find(x => x.Topic === e.Topic);
    const problemName = e.Type === 'PROBLEM' && ((state.snap && state.snap.Problems) || []).concat(snap.Problems || [], snap.AllProblems || []).find(x => x.Id === e.Problem);
    if (res && res !== APPLIED) state.notices.push({ what: (e.Type === 'DAY' ? 'Cambio de tu día de descanso' : e.Type === 'PLAN' ? 'Cumplimiento de una tarea del plan' : e.Type === 'TIME' || e.Type === 'FIN' ? 'Tiempo de estudio' : e.Type === 'CLASS' ? 'Clase dada por vista' : e.Type === 'UNIT' ? 'Repaso del sello' : e.Type === 'LONGRUNE' ? 'Repaso largo de una Runa' : e.Type === 'LEG' ? 'Pregunta de Legislación' : e.Type === 'SEAL' ? 'Sello de ' + e.Topic.replace('AEMET2026-', '') + ' (lo escrito está en el PDF)' : e.Type === 'REPASO' ? 'Repaso antes del sello' : e.Type === 'RETO' ? 'Reto de test de ' + (((snap.Retos || []).concat((state.snap && state.snap.Retos) || []).find(x => x.Question === e.Question) || {}).TopicName || 'un tema') : e.Type === 'PROBLEM' ? 'Problema ' + (problemName ? problemName.TopicName + ', ' + problemName.Label : e.Problem) : e.Type === 'SHEET' ? 'Hoja de Runas de ' + (sheetName ? sheetName.Name : e.Topic) : (e.Type === 'START' ? 'Empezar ' : 'Repaso de ') + (names.get(e.Key) || e.Key)) + ' (' + new Date(e.At).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) + ')', reason: res });
  }
  const gone = state.events.filter(e => receipts.has(e.Id) && (e.Type === 'PROBLEM' || e.Type === 'SEAL'));
  state.events = state.events.filter(e => !receipts.has(e.Id));
  state.snap = snap;
  await db.set('snap', snap); await save();
  for (const e of gone) await db.del('e:' + e.Id);
  home();
}

async function fullEvent({ Exported, ...e }) {
  if (e.Type === 'PROBLEM') return { ...e, Sheets: (await db.get('e:' + e.Id)) || [] };
  return e.Type === 'SEAL' ? { ...e, SealSheets: (await db.get('e:' + e.Id)) || [] } : e;
}
async function exportEvents() {
  if (!state.events.length) return;
  // Lo escrito en los problemas se guarda aparte y se añade aquí.
  const events = await Promise.all(state.events.map(fullEvent));
  const batch = { Format: FORMAT, Device: 'iPad', ExportedAt: new Date().toISOString(), Events: events };
  const name = 'intentos-' + stamp() + '.json';
  const file = new File([JSON.stringify(batch)], name, { type: 'application/json' });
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
// Al salir de la app se cierra el tramo: el rato fuera no cuenta.
const hidden = () => { const f = onHide; if (f) f(); if (meter.kind) { meterTouch(); save(); } meter.last = 0; };
for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchmove']) document.addEventListener(type, meterTouch, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) hidden(); else if (atHome) cloudTick(); });
window.addEventListener('online', () => { if (atHome) cloudTick(); });
cloudReturn();
window.addEventListener('pagehide', hidden);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
document.getElementById('home-link').addEventListener('click', () => state.snap ? home() : null);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
load().then(home).catch(err => { view.textContent = 'No se ha podido abrir el almacenamiento del iPad: ' + err.message; });
