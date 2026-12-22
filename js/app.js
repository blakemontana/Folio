/* Folio — lector EPUB personal (PWA). Usa epub.js para renderizar. */
(() => {
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const isTouch = matchMedia('(hover: none)').matches;

/* ---------- Ajustes ---------- */
const DEFAULTS = {
  theme: 'light', fontSize: 100, font: 'original', lineHeight: '1.55',
  margin: 'medium', align: 'original', flow: 'paginated', spread: 'auto',
  progress: 'pages',   // indicador de avance: 'pages' | 'percent' | 'both'
};
let settings = { ...DEFAULTS, ...safeJSON(localStorage.getItem('folio.settings')) };
function saveSettings() { localStorage.setItem('folio.settings', JSON.stringify(settings)); }
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }

const THEMES = {
  light: { bg: '#ffffff', fg: '#1d1d1f', link: '#2a5db0' },
  sepia: { bg: '#f4ecd8', fg: '#4a3b2c', link: '#8a4b0f' },
  sage:  { bg: '#e3ecdf', fg: '#25332a', link: '#2f6b4a' },
  dark:  { bg: '#1e1f21', fg: '#d4d4d4', link: '#8ab4f8' },
  black: { bg: '#000000', fg: '#b9b9b9', link: '#8ab4f8' },
};
const FONTS = {
  original: null,
  serif: 'Georgia, "Times New Roman", serif',
  book: '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", "Noto Serif", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  legible: 'Verdana, "Atkinson Hyperlegible", Tahoma, "DejaVu Sans", sans-serif',
};
const MARGINS = { small: 14, medium: 44, large: 96 };
const HL = { yellow: '#f6c945', blue: '#5aa9f0', pink: '#ef7fa8', green: '#6cc17a' };

/* ---------- Estado ---------- */
let book = null, rendition = null, meta = null;
let currentLocation = null;
let chapterBySpine = [];      // índice de spine -> título de capítulo
let tocFlat = [];
let pendingSelection = null;  // { cfi, text, contents }
let activeHighlightId = null;
let uiVisible = false;
let pageTimes = [];           // segundos por página (para estimar tiempo restante)
let lastTurnAt = 0;
let jumping = false;          // la próxima reubicación viene de un salto (índice, enlace, búsqueda…)
let prevLocIdx = null;        // posición (location) de la pantalla anterior
let turnsSinceJump = 99;      // pasos de página desde el último salto (para mostrar "Volver")
let searchToken = 0;
let saveTimer = null;
let swipedAt = 0, markClickedAt = 0;

/* =====================================================================
   BIBLIOTECA
   ===================================================================== */
let libFilterTab = 'all';

async function renderLibrary() {
  const books = await DB.allBooks();
  const q = $('#libFilter').value.trim().toLowerCase();
  const sort = $('#libSort').value;
  let list = books.filter(b => {
    if (q && !(`${b.title} ${b.author}`.toLowerCase().includes(q))) return false;
    if (libFilterTab === 'reading') return b.progress > 0 && b.progress < 0.98;
    if (libFilterTab === 'unread') return !b.progress;
    if (libFilterTab === 'done') return b.progress >= 0.98;
    return true;
  });
  const cmp = {
    recent: (a, b) => (b.lastOpened || b.addedAt) - (a.lastOpened || a.addedAt),
    title: (a, b) => a.title.localeCompare(b.title, 'es'),
    author: (a, b) => (a.author || '').localeCompare(b.author || '', 'es'),
    progress: (a, b) => (b.progress || 0) - (a.progress || 0),
  }[sort];
  list.sort(cmp);

  const grid = $('#libGrid');
  $$('img[data-url]', grid).forEach(img => URL.revokeObjectURL(img.dataset.url));
  grid.innerHTML = '';
  $('#libEmpty').hidden = books.length > 0;
  for (const b of list) grid.appendChild(bookCard(b));
  updateStorageInfo(books.length);
}

function bookCard(b) {
  const el = document.createElement('div');
  el.className = 'card';
  el.tabIndex = 0;
  el.dataset.id = b.id;
  const pct = Math.round((b.progress || 0) * 100);
  let coverHtml;
  if (b.cover) {
    const url = URL.createObjectURL(b.cover);
    coverHtml = `<div class="cover"><img data-url="${url}" src="${url}" alt="" loading="lazy"></div>`;
  } else {
    coverHtml = `<div class="cover gen" style="background:${colorFor(b.title)}"><div class="t">${esc(b.title)}</div><div class="a">${esc(b.author || '')}</div></div>`;
  }
  el.innerHTML = `
    ${b.cloudOnly ? '<span class="badge cloud" title="En tu Drive: se descarga al abrirlo">☁</span>' : !b.progress ? '<span class="badge">NUEVO</span>' : ''}
    <button class="card-menu" aria-label="Opciones" title="Opciones">⋯</button>
    ${coverHtml}
    <div class="card-meta">
      <div class="card-title">${esc(b.title)}</div>
      <div class="card-author">${esc(b.author || 'Autor desconocido')}</div>
      ${b.progress ? `<div class="card-progress"><div class="pbar"><i style="width:${pct}%"></i></div>${pct}%</div>` : ''}
    </div>`;
  el.addEventListener('click', e => {
    if (e.target.closest('.card-menu')) { e.stopPropagation(); askDelete(b); return; }
    openBook(b.id);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter') openBook(b.id); if (e.key === 'Delete') askDelete(b); });
  return el;
}

function colorFor(s) {
  let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const palettes = [['#1f3a3d', '#2f5d62'], ['#5b2a3a', '#8a3d55'], ['#2c3e66', '#41598f'], ['#4a3b2c', '#7a5c3e'], ['#2f4d33', '#4b7a51'], ['#4b2f5a', '#704487']];
  const [a, b] = palettes[h % palettes.length];
  return `linear-gradient(160deg, ${b}, ${a})`;
}

async function askDelete(b) {
  const cloud = window.FolioCloud?.enabled();
  const ok = await confirmDialog(cloud
    ? `¿Eliminar «${b.title}»? Se borra de todos tus dispositivos y va a la papelera de tu Google Drive, junto con su progreso y sus notas.`
    : `¿Eliminar «${b.title}» de este dispositivo? Se borran también su progreso y sus notas.`);
  if (!ok) return;
  await DB.del('books', b.id); await DB.del('files', b.id); await DB.del('locations', b.id);
  if (cloud) { window.FolioCloud.addTombstone(b.id); window.FolioCloud.schedule(1000); }
  toast('Libro eliminado');
  renderLibrary();
}

async function updateStorageInfo(n) {
  let txt = `${n} ${n === 1 ? 'libro' : 'libros'}`;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) txt += ` · ${fmtBytes(est.usage)} usados`;
  } catch {}
  $('#storageInfo').textContent = txt + ' · Tus libros se guardan solo en este dispositivo';
}

/* ---------- Importar ---------- */
async function importFiles(files, { quiet = false } = {}) {
  const epubs = [], others = [];
  for (const f of Array.from(files)) {
    const kind = await FolioConvert.kindOf(f).catch(() => null);
    if (kind === 'epub') epubs.push(f); else if (kind) others.push({ file: f, kind });
  }
  if (!epubs.length && !others.length) { if (!quiet) toast('Elige archivos EPUB, MOBI o PDF'); return { added: 0 }; }
  let added = 0, dup = 0, failed = 0; const ids = [];
  for (const [i, f] of epubs.entries()) {
    toast(epubs.length > 3 ? `Importando ${i + 1} de ${epubs.length}…` : `Importando ${f.name}…`, 60000);
    try { const r = await importFile(f); if (r) { added++; ids.push(r); } else dup++; }
    catch (err) { console.error(err); failed++; }
  }
  if (others.length) {
    if (!epubs.length) $('#toast').hidden = true;
    const r = await convertFiles(others);
    if (!epubs.length) { navigator.storage?.persist?.(); return r; }   // el diálogo ya mostró el resultado
    added += r.added; dup += r.dup; failed += r.failed; ids.push(...r.ids);
  }
  const parts = [];
  if (added) parts.push(`${added} añadido${added > 1 ? 's' : ''}`);
  if (dup) parts.push(`${dup} ya estaba${dup > 1 ? 'n' : ''}`);
  if (failed) parts.push(`${failed} no se pudo leer`);
  if (!quiet || added || failed) toast(parts.join(' · '), failed ? 5000 : 2400); else $('#toast').hidden = true;
  navigator.storage?.persist?.();
  if (!$('#library').hidden) renderLibrary();
  return { added, dup, failed, ids };
}

/* ---------- Convertir MOBI y PDF ---------- */
let converting = false;
async function convertFiles(list) {
  const res = { added: 0, dup: 0, failed: 0, ids: [] };
  if (converting) { toast('Espera a que termine la conversión en curso', 4000); return res; }
  converting = true;
  const dlg = $('#convertDialog'), results = $('#convResults'), cancel = $('#convCancel');
  let cancelled = false, lock = null;
  results.innerHTML = '';
  $('#convRun').hidden = false;
  cancel.textContent = 'Cancelar';
  cancel.onclick = () => { if (converting) { cancelled = true; $('#convStatus').textContent = 'Cancelando…'; } else dlg.close(); };
  dlg.oncancel = e => { if (converting) { e.preventDefault(); cancel.onclick(); } };
  dlg.showModal();
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* sin permiso: sigue igual */ }

  const row = (title, note, state) => {
    const li = document.createElement('li');
    li.className = state;
    li.innerHTML = `<b>${esc(title)}</b><p>${esc(note)}</p>`;
    results.append(li);
    return li;
  };
  for (const [i, { file, kind }] of list.entries()) {
    if (cancelled) break;
    $('#convTitle').textContent = list.length > 1 ? `Convirtiendo ${i + 1} de ${list.length}` : 'Convirtiendo a EPUB';
    $('#convName').textContent = file.name;
    const progress = (p, text) => { $('#convBar').value = p; if (!cancelled) $('#convStatus').textContent = text; };
    const check = () => { if (cancelled) throw new FolioConvert.Cancelled(); };
    try {
      progress(0, 'Leyendo el archivo…');
      // El id sale del archivo original: convertirlo en el PC y en el celular da el mismo libro al sincronizar.
      const id = await hashBuffer(await file.arrayBuffer(), file);
      const existing = await DB.get('books', id);
      if (existing) {
        res.dup++;
        row(existing.title, existing.cloudOnly ? 'Ya estaba en tu biblioteca (en tu Drive): se descarga al abrirlo.' : 'Ya estaba en tu biblioteca.', 'dup');
        continue;
      }
      const r = await FolioConvert.toEpub(file, kind, id, { progress, check });
      const epub = new File([r.buf], file.name.replace(/\.\w+$/, '') + '.epub', { type: 'application/epub+zip' });
      await importFile(epub, { id, optimized: kind === 'pdf', ...(r.scan ? { scan: true } : {}) });
      res.added++; res.ids.push(id);
      const li = row(r.title, ['Convertido y añadido a tu biblioteca.', ...r.notes].join(' '), 'ok');
      const act = document.createElement('div');
      act.className = 'conv-act';
      const btn = (text, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small-btn ' + cls; b.textContent = text; b.onclick = fn; act.append(b); };
      if (!$('#library').hidden) btn('Leer', 'primary', () => { if (converting) return; dlg.close(); openBook(id); });
      btn('Guardar EPUB', '', () => saveFile(epub));
      li.append(act);
    } catch (err) {
      if (err.cancelled) break;
      console.error(err);
      res.failed++;
      row(file.name, 'No se pudo convertir: ' + (err.message || err), 'fail');
    }
  }
  converting = false;
  lock?.release?.().catch(() => {});
  $('#convRun').hidden = true;
  $('#convTitle').textContent = cancelled ? 'Conversión cancelada' : res.added ? 'Listo' : 'Conversión terminada';
  cancel.textContent = 'Cerrar';
  if (cancelled && !results.children.length) { dlg.close(); toast('Conversión cancelada'); }
  if (!$('#library').hidden) renderLibrary();
  return res;
}

function saveFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// `converted`: datos extra de un libro que viene del conversor (su id es el del archivo original).
async function importFile(file, converted = null) {
  let buf = await file.arrayBuffer();
  const id = converted?.id || await hashBuffer(buf, file);
  const existing = await DB.get('books', id);
  if (existing && !existing.cloudOnly) return false;
  let optimized = false;
  if (window.FolioOptimize?.needs(buf.byteLength)) {
    const r = await FolioOptimize.optimize(buf, (d, n) => toast(`Aligerando «${file.name}» (${fmtBytes(buf.byteLength)}): imagen ${d} de ${n}…`, 60000));
    buf = r.buf; optimized = true;
  }
  const b = ePub(buf.slice(0), { replacements: 'none' });
  await b.ready;
  const md = b.packaging.metadata || {};
  let cover = null;
  try {
    const url = await b.coverUrl();
    if (url) cover = await shrinkImage(await (await fetch(url)).blob(), 480);
  } catch (e) { console.warn('Sin portada', e); }
  b.destroy();
  await DB.put('files', buf, id);
  if (existing) {   // estaba solo en la nube: ahora también queda en este equipo
    await DB.put('books', { ...existing, cloudOnly: false, cover: existing.cover || cover });
    return id;
  }
  await DB.put('books', {
    id, title: (md.title || file.name.replace(/\.epub$/i, '')).trim(), author: (md.creator || '').trim(),
    language: md.language || '', cover, addedAt: Date.now(), lastOpened: 0,
    cfi: null, progress: 0, highlights: [], bookmarks: [], size: buf.byteLength, updatedAt: Date.now(), optimized, ...converted,
  });
  window.FolioCloud?.schedule(3000);
  return id;
}

async function hashBuffer(buf, file) {
  try {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h).slice(0, 12), x => x.toString(16).padStart(2, '0')).join('');
  } catch { return `f-${file.name}-${file.size}`; }
}

