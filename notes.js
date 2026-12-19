// Notas de estudio (15/12/2026): dudas, bugs, ideas y notas de cada día, con fotos o capturas.
// Se guardan en el iPad y se suben a la carpeta La Torre Go (donde esté; desde el 15/12 en Opos) › Notas como un .md por día (dd_mm_aaaa.md) con sus imágenes al lado.
// Solo de la app: la Torre no las lee; las revisa Claude, igual que el documento de notas del PC.
'use strict';
const NOTE_KINDS = ['Duda', 'Bug', 'Idea', 'Nota'];
const NOTE_FOLDER = 'Notas';
let notes = null;   // { days: { 'aaaa-mm-dd': { Entries: [...], FileId, SentMd } }, folder }
let noteKind = 'Nota';
const noteImages = new Map();   // id de la imagen -> URL para verla
async function notesLoad() { if (!notes) notes = (await db.get('notes')) || { days: {}, folder: null }; return notes; }
const notesSave = () => db.set('notes', notes);
const noteFileName = day => day.split('-').reverse().join('_');
const noteTime = at => new Date(at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
function noteImageUrl(img) { if (!noteImages.has(img.Id)) noteImages.set(img.Id, URL.createObjectURL(img.Blob)); return noteImages.get(img.Id); }
// Fotos y capturas: como mucho 1600 px de lado y en JPEG, para que no pesen.
function noteShrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('No se ha podido leer la imagen.')), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Ese archivo no es una imagen que el iPad pueda abrir.')); };
    img.src = url;
  });
}
function noteMarkdown(day) {
  const d = notes.days[day];
  let md = `# Notas de estudio · ${parseDay(day).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}\n\nEscritas en La Torre Go.\n`;
  for (const e of d.Entries) {
    md += `\n## ${noteTime(e.At)} · ${e.Kind}\n\n${e.Text.trim() || '(sin texto)'}\n`;
    e.Images.forEach((img, i) => { md += `\n![${e.Kind} · imagen ${i + 1}](${img.Name})\n`; });
  }
  return md;
}
function notesPending() { return notes ? Object.entries(notes.days).filter(([day, d]) => d.Entries.length && (d.SentMd !== noteMarkdown(day) || d.Entries.some(e => e.Images.some(i => !i.FileId)))).map(([day]) => day) : []; }
async function noteAdd(kind, text, blobs = []) {
  await notesLoad();
  const day = today(), d = notes.days[day] || (notes.days[day] = { Entries: [], FileId: null, SentMd: null }), id = uid().slice(0, 8);
  d.Entries.push({ Id: id, At: new Date().toISOString(), Kind: kind, Text: text, Images: blobs.map((b, i) => ({ Id: id + '-' + (i + 1), Name: noteFileName(day) + '-' + id + '-' + (i + 1) + '.jpg', Blob: b, FileId: null })) });
  await notesSave(); return day;
}
// ---------- Dudas desde la corrección (idea del 19/12/2026) ----------
// Se escribe sin salir de la corrección y va a las notas de hoy, diciendo de qué ejercicio o pregunta es. El borrador se conserva si cambias de pantalla.
const doubtBox = () => '<details class="doubt" id="doubt"><summary>Apuntar una duda</summary><textarea id="doubt-text" aria-label="Tu duda" placeholder="Qué no entiendes"></textarea>' + button('doubt-save', 'GUARDAR LA DUDA') + '</details><p class="muted small" id="doubt-line" role="status"></p>';
function doubtWire(about) {
  const box = view.querySelector('#doubt'); if (!box) return;
  const text = view.querySelector('#doubt-text'), line = view.querySelector('#doubt-line'), old = state.drafts.doubt;
  if (old && old.About === about && old.Text) { text.value = old.Text; box.open = true; }
  text.addEventListener('input', () => { if (text.value.trim()) state.drafts.doubt = { About: about, Text: text.value }; else delete state.drafts.doubt; save(); });
  view.querySelector('#doubt-save').addEventListener('click', guard(async () => {
    if (!text.value.trim()) { line.textContent = 'Escribe antes la duda.'; return; }
    await noteAdd('Duda', 'Sobre ' + about + '.\n\n' + text.value.trim());
    text.value = ''; delete state.drafts.doubt; await save(); box.open = false; line.textContent = 'Duda guardada en las notas de hoy.';
    if (cloudLive()) notesPush().catch(() => {});   // si falla, se sube al sincronizar
  }));
}
// ---------- Subida a Drive ----------
async function noteUpload(name, parent, blob, mime, fileId) {
  if (fileId) {
    try { await drive('upload/drive/v3/files/' + fileId + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': mime }, body: blob }); return fileId; }
    catch (err) { if (err.status !== 404) throw err; }   // si lo borraste en Drive, se vuelve a crear
  }
  const mark = 'nota' + uid();
  const body = new Blob([`--${mark}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: mime })}\r\n--${mark}\r\nContent-Type: ${mime}\r\n\r\n`, blob, `\r\n--${mark}--`]);
  return (await (await drive('upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + mark }, body })).json()).id;
}
async function notesFolder() {
  if (!cloud.folder) await cloudInfo();
  if (notes.folder) { try { const f = await (await drive('drive/v3/files/' + notes.folder + '?fields=trashed')).json(); if (!f.trashed) return notes.folder; } catch (err) { if (err.status !== 404) throw err; } }
  const found = await driveFind(`name = '${NOTE_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and '${cloud.folder}' in parents`);
  notes.folder = found ? found.id : (await (await drive('drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: NOTE_FOLDER, mimeType: 'application/vnd.google-apps.folder', parents: [cloud.folder] }) })).json()).id;
  await notesSave(); return notes.folder;
}
let notesBusy = false;
async function notesPush() {
  await notesLoad(); const days = notesPending(); if (!days.length || notesBusy || !cloudLive()) return 0;
  notesBusy = true;
  try {
    const folder = await notesFolder();
    for (const day of days) {
      const d = notes.days[day];
      for (const e of d.Entries) for (const img of e.Images) if (!img.FileId) { img.FileId = await noteUpload(img.Name, folder, img.Blob, 'image/jpeg', null); await notesSave(); }
      const md = noteMarkdown(day);
      d.FileId = await noteUpload(noteFileName(day) + '.md', folder, new Blob([md], { type: 'text/markdown' }), 'text/markdown', d.FileId); d.SentMd = md; await notesSave();
    }
    return days.length;
  } finally { notesBusy = false; }
}
// ---------- Pantalla ----------
async function notesScreen(day = today()) {
  await notesLoad();
  const d = notes.days[day], entries = d ? d.Entries : [], handlers = {}, isToday = day === today();
  let html = `<h1>Notas${isToday ? ' de hoy' : ''}</h1><p class="muted">${esc(longDay(day))} · dudas, bugs e ideas para revisar con Claude. Se guardan en tu Drive, en la carpeta La Torre Go › ${NOTE_FOLDER}.</p>`;
  if (isToday) {
    html += '<section class="home-panel"><h2>Nueva nota</h2><div class="chips" role="radiogroup" aria-label="Tipo de nota">'
      + NOTE_KINDS.map(k => `<button type="button" class="chip" data-note-kind="${k}" aria-pressed="${k === noteKind}">${k}</button>`).join('') + '</div>'
      + '<textarea id="note-text" aria-label="Texto de la nota" placeholder="Escribe aquí la duda, el fallo o la idea"></textarea>'
      + '<input type="file" id="note-files" accept="image/*" multiple hidden><div id="note-preview" class="note-thumbs"></div>'
      + button('note-photo', 'Añadir foto o captura') + '<p class="error-box" id="note-problem"></p>' + button('note-save', 'GUARDAR NOTA', 'primary') + '</section>';
  }
  const pending = notesPending();
  html += `<p class="muted small" id="note-sync">${pending.length ? (cloudLive() ? 'Pendiente de subir a Drive.' : 'Se subirán a Drive cuando sincronices.') : entries.length ? 'Todo está en Drive.' : ''}</p>`;
  if (entries.length) {
    html += '<h2 class="section-heading">' + (isToday ? 'Hoy' : 'Notas del día') + '</h2>';
    entries.slice().reverse().forEach(e => {
      html += `<section class="home-panel note-entry"><p class="eyebrow">${noteTime(e.At)} · ${esc(e.Kind)}</p><p class="note-text">${esc(e.Text)}</p>`
        + (e.Images.length ? '<div class="note-thumbs">' + e.Images.map(img => `<a href="${noteImageUrl(img)}" target="_blank" rel="noopener"><img src="${noteImageUrl(img)}" alt="Imagen de la nota"></a>`).join('') + '</div>' : '')
        + (isToday ? button('note-del-' + e.Id, 'Borrar esta nota', 'quiet') : '') + '</section>';
      if (isToday) handlers['note-del-' + e.Id] = async () => { if (!confirm('¿Borrar esta nota? Si ya estaba en Drive, el archivo del día se actualizará sin ella.')) return; d.Entries = d.Entries.filter(x => x.Id !== e.Id); await notesSave(); notesAfterChange(day); };
    });
  } else if (!isToday) html += '<p class="muted">No hay notas ese día.</p>';
  const others = Object.keys(notes.days).filter(x => x !== day && notes.days[x].Entries.length).sort().reverse();
  if (others.length || !isToday) {
    html += '<details><summary>Otros días · ' + others.length + '</summary>';
    if (!isToday) { html += button('note-today', 'Volver a las notas de hoy'); handlers['note-today'] = () => notesScreen(); }
    others.forEach(x => { const id = 'note-day-' + x; html += button(id, longDay(x) + ' · ' + notes.days[x].Entries.length + (notes.days[x].Entries.length === 1 ? ' nota' : ' notas')); handlers[id] = () => notesScreen(x); });
    html += '</details>';
  }
  show(html, handlers); uiNav('notes');
  if (!isToday) return;
  const files = view.querySelector('#note-files'), preview = view.querySelector('#note-preview'), problem = view.querySelector('#note-problem'), text = view.querySelector('#note-text');
  const draft = state.drafts['note'] || (state.drafts['note'] = { Text: '' });
  text.value = draft.Text; text.addEventListener('input', () => { draft.Text = text.value; save(); });
  let picked = [];
  view.querySelectorAll('[data-note-kind]').forEach(b => b.addEventListener('click', () => { noteKind = b.dataset.noteKind; view.querySelectorAll('[data-note-kind]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
  view.querySelector('#note-photo').addEventListener('click', () => { files.value = ''; files.click(); });
  files.addEventListener('change', guard(async () => {
    problem.textContent = '';
    for (const f of files.files) { try { picked.push(await noteShrink(f)); } catch (err) { problem.textContent = err.message; } }
    preview.innerHTML = picked.map(b => `<img src="${URL.createObjectURL(b)}" alt="Imagen que se añadirá">`).join('');
  }));
  view.querySelector('#note-save').addEventListener('click', guard(async () => {
    if (!text.value.trim() && !picked.length) { problem.textContent = 'Escribe algo o añade una imagen.'; return; }
    const day0 = await noteAdd(noteKind, text.value, picked);
    draft.Text = ''; await save(); notesAfterChange(day0);
  }));
}
// Tras guardar o borrar: se ve enseguida y se sube en segundo plano si hay conexión.
function notesAfterChange(day) {
  notesScreen(day);
  if (cloudLive()) notesPush().then(n => { const line = view.querySelector('#note-sync'); if (line && n) line.textContent = 'Guardado en Drive a las ' + noteTime(new Date().toISOString()) + '.'; })
    .catch(err => { const line = view.querySelector('#note-sync'); if (line) line.textContent = 'No se ha podido subir a Drive: ' + (err.message || err) + ' Se intentará al sincronizar.'; });
}
