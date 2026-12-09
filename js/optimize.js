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
  const imgs = entries.filter(f => /\.(jpe?g|png|webp|bmp)$/i.test(f.name) && (f._data?.uncompressedSize || 0) > MIN_IMG);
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
  onProgress(imgs.length, imgs.length);
  if (!changed) return { buf, changed: 0, images: imgs.length, before: buf.byteLength, after: buf.byteLength };
  // El archivo «mimetype» debe ir primero y sin comprimir.
  const out = new JSZip();
  out.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  for (const f of Object.values(zip.files)) {
    if (f.dir || f.name === 'mimetype') continue;
    out.file(f.name, await f.async('uint8array'), { binary: true });
  }
  const newBuf = await out.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { buf: newBuf, changed, images: imgs.length, before: buf.byteLength, after: newBuf.byteLength };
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

window.FolioOptimize = { needs, optimize, LIMIT };
})();