function shrinkImage(blob, maxW) {
  return new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const scale = Math.min(1, maxW / img.naturalWidth);
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(out => resolve(out || blob), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(blob); };
    img.src = url;
  });
}

/* =====================================================================
   LECTOR
   ===================================================================== */
async function openBook(id) {
  meta = await DB.get('books', id);
  let buf = await DB.get('files', id);
  if (meta && !buf && isTouch && meta.size > HEAVY && !meta.optimized) {
    toast(`Este libro pesa ${fmtBytes(meta.size)}, demasiado para el celular. Abre Folio una vez en tu PC: lo aligera solo y lo vuelve a subir a Drive.`, 9000);
    meta = null; return;
  }
  if (meta && !buf && meta.fileId && window.FolioCloud) {
    toast('Descargando desde tu Drive…', 60000);
    try { buf = await window.FolioCloud.fetchBook(meta); meta = await DB.get('books', id); $('#toast').hidden = true; }
    catch (e) { meta = null; toast('No se pudo descargar: ' + e.message, 6000); return; }
  }
  if (!meta || !buf) { meta = null; toast('No se encontró el libro'); return; }
  // En el PC: si el libro es pesado y aún no se aligeró, se aligera ahora, antes de abrirlo.
  if (!isTouch && !meta.optimized && window.FolioOptimize?.needs(buf.byteLength)) {
    const bookId = meta.id;
    const r = await lighten(meta, buf);
    meta = await DB.get('books', bookId);
    buf = r.changed ? r.buf : buf;
    if (!r.changed && r.after > HEAVY * 3) {
      const what = FolioOptimize.describe(r.report);
      toast(`No pude aligerar este libro (${fmtBytes(r.after)}${what ? ': ' + what : ''}). Intentaré abrirlo igual; puede tardar.`, 9000);
    }
  }
  meta.highlights ||= []; meta.bookmarks ||= [];

  showView('reader');
  history.pushState({ reader: id }, '', '#leer');
  $('#loading').hidden = false;
  $('#bookTitle').textContent = meta.title;
  document.title = `${meta.title} · Folio`;
  setUI(false);

  try {
    book = ePub(buf);
    // Más tiempo cuanto más pesa el libro (1 s por MB, mínimo 90 s).
    const limit = Math.max(90000, Math.round(buf.byteLength / 1e6) * 1000);
    $('#loading span').textContent = buf.byteLength > 30e6 ? `Abriendo libro (${fmtBytes(buf.byteLength)})…` : 'Abriendo libro…';
    await withTimeout(book.ready, limit, 'el libro tardó demasiado en abrirse');
    await buildToc();
    await withTimeout(createRendition(meta.cfi || undefined), limit, 'el libro tardó demasiado en mostrarse');
  } catch (err) {
    console.error(err);
    toast('No se pudo abrir este EPUB: ' + (err.message || err), 7000);
    closeBook();
    return;
  }
  $('#loading').hidden = true;
  meta.lastOpened = Date.now();
  saveMeta();
  loadLocations();
}

