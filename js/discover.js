/* Folio — Descubrir libros gratuitos y legales + carpetas conectadas (Descargas / Calibre).
   Fuentes: Project Gutenberg, Standard Ebooks, Internet Archive, Open Library (dominio público o préstamo legal).
   Los navegadores no dejan descargar los EPUB de estas webs directamente desde otra página (CORS),
   así que el botón abre la descarga normal del navegador y Folio importa el archivo
   desde la carpeta Descargas conectada (o con «Importar»). */
(() => {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const F = window.Folio;
const esc = F.esc;

/* ---------------- Búsqueda ---------------- */
let searchId = 0;

function withTimeout(url, ms = 12000, opts = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  return fetch(url, { ...opts, signal: ac.signal }).finally(() => clearTimeout(t));
}

const LANG = {
  es: { gutendex: 'es', ia: ' AND language:(spa OR Spanish OR español)', ol: '&language=spa' },
  en: { gutendex: 'en', ia: ' AND language:(eng OR English)', ol: '&language=eng' },
  all: { gutendex: '', ia: '', ol: '' },
};

// Project Gutenberg: primero Gutendex (API oficial no comercial); si falla, el catálogo espejo de Internet Archive.
async function searchGutenberg(q, lang) {
  try {
    const l = LANG[lang].gutendex;
    const r = await withTimeout(`https://gutendex.com/books/?search=${encodeURIComponent(q)}${l ? '&languages=' + l : ''}`, 8000);
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    return data.results.slice(0, 32).map(b => ({
      source: 'gutenberg', id: 'g' + b.id, title: b.title,
      author: (b.authors || []).map(a => flipName(a.name)).join(', '),
      cover: b.formats['image/jpeg'] || `https://www.gutenberg.org/cache/epub/${b.id}/pg${b.id}.cover.medium.jpg`,
      download: `https://www.gutenberg.org/ebooks/${b.id}.epub3.images`,
      page: `https://www.gutenberg.org/ebooks/${b.id}`,
      note: 'Texto limpio · dominio público',
    }));
  } catch (e) {
    console.info('Gutendex no responde, uso el catálogo espejo', e);
  }
  const query = `(${q}) AND collection:gutenberg${LANG[lang].ia}`;
  const r = await withTimeout(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier&fl[]=title&fl[]=creator&sort[]=downloads+desc&rows=32&output=json`);
  const data = await r.json();
  return data.response.docs.map(d => {
    const m = /(\d+)gut$/.exec(d.identifier);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return {
      source: 'gutenberg', id: 'g' + n, title: d.title, author: flipName([].concat(d.creator || [])[0] || ''),
      cover: `https://www.gutenberg.org/cache/epub/${n}/pg${n}.cover.medium.jpg`,
      download: `https://www.gutenberg.org/ebooks/${n}.epub3.images`,
      page: `https://www.gutenberg.org/ebooks/${n}`,
      note: 'Texto limpio · dominio público',
    };
  }).filter(Boolean);
}

