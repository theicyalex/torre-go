// Presentación y navegación. Las reglas de estudio siguen en app.js y en la Torre del PC.
'use strict';
let uiSection = 'home';
const uiIcon = name => `<img class="pixel-icon" src="assets/${name}.png" alt="">`;
function uiNav(section) {
  document.getElementById('header-sync').onclick = guard(syncScreen);
  if (section) uiSection = section;
  const nav = document.getElementById('main-nav'); if (!nav) return;
  nav.hidden = !state.snap;
  const routes = [['home', 'Hoy', 'home', home], ['practice', 'Práctica', 'notebook', () => practice()], ['library', 'Biblioteca', 'folder', library], ['lessons', 'Clases', 'play', lessonList], ['progress', 'Progreso', 'armillary', () => progressScreen()], ['notes', 'Notas', 'rune', () => notesScreen()]];
  nav.innerHTML = routes.map(([key, text, icon]) => `<button type="button" data-nav="${key}" ${key === uiSection ? 'aria-current="page"' : ''}>${uiIcon(icon)}<span>${text}</span></button>`).join('');
  routes.forEach(([key, , , fn]) => nav.querySelector(`[data-nav="${key}"]`).addEventListener('click', guard(fn)));
}
const uiPlan = () => state.snap && state.snap.Plan;
// La misión de entrada va siempre la primera, como en la Torre del PC (petición del usuario, 15/12/2026).
const uiDayTasks = day => { const list = day.Date === today() ? uiWithAhead(day.Tasks) : day.Tasks; return [...list.filter(t => t.Kind === 'ENTRY'), ...list.filter(t => t.Kind !== 'ENTRY')]; };
// ---------- Adelantar trabajo (torre-go-22, petición del usuario del 20/12/2026) ----------
// Igual que ADELANTAR en el PC: una tarea de otro día pasa a hoy. La misión de entrada, los repasos y el reto diario son de su día.
const uiSame = (a, b) => a.Plan === b.Plan && a.Id === b.Id;
const uiLast = (t, kinds) => state.events.filter(e => e.Type === 'PLAN' && e.Day === t.Plan && e.Key === t.Id && kinds.includes(e.Response)).slice(-1)[0];
const uiCanAdvance = t => t.Plan > today() && !['ENTRY', 'REVIEW', 'RESERVE'].includes(t.Kind) && t.Item !== 'L:reto';
// Lo de los días siguientes, cada tarea una vez y en el orden del plan.
function uiFuture() {
  const all = [];
  if (uiPlan()) for (const d of uiPlan().Days) if (d.Date >= today()) for (const t of d.Tasks.concat(d.Moved.map(m => m.Task), d.Extra)) if (uiCanAdvance(t) && !all.some(x => uiSame(x, t))) all.push(t);
  return all.sort((a, b) => a.Plan.localeCompare(b.Plan));
}
const uiPulled = t => { const e = uiLast(t, ['PULL', 'UNPULL']); return e ? e.Response === 'PULL' : t.Section === 'ADELANTADO'; };
const uiDoneToday = t => { const e = uiLast(t, ['DONE', 'OPEN']); return !!e && e.Response === 'DONE' && isoDay(new Date(e.At)) === today(); };
function uiWithAhead(tasks) {
  const kept = tasks.filter(t => t.Section !== 'ADELANTADO' || uiPulled(t) || uiTaskDone(t));
  const added = uiFuture().filter(t => (uiPulled(t) || uiDoneToday(t)) && !kept.some(x => uiSame(x, t)));
  return kept.concat(added.map(t => ({ ...t, Section: 'ADELANTADO' })));
}
const AHEAD_DAYS = 3;
function uiAhead(handlers, open) {
  const mine = uiDayTasks(uiDay(today())), list = uiFuture().filter(t => !uiTaskDone(t) && !mine.some(x => uiSame(x, t) || t.Item && x.Item === t.Item && !uiTaskDone(x)));
  const days = Array.from(new Set(list.map(t => t.Plan))).slice(0, AHEAD_DAYS);
  if (!days.length) return '<p class="muted small">No queda nada que adelantar en el plan que tiene este iPad.</p>';
  let html = `<details id="ahead" ${open ? 'open' : ''}><summary>Adelantar trabajo de los próximos días</summary><p class="muted small">Toca una tarea y pasa a hoy. Lo que hagas cuenta para hoy, y ya no te saldrá en su día.</p>`;
  days.forEach((date, k) => {
    html += `<h3>${esc(longDay(date))}</h3><section class="home-panel task-list">`;
    list.filter(t => t.Plan === date).forEach((t, i) => { const id = 'ahead-' + k + '-' + i; html += uiTaskRow(t, id).replace('>PENDIENTE<', '>ADELANTAR<'); handlers[id] = () => uiPull(t); });
    html += '</section>';
  });
  return html + '</details>';
}
async function uiPull(t) {
  state.events.push({ Id: uid(), Type: 'PLAN', At: new Date().toISOString(), Day: t.Plan, Key: t.Id, Response: 'PULL' });
  await save(); planTask({ ...t, Section: 'ADELANTADO' });
}
async function uiRestChoice(response) {
  state.events.push({ Id: uid(), Type: 'DAY', At: new Date().toISOString(), Day: today(), Response: response });
  await save(); home();
}
const uiDay = date => uiPlan() && uiPlan().Days.find(d => d.Date === date);
function uiTaskDone(t) {
  const local = uiLast(t, ['DONE', 'OPEN']);
  return local ? local.Response === 'DONE' : t.Done || uiJustDone(t);
}
// Terminada aquí y aún sin sincronizar: la Torre del PC la marcará con estas mismas reglas. Un test hecho una vez marca una sola tarea.
function uiJustDone(t) {
  const item = t.Item || '', reto = item.match(/^S:RETO:([A-Z]+-\d+):(A\d+)$/), ended = key => state.events.some(e => e.Type === 'FIN' && e.Key === key && isoDay(new Date(e.At)) === today());
  if (item.startsWith('L:') && !item.endsWith(':lectura') && ended(item)) {
    const day = uiDay(today()), first = day && uiDayTasks(day).find(x => x.Item === item && !x.Done);
    return first ? first.Plan === t.Plan && first.Id === t.Id : true;
  }
  if (reto) { const mine = retos().filter(r => r.Kind === 'NUEVO' && r.Topic === 'AEMET2026-' + reto[1] && r.Apartado === reto[2]); return mine.length > 0 && mine.every(retoSent); }
  return t.Kind === 'TRANSFER' && ended('TRANSFER');
}
const uiPendingMark = t => !t.Done && uiJustDone(t) || !!uiLast(t, ['DONE', 'OPEN']);
const uiTaskIcon = t => t.Kind === 'ORACLE' ? 'play' : t.Kind === 'RUNES' ? 'rune' : t.Kind === 'REVIEW' ? 'seal' : (t.Item || '').startsWith('L:') ? 'folder' : 'notebook';
// torre-go-20 · Los repasos enseñan también el tiempo real de hoy: los minutos previstos son solo una estimación (nota del 19/12).
const uiRealTime = (t, date) => { const m = t.Kind === 'REVIEW' && date === today() ? Math.round(spentToday('REPASO') / 60) : 0; return m ? hoursText(m) + ' reales hoy' : ''; };
const uiMeta = (t, date = today()) => [t.Block, t.Minutes ? t.Minutes + ' min previstos' : '', uiRealTime(t, date), t.Section === 'PENDIENTE' ? 'De un día anterior' : t.Section === 'ADELANTADO' ? 'Adelantada' : ''].filter(Boolean).map(esc).join(' · ');
function uiTaskRow(t, id, date = today()) {
  const done = uiTaskDone(t);
  return `<button type="button" class="task-row ${done ? 'done' : ''}" id="${id}">${uiIcon(done ? 'check' : uiTaskIcon(t))}<span class="task-text"><strong>${esc(t.Title)}</strong><small>${uiMeta(t, date)}</small></span><span class="task-status">${uiPendingMark(t) ? (done ? 'HECHA · POR SINCRONIZAR' : 'POR SINCRONIZAR') : done ? 'HECHA' : 'PENDIENTE'}</span></button>`;
}
function uiNotices(handlers) {
  let html = state.notices.map(n => `<div class="note bad"><strong>Hay un registro que el PC no ha incorporado</strong><br>${esc(n.what)}: ${esc(n.reason)}</div>`).join('');
  if (state.notices.length) { html += button('clear-notices', 'Entendido, quitar estos avisos', 'quiet'); handlers['clear-notices'] = async () => { state.notices = []; await save(); home(); }; }
  return html;
}
function renderToday() {
  const handlers = { settings: syncScreen, load: pick, practice: () => practice(), plan: () => planScreen() };
  const s = state.snap;
  let html = `<div class="home-intro"><div><p class="eyebrow">${esc(longDay(today()))}</p><h1>Hoy en la Torre</h1><p class="muted">Tu jornada, paso a paso.</p></div><img class="science" src="assets/armillary.png" alt="Esfera armilar en pixel art"></div>`;
  html += uiNotices(handlers);
  if (!s) {
    html += '<section class="home-panel"><h2>Bienvenido a la Torre</h2><p class="muted">Conecta con Drive para recibir tu plan, tus materiales y tu progreso del PC.</p>' + cloudHome(handlers)
      + '<details><summary>Cargar el estado a mano</summary><p class="muted">Elige estado.json de Google Drive › Mi unidad › Opos › La Torre Go.</p>' + button('load', 'Cargar estado') + '</details></section>';
    show(html, handlers); document.body.classList.add('dashboard'); uiNav('home'); return;
  }
  const age = Math.round((parseDay(today()) - parseDay(isoDay(new Date(s.GeneratedAt)))) / 86400000);
  if (age >= 2) html += `<div class="note warn">Este estado es del ${esc(longDay(isoDay(new Date(s.GeneratedAt))))}. Sincroniza para recibir los cambios del PC.</div>`;
  if (state.drafts.reading) { html += button('reading', 'Has vuelto de Drive · terminar lo que abriste', 'primary'); handlers.reading = reading; }
  const day = uiDay(today());
  if (day && isRest(today())) {
    // Igual que en el PC: en descanso no toca nada, pero se puede estudiar.
    const left = uiDayTasks(day).filter(t => !uiTaskDone(t));
    html += `<section class="home-panel"><h2>Hoy es tu día libre</h2><p class="muted">Hoy no te toca nada. Si prefieres estudiar, tendrás a mano tus repasos, tus hojas de Runas${left.length ? ', lo que quedó pendiente (' + plural(left.length, 'tarea', 'tareas') + ')' : ''} y el trabajo de los próximos días.</p>${button('study-today', 'Hoy quiero estudiar', 'primary')}</section>`;
    handlers['study-today'] = () => uiRestChoice('STUDY');
    html += button('plan', 'Ver el plan completo', 'quiet');
  } else if (day) {
    const free = day.Rest || state.snap.RestDates.includes(today());  // descanso que has elegido estudiar
    const tasks = uiDayTasks(day), done = tasks.filter(uiTaskDone), left = tasks.filter(t => !uiTaskDone(t));
    const percent = tasks.length ? Math.round(done.length / tasks.length * 100) : 0;
    html += `<section class="home-panel"><div class="plan-heading"><h2>Tu plan de hoy</h2><span>${done.length} de ${tasks.length} tareas</span></div>`
      + (tasks.length ? `<div class="pixel-progress" role="progressbar" aria-label="Tareas hechas del plan de hoy" aria-valuemin="0" aria-valuemax="${tasks.length}" aria-valuenow="${done.length}"><span style="width:${percent}%"></span></div>` : '')
      + `<p class="muted small">${tasks.length ? left.length ? 'A tu ritmo: lo que no acabes hoy sigue mañana.' : 'Has hecho lo previsto para hoy. Si quieres, puedes adelantar.' : free ? 'Hoy no tenías nada previsto: elige abajo qué adelantar.' : 'No hay tareas previstas para hoy.'}</p>`
      + (uiPlan().GeneratedDay !== today() ? '<p class="muted small">Previsión del último estado. Sincroniza para actualizar la distribución de tareas.</p>' : '') + '</section>';
    if (day.Note && !free) html += `<p class="muted small day-note">${esc(day.Note)}</p>`;
    if (left.length) {
      const next = left[0]; handlers.next = () => planTask(next);
      html += `<section class="home-panel next-task"><p class="eyebrow">${uiIcon('play')} SIGUIENTE ACTIVIDAD</p><h2>${esc(next.Title)}</h2><p class="muted">${uiMeta(next)}</p><div class="next-actions"><span class="muted small">${esc(next.Technique || 'A tu ritmo, según el plan del PC.')}</span>${button('next', 'Continuar →', 'primary')}</div></section>`;
    }
    if (left.length > 1 || done.length) {
      html += '<h2 class="section-heading">El resto de tu jornada</h2><section class="home-panel task-list">';
      left.slice(1).concat(done).forEach((t, i) => { const id = 'today-task-' + i; html += uiTaskRow(t, id); handlers[id] = () => planTask(t); });
      html += '</section>';
    }
    if (free) {
      const reviews = dueRunes().length + dueSheets().length;
      if (reviews) { html += button('reviews', 'Repasos y hojas de Runas de hoy · ' + reviews); handlers.reviews = () => practice(); }
    }
    html += uiAhead(handlers, free || !left.length);
    if (free) { html += button('rest-today', 'Al final descanso', 'quiet'); handlers['rest-today'] = () => uiRestChoice('REST'); }
    if (day.Moved.length || day.Extra.length) html += `<p class="muted small">${day.Moved.length ? day.Moved.length + ' tareas pasan a otro día. ' : ''}${day.Extra.length ? day.Extra.length + ' tareas extra quedan fuera de la jornada. ' : ''}Puedes consultarlas en el plan completo.</p>`;
    html += button('plan', 'Ver el plan completo', 'quiet');
  } else {
    html += '<section class="home-panel"><h2>Tu plan</h2><p class="muted">' + (uiPlan() ? 'No hay un día previsto para esta fecha en el estado recibido.' : 'Este estado todavía no incluye el plan. Sincroniza con la nueva Torre del PC para recibirlo.') + '</p>' + button('settings', 'Sincronizar con el PC') + '</section>';
    html += '<section class="home-panel next-task"><p class="eyebrow">' + uiIcon('notebook') + ' PARA CONTINUAR</p><h2>Tu práctica está disponible</h2><p class="muted">Accede a tus problemas, Runas, test y sellos.</p>' + button('practice', 'Abrir Práctica →', 'primary') + '</section>';
    if (uiPlan()) html += button('plan', 'Ver el plan completo', 'quiet');
  }
  html += `<button type="button" id="sync-settings" class="sync-status">${uiIcon('gear')}<span>${esc(sync.text || (navigator.onLine === false ? 'Sin conexión · guardado en este iPad' : state.events.length ? 'Hay registros pendientes de confirmar en el PC' : 'Sincronización y estado'))}</span></button>`;
  handlers['sync-settings'] = syncScreen;
  show(html, handlers); document.body.classList.add('dashboard'); uiNav('home');
}
function syncScreen() {
  const handlers = { load: pick, export: exportEvents, back: home };
  let html = '<h1>Sincronización</h1>' + cloudHome(handlers);
  if (state.snap) html += `<p class="muted small">Estado del PC: ${esc(new Date(state.snap.GeneratedAt).toLocaleString('es-ES'))}</p>`;
  html += `<p>${state.events.length ? 'Tienes registros guardados en el iPad pendientes de confirmar en el PC.' : 'No hay registros pendientes.'}</p>`;
  if (state.events.length) html += button('export', 'Guardar registros a mano') + '<p class="muted small">Guárdalos en Google Drive › Mi unidad › Opos › La Torre Go. No se borran hasta recibir la confirmación del PC.</p>';
  html += button('load', 'Cargar estado nuevo') + button('back', 'Volver a Hoy', 'quiet');
  show(html, handlers);
}
function planScreen(date = today()) {
  const plan = uiPlan(); if (!plan) return home();
  const day = uiDay(date), handlers = { back: home };
  let html = '<h1>Plan completo</h1><p class="muted">El plan lo organiza la Torre del PC. Los días futuros son una previsión hasta la próxima sincronización.</p><label for="plan-date">Día del plan</label><select id="plan-date">'
    + plan.Days.map(d => `<option value="${esc(d.Date)}" ${d.Date === date ? 'selected' : ''}>${esc(longDay(d.Date))}</option>`).join('') + '</select>';
  if (day) {
    if (day.Note) html += `<p class="muted">${esc(day.Note)}</p>`;
    if (day.Minimum) html += `<div class="note">Mínimo del día: ${esc(day.Minimum)}</div>`;
    html += '<section class="home-panel task-list">';
    uiDayTasks(day).forEach((t, i) => { const id = 'plan-task-' + i; html += uiTaskRow(t, id, date); handlers[id] = () => planTask(t, date); });
    html += uiDayTasks(day).length ? '</section>' : '<p class="muted">No hay tareas previstas.</p></section>';
    if (day.Moved.length) html += '<details><summary>Pasan a otro día · ' + day.Moved.length + '</summary>' + day.Moved.map(m => `<p class="muted small">${esc(longDay(m.To))} · ${esc(m.Task.Title)}</p>`).join('') + '</details>';
    if (day.Extra.length) { html += '<details><summary>Extra · fuera de la jornada · ' + day.Extra.length + '</summary>'; day.Extra.forEach((t, i) => { const id = 'extra-task-' + i; html += uiTaskRow(t, id, date); handlers[id] = () => planTask(t, date); }); html += '</details>'; }
  }
  show(html + button('back', 'Volver a Hoy', 'quiet'), handlers); uiNav('home');
  view.querySelector('#plan-date').addEventListener('change', e => planScreen(e.target.value));
}
// Tema con estudio propio en la Torre: el estado trae sus problemas o sus retos.
const uiStudied = topic => problems().some(p => p.Topic === topic) || retos().some(r => r.Topic === topic);
function planTask(t, date = today()) {
  const done = uiTaskDone(t), handlers = { back: () => date === today() ? home() : planScreen(date) };
  let html = `<h1>${esc(t.Title)}</h1><p class="muted">${uiMeta(t, date)}</p>` + (t.Technique ? `<div class="note">${esc(t.Technique)}</div>` : '');
  const actions = []; let used = '';
  if (t.Kind === 'ORACLE') {
    if (t.ClassToMs > t.ClassFromMs) html += `<p class="muted">Tramo previsto de la grabación: ${clockText(t.ClassFromMs)}–${clockText(t.ClassToMs)}.</p>`;
    const cs = lessons().filter(c => t.ClassIds.includes(c.Class));
    html += cs.length ? cs.map(lessonButton).join('') : '<p class="muted">Esta clase aún no está en la biblioteca del estado. Sincroniza para recibir su enlace.</p>';
  }
  const item = t.Item || '', match = item.match(/^S:RETO:([A-Z]+-\d+):(A\d+)$/), law = item.match(/^L:(\d+)(:antes)?$/);
  if (match) {
    const next = () => retos().filter(r => r.Topic === 'AEMET2026-' + match[1] && r.Apartado === match[2] && r.Kind === 'NUEVO' && retoReady(r));
    if (next().length) actions.push(['open', 'Abrir los retos del apartado', () => { const first = next()[0]; return first.Read ? reto(next) : retoIntro(first, next().length, next); }]);
    else if (uiStudied('AEMET2026-' + match[1])) used = 'apartado';
  } else if (law || item === 'L:reto') {
    const unit = law ? Number(law[1]) : LEG_RETO, before = !!(law && law[2]), list = law ? legTest(unit, before) : legReto();
    if (list.length) actions.push(['open', item === 'L:reto' ? 'Abrir el reto acumulativo' : isReading(unit) ? 'Abrir el test' : 'Abrir el test de Legislación', () => legStart(unit, before, t.Title, list)]);
    else html += '<p class="muted">' + (law ? isReading(unit) ? 'No hay preguntas de esta lectura en el estado que tiene este iPad. Sincroniza.' : 'No hay preguntas de estos artículos.' : 'No te queda ninguna pregunta por hoy: las que aciertas vuelven dentro de unos días.') + '</p>';
  } else if (t.Kind === 'RUNES') actions.push(['open', 'Abrir las Runas', () => practice('Runas')]);
  else if (t.Kind === 'REVIEW') actions.push(['open', 'Abrir los repasos', () => practice('Repasos')]);
  else if (t.Kind === 'TRANSFER') actions.push(['open', 'Abrir el taller', () => reto(() => retos().filter(r => r.Kind === 'TALLER' && retoReady(r)))]);
  else if (['BANK', 'PROBLEMS', 'PRACTICE'].includes(t.Kind) || /^(A:NUCLEO:|P:AEMET2026-)/.test(item)) {
    const topic = t.Topics.find(x => problems().some(p => p.Topic === x));
    actions.push(['open', 'Abrir los problemas', () => topic ? problemTopic(topic) : practice('Problemas')]);
  }
  // Cuestionario de un tema con estudio propio: sus preguntas son los retos del tema.
  else if (t.Kind === 'MISSION' || t.Kind === 'ENTRY' && /pregunta/i.test(t.Title)) {
    const next = () => retos().filter(r => t.Topics.includes(r.Topic) && r.Kind === 'NUEVO' && retoReady(r));
    if (next().length) actions.push(['open', 'Abrir los retos del tema', () => reto(next)]);
    else if (t.Kind === 'MISSION' && t.Topics.some(uiStudied)) used = 'tema';
  } else if (t.Kind === 'ENTRY') {
    const topic = t.Topics.find(x => problems().some(p => p.Topic === x && problemReady(p)));
    if (/problema/i.test(t.Title)) actions.push(['open', 'Abrir los problemas', () => topic ? problemTopic(topic) : practice('Problemas')]);
    else actions.push(['open', /runa/i.test(t.Title) ? 'Abrir las Runas' : /eco/i.test(t.Title) ? 'Abrir los repasos' : 'Abrir Práctica', () => practice(/runa/i.test(t.Title) ? 'Runas' : '')]);
  }
  // torre-go-20 · Sin preguntas nuevas, la tarea salía sin botón y sin explicación (nota del 20/12).
  if (used) html += `<div class="note"><strong>Ya has respondido todas las preguntas de este ${used}.</strong><br>${done ? 'No te queda nada que hacer en esta tarea.' : 'No te queda nada que hacer aquí: puedes marcar la tarea como hecha.'}</div>`;
  // torre-go-18 · Una tarea con varios temas (p. ej. las hojas de Meteorología 1 y 2) da un botón de materiales por tema (nota del 17/12).
  const shelfTopics = t.Topics.filter(x => shelves().some(s => s.Topic === x));
  shelfTopics.forEach((x, i) => actions.push(['materials' + (i || ''), shelfTopics.length > 1 ? 'Consultar los materiales · ' + shortName(shelfName(x)) : 'Consultar los materiales del tema', () => shelf(x)]));
  if (t.Url && /^https:\/\/(?:www\.)?tecadoposiciones\.com(?:\/|$)/i.test(t.Url)) html += `<a class="action" target="_blank" rel="noopener" href="${esc(t.Url)}">Abrir en TECAD</a>`;
  for (const [id, label, fn] of actions) { html += button(id, label, id === 'open' ? 'primary' : ''); handlers[id] = fn; }
  if (!actions.length && !used && t.Kind !== 'ORACLE' && item !== 'L:reto') html += '<p class="muted">Puedes realizar esta tarea con tus materiales o en la Torre del PC.</p>';
  html += '<h2>Cumplimiento del plan</h2><p class="muted small">Esta marca registra que has hecho la tarea. No cambia el dominio del tema ni los sellos. La práctica se confirma con sus intentos al sincronizar.</p>'
    + button('mark-task', done ? 'Desmarcar tarea' : 'Ya he hecho esta tarea', done ? '' : 'primary');
  handlers['mark-task'] = async () => {
    if (!confirm(done ? '¿Dejar esta tarea como pendiente?' : '¿Confirmas que has terminado esta tarea del plan?')) return;
    state.events.push({ Id: uid(), Type: 'PLAN', At: new Date().toISOString(), Day: t.Plan, Key: t.Id, Response: done ? 'OPEN' : 'DONE' });
    await save(); home();
  };
  if (!done && t.Plan > today() && uiPulled(t)) {
    html += button('unpull', 'Dejarla para el ' + longDay(t.Plan), 'quiet');
    handlers.unpull = async () => { state.events.push({ Id: uid(), Type: 'PLAN', At: new Date().toISOString(), Day: t.Plan, Key: t.Id, Response: 'UNPULL' }); await save(); home(); };
  }
  show(html + button('back', 'Volver', 'quiet'), handlers); wireLinks();
}