async function createRendition(target) {
  const scrolled = settings.flow === 'scrolled';
  $('#reader').classList.toggle('scrolled', scrolled);
  applyMarginVar();
  rendition = book.renderTo('viewer', {
    width: '100%', height: '100%',
    flow: scrolled ? 'scrolled-doc' : 'paginated',
    manager: 'default',
    spread: settings.spread === 'none' || meta.scan ? 'none' : 'auto',   // páginas escaneadas: de a una
    minSpreadWidth: 960,
    allowScriptedContent: false,
  });
  rendition.hooks.content.register(onContent);
  rendition.on('relocated', onRelocated);
  jumping = false; prevLocIdx = null;
  turnsSinceJump = -1;   // al abrir, muestra "Lo más avanzado" si otro equipo llegó más lejos
  rendition.on('selected', onSelected);
  rendition.themes.fontSize(settings.fontSize + '%');
  await rendition.display(target);
  meta.highlights.forEach(drawHighlight);
}

function onContent(contents) {
  injectStyle(contents);
  contents.on?.('linkClicked', () => markJump());   // enlaces dentro del texto (glosario, notas…)
  const doc = contents.document;
  const frame = doc.defaultView.frameElement;
  let touchStart = null;

  doc.addEventListener('touchstart', e => {
    const t = e.changedTouches[0]; touchStart = { x: t.clientX, y: t.clientY, t: Date.now() };
  }, { passive: true });
  doc.addEventListener('touchend', e => {
    if (!touchStart || settings.flow === 'scrolled') return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStart.x, dy = t.clientY - touchStart.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - touchStart.t < 600 && !hasSelection(contents)) {
      swipedAt = Date.now();
      dx < 0 ? next() : prev();
    }
  }, { passive: true });

  doc.addEventListener('click', e => {
    if (Date.now() - swipedAt < 450) return;
    if (e.target.closest('a[href]')) return;      // los enlaces los maneja epub.js
    if (hasSelection(contents)) return;
    const x = frame.getBoundingClientRect().left + e.clientX;
    // Espera un instante: si el toque cayó sobre un subrayado, ese evento tiene prioridad.
    setTimeout(() => {
      if (Date.now() - markClickedAt < 400) return;
      if (!$('#selMenu').hidden) { hideSelMenu(); return; }
      handleTap(x);
    }, 0);
  });
  doc.addEventListener('keydown', onKey);
  if (settings.flow !== 'scrolled') {
    doc.addEventListener('wheel', onWheel, { passive: true });
  }
}

function hasSelection(contents) {
  const s = contents.window.getSelection();
  return s && !s.isCollapsed && s.toString().trim().length > 0;
}

function handleTap(x) {
  if (closeOverlays()) return;
  const r = $('#reader').getBoundingClientRect();
  const rel = (x - r.left) / r.width;
  if (settings.flow === 'scrolled') { setUI(!uiVisible); return; }
  if (rel < 0.28) prev();
  else if (rel > 0.72) next();
  else setUI(!uiVisible);
}

let wheelLock = 0;
function onWheel(e) {
  const now = Date.now();
  if (now < wheelLock || Math.abs(e.deltaY) < 20) return;
  wheelLock = now + 450;
  e.deltaY > 0 ? next() : prev();
}

function next() { if (!rendition) return; hideSelMenu(); rendition.next(); }
function prev() { if (!rendition) return; hideSelMenu(); rendition.prev(); }

function readerCss() {
  const t = THEMES[settings.theme] || THEMES.light;
  const font = FONTS[settings.font];
  const align = settings.align === 'original' ? '' :
    `p, li, blockquote, div { text-align: ${settings.align} !important; ${settings.align === 'justify' ? 'hyphens: auto; -webkit-hyphens: auto;' : ''} }`;
  return `
    html, body { background: ${t.bg} !important; color: ${t.fg} !important; }
    body * { color: inherit !important; background-color: transparent !important; border-color: ${t.fg}33 !important; }
    a, a * { color: ${t.link} !important; }
    p, li, blockquote, dd, dt, td, div, span { line-height: ${settings.lineHeight} !important; }
    ${font ? `body, body *:not(code):not(pre):not(kbd):not(samp) { font-family: ${font} !important; }` : ''}
    ${align}
    img, svg, video { max-width: 100% !important; ${settings.theme === 'dark' || settings.theme === 'black' ? 'filter: brightness(.85);' : ''} }
    ${settings.flow === 'scrolled' ? '.fig img { max-height: none !important; }' : ''}
    ::selection { background: ${HL.yellow}88; }
  `;
}

function injectStyle(contents) {
  const d = contents.document;
  if (!d || !d.head) return;
  let el = d.getElementById('folio-style');
  if (!el) { el = d.createElement('style'); el.id = 'folio-style'; d.head.appendChild(el); }
  el.textContent = readerCss();
}

function applyMarginVar() {
  const px = MARGINS[settings.margin] ?? 44;
  const mobile = innerWidth < 600;
  document.documentElement.style.setProperty('--pad-x', (mobile ? Math.round(px * 0.45) + 8 : px) + 'px');
}

let restyleTimer = null;
function applyReaderSettings({ relayout = true, recreate = false } = {}) {
  document.documentElement.dataset.theme = settings.theme;
  $('meta[name="theme-color"]').content = (THEMES[settings.theme] || THEMES.light).bg;
  syncSettingsUI();
  if (!rendition) return;
  if (recreate) { rebuildRendition(); return; }
  rendition.getContents().forEach(injectStyle);
  rendition.themes.fontSize(settings.fontSize + '%');
  if (!relayout) return;
  clearTimeout(restyleTimer);
  restyleTimer = setTimeout(() => {
    applyMarginVar();
    const cfi = currentLocation?.start?.cfi;
    rendition.resize();
    if (cfi) rendition.display(cfi);
  }, 120);
}

async function rebuildRendition() {
  const cfi = currentLocation?.start?.cfi || meta.cfi;
  rendition.destroy();
  $('#viewer').innerHTML = '';
  await createRendition(cfi || undefined);
}