// Standard Ebooks: ediciones cuidadas de dominio público (casi todo en inglés).
async function searchStandard(q, lang) {
  if (lang === 'es') return [];
  const r = await withTimeout(`https://standardebooks.org/ebooks?query=${encodeURIComponent(q)}&per-page=24`);
  const html = await r.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return $$('li[typeof="schema:Book"]', doc).map(li => {
    const about = li.getAttribute('about') || '';
    const slug = about.replace(/^\/ebooks\//, '').replace(/\//g, '_');
    const img = li.querySelector('img');
    return {
      source: 'standard', id: 's' + slug,
      title: li.querySelector('p > a [property="schema:name"]')?.textContent.trim() || slug,
      author: $$('.author [property="schema:name"]', li).map(x => x.textContent.trim()).join(', '),
      cover: img ? new URL(img.getAttribute('src'), 'https://standardebooks.org').href : '',
      download: `https://standardebooks.org${about}/downloads/${slug}.epub`,
      page: `https://standardebooks.org${about}`,
      note: 'Edición cuidada · dominio público',
    };
  });
}

// Internet Archive: libros escaneados de dominio público (EPUB generado por OCR, calidad variable).
async function searchArchive(q, lang) {
  const query = `(${q}) AND mediatype:texts AND format:EPUB AND NOT collection:inlibrary AND NOT collection:printdisabled AND NOT collection:gutenberg${LANG[lang].ia}`;
  const r = await withTimeout(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&sort[]=downloads+desc&rows=24&output=json`);
  const data = await r.json();
  return data.response.docs.map(d => ({
    source: 'archive', id: 'a' + d.identifier, ia: d.identifier,
    title: d.title, author: [].concat(d.creator || []).slice(0, 2).map(flipName).join(', '),
    cover: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    page: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
    note: `Escaneo con OCR · calidad variable${d.year ? ' · ' + d.year : ''}`,
  }));
}

// Open Library: ficha del libro; lectura o préstamo gratis con cuenta en su web.
async function searchOpenLibrary(q, lang) {
  const r = await withTimeout(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&fields=key,title,author_name,cover_i,ebook_access,first_publish_year&limit=40${LANG[lang].ol}`);
  const data = await r.json();
  return data.docs.filter(d => d.ebook_access === 'public' || d.ebook_access === 'borrowable').slice(0, 24).map(d => ({
    source: 'openlibrary', id: 'o' + d.key, title: d.title, author: (d.author_name || []).slice(0, 2).join(', '),
    cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
    page: `https://openlibrary.org${d.key}`,
    borrow: d.ebook_access === 'borrowable',
    note: (d.ebook_access === 'borrowable' ? 'Préstamo gratis con cuenta' : 'Lectura libre en su web') + (d.first_publish_year ? ' · ' + d.first_publish_year : ''),
  }));
}

const SOURCES = {
  gutenberg: { name: 'Project Gutenberg', fn: searchGutenberg },
  standard: { name: 'Standard Ebooks', fn: searchStandard },
  archive: { name: 'Internet Archive', fn: searchArchive },
  openlibrary: { name: 'Open Library', fn: searchOpenLibrary },
};

function flipName(n) {
  // "Cervantes Saavedra, Miguel de, 1547-1616" -> "Miguel de Cervantes Saavedra"
  const parts = String(n).split(',').map(s => s.trim()).filter(s => !/\d{3,4}/.test(s));
  return parts.length >= 2 ? `${parts[1]} ${parts[0]}` : parts[0] || '';
}

async function runSearch() {
  const q = $('#dqInput').value.trim();
  const lang = $('#dqLang').value;
  localStorage.setItem('folio.dlang', lang);
  updateExternalLinks(q);
  if (q.length < 2) return;
  const id = ++searchId;
  const box = $('#dResults');
  box.innerHTML = '';
  const active = $$('#dSources input:checked').map(i => i.value);
  for (const key of active) {
    const sec = document.createElement('section');
    sec.className = 'd-source';
    sec.innerHTML = `<h3>${SOURCES[key].name} <span class="muted small">buscando…</span></h3><div class="d-grid"></div>`;
    box.appendChild(sec);
    SOURCES[key].fn(q, lang).then(items => {
      if (id !== searchId) return;
      $('h3 span', sec).textContent = items.length ? `${items.length} resultado${items.length === 1 ? '' : 's'}` : 'sin resultados';
      $('.d-grid', sec).innerHTML = items.map(resultCard).join('');
      sec.classList.toggle('empty-src', !items.length);
      results.set(key, items);
    }).catch(err => {
      if (id !== searchId) return;
      console.warn(key, err);
      $('h3 span', sec).textContent = 'no disponible ahora (sin conexión o la web no responde)';
      sec.classList.add('empty-src');
    });
  }
}
const results = new Map();

function resultCard(it) {
  const btn = it.source === 'openlibrary'
    ? `<a class="btn small-btn" href="${esc(it.page)}" target="_blank" rel="noopener">${it.borrow ? 'Pedir prestado ↗' : 'Abrir ↗'}</a>`
    : `<button class="btn primary small-btn" data-dl="${esc(it.id)}" data-src="${it.source}">Descargar EPUB</button>`;
  return `<article class="d-card">
    <a class="d-cover" href="${esc(it.page)}" target="_blank" rel="noopener" title="Ver ficha">
      ${it.cover ? `<img src="${esc(it.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <span class="d-ph">${esc(it.title)}</span>
    </a>
    <div class="d-info">
      <div class="d-title">${esc(it.title)}</div>
      <div class="d-author">${esc(it.author || '')}</div>
      <div class="d-note">${esc(it.note)}</div>
      ${btn}
    </div>
  </article>`;
}

async function onDownload(btn) {
  const item = (results.get(btn.dataset.src) || []).find(x => x.id === btn.dataset.dl);
  if (!item) return;
  let url = item.download;
  if (item.source === 'archive') {
    btn.disabled = true; btn.textContent = 'Buscando archivo…';
    try {
      const r = await withTimeout(`https://archive.org/metadata/${encodeURIComponent(item.ia)}/files`);
      const files = (await r.json()).result || [];
      const ep = files.find(f => /\.epub$/i.test(f.name));
      if (!ep) throw new Error('sin epub');
      url = `https://archive.org/download/${encodeURIComponent(item.ia)}/${ep.name.split('/').map(encodeURIComponent).join('/')}`;
      if (+ep.size > 40e6) F.toast(`Archivo grande (${Math.round(ep.size / 1e6)} MB): puede tardar`);
    } catch (e) {
      F.toast('No encontré el EPUB; abro la ficha');
      url = item.page;
    }
    btn.disabled = false; btn.textContent = 'Descargar EPUB';
  }
  // Con el ayudante: descarga e importa al instante.
  if (helperUrl()) {
    btn.disabled = true; btn.textContent = 'Descargando…';
    try {
      const file = await fetchViaHelper(url);
      const res = await F.importFiles([file]);
      btn.disabled = false;
      if (res.ids?.length) { btn.textContent = 'Leer ahora'; btn.dataset.open = res.ids[0]; }
      else if (res.dup) { btn.textContent = 'Ya está en tu biblioteca'; }
      else throw new Error('no se pudo leer el EPUB');
      return;
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Descargar EPUB';
      F.toast(`Descarga directa falló (${e.message}). Uso la descarga normal.`, 5000);
    }
  }
  // Abre la descarga normal del navegador (no se puede leer el archivo directamente por CORS).
  const a = document.createElement('a');
  a.href = url; a.target = '_blank'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  btn.textContent = 'Descargando…';
  setTimeout(() => { btn.textContent = 'Descargar de nuevo'; }, 6000);
  showAfterDownloadHint();
  Watch.burst();
}

