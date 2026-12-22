/* Folio — convierte MOBI/AZW3 y PDF a EPUB dentro del navegador (nada se sube a internet).
   MOBI: vendor/foliate-mobi.js lee el libro (MOBI6 y KF8) y aquí se vuelve a empaquetar como EPUB.
   PDF:  vendor/pdfjs entrega letras sueltas con su posición; aquí se reconstruyen párrafos,
         títulos y capítulos. Las páginas sin texto (escaneadas) se guardan como imagen. */
(() => {
'use strict';
const X = 'http://www.w3.org/1999/xhtml';
const esc = s => clean(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Caracteres que XML no admite: uno solo basta para que el capítulo no abra.
const clean = s => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
const pad = n => String(n).padStart(4, '0');
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const vendor = path => new URL('vendor/' + path, document.baseURI).href;

class Cancelled extends Error { constructor() { super('Conversión cancelada'); this.cancelled = true; } }

/* ---------- ¿Qué tipo de archivo es? ---------- */
async function kindOf(file) {
  const name = file.name || '';
  if (/\.epub$/i.test(name) || file.type === 'application/epub+zip') return 'epub';
  if (/\.(mobi|azw3?|prc)$/i.test(name) || /mobipocket|amazon\.(ebook|mobi8)/.test(file.type)) return 'mobi';
  if (/\.pdf$/i.test(name) || file.type === 'application/pdf') return 'pdf';
  // En Android el archivo puede llegar sin extensión: se mira su contenido.
  const head = new TextDecoder('latin1').decode(await file.slice(0, 68).arrayBuffer());
  if (head.startsWith('%PDF-')) return 'pdf';
  if (head.slice(60, 68) === 'BOOKMOBI') return 'mobi';
  return null;
}

/* =====================================================================
   EPUB: empaquetado común
   ===================================================================== */
const IMG_TYPES = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };
const TYPES = { ...IMG_TYPES, css: 'text/css', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', mp3: 'audio/mpeg', mp4: 'video/mp4', bin: 'application/octet-stream' };

function sniffExt(b, mime = '') {
  const s = String.fromCharCode(...b.subarray(0, 12));
  if (s.startsWith('\xFF\xD8')) return 'jpg';
  if (s.startsWith('\x89PNG')) return 'png';
  if (s.startsWith('GIF8')) return 'gif';
  if (s.startsWith('RIFF') && s.endsWith('WEBP')) return 'webp';
  if (s.startsWith('BM')) return 'bmp';
  if (s.startsWith('OTTO')) return 'otf';
  if (s.startsWith('wOFF')) return 'woff';
  if (s.startsWith('\0\x01\0\0') || s.startsWith('true')) return 'ttf';
  if (s.startsWith('ID3') || s.startsWith('\xFF\xFB')) return 'mp3';
  if (s.slice(4, 8) === 'ftyp') return 'mp4';
  if (mime.includes('css')) return 'css';
  if (mime.includes('svg')) return 'svg';
  return 'bin';
}

// chapters: [{ file, xhtml }] · toc: [{ label, href, children }] · resources: [{ file, data }]
async function buildEpub({ id, title, author, language, cover, chapters, toc, resources }) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const manifest = [], spine = [];
  const add = (file, data, type, itemId, props = '') => {
    zip.file('OEBPS/' + file, data, /^(image\/(?!svg|bmp)|audio|video)/.test(type) ? { compression: 'STORE' } : {});
    manifest.push(`<item id="${itemId}" href="${file}" media-type="${type}"${props && ` properties="${props}"`}/>`);
  };
  if (cover) {
    const data = new Uint8Array(await cover.arrayBuffer());
    const ext = sniffExt(data, cover.type);
    if (IMG_TYPES[ext]) add(`cover.${ext}`, data, IMG_TYPES[ext], 'cover-image', 'cover-image'); else cover = null;
  }
  resources.forEach((r, i) => add(r.file, r.data, TYPES[r.file.split('.').pop()] || TYPES.bin, `r${i}`));
  chapters.forEach((c, i) => {
    add(c.file, c.xhtml, 'application/xhtml+xml', `c${i}`, c.xhtml.includes('<svg') ? 'svg' : '');
    spine.push(`<itemref idref="c${i}"/>`);
  });
  if (!toc.length) toc = [{ label: title, href: chapters[0].file }];
  const li = t => `<li><a href="${esc(t.href)}">${esc(t.label) || '—'}</a>${t.children?.length ? `<ol>${t.children.map(li).join('')}</ol>` : ''}</li>`;
  add('nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="${X}" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Índice</title></head><body><nav epub:type="toc"><h1>Índice</h1><ol>${toc.map(li).join('')}</ol></nav></body></html>`, 'application/xhtml+xml', 'nav', 'nav');
  let n = 0;
  const point = t => `<navPoint id="n${++n}" playOrder="${n}"><navLabel><text>${esc(t.label) || '—'}</text></navLabel><content src="${esc(t.href)}"/>${(t.children || []).map(point).join('')}</navPoint>`;
  add('toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="folio:${id}"/></head><docTitle><text>${esc(title)}</text></docTitle><navMap>${toc.map(point).join('')}</navMap></ncx>`, 'application/x-dtbncx+xml', 'ncx');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">folio:${id}</dc:identifier><dc:title>${esc(title)}</dc:title>${author ? `<dc:creator>${esc(author)}</dc:creator>` : ''}<dc:language>${esc(language || 'es')}</dc:language>
<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta>${cover ? '<meta name="cover" content="cover-image"/>' : ''}
</metadata><manifest>${manifest.join('\n')}</manifest><spine toc="ncx">${spine.join('')}</spine></package>`);
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/* =====================================================================
   MOBI / AZW3
   ===================================================================== */
async function convertMobi(file, id, ctx) {
  const head = new Uint8Array(await file.slice(0, 82).arrayBuffer());
  const magic = String.fromCharCode(...head.subarray(60, 68));
  if (magic !== 'BOOKMOBI') {
    const start = String.fromCharCode(...head.subarray(0, 4));
    throw new Error(/^(CONT|TPZ|\xEADRM)/.test(start)
      ? 'es un formato nuevo de Kindle (KFX/Topaz), que Folio no puede convertir' : 'no es un archivo MOBI válido');
  }
  const rec0 = new DataView(head.buffer).getUint32(78);
  const enc = new DataView(await file.slice(rec0 + 12, rec0 + 14).arrayBuffer()).getUint16(0);
  if (enc) throw new Error('está protegido con DRM; Folio solo convierte libros sin protección');

  ctx.progress(0, 'Leyendo el libro…');
  const { MOBI } = await import(vendor('foliate-mobi.js'));
  const unzlib = async data => new Uint8Array(await new Response(
    new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const src = await new MOBI({ unzlib }).open(file);
  try {
    const md = src.metadata;
    const docs = [];                      // por índice de sección; undefined si está vacía
    for (const [i, s] of src.sections.entries()) {
      ctx.check();
      ctx.progress(i / src.sections.length * 0.7, `Leyendo sección ${i + 1} de ${src.sections.length}…`);
      if (!s.load) continue;
      const res = await fetch(await s.load());
      const type = res.headers.get('Content-Type') || 'text/html';
      docs[i] = new DOMParser().parseFromString(await res.text(), /xhtml/.test(type) ? 'application/xhtml+xml' : 'text/html');
      if (i % 20 === 19) await new Promise(r => setTimeout(r));
    }
    docs.forEach((d, i) => { if (!d.body || (!d.body.textContent.trim() && !d.querySelector('img, svg, image, video, audio'))) delete docs[i]; });
    if (!docs.some(Boolean)) throw new Error('el libro no tiene contenido legible');

    // Enlaces internos (índice, notas al pie): de «filepos:» / «kindle:pos:» a archivo#ancla.
    let auto = 0;
    const cache = new Map();
    const nameOf = i => `s${pad(i)}.xhtml`;
    const resolve = async href => {
      if (cache.has(href)) return cache.get(href);
      let out = null;
      try {
        const r = await src.resolveHref(href);
        let i = r?.index ?? -1;
        if (i >= 0) {
          const doc = docs[i];
          let el = null;
          try { el = doc && r.anchor(doc); } catch { /* ancla inexistente */ }
          while (i < docs.length && !docs[i]) i++;   // la sección estaba vacía: pasa a la siguiente
          if (el && el !== doc.body && el !== doc.documentElement) { if (!el.id) el.id = `folio-${++auto}`; }
          if (docs[i]) out = nameOf(i) + (el?.id ? '#' + encodeURIComponent(el.id) : '');
        }
      } catch (e) { console.warn('enlace', href, e); }
      cache.set(href, out);
      return out;
    };
    for (const doc of docs) {
      if (!doc) continue;
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href');
        if (!/^(filepos|kindle):/.test(href)) continue;
        const to = await resolve(href);
        if (to) a.setAttribute('href', to); else a.removeAttribute('href');
      }
    }
    const mapToc = async items => {
      const out = [];
      for (const t of items || []) {
        const href = await resolve(t.href), children = await mapToc(t.subitems);
        const label = (t.label || '').replace(/\s+/g, ' ').trim();
        if (href && label) out.push({ label, href, children }); else out.push(...children);
      }
      return out;
    };
    let toc = await mapToc(src.toc);
    if (!toc.length) {
      docs.forEach((d, i) => {
        const label = d.querySelector('h1, h2, h3')?.textContent.replace(/\s+/g, ' ').trim();
        if (label) toc.push({ label: label.slice(0, 120), href: nameOf(i) });
      });
    }

    // Imágenes, fuentes y estilos: el lector los entrega como «blob:», aquí pasan a archivos del EPUB.
    const resources = [], byUrl = new Map();
    const absorb = async text => {
      const urls = new Set(text.match(/blob:[^"'()\s<>&]+/g));
      for (const url of urls) {
        if (byUrl.has(url)) continue;
        try {
          const blob = await (await fetch(url)).blob();
          let data = new Uint8Array(await blob.arrayBuffer());
          const ext = sniffExt(data, blob.type);
          const name = `r${pad(resources.length)}.${ext}`;
          byUrl.set(url, name);
          const res = { file: name, data };
          resources.push(res);
          if (ext === 'css' || ext === 'svg') res.data = await absorb(new TextDecoder().decode(data));
        } catch (e) { console.warn('recurso', e); byUrl.set(url, ''); }
      }
      return text.replace(/blob:[^"'()\s<>&]+/g, u => byUrl.get(u) ?? '');
    };
    const chapters = [];
    for (const [i, doc] of docs.entries()) {
      if (!doc) continue;
      ctx.check();
      ctx.progress(0.7 + i / docs.length * 0.25, 'Armando el EPUB…');
      chapters.push({ file: nameOf(i), xhtml: await absorb(toXhtml(doc, md.title)) });
    }
    let cover = null;
    try { cover = await src.getCover(); } catch (e) { console.warn('portada', e); }
    const title = clean(md.title).trim() || titleFromName(file.name);
    const author = clean([].concat(md.author || []).join(', ')).trim();
    const buf = await buildEpub({ id, title, author, language: [].concat(md.language || [])[0], cover, chapters, toc, resources });
    return { buf, title, author, notes: [] };
  } finally { src.destroy?.(); }
}

function toXhtml(doc, title) {
  doc.querySelectorAll('script, guide, reference').forEach(e => e.remove());
  for (const el of doc.querySelectorAll('*')) {
    if (/[^\w.-]/.test(el.localName)) { el.replaceWith(...el.childNodes); continue; }   // <o:p>, <mbp:…>
    // MOBI antiguo: height = espacio antes del párrafo y width = sangría, no tamaños.
    if (/^(p|div|blockquote|h[1-6])$/.test(el.localName)) {
      const h = el.getAttribute('height'), w = el.getAttribute('width');
      const css = v => /^-?[\d.]+(em|pt|px|%)$/.test(v) ? v : /^-?[\d.]+$/.test(v) ? v + 'px' : null;
      let style = '';
      if (h && css(h)) style += `margin-top:${css(h)};`;
      if (w && css(w)) style += `text-indent:${css(w)};`;
      if (style) el.setAttribute('style', style + (el.getAttribute('style') || ''));
      el.removeAttribute('height'); el.removeAttribute('width');
    }
    for (const a of [...el.attributes]) {
      if (/^(on\w+|aid|recindex|filepos|mediarecindex)$/i.test(a.name) || (!a.namespaceURI && /[^\w.-]/.test(a.name)) || /^\d/.test(a.name)) el.removeAttributeNode(a);
    }
  }
  if (doc.head && !doc.querySelector('title')) {
    const t = doc.createElementNS(X, 'title'); t.textContent = title || ''; doc.head.append(t);
  }
  const xml = s => `<?xml version="1.0" encoding="UTF-8"?>\n${s}`;
  let out = xml(clean(new XMLSerializer().serializeToString(doc.documentElement)));
  if (new DOMParser().parseFromString(out, 'application/xhtml+xml').querySelector('parsererror')) {
    // Marcado irrecuperable: se conserva al menos el texto.
    console.warn('sección con marcado inválido');
    out = page(title, [...doc.body.children].map(e => `<p>${esc(e.textContent)}</p>`).join('\n'));
  }
  return out;
}

/* =====================================================================
   PDF
   ===================================================================== */
const PDF_CSS = `body{margin:0}
p{margin:0;text-indent:1.3em}
p.f,p.c,p.t{text-indent:0}
p.s{margin-top:.8em}
p.c{text-align:center;margin:.4em 0}
p.n{text-indent:0;font-size:.82em;margin:.5em 0;opacity:.85}
h2,h3{text-align:center;margin:1.6em 0 1em;line-height:1.25;page-break-after:avoid;break-after:avoid}
h3{font-size:1.1em}
.fig,.pg{text-align:center;text-indent:0;margin:.6em 0}
.fig img{max-width:100%;max-height:88vh}
.scan{margin:0}
.scan img{max-height:93vh}
.pg{font-size:.7em;margin:0;opacity:.6}
sup{font-size:.7em;line-height:0}`;

const page = (title, body, css = '') => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="${X}"><head><title>${esc(title)}</title>${css}</head><body>
${body}
</body></html>`;

let pdfjsPromise;
function loadPdfjs() {
  pdfjsPromise ||= import(vendor('pdfjs/pdf.min.js')).then(lib => {
    lib.GlobalWorkerOptions.workerSrc = vendor('pdfjs/pdf.worker.min.js');
    return lib;
  }).catch(e => { pdfjsPromise = null; throw e; });
  return pdfjsPromise;
}

async function convertPdf(file, id, ctx) {
  ctx.progress(0, 'Abriendo el PDF…');
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: vendor('pdfjs/wasm/'),
    fontExtraProperties: true });    // sin esto PDF.js no entrega el nombre de la fuente (negrita, cursiva)
  try {
    let pdf;
    task.onPassword = () => { task.destroy(); };
    try { pdf = await task.promise; }
    catch (e) {
      if (e.name === 'PasswordException' || task.destroyed) throw new Error('el PDF tiene contraseña; quítasela primero');
      throw new Error('el PDF está dañado o no es válido');
    }
    const pages = [], resources = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      ctx.check();
      ctx.progress((n - 1) / pdf.numPages * 0.93, `Página ${n} de ${pdf.numPages}…`);
      const p = await pdf.getPage(n);
      pages.push(await readPage(lib, p, n, resources, pdf.numPages > 120));
      p.cleanup();
    }
    ctx.progress(0.94, 'Reconstruyendo párrafos y capítulos…');
    const outline = await readOutline(pdf, pages);
    let info = {};
    try { info = (await pdf.getMetadata()).info || {}; } catch { /* sin metadatos */ }
    const title = pdfTitle(info.Title) || titleFromName(file.name);
    const author = /^(user|usuario|admin\w*|unknown|desconocido|owner|pc)$/i.test((info.Author || '').trim()) ? '' : clean(info.Author).trim();
    const cover = await renderJpeg(await pdf.getPage(1), null, 1000).catch(() => null);

    const st = analyse(pages);
    const blocks = toBlocks(pages, st);
    if (!blocks.length) throw new Error('el PDF no tiene contenido');
    const { chapters, toc } = toChapters(blocks, outline, pages, title);
    const imgPages = pages.filter(p => p.scan).length;
    const sample = blocks.filter(b => b.type === 'p').slice(0, 3000).map(b => b.html).join(' ');
    resources.push({ file: 'folio.css', data: PDF_CSS });
    ctx.check();
    const buf = await buildEpub({ id, title, author, language: (info.Language || '').slice(0, 5) || guessLang(sample), cover, chapters, toc, resources });
    const notes = [];
    const allScan = imgPages && imgPages === pages.filter(p => p.scan || p.lines.length).length;
    if (allScan) notes.push('Es un PDF escaneado: cada página quedó como imagen. No se puede cambiar la letra, buscar ni subrayar.');
    else if (imgPages) notes.push(`${imgPages} ${imgPages === 1 ? 'página no tenía' : 'páginas no tenían'} texto y ${imgPages === 1 ? 'quedó' : 'quedaron'} como imagen.`);
    if (!allScan) notes.push('El texto se reconstruyó a partir de la posición de las letras: revisa tablas, fórmulas y notas al pie.');
    if (buf.byteLength > 40e6) notes.push(`Pesa ${Math.round(buf.byteLength / 1e6)} MB: en el celular puede tardar en abrir o no abrir.`);
    return { buf, title, author, notes, scan: !!allScan };
  } finally { task.destroy().catch(() => {}); }
}

/* ---------- Lectura de una página ---------- */
async function readPage(lib, p, n, resources, heavy) {
  const vp = p.getViewport({ scale: 1 });
  const ops = await p.getOperatorList();      // también carga las fuentes, para saber si son negrita o cursiva
  const text = await p.getTextContent();
  const fonts = new Map();
  const fontOf = name => {
    if (!fonts.has(name)) {
      let f = null;
      try { if (p.commonObjs.has(name)) f = p.commonObjs.get(name); } catch { /* sin datos de la fuente */ }
      const label = f?.name || '';
      fonts.set(name, { b: !!f?.bold || !!f?.black || /bold|black|heavy|semibold|demi/i.test(label), i: !!f?.italic || /italic|oblique/i.test(label) });
    }
    return fonts.get(name);
  };
  const items = [];
  let bad = 0, chars = 0;
  for (const it of text.items) {
    if (!it.str) continue;
    const m = lib.Util.transform(vp.transform, it.transform);
    const size = Math.hypot(m[2], m[3]);
    if (Math.abs(m[1]) > Math.abs(m[0]) * 0.3 || !size) continue;    // texto girado (sellos laterales)
    const x = m[4], y = m[5];
    if (x > vp.width || y > vp.height + size || y < 0 || x + it.width < 0) continue;
    const s = it.str.trim();
    chars += s.length;
    bad += (s.match(/[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;
    items.push({ s: it.str, x, y, w: it.width, size, ...fontOf(it.fontName) });
  }
  const out = { n, w: vp.width, h: vp.height, vp, lines: [], figs: [], scan: false };
  const { rects, painted } = imageRects(lib, ops, vp);
  const inside = (r, it) => { const cx = it.x + it.w / 2, cy = it.y - it.size * 0.3; return cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1; };

  // Sin texto útil (o con letras sin traducción a caracteres): la página entera se guarda como imagen.
  if (chars < 12 && !rects.length && !painted) return out;
  if ((chars < 12 && (rects.length || !chars)) || bad > chars * 0.3) {
    const blob = await renderJpeg(p, null, heavy ? 1250 : 1500, 0.6);
    out.scan = true;
    out.figs.push({ file: `p${pad(n)}.jpg`, y0: 0 });
    resources.push({ file: `p${pad(n)}.jpg`, data: new Uint8Array(await blob.arrayBuffer()) });
    return out;
  }
  let keep = items;
  let k = 0;
  for (const r of rects) {
    const w = r.x1 - r.x0, h = r.y1 - r.y0;
    if (w < 40 || h < 40) continue;                                    // viñetas y adornos
    if (h < vp.height * 0.08 && (r.y1 < vp.height * 0.13 || r.y0 > vp.height * 0.87)) continue;   // logo de encabezado
    const under = keep.filter(it => inside(r, it));
    if (under.reduce((a, it) => a + it.s.trim().length, 0) > 300) continue;      // es un fondo, o un escaneo con OCR
    const blob = await renderJpeg(p, r, 1400);
    const name = `p${pad(n)}-${++k}.jpg`;
    resources.push({ file: name, data: new Uint8Array(await blob.arrayBuffer()) });
    out.figs.push({ file: name, y0: r.y0, x0: r.x0, x1: r.x1 });
    keep = keep.filter(it => !under.includes(it));                      // rótulos que ya salen en la imagen
  }
  out.lines = toLines(keep);
  return out;
}

// Rectángulos (en la página) donde el PDF pinta imágenes; los trozos contiguos se unen.
function imageRects(lib, ops, vp) {
  const { OPS, Util } = lib;
  const IMG = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintImageXObjectRepeat',
    'paintImageMaskXObjectRepeat', 'paintInlineImageXObjectGroup', 'paintImageMaskXObjectGroup', 'paintSolidColorImageMask'].map(k => OPS[k]).filter(v => v != null));
  const PAINT = new Set(['constructPath', 'shadingFill', 'showText'].map(k => OPS[k]).filter(v => v != null));
  let m = vp.transform; const stack = []; let rects = [], painted = false;
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() || vp.transform;
    else if (fn === OPS.transform) m = Util.transform(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a?.[0]) m = Util.transform(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() || vp.transform;
    else if (IMG.has(fn)) {
      const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
      const r = { x0: Math.max(0, Math.min(...xs)), x1: Math.min(vp.width, Math.max(...xs)), y0: Math.max(0, Math.min(...ys)), y1: Math.min(vp.height, Math.max(...ys)) };
      if (r.x1 > r.x0 && r.y1 > r.y0) rects.push(r);
    } else if (PAINT.has(fn)) painted = true;
  });
  if (rects.length > 400) rects = rects.filter(r => (r.x1 - r.x0) * (r.y1 - r.y0) > 100).slice(0, 400);
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < rects.length && !merged; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (a.x0 - 3 < b.x1 && b.x0 - 3 < a.x1 && a.y0 - 3 < b.y1 && b.y0 - 3 < a.y1) {
        rects[i] = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1) };
        rects.splice(j, 1); merged = true; break;
      }
    }
  }
  return { rects: rects.sort((a, b) => a.y0 - b.y0), painted };
}