/* ---------- Posición y progreso ---------- */
// Las "locations" de epub.js se generan cada LOC_CHARS caracteres. Una página de libro impreso
// (bolsillo) tiene ~PAGE_CHARS caracteres, así que la página se deduce de la posición y no
// cambia con el tamaño de letra, los márgenes ni la pantalla.
const LOC_CHARS = 1200;
const PAGE_CHARS = 1800;
// En un PDF escaneado cada página es una imagen y genera exactamente una posición.
const pageChars = () => (meta?.scan ? LOC_CHARS : PAGE_CHARS);
function bookPage(cfi) {
  const n = book?.locations.length();
  if (!n || !cfi) return null;
  const total = Math.max(1, Math.ceil(n * LOC_CHARS / pageChars()));
  const loc = Math.max(0, book.locations.locationFromCfi(cfi));
  return { page: Math.min(total, Math.floor(loc * LOC_CHARS / pageChars()) + 1), total };
}
function pageAtPercent(v) {
  const n = book?.locations.length();
  if (!n) return null;
  const total = Math.max(1, Math.ceil(n * LOC_CHARS / pageChars()));
  return { page: Math.min(total, Math.floor(v * total) + 1), total };
}

function onRelocated(loc) {
  currentLocation = loc;
  const now = Date.now();
  if (lastTurnAt) {
    const s = (now - lastTurnAt) / 1000;
    if (s > 3 && s < 240) { pageTimes.push(s); if (pageTimes.length > 30) pageTimes.shift(); }
  }
  lastTurnAt = now;

  const prevCfi = meta.cfi;
  meta.cfi = loc.start.cfi;
  const idx = book.locations.length() ? book.locations.locationFromCfi(loc.start.cfi) : null;
  let wasJump = jumping;
  jumping = false;
  // Un salto grande que no pasó por markJump (p. ej. un enlace raro) también cuenta como salto.
  if (!wasJump && idx != null && prevLocIdx != null && Math.abs(idx - prevLocIdx) > 6) {
    wasJump = true;
    if (prevCfi && prevCfi !== loc.start.cfi) meta.backCfi = prevCfi;
  }
  if (idx != null) prevLocIdx = idx;
  turnsSinceJump = wasJump ? 0 : turnsSinceJump + 1;
  if (book.locations.length()) {
    meta.progress = loc.atEnd ? 1 : book.locations.percentageFromCfi(loc.start.cfi);
    // El punto más avanzado solo sube leyendo de corrido, no al saltar al glosario o al final.
    if (!wasJump && meta.progress > (meta.furthestProgress ?? -1)) {
      meta.furthestProgress = meta.progress; meta.furthestCfi = loc.start.cfi;
    }
  }
  saveMeta();
  updateReaderInfo();
  updateBookmarkState();
  hideSelMenu();
}

function updateReaderInfo() {
  const loc = currentLocation;
  if (!loc) return;
  const chapter = chapterBySpine[loc.start.index] || '';
  $('#chapterTitle').textContent = chapter || meta.title;
  $('#barChapter').textContent = chapter;

  const hasLocs = book.locations.length() > 0;
  const pct = hasLocs ? Math.round((meta.progress || 0) * 100) : null;
  const leftInChapter = loc.start.displayed ? Math.max(0, loc.start.displayed.total - loc.start.displayed.page) : null;

  let left = '';
  if (leftInChapter != null && settings.flow !== 'scrolled') {
    const avg = pageTimes.length >= 3 ? pageTimes.reduce((a, b) => a + b) / pageTimes.length : null;
    if (avg && leftInChapter > 0) left = `${fmtMinutes(avg * leftInChapter)} para terminar el capítulo`;
    else if (leftInChapter === 0) left = 'Última pantalla del capítulo';
    else left = `${leftInChapter} ${settings.progress === 'percent' ? 'pág.' : (leftInChapter === 1 ? 'pantalla' : 'pantallas')} restantes en el capítulo`;
  }
  $('#footLeft').textContent = left;
  const pg = hasLocs ? (loc.atEnd ? pageAtPercent(1) : bookPage(loc.start.cfi)) : null;
  const mode = settings.progress;
  $('#footRight').textContent = pct == null ? 'Calculando…'
    : mode === 'percent' ? `${pct}%`
    : mode === 'both' ? `Pág. ${pg.page} de ${pg.total} · ${pct}%`
    : `Página ${pg.page} de ${pg.total}`;
  $('#barPercent').textContent = pct == null ? '…' : `${pct}%`;
  if (hasLocs) {
    $('#barLoc').textContent = `Página ${pg.page} de ${pg.total}`;
    if (!sliderDragging) $('#progressSlider').value = Math.round((meta.progress || 0) * 1000);
  } else {
    $('#barLoc').textContent = 'Calculando posiciones…';
  }
  markCurrentToc();
  updateNavPills();
}

/* ---------- Volver (tipo "Return" del control remoto) e ir a lo más avanzado ---------- */
function markJump() {
  const cfi = currentLocation?.start?.cfi;
  if (cfi && meta) meta.backCfi = cfi;
  jumping = true;
}
function jumpTo(target) {
  if (!rendition || !target) return Promise.resolve();
  markJump();
  return rendition.display(target);
}
function goBack() {
  if (!meta?.backCfi || !rendition) return;
  const target = meta.backCfi;
  meta.backCfi = currentLocation?.start?.cfi || null;   // pulsarlo de nuevo te devuelve acá
  jumping = true;
  hideSelMenu();
  rendition.display(target);
}
function goFurthest() {
  if (!meta?.furthestCfi) return;
  hideSelMenu();
  jumpTo(meta.furthestCfi);
}
function cfiForPage(page) {
  const n = book?.locations.length();
  if (!n) return null;
  const idx = Math.max(0, Math.min(n - 1, Math.ceil((page - 1) * pageChars() / LOC_CHARS)));
  return book.locations.cfiFromLocation(idx);
}
function openGoto() {
  if (!rendition || !meta) return;
  hideSelMenu(); closeDrawer?.(); $('#settings').hidden = true;
  const dlg = $('#gotoDialog');
  const hasLocs = book.locations.length() > 0;
  const cur = hasLocs && currentLocation ? bookPage(currentLocation.start.cfi) : null;
  const total = hasLocs ? Math.max(1, Math.ceil(book.locations.length() * LOC_CHARS / pageChars())) : null;
  const inp = $('#gotoPage');
  inp.disabled = $('#gotoPageGo').disabled = !hasLocs;
  inp.max = total || ''; inp.value = cur ? cur.page : '';
  $('#gotoTotal').textContent = hasLocs ? `de ${total}` : '(calculando páginas…)';
  const far = $('#gotoFurthest');
  far.disabled = !meta.furthestCfi;
  far.textContent = 'Posición leída más avanzada' + (meta.furthestCfi && pageLabel(meta.furthestCfi) ? ` (${pageLabel(meta.furthestCfi)})` : '');
  const back = $('#gotoBack');
  back.hidden = !meta.backCfi || meta.backCfi === currentLocation?.start?.cfi;
  back.textContent = 'Volver' + (meta.backCfi && pageLabel(meta.backCfi) ? ` a ${pageLabel(meta.backCfi)}` : ' a la posición anterior');
  dlg.returnValue = '';
  dlg.onclose = () => {
    const v = dlg.returnValue;
    if (v === 'page') {
      const p = Math.round(+inp.value);
      if (p >= 1 && total) jumpTo(cfiForPage(Math.min(p, total)));
    } else if (v === 'furthest') goFurthest();
    else if (v === 'back') goBack();
    else if (v === 'cover') jumpTo(book.spine.get(0)?.href);
    else if (v === 'toc') openDrawer('toc');
  };
  dlg.showModal();
  if (!inp.disabled) { inp.focus(); inp.select(); }
}
function pageLabel(cfi) {
  const p = bookPage(cfi);
  return p ? `pág. ${p.page}` : '';
}
function updateNavPills() {
  const loc = currentLocation;
  if (!loc || !meta) return;
  const show = uiVisible || turnsSinceJump < 12;
  const canBack = !!meta.backCfi && meta.backCfi !== loc.start.cfi;
  const behind = meta.furthestCfi && meta.furthestProgress != null && book.locations.length() &&
    Math.abs(book.locations.locationFromCfi(meta.furthestCfi) - book.locations.locationFromCfi(loc.start.cfi)) > 2;
  const near = (a, b) => Math.abs(book.locations.locationFromCfi(a) - book.locations.locationFromCfi(b)) <= 2;
  // Si "Volver" ya lleva al mismo punto que "Lo más avanzado", basta con un botón.
  const dupe = canBack && behind && near(meta.backCfi, meta.furthestCfi);
  const back = $('#btnJumpBack'), far = $('#btnFurthest');
  back.hidden = !canBack;
  far.hidden = !behind || dupe;
  if (canBack) $('#lblBack').textContent = `Volver${pageLabel(meta.backCfi) ? ' a ' + pageLabel(meta.backCfi) : ''}`;
  if (behind && !dupe) $('#lblFurthest').textContent = `Lo más avanzado${pageLabel(meta.furthestCfi) ? ' (' + pageLabel(meta.furthestCfi) + ')' : ''}`;
  $('#navPills').hidden = !show || (!canBack && !behind);
}

