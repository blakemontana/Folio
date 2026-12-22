/* Folio — sincronización con Google Drive.
   Guarda en una carpeta «Folio» de tu Drive: los EPUB, sus portadas y un archivo
   folio-biblioteca.json con el progreso, subrayados, notas y marcadores de cada libro.
   Usa el permiso «drive.file»: Folio solo ve los archivos que él mismo creó, no el resto de tu Drive.
   Requiere que Folio se abra desde una dirección https (o http://localhost), no como archivo. */
(() => {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const F = window.Folio;

// ID de cliente OAuth de Google. Si queda vacío, Folio lo pide en la pantalla «Nube».
const DEFAULT_CLIENT_ID = '390819044512-poikn8s19l03j7alllld7c0sdi19jbkq.apps.googleusercontent.com';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UP = 'https://www.googleapis.com/upload/drive/v3';
const LIB_NAME = 'folio-biblioteca.json';
const FOLDER_NAME = 'Folio';

let syncing = false, syncAgain = false, schedTimer = null, tokenClient = null;
const status = { state: 'off', text: '' };

/* ---------- Configuración local ---------- */
function cfg() { try { return JSON.parse(localStorage.getItem('folio.cloud')) || {}; } catch { return {}; } }
function setCfg(patch) { const c = { ...cfg(), ...patch }; localStorage.setItem('folio.cloud', JSON.stringify(c)); return c; }
function clientId() { return cfg().clientId || DEFAULT_CLIENT_ID; }
function tombstones() { try { return JSON.parse(localStorage.getItem('folio.deleted')) || {}; } catch { return {}; } }
function addTombstone(id) { const t = tombstones(); t[id] = Date.now(); localStorage.setItem('folio.deleted', JSON.stringify(t)); }
const canRun = () => location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';

/* ---------- Inicio de sesión (Google Identity Services) ---------- */
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve; s.onerror = () => reject(new Error('No se pudo cargar el inicio de sesión de Google (¿sin conexión?)'));
    document.head.appendChild(s);
  });
}

function storedToken() {
  const c = cfg();
  return c.token && c.tokenExp > Date.now() + 60000 ? c.token : null;
}

// interactive=true solo desde un clic del usuario (abre la ventana de Google).
async function getToken(interactive = false) {
  const t = storedToken();
  if (t) return t;
  if (!interactive) throw Object.assign(new Error('Hay que reconectar'), { needsAuth: true });
  if (!clientId()) throw new Error('Falta el ID de cliente de Google');
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: SCOPE,
      login_hint: cfg().email || undefined,
      callback: r => {
        if (r.error) { reject(new Error(r.error_description || r.error)); return; }
        setCfg({ token: r.access_token, tokenExp: Date.now() + (r.expires_in || 3600) * 1000, enabled: true });
        resolve(r.access_token);
      },
      error_callback: e => reject(new Error(e.message || e.type || 'Inicio de sesión cancelado')),
    });
    tokenClient.requestAccessToken({ prompt: cfg().email ? '' : 'consent' });
  });
}

async function api(url, opts = {}, raw = false) {
  const token = await getToken(false);
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (res.status === 401) { setCfg({ token: null, tokenExp: 0 }); throw Object.assign(new Error('Sesión de Google vencida'), { needsAuth: true }); }
  if (!res.ok) throw new Error(`Drive ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return raw ? res : res.status === 204 ? null : res.json();
}

/* ---------- Operaciones en Drive ---------- */
async function ensureFolder() {
  const c = cfg();
  if (c.folderId) {
    try { const f = await api(`${API}/files/${c.folderId}?fields=id,trashed`); if (!f.trashed) return c.folderId; } catch (e) { if (e.needsAuth) throw e; }
  }
  const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = await api(`${API}/files?q=${q}&fields=files(id)&spaces=drive`);
  const id = found.files[0]?.id || (await api(`${API}/files?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  })).id;
  setCfg({ folderId: id });
  return id;
}

async function listFolder(folderId) {
  const out = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const r = await api(`${API}/files?q=${q}&pageSize=1000&fields=nextPageToken,files(id,name,size,appProperties)${pageToken ? '&pageToken=' + pageToken : ''}`);
    out.push(...r.files); pageToken = r.nextPageToken || '';
  } while (pageToken);
  return out;
}