async function renderJpeg(p, rect, maxSide, quality = 0.85) {
  const base = p.getViewport({ scale: 1 });
  const r = rect || { x0: 0, y0: 0, x1: base.width, y1: base.height };
  const scale = Math.min(rect ? 3 : 10, maxSide / Math.max(r.x1 - r.x0, r.y1 - r.y0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((r.x1 - r.x0) * scale)); c.height = Math.max(1, Math.round((r.y1 - r.y0) * scale));
  const viewport = p.getViewport({ scale, offsetX: -r.x0 * scale, offsetY: -r.y0 * scale });
  // intent «print»: así no se detiene cuando la pestaña queda en segundo plano.
  await p.render({ canvas: c, viewport, intent: 'print', background: '#fff' }).promise;
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', quality));
  c.width = c.height = 0;                      // libera la memoria ya (importante en el celular)
  if (!blob) throw new Error('memoria insuficiente para convertir este PDF en este equipo');
  return blob;
}

// Junta los trozos con la misma línea base. Un hueco grande separa columnas o celdas de tabla.
function toLines(items) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (!it.s.trim()) { if (cur && it.w > 0) cur.space = true; continue; }
    const em = Math.max(it.size, cur?.size || 0);
    const same = cur && Math.abs(it.y - cur.y) < em * 0.45 && it.x > cur.x1 - em * 0.6 && it.x - cur.x1 < em * 1.5 &&
      !(cur.text.length <= 2 && cur.size > it.size * 1.8);           // letra capital
    if (!same) {
      cur = { x0: it.x, x1: it.x + it.w, y: it.y, size: it.size, runs: [], text: '', space: false };
      lines.push(cur);
    }
    const gap = it.x - cur.x1;
    const sp = cur.text && !/\s$/.test(cur.text) && !/^\s/.test(it.s) && (cur.space || gap > em * 0.18) ? ' ' : '';
    if (it.size > cur.size * 1.15 && !same) cur.size = it.size;
    else if (it.size > cur.size * 1.15) { cur.runs.forEach(r => { if (r.y > 0) r.sup = false; }); cur.size = it.size; cur.y = it.y; }
    const sup = it.size < cur.size * 0.8 && it.y < cur.y - cur.size * 0.15 && /^[\d*†‡a-z,\s]{1,6}$/.test(it.s.trim());
    cur.runs.push({ t: sp + it.s, b: it.b, i: it.i, sup });
    cur.text += sp + it.s;
    cur.x1 = Math.max(cur.x1, it.x + it.w);
    cur.space = false;
  }
  return lines;
}

