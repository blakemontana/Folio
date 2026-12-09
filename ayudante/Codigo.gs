/**
 * Ayudante de descargas de Folio (Google Apps Script).
 * Descarga EPUB de fuentes legales y se los entrega a Folio, que no puede
 * bajarlos directamente porque esas webs no lo permiten desde otra página (CORS).
 * Solo acepta Project Gutenberg, Standard Ebooks e Internet Archive.
 * Se ejecuta con tu cuenta de Google y es gratis. Instrucciones en LEEME.md.
 */
var PERMITIDOS = ['gutenberg.org', 'standardebooks.org', 'archive.org'];

function doGet(e) {
  try {
    var url = String((e && e.parameter && e.parameter.url) || '');
    var m = url.match(/^https:\/\/([^\/?#]+)[\/?#]/);
    if (!m) throw new Error('Dirección no válida');
    var host = m[1].toLowerCase();
    var ok = PERMITIDOS.some(function (h) { return host === h || host.slice(-(h.length + 1)) === '.' + h; });
    if (!ok) throw new Error('Fuente no permitida: ' + host);

    var bytes = bajar(url);
    if (!esZip(bytes) && host.indexOf('standardebooks.org') >= 0) bytes = bajar(url + (url.indexOf('?') >= 0 ? '&' : '?') + 'source=download');
    if (!esZip(bytes)) throw new Error('La fuente no devolvió un EPUB');
    if (bytes.length > 45 * 1024 * 1024) throw new Error('Archivo demasiado grande para el ayudante');

    var nombre = decodeURIComponent(url.split('?')[0].split('/').pop() || 'libro') .replace(/\.epub3?\.images$|\.images$/, '');
    if (!/\.epub$/i.test(nombre)) nombre += '.epub';
    return json({ ok: true, name: nombre, size: bytes.length, data: Utilities.base64Encode(bytes) });
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

function bajar(url) {
  var r = UrlFetchApp.fetch(url, {
    followRedirects: true, muteHttpExceptions: true,
    headers: { 'User-Agent': 'Mozilla/5.0 (Folio, lector personal)' }
  });
  if (r.getResponseCode() !== 200) throw new Error('La fuente respondió ' + r.getResponseCode());
  return r.getContent();
}

function esZip(b) { return b && b.length > 4 && b[0] === 0x50 && b[1] === 0x4B; }

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