async function showAfterDownloadHint() {
  const dl = await Watch.get('downloads');
  const hint = $('#dHint');
  hint.hidden = false;
  if (dl && dl.state === 'granted') {
    hint.innerHTML = `El archivo se está descargando. <b>Folio lo añadirá solo</b> a tu biblioteca cuando termine (carpeta «${esc(dl.name)}» conectada).`;
  } else if (Watch.supported) {
    hint.innerHTML = `El archivo se está descargando. Cuando termine, pulsa <button class="linklike" data-act="import-file">Importar archivo</button> o <button class="linklike" data-act="connect-downloads">conecta tu carpeta Descargas</button> para que Folio los importe solo de ahora en adelante.`;
  } else {
    hint.innerHTML = `El archivo se está descargando. Cuando termine, pulsa <button class="linklike" data-act="import-file">Importar archivo</button> y elígelo en tu carpeta de descargas.`;
  }
  if (hint.getBoundingClientRect().bottom < 0) F.toast(dl && dl.state === 'granted' ? 'Descarga iniciada: se añadirá sola a tu biblioteca' : 'Descarga iniciada. Cuando termine, impórtala (aviso arriba)', 4000);
}

/* ---------- Ayudante de descargas (Google Apps Script del usuario) ---------- */
function helperUrl() { return (localStorage.getItem('folio.helperUrl') || '').trim(); }

async function fetchViaHelper(url) {
  const r = await withTimeout(`${helperUrl()}?url=${encodeURIComponent(url)}`, 150000);
  if (!r.ok) throw new Error('el ayudante respondió ' + r.status);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'error del ayudante');
  const bin = atob(j.data);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new File([arr], j.name || 'libro.epub', { type: 'application/epub+zip' });
}

function renderHelperState() {
  $('#dHelperState').textContent = helperUrl() ? 'activada' : 'desactivada';
  $('#helperUrl').value = helperUrl();
}

function updateExternalLinks(q) {
  const e = encodeURIComponent(q || '');
  $('#lnkBpd').href = 'https://www.bpdigital.cl/';
  $('#lnkWikisource').href = q ? `https://es.wikisource.org/w/index.php?search=${e}` : 'https://es.wikisource.org/';
  $('#lnkGutenberg').href = q ? `https://www.gutenberg.org/ebooks/search/?query=${e}` : 'https://www.gutenberg.org/';
}