/* ---------- Medidas generales del documento ---------- */
function analyse(pages) {
  const all = pages.flatMap(p => p.lines);
  const bySize = new Map();
  for (const l of all) { const k = Math.round(l.size * 2) / 2; bySize.set(k, (bySize.get(k) || 0) + l.text.length); }
  const body = [...bySize].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
  const isBody = l => Math.abs(l.size - body) < body * 0.08;

  // Encabezados y pies: texto en el borde de la página que se repite (los números cuentan como iguales).
  const edge = new Map();
  const norm = t => t.toLowerCase().replace(/\d+|\b[ivxlc]+\b/g, '#').replace(/\s+/g, ' ').trim();
  const marginLines = p => p.lines.filter(l => l.size < body * 1.15 && (l.y < p.h * 0.11 || l.y > p.h * 0.9));
  for (const p of pages) for (const t of new Set(marginLines(p).map(l => norm(l.text)))) edge.set(t, (edge.get(t) || 0) + 1);
  for (const p of pages) {
    const drop = new Set(marginLines(p).filter(l => {
      const t = norm(l.text);
      return edge.get(t) >= 3 || /^\W*(p[áa]g(ina|\.)?|page)?\s*#(\s*(de|of|\/)\s*#)?\W*$/.test(t);
    }));
    p.lines = p.lines.filter(l => !drop.has(l));
  }

  const widths = pages.flatMap(p => p.lines).filter(l => isBody(l) && l.text.length > 15).map(l => l.x1 - l.x0).sort((a, b) => a - b);
  const width = widths[Math.floor(widths.length * 0.9)] || 300;
  // Margen izquierdo de cada columna.
  const colsOf = lines => {
    const h = new Map();
    for (const l of lines) if (isBody(l)) { const k = Math.round(l.x0 / 3) * 3; h.set(k, (h.get(k) || 0) + l.text.length); }
    const s = [...h].sort((a, b) => b[1] - a[1]);
    const cols = [];
    for (const [x, w] of s) if (w >= s[0][1] * 0.35 && cols.every(c => Math.abs(c - x) > width * 0.9)) cols.push(x);
    return cols.sort((a, b) => a - b);
  };
  const doc = [0, 1].map(par => colsOf(pages.filter(p => p.n % 2 === par).flatMap(p => p.lines)));
  let indents = 0, dys = [];
  for (const p of pages) {
    const own = colsOf(p.lines);
    p.cols = p.lines.filter(isBody).length >= 8 && own.length ? own : (doc[p.n % 2].length ? doc[p.n % 2] : own);
    if (!p.cols.length) p.cols = [Math.min(...p.lines.map(l => l.x0), p.w)];
    for (const l of p.lines) l.col = Math.max(0, p.cols.findLastIndex(c => c <= l.x0 + 3));
    // Trozos de la misma altura dentro de una columna: son una fila de tabla.
    const rows = [];
    for (const l of p.lines) {
      const q = rows.at(-1);
      if (q && q.col === l.col && Math.abs(q.y - l.y) < l.size * 0.45 && l.x0 >= q.x1 && !(q.text.length <= 2 && q.size > l.size * 1.8)) {
        q.runs.push({ t: ' \u2003', b: false, i: false }, ...l.runs); q.text += ' \u2003' + l.text; q.x1 = l.x1; q.tab = true;
      } else rows.push(l);
    }
    p.lines = rows;
    // Algunos programas escriben las líneas en desorden: en ese caso se ordenan por columna y altura.
    let ups = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i].y < rows[i - 1].y - body && rows[i].col <= rows[i - 1].col) ups++;
    if (ups > 3 && ups > rows.length * 0.1) rows.sort((a, b) => a.col - b.col || a.y - b.y);
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (a.col === b.col && isBody(a) && isBody(b) && b.y > a.y) dys.push(b.y - a.y);
      if (isBody(b)) { const d = b.x0 - p.cols[b.col]; if (d > body * 0.7 && d < body * 4) indents++; }
    }
  }
  const lead = median(dys) || body * 1.25;
  const boldShare = all.flatMap(l => l.runs).reduce((a, r) => (a[+r.b] += r.t.length, a), [0, 0]);
  return { body, width, lead, isBody, indented: indents > pages.length, ignoreBold: boldShare[1] > boldShare[0] };
}