async function upload(blob, meta, existingId) {
  const metaJson = JSON.stringify(existingId ? { name: meta.name } : meta);
  if (blob.size <= 5 * 1024 * 1024) {
    const boundary = 'folio' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n`,
      `--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${boundary}--`,
    ]);
    const url = existingId ? `${UP}/files/${existingId}?uploadType=multipart&fields=id` : `${UP}/files?uploadType=multipart&fields=id`;
    return (await api(url, { method: existingId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })).id;
  }
  // Archivos grandes: subida reanudable
  const start = await api(existingId ? `${UP}/files/${existingId}?uploadType=resumable` : `${UP}/files?uploadType=resumable`, {
    method: existingId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'application/octet-stream', 'X-Upload-Content-Length': String(blob.size) },
    body: metaJson,
  }, true);
  const loc = start.headers.get('Location');
  if (!loc) throw new Error('Drive no devolvió la dirección de subida');
  const res = await fetch(loc, { method: 'PUT', body: blob });
  if (!res.ok) throw new Error(`Subida ${res.status}`);
  return (await res.json()).id;
}

async function download(fileId) {
  const res = await api(`${API}/files/${fileId}?alt=media`, {}, true);
  return res.blob();
}

/* ---------- Sincronización ---------- */
const SYNC_FIELDS = ['title', 'author', 'language', 'addedAt', 'lastOpened', 'cfi', 'progress', 'highlights', 'bookmarks', 'size', 'updatedAt', 'fileId', 'coverId', 'optimized', 'scan', 'furthestCfi', 'furthestProgress'];
function pick(o) { const r = {}; for (const k of SYNC_FIELDS) if (o[k] !== undefined) r[k] = o[k]; return r; }

async function sync({ interactive = false } = {}) {
  if (!canRun() || !cfg().enabled) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  setStatus('busy', 'Sincronizando…');
  try {
    if (interactive) await getToken(true);
    const folderId = await ensureFolder();
    const files = await listFolder(folderId);
    const libFile = files.find(f => f.name === LIB_NAME);
    let remote = { version: 1, books: {}, deleted: {} };
    if (libFile) {
      try { remote = JSON.parse(await (await download(libFile.id)).text()); } catch (e) { console.warn('biblioteca remota ilegible', e); }
      remote.books ||= {}; remote.deleted ||= {};
    }
    const deleted = { ...remote.deleted };
    for (const [id, ts] of Object.entries(tombstones())) deleted[id] = Math.max(deleted[id] || 0, ts);

    const localList = await DB.allBooks();
    const local = Object.fromEntries(localList.map(b => [b.id, b]));
    const merged = {};
    const ids = new Set([...Object.keys(local), ...Object.keys(remote.books)]);
    const open = F.meta;   // libro abierto en el lector (si hay)
    let changedLocal = false;

    for (const id of ids) {
      const L = local[id], R = remote.books[id];
      const newest = Math.max(L?.updatedAt || L?.addedAt || 0, R?.updatedAt || R?.addedAt || 0);
      if (deleted[id] && deleted[id] >= newest) {
        if (L && open?.id !== id) { await DB.del('books', id); await DB.del('files', id); await DB.del('locations', id); changedLocal = true; }
        continue;
      }
      delete deleted[id];
      if (L && !R) { merged[id] = pick(L); continue; }
      if (!L && R) {
        await DB.put('books', { ...R, id, cover: null, cloudOnly: true });
        merged[id] = R; changedLocal = true;
        continue;
      }
      // Copia importada a mano después del último cambio en la nube y que no ha avanzado más:
      // se adopta la posición de la nube aunque ya se haya abierto.
      const reimport = (L.addedAt || 0) > (R.updatedAt || R.addedAt || 0) &&
        (L.furthestProgress ?? L.progress ?? 0) <= (R.furthestProgress ?? R.progress ?? 0);
      // "Lo más avanzado" nunca retrocede por sincronizar: se queda el mayor de los dos lados.
      const far = (R.furthestProgress ?? -1) > (L.furthestProgress ?? -1) ? R : L;
      const farF = far.furthestCfi ? { furthestCfi: far.furthestCfi, furthestProgress: far.furthestProgress } : {};
      Object.assign(R, farF);
      if (far === R && farF.furthestCfi) {
        await DB.put('books', { ...L, ...farF });
        if (open?.id === id) Object.assign(open, farF);
      }
      // Están en ambos lados: gana el más reciente; los ID de Drive se conservan.
      // Un libro recién importado y nunca abierto no le gana a la posición guardada en la nube.
      const lt = L.updatedAt || (L.lastOpened ? L.addedAt : 0) || 0, rt = R.updatedAt || R.addedAt || 0;
      const fileIds = { fileId: L.reupload ? null : (R.fileId || L.fileId), coverId: R.coverId || L.coverId };
      if ((rt > lt || reimport) && open?.id !== id) {
        // Si otro equipo subió una versión aligerada, se descarta la copia local pesada.
        const replaced = R.optimized && !L.optimized && !L.cloudOnly;
        if (replaced) await DB.del('files', id);
        await DB.put('books', { ...L, ...R, ...fileIds, id, cover: L.cover, cloudOnly: replaced ? true : L.cloudOnly });
        merged[id] = { ...R, ...fileIds }; changedLocal = true;
      } else {
        merged[id] = { ...pick(L), ...farF, ...fileIds };
        if (fileIds.fileId !== L.fileId || fileIds.coverId !== L.coverId) { await setLocalIds(id, fileIds); }
      }
    }

    // Subir los libros que todavía no están en Drive.
    const toUpload = Object.entries(merged).filter(([id, b]) => !b.fileId && local[id] && !local[id].cloudOnly);
    let n = 0;
    for (const [id, b] of toUpload) {
      n++;
      setStatus('busy', `Subiendo libros a Drive: ${n} de ${toUpload.length}…`);
      if (toUpload.length === 1 || (local[id].size || 0) > 20e6) F.toast(`Subiendo «${b.title}» a Drive…`, 30000);
      const buf = await DB.get('files', id);
      if (!buf) continue;
      const fileId = await upload(new Blob([buf], { type: 'application/epub+zip' }),
        { name: safeName(`${b.title} - ${b.author || 'autor'}.epub`), parents: [folderId], appProperties: { folioId: id, kind: 'book' } });
      let coverId = b.coverId;
      if (local[id].cover && !coverId) {
        coverId = await upload(local[id].cover, { name: `portada-${id}.jpg`, parents: [folderId], appProperties: { folioId: id, kind: 'cover' } });
      }
      merged[id] = { ...b, fileId, coverId };
      for (const old of local[id].oldFileIds || []) {
        if (old && old !== fileId) { try { await api(`${API}/files/${old}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); } catch (e) { console.warn('papelera', e); } }
      }
      await setLocalIds(id, { fileId, coverId, reupload: false, oldFileIds: [] });
      // Guarda el avance de la biblioteca cada 5 libros, por si se corta la conexión.
      if (n % 5 === 0) await writeLibrary(folderId, libFile, merged, deleted);
    }

    // Bajar portadas de libros que solo están en la nube.
    for (const b of await DB.allBooks()) {
      if (b.cloudOnly && !b.cover && b.coverId) {
        try { const blob = await download(b.coverId); await DB.put('books', { ...b, cover: blob }); changedLocal = true; } catch (e) { console.warn('portada', e); }
      }
    }

    await writeLibrary(folderId, libFile, merged, deleted);

    // Mover a la papelera de Drive los archivos de libros eliminados.
    for (const f of files) {
      const fid = f.appProperties?.folioId;
      if (fid && deleted[fid] && !merged[fid]) {
        try { await api(`${API}/files/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); } catch (e) { console.warn('papelera', e); }
      }
    }
    localStorage.setItem('folio.deleted', JSON.stringify(deleted));

    if (!cfg().email) {
      try { const a = await api(`${API}/about?fields=user(emailAddress)`); setCfg({ email: a.user.emailAddress }); } catch {}
    }
    setCfg({ lastSync: Date.now() });
    setStatus('ok', `Sincronizado ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`);
    if (changedLocal && !$('#library').hidden) F.renderLibrary();
  } catch (e) {
    console.warn('sync', e);
    if (e.needsAuth) setStatus('auth', 'Toca para reconectar con Google');
    else setStatus('error', navigator.onLine ? `Error: ${e.message}` : 'Sin conexión: se sincronizará después');
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; schedule(2000); }
  }
}

let libFileIdCache = null;
async function writeLibrary(folderId, libFile, books, deleted) {
  const body = new Blob([JSON.stringify({ version: 1, updatedAt: Date.now(), books, deleted })], { type: 'application/json' });
  const id = libFileIdCache || libFile?.id;
  libFileIdCache = await upload(body, id ? { name: LIB_NAME } : { name: LIB_NAME, parents: [folderId], appProperties: { kind: 'library' } }, id);
}

async function setLocalIds(id, ids) {
  const rec = await DB.get('books', id);
  if (rec) await DB.put('books', { ...rec, ...ids });
  if (F.meta?.id === id) Object.assign(F.meta, ids);
}

function safeName(s) { return s.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 150); }

function schedule(ms = 15000) {
  if (!cfg().enabled || !canRun()) return;
  clearTimeout(schedTimer);
  schedTimer = setTimeout(() => sync(), ms);
}

// Descarga el EPUB de un libro que solo está en la nube (al abrirlo).
async function fetchBook(meta) {
  if (!meta.fileId) throw new Error('Este libro aún no está en Drive');
  try { await getToken(false); } catch { await getToken(true); }
  const res = await api(`${API}/files/${meta.fileId}?alt=media`, {}, true);
  const total = Number(res.headers.get('Content-Length')) || meta.size || 0;
  let buf;
  if (res.body && total) {
    const reader = res.body.getReader();
    const out = new Uint8Array(total);
    let got = 0, lastPct = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (got + value.length > out.length) throw new Error('tamaño inesperado');
      out.set(value, got); got += value.length;
      const pct = Math.floor(got / total * 100);
      if (pct !== lastPct) { lastPct = pct; F.toast(`Descargando desde tu Drive… ${pct}% de ${(total / 1e6).toFixed(1)} MB`, 60000); }
    }
    buf = out.buffer.slice(0, got);
  } else {
    buf = await (await res.blob()).arrayBuffer();
  }
  await DB.put('files', buf, meta.id);
  const rec = await DB.get('books', meta.id);
  await DB.put('books', { ...rec, cloudOnly: false });
  return buf;
}

/* ---------- Interfaz ---------- */
function setStatus(state, text) {
  status.state = state; status.text = text;
  const btn = $('#btnCloud');
  if (btn) { btn.dataset.state = state; btn.title = text || 'Nube'; }
  const line = $('#cloudStatus');
  if (line) line.textContent = text;
}

function renderSheet() {
  const c = cfg();
  const box = $('#cloudBody');
  if (!canRun()) {
    box.innerHTML = `<p>La nube necesita que abras Folio desde su dirección web (https), no como archivo <code>index.html</code>. Google no permite iniciar sesión desde archivos locales.</p>`;
    return;
  }
  if (!c.enabled) {
    box.innerHTML = `
      <p>Guarda tus libros, tu progreso y tus notas en una carpeta <b>Folio</b> de tu Google Drive, para leer desde cualquier computador o celular.</p>
      ${DEFAULT_CLIENT_ID ? '' : `<label class="small muted" for="cloudClientId">ID de cliente de Google (se crea una sola vez; ver LEEME)</label>
      <input id="cloudClientId" class="field" placeholder="xxxxxxxx.apps.googleusercontent.com" value="${F.esc(c.clientId || '')}">`}
      <button class="btn primary" data-cloud="connect">Conectar Google Drive</button>
      <p class="muted small">Folio solo puede ver los archivos que él mismo crea en tu Drive.</p>`;
    return;
  }
  box.innerHTML = `
    <p>Conectado${c.email ? ` como <b>${F.esc(c.email)}</b>` : ''}.</p>
    <p id="cloudStatus" class="muted small">${F.esc(status.text || (c.lastSync ? 'Última sincronización: ' + new Date(c.lastSync).toLocaleString('es') : ''))}</p>
    <div class="row-btns">
      <button class="btn primary" data-cloud="sync">Sincronizar ahora</button>
      <button class="btn" data-cloud="disconnect">Desconectar</button>
    </div>
    <p class="muted small">Los libros de otros dispositivos aparecen con ☁ y se descargan al abrirlos. Borrar un libro aquí también lo manda a la papelera de Drive.</p>`;
}

function bind() {
  $('#btnCloud').onclick = () => {
    if (status.state === 'auth') { sync({ interactive: true }); return; }
    $('#cloudSheet').hidden = !$('#cloudSheet').hidden; renderSheet();
  };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-cloud]');
    if (!b) return;
    const act = b.dataset.cloud;
    if (act === 'close') { $('#cloudSheet').hidden = true; return; }
    if (act === 'connect') {
      const inp = $('#cloudClientId');
      if (inp) setCfg({ clientId: inp.value.trim() });
      if (!clientId()) { F.toast('Pega primero el ID de cliente de Google'); return; }
      try { await getToken(true); setCfg({ enabled: true }); renderSheet(); await sync(); renderSheet(); }
      catch (err) { F.toast('No se pudo conectar: ' + err.message, 6000); }
    }
    if (act === 'sync') { await sync({ interactive: true }); renderSheet(); }
    if (act === 'disconnect') {
      const t = cfg().token;
      if (t && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(t, () => {});
      setCfg({ enabled: false, token: null, tokenExp: 0 });
      setStatus('off', ''); renderSheet();
    }
  });
  addEventListener('online', () => schedule(2000));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(3000); });
}

bind();
if (cfg().enabled) { setStatus(storedToken() ? 'ok' : 'auth', storedToken() ? '' : 'Toca para reconectar con Google'); schedule(1500); }
window.FolioCloud = { sync, schedule, fetchBook, addTombstone, enabled: () => !!cfg().enabled && canRun(), _cfg: cfg, _setCfg: setCfg };
})();