async function loadLocations() {
  const cached = await DB.get('locations', meta.id);
  const forId = meta.id;
  if (cached) {
    book.locations.load(cached);
  } else {
    await book.locations.generate(LOC_CHARS);
    if (!book || meta?.id !== forId) return;
    DB.put('locations', book.locations.save(), forId);
  }
  if (!book || meta?.id !== forId) return;
  if (currentLocation) {
    meta.progress = currentLocation.atEnd ? 1 : book.locations.percentageFromCfi(currentLocation.start.cfi);
    prevLocIdx = book.locations.locationFromCfi(currentLocation.start.cfi);
  }
  if (meta.furthestProgress == null) {
    // Libros leídos antes de que existiera "Lo más avanzado": se estima con lo más lejano entre
    // la posición guardada, los marcadores y los subrayados.
    const cands = [meta.cfi, ...(meta.bookmarks || []).map(b => b.cfi), ...(meta.highlights || []).map(h => h.cfi)].filter(Boolean);
    let best = null, bestP = -1;
    for (const c of cands) {
      try { const p = book.locations.percentageFromCfi(c); if (p > bestP) { bestP = p; best = c; } } catch { /* CFI inválido */ }
    }
    if (best) { meta.furthestProgress = bestP; meta.furthestCfi = best; }
  }
  updateReaderInfo();
  saveMeta();
}

function saveMeta() {
  clearTimeout(saveTimer);
  const snapshot = meta;
  snapshot.updatedAt = Date.now();
  saveTimer = setTimeout(() => DB.put('books', snapshot).catch(console.error), 400);
  window.FolioCloud?.schedule(20000);
}

let sliderDragging = false;
function onSlider(final) {
  const v = $('#progressSlider').value / 1000;
  $('#barPercent').textContent = Math.round(v * 100) + '%';
  const pg = pageAtPercent(v);
  if (pg && !final) $('#barLoc').textContent = `Página ${pg.page} de ${pg.total}`;
  if (!final || !book.locations.length()) return;
  sliderDragging = false;
  jumpTo(book.locations.cfiFromPercentage(v));
}

/* ---------- Índice ---------- */
async function buildToc() {
  const nav = await book.loaded.navigation;
  tocFlat = [];
  const walk = (items, lvl) => items.forEach(it => {
    tocFlat.push({ label: (it.label || '').trim(), href: it.href, lvl });
    if (it.subitems?.length) walk(it.subitems, lvl + 1);
  });
  walk(nav.toc || [], 0);

  // Asigna a cada sección del spine el último título del índice que le corresponde.
  chapterBySpine = [];
  const firstBySpine = {};
  tocFlat.forEach(it => {
    const sec = book.spine.get(it.href.split('#')[0]) || book.spine.get(it.href);
    it.spineIndex = sec ? sec.index : -1;
    if (sec && firstBySpine[sec.index] == null) firstBySpine[sec.index] = it.label;
  });
  let last = '';
  book.spine.each(sec => {
    if (firstBySpine[sec.index] != null) last = firstBySpine[sec.index];
    chapterBySpine[sec.index] = last;
  });

  const ol = document.createElement('ol');
  ol.className = 'list toc-list';
  if (!tocFlat.length) ol.innerHTML = '<li class="empty-list">Este libro no tiene índice.</li>';
  tocFlat.forEach((it, i) => {
    const li = document.createElement('li');
    li.className = 'lvl' + Math.min(it.lvl, 3);
    li.innerHTML = `<a data-i="${i}">${esc(it.label || 'Sin título')}</a>`;
    ol.appendChild(li);
  });
  ol.addEventListener('click', e => {
    const a = e.target.closest('a[data-i]');
    if (!a) return;
    jumpTo(tocFlat[+a.dataset.i].href);
    closeDrawer(); setUI(false);
  });
  $('#panelToc').innerHTML = '';
  $('#panelToc').appendChild(ol);
}

function markCurrentToc() {
  if (!currentLocation) return;
  const idx = currentLocation.start.index;
  let cur = -1;
  tocFlat.forEach((it, i) => { if (it.spineIndex !== -1 && it.spineIndex <= idx) cur = i; });
  $$('#panelToc a').forEach(a => a.classList.toggle('current', +a.dataset.i === cur));
}

/* ---------- Búsqueda ---------- */
async function searchBook(query) {
  const token = ++searchToken;
  const results = $('#searchResults');
  results.innerHTML = '';
  query = query.trim();
  if (query.length < 2) { $('#searchStatus').textContent = 'Escribe al menos 2 letras.'; return; }
  let count = 0;
  const total = book.spine.spineItems.length;
  for (let i = 0; i < total; i++) {
    if (token !== searchToken) return;
    const item = book.spine.spineItems[i];
    $('#searchStatus').textContent = `Buscando… ${Math.round((i / total) * 100)}%`;
    try {
      await item.load(book.load.bind(book));
      const found = item.find(query) || [];
      item.unload();
      for (const r of found) {
        count++;
        const li = document.createElement('li');
        li.innerHTML = `<div class="item" data-cfi="${esc(r.cfi)}"><div class="where"><span>${esc(chapterBySpine[item.index] || '')}</span></div><div class="excerpt">${highlightExcerpt(r.excerpt, query)}</div></div>`;
        results.appendChild(li);
      }
    } catch (e) { console.warn('búsqueda', e); }
    if (count >= 500) break;
  }
  if (token !== searchToken) return;
  $('#searchStatus').textContent = count ? `${count}${count >= 500 ? '+' : ''} resultado${count === 1 ? '' : 's'}` : 'Sin resultados.';
}

function highlightExcerpt(text, q) {
  const safe = esc(text);
  const re = new RegExp(escRe(esc(q)), 'gi');
  return '…' + safe.replace(re, m => `<mark>${m}</mark>`) + '…';
}

function goToSearchResult(cfi) {
  jumpTo(cfi).then(() => {
    try {
      rendition.annotations.add('highlight', cfi, {}, null, 'folio-search', { fill: '#ff9f1c', 'fill-opacity': '0.45' });
      setTimeout(() => rendition?.annotations.remove(cfi, 'highlight'), 2500);
    } catch {}
  });
  if (innerWidth < 700) closeDrawer();
}

/* ---------- Selección, subrayados y notas ---------- */
function onSelected(cfiRange, contents) {
  const text = contents.window.getSelection().toString().trim();
  if (!text) return;
  pendingSelection = { cfi: cfiRange, text, contents };
  activeHighlightId = null;
  showSelMenu(cfiRange, contents, false);
}