/* ---------------- Carpetas conectadas ---------------- */
const Watch = (() => {
  const supported = 'showDirectoryPicker' in window;
  const seenKey = 'folio.seenFiles2';   // v2: se reinicia porque la v1 marcaba como vistos EPUB que nunca importó
  let seen = new Set(JSON.parse(localStorage.getItem(seenKey) || '[]'));
  let scanning = false, burstTimer = null;

  function saveSeen() { localStorage.setItem(seenKey, JSON.stringify(Array.from(seen).slice(-20000))); }

  async function get(kind) {
    const rec = await DB.get('handles', kind);
    if (!rec) return null;
    let state = 'prompt';
    try { state = await rec.handle.queryPermission({ mode: 'read' }); } catch {}
    return { ...rec, state };
  }

  async function connect(kind) {
    if (!supported) { $('#folderInput').dataset.kind = kind; $('#folderInput').click(); return; }
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'folio-' + kind, mode: 'read', startIn: kind === 'downloads' ? 'downloads' : 'documents' });
    } catch { return; } // cancelado
    await DB.put('handles', { kind, handle, name: handle.name, connectedAt: Date.now() });
    renderFolders();
    F.toast(`Carpeta «${handle.name}» conectada`);
    scanAll({ announce: true });
  }

  async function disconnect(kind) {
    await DB.del('handles', kind);
    renderFolders();
  }

  async function reauthorize(kind) {
    const rec = await DB.get('handles', kind);
    if (!rec) return;
    try { await rec.handle.requestPermission({ mode: 'read' }); } catch {}
    renderFolders();
    scanAll({ announce: true });
  }

  async function* walk(dir, path, depth) {
    for await (const entry of dir.values()) {
      if (entry.kind === 'file' && /\.epub$/i.test(entry.name)) yield { entry, path: path + entry.name };
      else if (entry.kind === 'directory' && depth > 0 && !entry.name.startsWith('.')) yield* walk(entry, path + entry.name + '/', depth - 1);
    }
  }

  async function scanAll({ announce = false, force = false } = {}) {
    if (!supported || scanning) return 0;
    scanning = true;
    let total = 0, found = 0, needPerm = 0;
    if (announce) F.toast('Revisando carpetas…', 60000);
    try {
      for (const rec of await DB.all('handles')) {
        let state = 'prompt';
        try { state = await rec.handle.queryPermission({ mode: 'read' }); } catch {}
        if (state !== 'granted') { needPerm++; continue; }
        const depth = rec.kind === 'downloads' ? 1 : 4;   // Calibre: Autor/Título (id)/archivo.epub
        const fresh = [];
        for await (const { entry, path } of walk(rec.handle, rec.kind + ':', depth)) {
          const file = await entry.getFile();
          found++;
          const key = `${path}|${file.size}|${file.lastModified}`;
          if (seen.has(key) && !force) continue;
          seen.add(key);
          fresh.push(file);
        }
        saveSeen();
        if (fresh.length) {
          const res = await F.importFiles(fresh, { quiet: !announce });
          total += res.added || 0;
          announce = announce && false;   // importFiles ya mostró el resumen
        }
      }
    } catch (e) {
      console.warn('escaneo', e);
      if (announce) F.toast('No se pudo leer la carpeta: ' + (e.message || e), 6000);
      announce = false;
    }
    scanning = false;
    if (total && !$('#library').hidden) F.renderLibrary();
    if (announce && !total) {
      F.toast(needPerm ? 'Falta tu permiso: pulsa «Permitir acceso» en Carpetas'
        : found ? `Revisé ${found} EPUB: todos ya estaban en tu biblioteca` : 'No encontré archivos .epub en las carpetas conectadas', 5000);
    }
    if (needPerm) $('#folderBanner').hidden = false;
    return total;
  }

  // Tras pulsar «Descargar», revisa Descargas cada 3 s durante 3 min.
  function burst() {
    clearInterval(burstTimer);
    const until = Date.now() + 3 * 60 * 1000;
    burstTimer = setInterval(async () => {
      if (Date.now() > until) { clearInterval(burstTimer); return; }
      const n = await scanAll();
      if (n) { clearInterval(burstTimer); $('#dHint').innerHTML = `✓ Añadido a tu biblioteca. <button class="linklike" data-act="go-library">Ver biblioteca</button>`; }
    }, 3000);
  }

  return { supported, get, connect, disconnect, reauthorize, scanAll, burst };
})();

