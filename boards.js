// Pizarra de estudio (nota del usuario del 17/12/2026): para probar demostraciones o hacer esquemas de conceptos a mano, con el mismo
// lienzo y las mismas hojas que los problemas. Se guarda en el iPad; cada hoja con algo escrito se sube como imagen PNG a
// la carpeta La Torre Go › Pizarras de Drive. Solo de la app: la Torre no la lee.
'use strict';
const BOARD_FOLDER = 'Pizarras';
let boards = null;   // { List: [{ Id, Title, Created, Updated, Sheets, Cur, Files, Sent }], Folder }
async function boardsLoad() { if (!boards) boards = (await db.get('boards')) || { List: [], Folder: null }; return boards; }
const boardsSave = () => db.set('boards', boards);
const boardName = b => (b.Title || '').trim() || 'Pizarra del ' + new Date(b.Created).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
const boardInk = b => b.Sheets.some(s => s.S.length);
const boardsPending = () => boards ? boards.List.filter(b => boardInk(b) && b.Sent !== b.Updated) : [];
function boardsHome(handlers) {
  handlers['boards'] = () => boardList();
  return '<h2>Pizarra de estudio</h2><p class="muted">Para probar una demostración o hacer un esquema de un concepto. Se guarda en Drive, en La Torre Go › ' + BOARD_FOLDER + '.</p>' + button('boards', 'Abrir la pizarra');
}
async function boardList() {
  await boardsLoad(); studying(null);
  const handlers = { 'board-new': boardNew, back: () => practice('Pizarra') };
  let html = '<h1>Pizarra de estudio</h1>' + button('board-new', 'NUEVA PIZARRA', 'primary');
  const pending = boardsPending().length;
  if (boards.List.length) html += `<p class="muted small" id="board-sync">${pending ? (cloudLive() ? 'Hay pizarras pendientes de subir a Drive.' : 'Se subirán a Drive cuando sincronices.') : 'Todas están en Drive.'}</p>`;
  boards.List.slice().sort((a, b) => b.Updated.localeCompare(a.Updated)).forEach(b => {
    const id = 'board-' + b.Id, n = b.Sheets.filter(s => s.S.length).length;
    html += button(id, boardName(b) + ' · ' + (n === 1 ? '1 hoja' : n + ' hojas') + ' · ' + new Date(b.Updated).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }));
    handlers[id] = () => boardEdit(b);
  });
  if (!boards.List.length) html += '<p class="muted">Todavía no tienes ninguna pizarra.</p>';
  show(html + button('back', 'Volver a Práctica', 'quiet'), handlers); uiNav('practice');
}
async function boardNew() {
  await boardsLoad(); const now = new Date().toISOString();
  const b = { Id: uid().slice(0, 8), Title: '', Created: now, Updated: now, Sheets: [newSheet()], Cur: 0, Files: [], Sent: null };
  boards.List.push(b); await boardsSave(); boardEdit(b);
}
async function boardTouch(b) { b.Updated = new Date().toISOString(); await boardsSave(); }
function boardEdit(b) {
  studying('LECTURA');
  const tabs = b.Sheets.map((s, i) => `<button type="button" class="chip" data-board-sheet="${i}" aria-pressed="${i === b.Cur}">Hoja ${i + 1}</button>`).join('')
    + (b.Sheets.length < MAX_SHEETS ? '<button type="button" class="chip" id="board-add">+ Hoja</button>' : '');
  const html = `<div class="workbar"><div class="ink-tools"><input type="text" id="board-title" class="board-title" aria-label="Título de la pizarra" placeholder="Título (opcional)" value="${esc(b.Title)}"></div>${inkTools('problem')}</div>`
    + `<div class="chips sheet-tabs" role="toolbar" aria-label="Hojas de la pizarra">${tabs}</div>` + inkCanvas
    + button('board-close', 'GUARDAR Y SALIR', 'primary') + button('board-delete', 'Borrar esta pizarra', 'quiet');
  showWork(html, {
    'board-close': async () => { await boardTouch(b); boardList(); if (cloudLive()) boardsPush().catch(() => {}); },
    'board-delete': async () => {
      if (!confirm('¿Borrar esta pizarra del iPad? Las imágenes que ya estén en Drive se quedan allí.')) return;
      boards.List = boards.List.filter(x => x !== b); await boardsSave(); boardList();
    }
  });
  onLeave = () => { boardTouch(b); };
  const title = view.querySelector('#board-title');
  title.addEventListener('input', () => { b.Title = title.value; boardTouch(b); });
  view.querySelectorAll('[data-board-sheet]').forEach(x => x.addEventListener('click', guard(async () => { b.Cur = Number(x.dataset.boardSheet); await boardTouch(b); boardEdit(b); })));
  const add = view.querySelector('#board-add');
  if (add) add.addEventListener('click', guard(async () => { b.Sheets.push(newSheet()); b.Cur = b.Sheets.length - 1; await boardTouch(b); boardEdit(b); }));
  inkEdit({ Ink: b.Sheets[b.Cur] }, () => {}, { save: () => boardTouch(b) });
}
// ---------- Subida a Drive: cada hoja, una imagen con el fondo de la app ----------
function boardImage(sheet) {
  return new Promise((resolve, reject) => {
    const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + sheet.W + 'px'; document.body.append(c);
    try {
      const bottom = sheet.S.reduce((m, s) => { for (let i = 1; i < s.length; i += 3) m = Math.max(m, s[i]); return m; }, 0);
      inkPaint(c, sheet.S, Math.min(sheet.H, Math.max(400, bottom + 60)), sheet.W);
      const out = document.createElement('canvas'); out.width = c.width; out.height = c.height;
      const g = out.getContext('2d'); g.fillStyle = '#0d1523'; g.fillRect(0, 0, out.width, out.height); g.drawImage(c, 0, 0);
      out.toBlob(blob => blob ? resolve(blob) : reject(new Error('No se ha podido preparar la imagen.')), 'image/png');
    } catch (err) { reject(err); } finally { c.remove(); }
  });
}
async function boardsFolder() {
  if (!cloud.folder) await cloudInfo();
  if (boards.Folder) { try { const f = await (await drive('drive/v3/files/' + boards.Folder + '?fields=trashed')).json(); if (!f.trashed) return boards.Folder; } catch (err) { if (err.status !== 404) throw err; } }
  const found = await driveFind(`name = '${BOARD_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and '${cloud.folder}' in parents`);
  boards.Folder = found ? found.id : (await (await drive('drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: BOARD_FOLDER, mimeType: 'application/vnd.google-apps.folder', parents: [cloud.folder] }) })).json()).id;
  await boardsSave(); return boards.Folder;
}
let boardsBusy = false;
async function boardsPush() {
  await boardsLoad(); const list = boardsPending(); if (!list.length || boardsBusy || !cloudLive()) return 0;
  boardsBusy = true;
  try {
    const folder = await boardsFolder();
    for (const b of list) {
      const stamp0 = b.Updated, day = noteFileName(b.Created.slice(0, 10));
      for (let i = 0; i < b.Sheets.length; i++) {
        if (!b.Sheets[i].S.length) continue;
        const name = `${day} - ${boardName(b).replace(/[\\/:*?"<>|]/g, '').slice(0, 60)} - ${b.Id} - hoja ${i + 1}.png`;
        b.Files[i] = await noteUpload(name, folder, await boardImage(b.Sheets[i]), 'image/png', b.Files[i] || null); await boardsSave();
      }
      if (b.Updated === stamp0) { b.Sent = stamp0; await boardsSave(); }   // si la has tocado mientras subía, vuelve a subir la próxima vez
    }
    return list.length;
  } finally { boardsBusy = false; }
}