function showSelMenu(cfi, contents, existing) {
  const menu = $('#selMenu');
  $('[data-act="remove"]', menu).hidden = !existing;
  $$('.sel-colors button', menu).forEach(b => b.classList.toggle('active', existing && existingColor() === b.dataset.color));
  menu.hidden = false;
  let rect;
  try {
    const range = rendition.getRange(cfi);
    const r = range.getBoundingClientRect();
    const fr = contents.document.defaultView.frameElement.getBoundingClientRect();
    rect = { top: r.top + fr.top, bottom: r.bottom + fr.top, left: r.left + fr.left, width: r.width };
  } catch { rect = { top: innerHeight / 2, bottom: innerHeight / 2, left: innerWidth / 2, width: 0 }; }
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let top = rect.top - mh - 12;
  if (top < 10) top = rect.bottom + (isTouch ? 44 : 12);   // en móvil, deja espacio al menú nativo
  top = Math.min(top, innerHeight - mh - 10);
  let left = rect.left + rect.width / 2 - mw / 2;
  left = Math.max(8, Math.min(left, innerWidth - mw - 8));
  menu.style.top = top + 'px';
  menu.style.left = left + 'px';
}
function existingColor() { return meta.highlights.find(h => h.id === activeHighlightId)?.color; }

function hideSelMenu() { $('#selMenu').hidden = true; }

function clearSelection() {
  try { pendingSelection?.contents.window.getSelection().removeAllRanges(); } catch {}
  rendition?.getContents().forEach(c => { try { c.window.getSelection().removeAllRanges(); } catch {} });
}

function drawHighlight(h) {
  try {
    rendition.annotations.remove(h.cfi, 'highlight');
    rendition.annotations.add('highlight', h.cfi, { id: h.id }, () => { markClickedAt = Date.now(); openHighlightMenu(h.id); }, 'folio-hl',
      { fill: HL[h.color] || HL.yellow, 'fill-opacity': '0.38', 'mix-blend-mode': settings.theme === 'dark' || settings.theme === 'black' ? 'screen' : 'multiply' });
  } catch (e) { console.warn('No se pudo dibujar subrayado', e); }
}

function addHighlight(color, withNote) {
  if (!pendingSelection) return null;
  const { cfi, text } = pendingSelection;
  const h = {
    id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    cfi, text, color, note: '', createdAt: Date.now(),
    chapter: chapterBySpine[currentLocation?.start?.index] || '',
  };
  meta.highlights.push(h);
  drawHighlight(h);
  saveMeta();
  clearSelection();
  pendingSelection = null;
  hideSelMenu();
  if (withNote) openNoteDialog(h);
  return h;
}

function openHighlightMenu(id) {
  const h = meta.highlights.find(x => x.id === id);
  if (!h) return;
  activeHighlightId = id;
  pendingSelection = null;
  const contents = rendition.getContents()[0];
  showSelMenu(h.cfi, contents, true);
}

function openNoteDialog(h) {
  const dlg = $('#noteDialog');
  $('#noteQuote').textContent = h.text;
  $('#noteText').value = h.note || '';
  dlg.returnValue = '';
  dlg.onclose = () => {
    if (dlg.returnValue === 'save') { h.note = $('#noteText').value.trim(); saveMeta(); toast(h.note ? 'Nota guardada' : 'Subrayado guardado'); }
    else if (dlg.returnValue === 'delete') removeHighlight(h.id);
    renderNotes();
  };
  dlg.showModal();
  setTimeout(() => $('#noteText').focus(), 50);
}

function removeHighlight(id) {
  const h = meta.highlights.find(x => x.id === id);
  if (!h) return;
  rendition.annotations.remove(h.cfi, 'highlight');
  meta.highlights = meta.highlights.filter(x => x.id !== id);
  saveMeta();
  renderNotes();
  toast('Subrayado eliminado');
}

function onSelAction(act) {
  const h = activeHighlightId ? meta.highlights.find(x => x.id === activeHighlightId) : null;
  const text = h ? h.text : pendingSelection?.text;
  if (!text) return;
  switch (act) {
    case 'note': {
      const target = h || addHighlight('yellow', false);
      hideSelMenu();
      if (target) openNoteDialog(target);
      break;
    }
    case 'copy':
      navigator.clipboard?.writeText(text).then(() => toast('Copiado'), () => toast('No se pudo copiar'));
      hideSelMenu(); clearSelection();
      break;
    case 'define': {
      const word = text.split(/\s+/).slice(0, 4).join(' ');
      const lang = (meta.language || 'es').slice(0, 2).toLowerCase();
      const url = lang === 'es'
        ? `https://dle.rae.es/${encodeURIComponent(word)}`
        : `https://${lang}.wiktionary.org/wiki/${encodeURIComponent(word.toLowerCase())}`;
      window.open(url, '_blank', 'noopener');
      hideSelMenu();
      break;
    }
    case 'search':
      hideSelMenu(); clearSelection();
      openDrawer('search');
      $('#searchInput').value = text.slice(0, 80);
      searchBook(text.slice(0, 80));
      break;
    case 'remove':
      if (h) removeHighlight(h.id);
      hideSelMenu();
      break;
  }
}

function onSelColor(color) {
  if (activeHighlightId) {
    const h = meta.highlights.find(x => x.id === activeHighlightId);
    if (h) { h.color = color; drawHighlight(h); saveMeta(); }
    hideSelMenu();
  } else {
    addHighlight(color, false);
  }
}

/* ---------- Marcadores ---------- */
const CFI = () => new ePub.CFI();
function cfiCmp(a, b) { try { return CFI().compare(a, b); } catch { return 0; } }

function bookmarkHere() {
  const loc = currentLocation;
  if (!loc) return null;
  return meta.bookmarks.find(bm => cfiCmp(bm.cfi, loc.start.cfi) >= 0 && cfiCmp(bm.cfi, loc.end.cfi) <= 0);
}
function toggleBookmark() {
  const existing = bookmarkHere();
  if (existing) {
    meta.bookmarks = meta.bookmarks.filter(b => b !== existing);
    toast('Marcador quitado');
  } else {
    const loc = currentLocation;
    let snippet = '';
    try { snippet = rendition.getRange(loc.start.cfi)?.startContainer?.textContent?.trim().slice(0, 140) || ''; } catch {}
    meta.bookmarks.push({ id: 'b' + Date.now().toString(36), cfi: loc.start.cfi, createdAt: Date.now(),
      chapter: chapterBySpine[loc.start.index] || '', progress: meta.progress || 0, snippet });
    toast('Marcador añadido');
  }
  saveMeta();
  updateBookmarkState();
  renderNotes();
}
function updateBookmarkState() {
  const on = !!bookmarkHere();
  $('#ribbon').hidden = !on;
  $('#btnBookmark').classList.toggle('on', on);
}

/* ---------- Panel de notas ---------- */
let notesFilter = 'all';
function renderNotes() {
  if (!meta) return;
  const list = $('#notesList');
  const items = [
    ...meta.highlights.map(h => ({ ...h, kind: h.note ? 'note' : 'highlight' })),
    ...meta.bookmarks.map(b => ({ ...b, kind: 'bookmark' })),
  ].filter(i => notesFilter === 'all' || i.kind === notesFilter || (notesFilter === 'highlight' && i.kind === 'note'))
   .sort((a, b) => cfiCmp(a.cfi, b.cfi));
  if (!items.length) {
    list.innerHTML = `<li class="empty-list">${notesFilter === 'bookmark' ? 'Sin marcadores. Toca el icono de marcador arriba para añadir uno.' : 'Aún no hay subrayados. Selecciona texto en el libro para subrayar o anotar.'}</li>`;
    return;
  }
  list.innerHTML = items.map(i => {
    let pct = '';
    if (book?.locations.length()) {
      const p = bookPage(i.cfi);
      pct = settings.progress === 'percent' ? Math.round(book.locations.percentageFromCfi(i.cfi) * 100) + '%' : `Pág. ${p.page}`;
    }
    if (i.kind === 'bookmark') {
      return `<li><div class="item" data-cfi="${esc(i.cfi)}"><div class="where"><span>🔖 ${esc(i.chapter || 'Marcador')}</span><span>${pct}</span></div><div class="excerpt">${esc(i.snippet || '')}</div></div></li>`;
    }
    return `<li><div class="item" data-cfi="${esc(i.cfi)}" data-hid="${i.id}"><div class="where"><span>${esc(i.chapter || '')}</span><span>${pct}</span></div>
      <div class="note-quote" style="--c:${HL[i.color] || HL.yellow}">${esc(i.text)}</div>
      ${i.note ? `<div class="note-body">${esc(i.note)}</div>` : ''}</div></li>`;
  }).join('');
}