async function renderFolders() {
  const box = $('#folderList');
  const rows = [];
  for (const [kind, label, desc] of [
    ['downloads', 'Descargas', 'Importa solo los EPUB nuevos que descargues'],
    ['calibre', 'Biblioteca de Calibre', 'Importa todos los EPUB de la carpeta y sus subcarpetas'],
  ]) {
    const rec = Watch.supported ? await Watch.get(kind) : null;
    let right;
    if (!rec) right = `<button class="btn small-btn" data-act="connect" data-kind="${kind}">Conectar</button>`;
    else if (rec.state === 'granted') right = `<span class="ok">● ${esc(rec.name)}</span> <button class="btn small-btn" data-act="scan">Revisar</button> <button class="btn small-btn" data-act="disconnect" data-kind="${kind}">Quitar</button>`;
    else right = `<span class="muted small">${esc(rec.name)}</span> <button class="btn primary small-btn" data-act="reauth" data-kind="${kind}">Permitir acceso</button> <button class="btn small-btn" data-act="disconnect" data-kind="${kind}">Quitar</button>`;
    rows.push(`<div class="folder-row"><div><b>${label}</b><div class="muted small">${desc}</div></div><div class="folder-act">${right}</div></div>`);
  }
  box.innerHTML = rows.join('') + (Watch.supported ? '' :
    `<p class="muted small">Este navegador no permite conectar carpetas de forma permanente (solo Chrome y Edge en PC lo permiten). Puedes importar una carpeta completa una vez con el botón de abajo.</p>`);
  // Aviso en la biblioteca si hay carpetas que piden permiso de nuevo
  let needs = false;
  if (Watch.supported) for (const r of await DB.all('handles')) {
    try { if ((await r.handle.queryPermission({ mode: 'read' })) !== 'granted') needs = true; } catch {}
  }
  $('#folderBanner').hidden = !needs;
}

/* ---------------- Eventos ---------------- */
function bind() {
  $('#btnDiscover').onclick = () => {
    F.showView('discover');
    history.pushState({ discover: 1 }, '', '#descubrir');
    $('#dqLang').value = localStorage.getItem('folio.dlang') || 'es';
    updateExternalLinks($('#dqInput').value.trim());
    setTimeout(() => $('#dqInput').focus(), 50);
  };
  $('#btnDiscoverBack').onclick = () => history.back();
  addEventListener('popstate', () => {
    if (!$('#discover').hidden) { F.showView('library'); F.renderLibrary(); }
  });
  $('#dqForm').onsubmit = e => { e.preventDefault(); runSearch(); };
  $('#dqLang').onchange = () => { if ($('#dqInput').value.trim()) runSearch(); };
  $('#dResults').addEventListener('click', e => {
    const b = e.target.closest('[data-dl]');
    if (!b) return;
    if (b.dataset.open) { F.openBook(b.dataset.open); return; }
    onDownload(b);
  });
  renderHelperState();
  $('#btnHelperSave').onclick = () => {
    const v = $('#helperUrl').value.trim();
    if (v && !/^https:\/\/script\.google(usercontent)?\.com\//.test(v)) { F.toast('Esa dirección no parece de Google Apps Script'); return; }
    localStorage.setItem('folio.helperUrl', v);
    renderHelperState();
    F.toast(v ? 'Descarga directa activada' : 'Descarga directa desactivada');
  };
  $('#btnHelperTest').onclick = async () => {
    if (!helperUrl()) { F.toast('Primero guarda la dirección'); return; }
    F.toast('Probando con un libro corto de Gutenberg…', 60000);
    try { const f = await fetchViaHelper('https://www.gutenberg.org/ebooks/11.epub3.images'); F.toast(`Funciona: recibí ${Math.round(f.size / 1024)} KB`); }
    catch (e) { F.toast('No funcionó: ' + e.message, 6000); }
  };
  $$('.d-suggest button').forEach(b => b.onclick = () => { $('#dqInput').value = b.textContent; runSearch(); });

  $('#btnFolders').onclick = () => { $('#folderSheet').hidden = !$('#folderSheet').hidden; renderFolders(); };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const kind = el.dataset.kind;
    switch (el.dataset.act) {
      case 'connect': Watch.connect(kind); break;
      case 'disconnect': Watch.disconnect(kind); break;
      case 'reauth': Watch.reauthorize(kind); break;
      case 'scan': Watch.scanAll({ announce: true, force: true }); break;
      case 'reauth-all': (async () => { for (const r of await DB.all('handles')) await Watch.reauthorize(r.kind); })(); break;
      case 'connect-downloads': Watch.connect('downloads').then(() => Watch.burst()); break;
      case 'import-file': $('#fileInput').click(); break;
      case 'import-folder': $('#folderInput').click(); break;
      case 'close-folders': $('#folderSheet').hidden = true; break;
      case 'go-library': history.back(); break;
    }
  });
  $('#folderInput').onchange = async e => {
    const files = Array.from(e.target.files).filter(f => /\.epub$/i.test(f.name));
    e.target.value = '';
    if (!files.length) { F.toast('No encontré archivos .epub en esa carpeta'); return; }
    await F.importFiles(files);
  };

  // Revisa las carpetas al abrir Folio y cada vez que vuelves a la ventana.
  const rescan = () => { if (!document.hidden) Watch.scanAll(); };
  addEventListener('focus', rescan);
  document.addEventListener('visibilitychange', rescan);
}

bind();
renderFolders();
Watch.scanAll();
window.FolioDiscover = { Watch, runSearch, results };
})();