/* ---------- De líneas a párrafos ---------- */
const LIST = /^\s*([•●▪■◦–—*-]|\d{1,3}[.)]|[a-z]\))\s/;
const CHAPTER = /^\s*(cap[íi]tulo|chapter|parte|part|libro|pr[óo]logo|ep[íi]logo|introducci[óo]n|prefacio|conclusi[óo]n|conclusiones|agradecimientos|bibliograf[íi]a|ap[ée]ndice|anexo|prologue|epilogue|introduction|preface|[ivxlc]+\.?|\d{1,3}\.?)(\s*$|[\s.:—-])/i;

function toBlocks(pages, st) {
  const out = [];
  let para = null, notes = [], note = null;
  const closeNote = () => { if (note) { notes.push({ ...note, type: 'p', cls: 'n' }); note = null; } };
  const close = () => {
    if (para) { out.push(para); para = null; }
    closeNote();
    out.push(...notes); notes = [];
  };
  const start = (l, p, type = 'p', cls = '') => ({ type, cls, page: p.n, y: l.y - l.size, runs: [...l.runs], last: l, lastPage: p.n, count: 1, list: LIST.test(l.text) });
  const append = (b, l, p) => {
    const end = b.runs.at(-1);
    const prev = b.runs.map(r => r.t).join('').slice(-3);
    if (/\u00AD\s*$/.test(prev) || (/\p{L}[-‐]\s*$/u.test(prev) && /^\s*\p{Ll}/u.test(l.text))) end.t = end.t.replace(/[-‐\u00AD]\s*$/, '');
    // La raya de diálogo cortada al borde no lleva espacio: «—respondió», «Quijote—,».
    else if (!/\s$/.test(prev) && !/(^|\s)[—–¿¡«“‘([]$/.test(prev) && !/^\s*[—–]?[,.;:!?…)\]»”]/.test(l.text)) end.t += ' ';
    b.runs.push(...l.runs); b.last = l; b.lastPage = p.n; b.count++;
  };

  for (const p of pages) {
    if (p.scan) { close(); out.push({ type: 'scan', page: p.n, y: 0, file: p.figs[0].file }); continue; }
    const figs = [...p.figs];
    const lastBody = p.cols.map((_, c) => p.lines.findLastIndex(l => l.col === c && st.isBody(l)));
    let cap = null;
    const placeFigs = until => {
      while (figs.length && (until == null || figs[0].y0 < until)) {
        const f = figs.shift();
        // Dentro de un párrafo cortado por la imagen, la imagen va después de él.
        notes.push({ type: 'fig', page: p.n, y: f.y0, file: f.file });
        if (!para) close();
      }
    };
    p.lines.forEach((l, i) => {
      const next = p.lines[i + 1];
      placeFigs(l.y);
      // Letra capital: se pega a la línea siguiente.
      if (!cap && next && l.text.trim().length <= 2 && l.size > next.size * 1.8 && /\p{Lu}/u.test(l.text) && next.x0 >= l.x1 - 2 && next.y <= l.y + next.size) { cap = l; return; }
      if (cap) { l = { ...l, runs: [{ t: cap.text.trim(), b: false, i: false }, ...l.runs], text: cap.text.trim() + l.text.trimStart(), x0: cap.x0, cap: true }; cap = null; l.runs[1] = { ...l.runs[1], t: l.runs[1].t.trimStart() }; }

      const left = p.cols[l.col], em = l.size;
      // Nota al pie: letra menor, bajo la última línea normal de su columna.
      if (l.size < st.body * 0.93 && i > lastBody[l.col] && lastBody[l.col] >= 0 && l.y > p.h * 0.5) {
        const fresh = !note || note.lastPage !== p.n || /^\s*(\d{1,3}|[*†‡])/.test(l.text) || l.y - note.last.y > em * 1.7;
        if (fresh) { closeNote(); note = start(l, p); } else append(note, l, p);
        return;
      }
      const caps = l.text.length > 3 && l.text === l.text.toUpperCase() && /\p{L}{2}/u.test(l.text);
      const bold = !st.ignoreBold && l.runs.every(r => r.b || !r.t.trim());
      const centered = l.x0 - left > em * 2 && Math.abs((l.x0 + l.x1) / 2 - (left + st.width / 2)) < em;
      const word = CHAPTER.test(l.text) && l.text.length < 90 && (bold || caps || centered || l.size > st.body * 1.08) && !/[,;]$/.test(l.text.trim());
      const big = l.size >= st.body * 1.2 && l.text.length < 200 && /[\p{L}\d]/u.test(l.text);
      if ((big || word) && !l.tab && !l.cap) {
        const prev = para?.type === 'h' ? para : null;
        if (prev && prev.lastPage === p.n && Math.abs(prev.last.size - l.size) < 1 && l.y - prev.last.y > 0 && l.y - prev.last.y < em * 1.9) { append(prev, l, p); return; }
        close();
        para = { ...start(l, p, 'h'), level: l.size >= st.body * 1.45 || word ? 2 : 3, word, size: l.size };
        return;
      }
      if (centered && !l.tab) { close(); para = start(l, p, 'p', 'c'); close(); return; }

      const q = para?.type === 'p' ? para.last : null;
      let fresh = !q, spaced = false;
      if (q) {
        const hyph = /\p{L}[-‐\u00AD]\s*$/u.test(q.text);
        const flow = para.lastPage === p.n && q.col === l.col && l.y > q.y;      // justo debajo de la anterior
        const right = Math.max((pages[para.lastPage - 1].cols[q.col] ?? left) + st.width, q.x1);
        const first = l.text.trim().split(/\s/)[0].length * ((l.x1 - l.x0) / Math.max(1, l.text.length));
        const short = q.x1 + em * 0.3 + first < right - em * 0.6;                 // la palabra cabía arriba: punto aparte
        const dx = l.x0 - q.x0;
        if (l.tab) fresh = true;
        else if (flow && l.y - q.y > st.lead * 1.35 && !l.cap && !q.cap) fresh = spaced = true;
        else if (hyph) fresh = false;
        else if (short && !q.cap) fresh = true;
        else if (LIST.test(l.text) && para.list) fresh = true;
        else if (flow) fresh = q.cap ? false : (dx > em * 0.7 && !(para.list && para.count === 1)) || (dx < -em * 0.7 && para.count > 1 && !para.list);
        else fresh = l.x0 - left > em * 0.7 && l.x0 - left < em * 5 || (!st.indented && /[.!?…»”"]\s*$/.test(q.text) && /^[^\p{Ll}]/u.test(l.text));
        if (Math.abs(q.size - l.size) > st.body * 0.12 && !q.cap && !l.cap) fresh = true;
      }
      if (!fresh) { append(para, l, p); return; }
      const afterHead = !out.length || para?.type === 'h' || out.at(-1)?.type === 'h';
      close();
      para = start(l, p, 'p', l.tab ? 't' : spaced ? 's f' : afterHead || !st.indented ? 'f' : '');
    });
    if (!p.lines.length) close();
    placeFigs(null);
  }
  close();
  for (const b of out) if (b.runs) { b.html = runsHtml(b.runs, b.type === 'h' || st.ignoreBold); b.text = b.runs.map(r => r.t).join('').replace(/\s+/g, ' ').trim(); }
  return out.filter(b => !b.runs || b.text);
}

function runsHtml(runs, noBold) {
  let html = '', open = '';
  const tag = r => r.sup ? 'sup' : [r.b && !noBold ? 'b' : '', r.i ? 'i' : ''].join('');
  const on = { sup: '<sup>', b: '<b>', i: '<i>', bi: '<b><i>', '': '' }, off = { sup: '</sup>', b: '</b>', i: '</i>', bi: '</i></b>', '': '' };
  for (const r of runs) {
    const t = r.t.trim() ? tag(r) : open;
    if (t !== open) { html += off[open] + on[t]; open = t; }
    html += esc(r.t);
  }
  return (html + off[open]).replace(/[ \t\n]+/g, ' ').trim();
}

/* ---------- Índice y capítulos ---------- */
async function readOutline(pdf, pages) {
  const walk = async (items, depth) => {
    const out = [];
    for (const it of items || []) {
      let pos = null;
      try {
        const d = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest;
        if (d) {
          const n = (typeof d[0] === 'number' ? d[0] : await pdf.getPageIndex(d[0])) + 1;
          const top = d[1]?.name === 'XYZ' ? d[3] : /^FitB?H$/.test(d[1]?.name) ? d[2] : null;
          pos = { page: n, y: top == null ? 0 : Math.max(0, pages[n - 1].vp.convertToViewportPoint(0, top)[1]) };
        }
      } catch (e) { console.warn('índice del PDF', e); }
      const children = depth < 3 ? await walk(it.items, depth + 1) : [];
      const label = clean(it.title).replace(/\s+/g, ' ').trim();
      if (pos && label) out.push({ label, ...pos, children }); else out.push(...children);
    }
    return out;
  };
  try { return await walk(await pdf.getOutline(), 0); } catch { return []; }
}

function toChapters(blocks, outline, pages, title) {
  const find = t => { const i = blocks.findIndex(b => b.page > t.page || (b.page === t.page && b.y >= t.y - 6)); return i < 0 ? blocks.length - 1 : i; };
  const cuts = new Set([0]);
  let toc = [];
  if (outline.length) {
    const map = t => ({ label: t.label, at: find(t), children: t.children.map(map) });
    toc = outline.map(map);
    let level = toc;
    while (level.length < 3 && level.some(t => t.children.length)) { level.forEach(t => cuts.add(t.at)); level = level.flatMap(t => t.children); }
    level.forEach(t => cuts.add(t.at));
  } else {
    const heads = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.type === 'h');
    let use = heads.filter(({ b }) => b.level === 2);
    if (use.length < 2) use = heads;
    if (use.length > pages.length * 0.8) {          // demasiados: solo los más grandes o los que dicen «Capítulo»
      const max = Math.max(...use.map(({ b }) => b.size));
      use = use.filter(({ b }) => b.word || b.size > max * 0.9);
    }
    if (use.length >= 2 && use.length <= Math.max(6, pages.length)) {
      for (const [k, { b, i }] of use.entries()) {
        const prev = use[k - 1];
        if (prev && prev.i === i - 1) { toc.at(-1).label += ' · ' + b.text.slice(0, 100); continue; }   // «Capítulo 1» + su nombre
        cuts.add(i); toc.push({ label: b.text.slice(0, 120), at: i, children: [] });
      }
    } else {
      for (let n = 1; n <= pages.length; n += 20) {
        const at = find({ page: n, y: 0 });
        cuts.add(at); toc.push({ label: pages.length > 1 ? `Página ${n}` : title, at, children: [] });
      }
    }
  }
  blocks.forEach((b, i) => { if (b.type === 'scan') { cuts.add(i); cuts.add(i + 1); } });

  const anchors = new Set();
  const collect = t => { anchors.add(t.at); t.children.forEach(collect); };
  toc.forEach(collect);
  const chapters = []; const fileAt = [];
  const sorted = [...cuts].filter(i => i < blocks.length).sort((a, b) => a - b);
  sorted.forEach((from, k) => {
    const file = `c${pad(k)}.xhtml`;
    const body = blocks.slice(from, sorted[k + 1]).map((b, j) => {
      const i = from + j; fileAt[i] = file;
      const idAttr = anchors.has(i) ? ` id="b${i}"` : '';
      if (b.type === 'h') return `<h${b.level}${idAttr}>${b.html}</h${b.level}>`;
      if (b.type === 'fig') return `<div class="fig"${idAttr}><img src="${b.file}" alt=""/></div>`;
      // El número da a la página un texto: sin él, el lector no puede calcular el avance.
      if (b.type === 'scan') return `<div class="fig scan"${idAttr}><img src="${b.file}" alt="Página ${b.page}"/></div><p class="pg">${b.page}</p>`;
      return `<p${b.cls ? ` class="${b.cls}"` : ''}${idAttr}>${b.html}</p>`;
    }).join('\n');
    chapters.push({ file, xhtml: page(title, body, '<link rel="stylesheet" type="text/css" href="folio.css"/>') });
  });
  const done = t => ({ label: t.label, href: `${fileAt[t.at]}#b${t.at}`, children: t.children.map(done) });
  return { chapters, toc: toc.map(done) };
}

/* ---------- Título e idioma ---------- */
function pdfTitle(t) {
  t = clean(t).replace(/^microsoft (word|powerpoint) - /i, '').trim();
  return !t || t.length < 3 || /^(untitled|sin t[íi]tulo|documento?\s*\d*|presentaci[óo]n.*|t[íi]tulo|title)$/i.test(t) || /\.(docx?|pdf|indd|qxd|qxp|tex|dvi|rtf|odt|pptx?|html?)$/i.test(t) || !/\p{L}{2}/u.test(t) ? '' : t;
}
function titleFromName(name) {
  return (name || 'Libro').replace(/\.\w{2,5}$/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || 'Libro';
}
function guessLang(text) {
  const words = text.toLowerCase().replace(/<[^>]+>/g, ' ').match(/\p{L}+/gu) || [];
  const sets = { es: 'el los las una que por con del como pero más su', en: 'the and of to that with was for his but is', pt: 'os uma não com do da em mais ao seu', fr: 'le les des une est dans qui pas pour et', it: 'il che di non una per gli della sono è', de: 'der die und das ist nicht ein mit den zu' };
  let best = 'es', top = 0;
  for (const [k, v] of Object.entries(sets)) {
    const s = new Set(v.split(' ')), n = words.reduce((a, w) => a + s.has(w), 0);
    if (n > top) { top = n; best = k; }
  }
  return best;
}

async function toEpub(file, kind, id, ctx) {
  if (location.protocol === 'file:') throw new Error('para convertir, abre Folio desde su dirección web, no como archivo');
  const r = await (kind === 'pdf' ? convertPdf : convertMobi)(file, id, ctx);
  ctx.check();
  return r;
}

window.FolioConvert = { kindOf, toEpub, Cancelled };
})();