function exportNotes() {
  const lines = [`# ${meta.title}`, meta.author ? `*${meta.author}*` : '', ''];
  const items = [...meta.highlights].sort((a, b) => cfiCmp(a.cfi, b.cfi));
  let lastChapter = null;
  for (const h of items) {
    if (h.chapter !== lastChapter) { lines.push(`## ${h.chapter || 'Sin capítulo'}`, ''); lastChapter = h.chapter; }
    lines.push(`> ${h.text.replace(/\n+/g, ' ')}`, '');
    if (h.note) lines.push(`**Nota:** ${h.note}`, '');
  }
  if (meta.bookmarks.length) {
    lines.push('## Marcadores', '');
    meta.bookmarks.forEach(b => lines.push(`- ${b.chapter || ''} (${Math.round((b.progress || 0) * 100)}%)`));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${meta.title.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)} - notas.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- Paneles y barras ---------- */
function setUI(show) {
  uiVisible = show;
  $('#reader').classList.toggle('ui', show);
  updateNavPills();
  if (!show) { $('#settings').hidden = true; }
}

function openDrawer(which) {
  const titles = { toc: 'Índice', search: 'Buscar en el libro', notes: 'Notas y marcadores' };
  $('#drawerTitle').textContent = titles[which];
  $$('.panel').forEach(p => p.classList.remove('active'));
  $({ toc: '#panelToc', search: '#panelSearch', notes: '#panelNotes' }[which]).classList.add('active');
  $('#drawer').hidden = false;
  $('#settings').hidden = true;
  if (which === 'notes') renderNotes();
  if (which === 'search') setTimeout(() => $('#searchInput').focus(), 50);
  if (which === 'toc') { markCurrentToc(); $('#panelToc a.current')?.scrollIntoView({ block: 'center' }); }
}
function closeDrawer() { $('#drawer').hidden = true; }

function closeOverlays() {
  let closed = false;
  if (!$('#drawer').hidden) { closeDrawer(); closed = true; }
  if (!$('#settings').hidden) { $('#settings').hidden = true; closed = true; }
  if (!$('#selMenu').hidden) { hideSelMenu(); closed = true; }
  return closed;
}

function closeBook() {
  clearTimeout(saveTimer);
  if (meta) DB.put('books', meta).catch(console.error);
  searchToken++;
  try { rendition?.destroy(); } catch {}
  try { book?.destroy(); } catch {}
  rendition = null; book = null; meta = null; currentLocation = null; pageTimes = []; lastTurnAt = 0;
  $('#navPills').hidden = true; turnsSinceJump = 99; prevLocIdx = null; jumping = false;
  $('#viewer').innerHTML = '';
  $('#searchResults').innerHTML = ''; $('#searchStatus').textContent = ''; $('#searchInput').value = '';
  closeOverlays();
  document.title = 'Folio';
  showView('library');
  renderLibrary();
}

function showView(name) {
  $$('.view').forEach(v => { v.hidden = v.id !== name; });
}

/* ---------- Teclado ---------- */
function onKey(e) {
  if (!rendition || $('#reader').hidden) return;
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if ($('#noteDialog').open || $('#confirmDialog').open || $('#gotoDialog').open) return;
  switch (e.key) {
    case 'ArrowRight': case 'PageDown': case ' ': next(); e.preventDefault?.(); break;
    case 'ArrowLeft': case 'PageUp': prev(); e.preventDefault?.(); break;
    case 'Escape': if (!closeOverlays()) history.back(); break;
    case 't': case 'T': openDrawer('toc'); break;
    case 'n': case 'N': openDrawer('notes'); break;
    case '/': openDrawer('search'); e.preventDefault?.(); break;
    case 'b': case 'B': toggleBookmark(); break;
    case 'r': case 'R': case 'Backspace': goBack(); break;
    case 'u': case 'U': goFurthest(); break;
    case 'g': case 'G': openGoto(); e.preventDefault?.(); break;
    case 'a': case 'A': setUI(true); $('#settings').hidden = !$('#settings').hidden; break;
    case '+': case '=': stepFont(1); break;
    case '-': stepFont(-1); break;
  }
}

function stepFont(dir) {
  settings.fontSize = Math.max(60, Math.min(250, settings.fontSize + dir * 10));
  saveSettings(); applyReaderSettings();
}

/* ---------- Ajustes UI ---------- */
function syncSettingsUI() {
  $$('.theme-sw').forEach(b => b.classList.toggle('active', b.dataset.theme === settings.theme));
  $('#valFontSize').textContent = settings.fontSize + '%';
  $('#selFont').value = settings.font;
  $$('.chips').forEach(group => {
    const key = group.dataset.setting;
    $$('button', group).forEach(b => b.classList.toggle('active', String(settings[key]) === b.dataset.val));
  });
}

/* ---------- Utilidades ---------- */
const HEAVY = 40 * 1024 * 1024;   // más que esto no se intenta abrir en el celular sin aligerar
function withTimeout(promise, ms, msg) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); })]).finally(() => clearTimeout(t));
}

// Aligera un libro, lo guarda y, si estaba en Drive, lo marca para volver a subirlo.
async function lighten(rec0, buf) {
  const r = await FolioOptimize.optimize(buf, (d, n) => toast(`Aligerando «${rec0.title}» (${fmtBytes(buf.byteLength)}): ${d} de ${n}…`, 120000));
  const rec = await DB.get('books', rec0.id);
  if (!rec) return r;
  if (r.changed) await DB.put('files', r.buf, rec.id);
  await DB.put('books', { ...rec, size: r.after, optimized: true, cloudOnly: false, updatedAt: Date.now(),
    ...(r.changed && rec.fileId ? { reupload: true, oldFileIds: [rec.fileId] } : {}) });
  if (r.changed) {
    await DB.del('locations', rec.id);
    toast(`«${rec.title}»: de ${fmtBytes(r.before)} a ${fmtBytes(r.after)}${rec.fileId ? '. Se subirá a Drive la versión liviana.' : ''}`, 7000);
  } else {
    const what = FolioOptimize.describe(r.report);
    toast(`«${rec.title}» no se pudo aligerar${what ? '. Lo más pesado: ' + what : ''}`, 9000);
    console.warn('Archivos más pesados de', rec.title, r.report);
  }
  window.FolioCloud?.schedule(3000);
  return r;
}