// ---------- Progreso (Torre 0.10.130) ----------
// Solo se consulta: lo calcula la Torre al sincronizar, igual que en su Observatorio y en la Llama del Éter.
const PROGRESS_LEVEL = { VERDE: 'Verde · todo hecho', AMARILLO: 'Amarillo · versión mínima', AZUL: 'Azul · misión de entrada', LIBRE: 'Libre', '': 'Sin encender' };
const PROGRESS_SUBJECTS = [['', 'Todas'], ['Física', 'Física'], ['Matemáticas', 'Matemáticas'], ['Meteorología', 'Meteorología'], ['Temas generales', 'Legislación']];
// Porcentajes enteros que siempre suman 100 (se reparte el resto a los decimales mayores).
function percents(counts) {
  const total = counts.reduce((a, x) => a + x, 0); if (!total) return counts.map(() => 0);
  const raw = counts.map(x => 100 * x / total), out = raw.map(Math.floor); let left = 100 - out.reduce((a, x) => a + x, 0);
  raw.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out;
}
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const hoursText = m => m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min';
function progressBar(parts, label) {
  const total = parts.reduce((a, x) => a + x[0], 0) || 1;
  return `<div class="pixel-progress progress-stack" role="img" aria-label="${esc(label)}">${parts.map(([n, color]) => n ? `<span style="width:${(100 * n / total).toFixed(2)}%;background:${color}"></span>` : '').join('')}</div>`;
}
// Progreso al día (idea del 20/12/2026): lo que ya está hecho en este iPad cuenta al momento, aunque la Torre aún no lo haya recogido.
// Mismas cuentas que la Torre (Engine.WeekCompliance): minutos hechos entre los previstos, quitando el día más cargado de la semana.
// Cada tarea cuenta en el día en que se planificó, no en el día en que se hace. El dominio y los sellos siguen siendo cosa de la Torre.
function progressWeek() {
  const g = state.snap.Progress, plan = uiPlan(), tasks = new Map();
  if (plan) for (const d of plan.Days) for (const t of d.Tasks.concat(d.Extra, d.Moved.map(m => m.Task))) if (t.Kind !== 'RESERVE' && !tasks.has(t.Plan + '|' + t.Id)) tasks.set(t.Plan + '|' + t.Id, t);
  const days = [];
  for (let i = 0, date = mondayOf(today()); i < 7; i++, date = addDays(date, 1)) {
    const known = g.Days.find(x => x.Date === date), mine = Array.from(tasks.values()).filter(t => t.Plan === date), sum = list => list.reduce((a, t) => a + t.Minutes, 0);
    const planned = known ? known.Planned : sum(mine), done = known ? known.Done : sum(mine.filter(t => t.Done));
    const change = sum(mine.filter(t => !t.Done && uiTaskDone(t))) - sum(mine.filter(t => t.Done && !uiTaskDone(t)));
    days.push({ date, known, planned, done: Math.max(0, done + change), change });
  }
  const work = days.filter(d => d.planned), target = work.reduce((a, d) => a + d.planned, 0) - (work.length > 1 ? Math.max(...work.map(d => d.planned)) : 0);
  return { days, percent: target > 0 ? Math.round(100 * Math.min(1, work.reduce((a, d) => a + d.done, 0) / target)) : -1, local: days.some(d => d.change) };
}
const WAITING = [['RETO', 'pregunta', 'preguntas'], ['LEG', 'pregunta de lectura', 'preguntas de lecturas'], ['PROBLEM', 'problema', 'problemas'], ['SHEET', 'hoja de Runas', 'hojas de Runas'], ['REVIEW', 'Runa', 'Runas'], ['LONGRUNE', 'repaso largo de Runa', 'repasos largos de Runas'], ['UNIT', 'repaso de un sello', 'repasos de sellos'], ['REPASO', 'repaso antes del sello', 'repasos antes del sello'], ['SEAL', 'sello entregado', 'sellos entregados'], ['CLASS', 'clase vista', 'clases vistas']];
const waitingText = list => WAITING.map(([type, one, many]) => [list.filter(e => e.Type === type).length, one, many]).filter(x => x[0]).map(x => plural(...x)).join(' · ');
function progressScreen(subject) {
  const g = state.snap && state.snap.Progress;
  if (subject === undefined) subject = state.drafts['progress-subject'] || '';
  if (!g) { show('<h1>Progreso</h1><p class="muted">Este estado aún no trae el progreso. Abre la Torre con la versión 0.10.130 o posterior y vuelve a sincronizar.</p>', {}); uiNav('progress'); return; }
  // torre-go-20 · Se suma el tiempo de este iPad que la Torre aún no ha recogido. Un día que no venga en el estado sale solo si tiene tiempo.
  const plan = progressWeek(), week = [], waiting = day => Math.round(pendingStudy(day) / 60); let extra = 0;
  for (let i = 0, start = parseDay(mondayOf(today())); i < 7; i++) {
    const date = isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)); if (date > today()) break;
    const d = g.Days.find(x => x.Date === date), more = waiting(date), p = plan.days[i];
    if (d || more || p.planned) { extra += more; week.push({ ...(d || { Date: date, Minutes: 0 }), Planned: p.planned, Done: p.done, Minutes: (d ? d.Minutes : 0) + more }); }
  }
  const weekMinutes = week.reduce((a, d) => a + d.Minutes, 0);
  let html = `<h1>Progreso</h1><p class="muted small">Calculado por la Torre el ${esc(new Date(state.snap.GeneratedAt).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' }))}. El tiempo y las tareas de este iPad cuentan al momento. El dominio, la Llama y los sellos se actualizan cuando la Torre recoge tus intentos.</p>`;
  html += '<section class="home-panel"><h2>Esta semana</h2>';
  if (plan.percent >= 0) html += `<p>Plan cumplido: <strong>${plan.percent} %</strong>${plan.local ? ' <span class="muted small">(con lo de este iPad)</span>' : ''}</p>` + progressBar([[plan.percent, 'var(--cyan)'], [100 - plan.percent, 'transparent']], 'Plan cumplido esta semana: ' + plan.percent + ' %');
  html += `<p>Tiempo de estudio: <strong>${hoursText(weekMinutes)}</strong>${extra ? ` <span class="muted small">(${hoursText(extra)} por recoger en la Torre)</span>` : ''}</p>`;
  html += '<ul class="progress-days">' + week.map(d => `<li><span>${esc(longDay(d.Date))}</span><span>${d.Minutes ? hoursText(d.Minutes) : '—'}${d.Planned ? ` · plan ${d.Done} de ${d.Planned} min` : ''}</span></li>`).join('') + '</ul></section>';
  const open = answers().filter(e => e.Type !== 'PLAN' && e.Type !== 'DAY'), text = waitingText(open);
  if (text) html += `<section class="home-panel"><h2>Por recoger en la Torre</h2><p>${esc(text)}.</p><p class="muted small">Ya está guardado en el iPad. Entrará en el dominio de cada tema cuando la Torre sincronice.</p></section>`;
  if (g.FlameCounted) {
    html += `<section class="home-panel"><h2>La Llama del Éter</h2><p>Encendida <strong>${g.FlameLit} de ${g.FlameCounted}</strong> días de plan en los últimos 14 · objetivo: ${g.FlameGoal}. Los días libres no cuentan.</p>`
      + '<div class="flame-strip">' + g.Days.map(d => `<span class="flame-day flame-${(d.Level || 'none').toLowerCase()}${d.Lit ? ' lit' : ''}${d.Today ? ' today' : ''}" title="${esc(longDay(d.Date) + ' · ' + (PROGRESS_LEVEL[d.Level] || d.Level))}"></span>`).join('') + '</div>'
      + '<p class="muted small">Verde: todo hecho · amarillo: versión mínima · azul: misión de entrada · gris: libre.</p></section>';
  }
  html += `<section class="home-panel"><h2>Temario</h2><p>Estudiado: <strong>${g.Studied} de ${g.Total}</strong> temas (${g.StudiedPercent.toLocaleString('es-ES')} %) · dominado: <strong>${g.Mastered}</strong> (${g.MasteredPercent.toLocaleString('es-ES')} %)</p>`
    + progressBar([[g.MasteredPercent, 'var(--amethyst)'], [g.StudiedPercent - g.MasteredPercent, 'var(--cyan)'], [100 - g.StudiedPercent, 'transparent']], 'Temario estudiado ' + g.StudiedPercent + ' %') + '<p class="muted small">El porcentaje tiene en cuenta el peso de cada tema. «Estudiado» llega con el sello del tema.</p></section>';
  html += '<h2 class="section-heading">Temas</h2><p class="muted small"><span class="key" style="background:var(--cyan)"></span> sólido · <span class="key" style="background:var(--amethyst)"></span> en progreso · <span class="key" style="background:var(--crimson)"></span> frágil</p>' + `<div class="chips" role="toolbar" aria-label="Asignatura">${PROGRESS_SUBJECTS.map(x => `<button type="button" class="chip" data-progress-subject="${esc(x[0])}" aria-pressed="${x[0] === subject}">${x[1]}</button>`).join('')}</div>`;
  const topics = g.Topics.filter(t => !subject || t.Area.startsWith(subject));
  if (!topics.length) html += '<p class="muted">Todavía no has trabajado ningún tema de esta asignatura.</p>';
  topics.forEach(t => {
    const n = t.Solid + t.Progress + t.Fragile;
    const mine = waitingText(open.filter(e => e.Topic === t.Topic));
    html += `<section class="home-panel progress-topic"><h3>${esc(t.Name)}</h3>${mine ? `<p class="small">Por recoger: ${esc(mine)}.</p>` : ''}<p class="muted small">${esc(t.Mastered ? 'Consolidado' : t.State === 'Sin empezar' && n ? 'Sin empezar en el plan' : t.State)}${t.Studied && !t.Mastered && t.State !== 'Estudiado' ? ' · estudiado' : ''}</p>`
      + (n ? progressBar([[t.Solid, 'var(--cyan)'], [t.Progress, 'var(--amethyst)'], [t.Fragile, 'var(--crimson)']], `${plural(t.Solid, 'sólido', 'sólidos')}, ${t.Progress} en progreso, ${plural(t.Fragile, 'frágil', 'frágiles')}`)
        + `<p class="small">${plural(n, 'elemento', 'elementos')}: ${(([a, b, c]) => `${a} % sólidos · ${b} % en progreso · ${c} % frágiles`)(percents([t.Solid, t.Progress, t.Fragile]))}</p>` : '<p class="muted small">Aún sin resultados de tests, Runas ni problemas.</p>') + '</section>';
  });
  html += '<p class="muted small">Cada elemento es algo que la Torre sigue por separado: un concepto, una pregunta de test, una fórmula en cada modalidad, un tipo de problema o un problema. Frágil: el último intento falló, o hubo dos fallos en una semana. Sólido: aciertos a la primera y sin ayuda en dos días distintos.</p>';
  show(html, {}); document.body.classList.add('dashboard'); uiNav('progress');
  view.querySelectorAll('[data-progress-subject]').forEach(b => b.addEventListener('click', () => { state.drafts['progress-subject'] = b.dataset.progressSubject; save(); progressScreen(b.dataset.progressSubject); }));
}
const mondayOf = day => { const d = parseDay(day); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return isoDay(d); };
