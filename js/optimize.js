/* Folio — reduce el peso de EPUB con imágenes enormes.
   epub.js extrae TODAS las imágenes a memoria al abrir un libro; con EPUB de cientos de MB
   el celular se queda sin memoria y el libro nunca abre. Aquí se re-comprimen las imágenes
   grandes (máx. 1600 px, JPEG/PNG) sin tocar textos, índice ni posiciones: subrayados y
   progreso siguen siendo válidos. */
(() => {
'use strict';
const LIMIT = 30 * 1024 * 1024;        // EPUB de más de 30 MB se optimizan
const MAX_SIDE = 1600;
const MIN_IMG = 250 * 1024;            // solo imágenes de más de 250 KB

const needs = size => size > LIMIT;

async function optimize(buf, onProgress = () => {}) {
  const zip = await JSZip.loadAsync(buf);
  const entries = Object.values(zip.files).filter(f => !f.dir);
  const sizeOf = f => f._data?.uncompressedSize || 0;
  const imgs = entries.filter(f => /\.(jpe?g|png|webp|bmp)$/i.test(f.name) && sizeOf(f) > MIN_IMG);
  // Textos grandes que pueden traer imágenes incrustadas como «data:image/…;base64».
  const texts = entries.filter(f => /\.(x?html?|svg|css)$/i.test(f.name) && sizeOf(f) > 1024 * 1024);
  const total = imgs.length + texts.length;
  const report = entries.map(f => ({ name: f.name, size: sizeOf(f) })).sort((a, b) => b.size - a.size).slice(0, 8);
  let done = 0, changed = 0;
  for (const f of imgs) {
    onProgress(done, imgs.length);
    try {
      const data = await f.async('uint8array');
      const isPng = /\.png$/i.test(f.name);
      const out = await shrink(new Blob([data]), isPng ? 'image/png' : 'image/jpeg');
      if (out && out.size < data.length * 0.9) {
        zip.file(f.name, await out.arrayBuffer(), { binary: true, compression: 'STORE' });
        changed++;
      }
    } catch (e) { console.warn('imagen no optimizada', f.name, e); }
    done++;
  }
  for (const f of texts) {
    onProgress(done, total);
    try {
      const text = await f.async('string');
      // Búsqueda manual (una expresión regular revienta la pila con cadenas de varios MB).
      let out = '', last = 0, n = 0, pos = 0;
      while ((pos = text.indexOf('data:image/', pos)) !== -1) {
        const semi = text.indexOf(';base64,', pos);
        if (semi === -1 || semi - pos > 20) { pos += 11; continue; }
        const kind = text.slice(pos + 11, semi).toLowerCase();
        const start = semi + 8;
        let end = start;
        while (end < text.length && /[A-Za-z0-9+\/=\s]/.test(text[end])) end++;
        if (end - start < 340000 || !/^(png|jpe?g|webp|gif|bmp)$/.test(kind)) { pos = end; continue; }
        out += text.slice(last, pos);
        last = end;
        let replaced = false;
        try {
          const bin = atob(text.slice(start, end).replace(/\s+/g, ''));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const type = kind === 'png' ? 'image/png' : 'image/jpeg';
          const small = await shrink(new Blob([bytes]), type);
          if (small && small.size < bytes.length * 0.9) { out += `data:${type};base64,` + await blobToB64(small); n++; replaced = true; }
        } catch (e) { console.warn('imagen incrustada', e); }
        if (!replaced) out += text.slice(pos, end);
        pos = end;
      }
      if (n) { zip.file(f.name, out + text.slice(last)); changed += n; }
    } catch (e) { console.warn('texto no optimizado', f.name, e); }
    done++;
  }
  onProgress(total, total);
  if (!changed) return { buf, changed: 0, images: total, before: buf.byteLength, after: buf.byteLength, report };
  // El archivo «mimetype» debe ir primero y sin comprimir.
  const out = new JSZip();
  out.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  for (const f of Object.values(zip.files)) {
    if (f.dir || f.name === 'mimetype') continue;
    out.file(f.name, await f.async('uint8array'), { binary: true });
  }
  const newBuf = await out.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { buf: newBuf, changed, images: total, before: buf.byteLength, after: newBuf.byteLength, report };
}

function blobToB64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Texto corto con los archivos más pesados del EPUB, para entender qué lo hace grande.
function describe(report) {
  return (report || []).slice(0, 4).filter(r => r.size > 1e6)
    .map(r => `${r.name.split('/').pop()} (${(r.size / 1e6).toFixed(0)} MB)`).join(', ');
}

async function shrink(blob, type) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  return new Promise(r => c.toBlob(r, type, 0.82));
}

window.FolioOptimize = { needs, optimize, describe, LIMIT };
})();