// En el PC: aligera los libros pesados que ya estaban en la biblioteca y los marca para volver a subirlos.
let optimizing = false;
async function optimizeExisting() {
  if (isTouch || optimizing || !window.FolioOptimize) return;
  optimizing = true;
  try {
    for (const b of await DB.allBooks()) {
      if (b.optimized || b.cloudOnly || !FolioOptimize.needs(b.size || 0) || meta?.id === b.id) continue;
      const buf = await DB.get('files', b.id);
      if (!buf) continue;
      await lighten(b, buf);
    }
  } catch (e) { console.warn('optimizar', e); }
  optimizing = false;
  if (!$('#library').hidden) renderLibrary();
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function fmtBytes(n) { if (!n) return '0 MB'; return n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(1) + ' MB'; }
function fmtMinutes(sec) { const m = Math.round(sec / 60); return m < 1 ? 'Menos de 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }

function showUpdateBanner() {
  if ($('#updateBanner')) return;
  const b = document.createElement('button');
  b.id = 'updateBanner'; b.className = 'update-banner';
  b.textContent = 'Hay una versión nueva de Folio · Toca para actualizar';
  b.onclick = () => { saveMeta(); setTimeout(() => location.reload(), 500); };
  document.body.appendChild(b);
}

let toastTimer;
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function confirmDialog(text) {
  return new Promise(resolve => {
    const dlg = $('#confirmDialog');
    $('#confirmText').textContent = text;
    dlg.returnValue = '';
    dlg.onclose = () => resolve(dlg.returnValue === 'ok');
    dlg.showModal();
  });
}

/* =====================================================================
   EVENTOS
   ===================================================================== */
function bind() {
  // Biblioteca
  $('#btnImport').onclick = () => $('#fileInput').click();
  $$('[data-action="import"]').forEach(b => b.onclick = () => $('#fileInput').click());
  // Android no reconoce la extensión .mobi y dejaría esos archivos en gris: ahí se elige sin filtro.
  if (isTouch) $('#fileInput').removeAttribute('accept');
  $('#fileInput').onchange = e => { importFiles(e.target.files); e.target.value = ''; };
  $('#libFilter').oninput = renderLibrary;
  $('#libSort').onchange = () => { localStorage.setItem('folio.sort', $('#libSort').value); renderLibrary(); };
  $('#libSort').value = localStorage.getItem('folio.sort') || 'recent';
  $$('.lib-tabs .tab').forEach(t => t.onclick = () => {
    $$('.lib-tabs .tab').forEach(x => x.classList.toggle('active', x === t));
    libFilterTab = t.dataset.filter; renderLibrary();
  });

  // Arrastrar y soltar
  let dragDepth = 0;
  addEventListener('dragenter', e => { if ($('#library').hidden) return; e.preventDefault(); dragDepth++; $('#dropHint').hidden = false; });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').hidden = true; } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; $('#dropHint').hidden = true;
    if (!$('#library').hidden && e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
  });

  // Lector: barras
  $('#btnBack').onclick = () => history.back();
  $('#btnToc').onclick = () => openDrawer('toc');
  $('#btnGoto').onclick = openGoto;
  $('#btnGotoFoot').onclick = e => { e.stopPropagation(); openGoto(); };
  $('#gotoPage').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#gotoDialog').close('page'); } });
  $('#btnSearch').onclick = () => openDrawer('search');
  $('#btnNotes').onclick = () => openDrawer('notes');
  $('#btnSettings').onclick = () => { $('#settings').hidden = !$('#settings').hidden; closeDrawer(); };
  $('#btnBookmark').onclick = toggleBookmark;
  $$('[data-close="drawer"]').forEach(b => b.onclick = closeDrawer);

  // Clic en los márgenes (fuera del iframe)
  $('#reader').addEventListener('click', e => {
    if (e.target.closest('.bar, .drawer, .sheet, .sel-menu, dialog, .goto-foot')) return;
    if (e.target.id === 'reader' || e.target.id === 'viewer' || e.target.closest('.page-header, .page-footer') || e.target.classList.contains('epub-container')) {
      handleTap(e.clientX);
    }
  });
  addEventListener('keydown', onKey);
  addEventListener('wheel', e => { if (!$('#reader').hidden && settings.flow !== 'scrolled' && !e.target.closest('.drawer, .sheet')) onWheel(e); }, { passive: true });

  // Progreso
  const slider = $('#progressSlider');
  slider.addEventListener('input', () => { sliderDragging = true; onSlider(false); });
  slider.addEventListener('change', () => onSlider(true));

  // Búsqueda
  $('#searchForm').onsubmit = e => { e.preventDefault(); searchBook($('#searchInput').value); };
  $('#searchResults').onclick = e => { const it = e.target.closest('[data-cfi]'); if (it) goToSearchResult(it.dataset.cfi); };

  // Notas
  $$('.seg-btn').forEach(b => b.onclick = () => {
    $$('.seg-btn').forEach(x => x.classList.toggle('active', x === b));
    notesFilter = b.dataset.notes; renderNotes();
  });
  $('#notesList').onclick = e => {
    const it = e.target.closest('[data-cfi]');
    if (!it) return;
    jumpTo(it.dataset.cfi);
    if (innerWidth < 700) closeDrawer();
  };
  $('#btnExportNotes').onclick = exportNotes;
  $('#btnJumpBack').onclick = goBack;
  $('#btnFurthest').onclick = goFurthest;

  // Menú de selección
  $('#selMenu').addEventListener('mousedown', e => e.preventDefault());
  $$('.sel-colors button').forEach(b => b.onclick = () => onSelColor(b.dataset.color));
  $$('.sel-actions button').forEach(b => b.onclick = () => onSelAction(b.dataset.act));

  // Ajustes
  $$('.theme-sw').forEach(b => b.onclick = () => {
    settings.theme = b.dataset.theme; saveSettings(); applyReaderSettings({ relayout: false });
    meta?.highlights.forEach(drawHighlight);
  });
  $$('[data-step="fontSize"]').forEach(b => b.onclick = () => stepFont(+b.dataset.dir));
  $('#selFont').onchange = e => { settings.font = e.target.value; saveSettings(); applyReaderSettings(); };
  $$('.chips').forEach(group => {
    group.onclick = e => {
      const btn = e.target.closest('button[data-val]');
      if (!btn) return;
      const key = group.dataset.setting;
      settings[key] = btn.dataset.val; saveSettings();
      if (key === 'progress') { syncSettingsUI(); updateReaderInfo(); if (meta) renderNotes(); return; }
      applyReaderSettings({ recreate: key === 'flow' || key === 'spread' });
    };
  });

  // Navegación con el botón "atrás" (Android / navegador)
  addEventListener('popstate', () => { if (!$('#reader').hidden) closeBook(); });
  addEventListener('resize', () => { if (rendition) applyMarginVar(); });

  // Guardar al salir o pasar a segundo plano
  document.addEventListener('visibilitychange', () => { if (document.hidden && meta) DB.put('books', meta); });
}

/* =====================================================================
   INICIO
   ===================================================================== */
async function init() {
  addEventListener('folio-db-blocked', () => { $('#dbBanner').hidden = false; });
  addEventListener('folio-db-ready', () => { $('#dbBanner').hidden = true; });
  addEventListener('folio-db-outdated', () => toast('Folio se actualizó en otra pestaña: recarga esta página', 8000));
  document.documentElement.dataset.theme = settings.theme;
  syncSettingsUI();
  bind();
  if (location.hash === '#leer') history.replaceState(null, '', location.pathname);
  await renderLibrary();
  setTimeout(optimizeExisting, 4000);

  // Abrir EPUB, MOBI o PDF desde "Abrir con…" (escritorio, Chrome/Edge con la app instalada)
  if ('launchQueue' in window) {
    launchQueue.setConsumer(async params => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map(h => h.getFile()));
      await importFiles(files);
    });
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(reg => {
      // La app instalada puede quedar abierta días: busca versión nueva al volver a ella.
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(err => console.warn('SW', err));
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;   // primera instalación, nada que recargar
      if ($('#reader').hidden) location.reload();
      else showUpdateBanner();
    });
  }
}

window.Folio = { openBook, importFiles, renderLibrary, toast, showView, esc, get rendition() { return rendition; }, get meta() { return meta; } };
init();
})();
