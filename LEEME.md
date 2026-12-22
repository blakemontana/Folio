# Folio: lector EPUB personal

Es una app web instalable (PWA) que funciona en PC y en celular. Tus libros, el progreso y las notas se guardan **solo en el dispositivo** (IndexedDB del navegador). No se sube nada a ningún servidor.

> **Nube (Google Drive) y app para Android:** sigue `GUIA-NUBE-Y-CELULAR.md`.

## Qué hace
- **Biblioteca** con portadas, filtros (Leyendo / Sin empezar / Terminados), búsqueda y orden. Puedes añadir libros con el botón o arrastrando archivos (PC).
- **Lectura paginada** con dos columnas en pantallas anchas. Para pasar página: toca o haz clic en los bordes, desliza en el celular, usa las flechas o la rueda del mouse. Un toque en el centro muestra u oculta las barras.
- **Progreso**: recuerda la posición exacta y muestra el % del libro, la posición, las páginas o minutos que quedan para terminar el capítulo, y una barra para saltar.
- **Índice**, **búsqueda en el libro** y **marcadores**.
- **Subrayados en 4 colores con notas**: selecciona texto. Para cambiar el color o quitar un subrayado, tócalo. Puedes **exportar las notas** a Markdown.
- **Apariencia**: temas claro, sepia, salvia, oscuro y negro; tamaño de letra, 5 fuentes, interlineado, márgenes, alineación, modo páginas o desplazamiento, y una o dos columnas.
- **Descubrir libros gratis** (solo fuentes legales): busca en Project Gutenberg, Standard Ebooks, Internet Archive y Open Library. También tiene enlaces a la Biblioteca Pública Digital de Chile, Wikisource y Gutenberg web.
- **Carpetas conectadas** (Chrome/Edge en PC): conecta tu carpeta *Descargas* y tu *Biblioteca de Calibre*. Folio importa solo los EPUB nuevos cada vez que la abres o vuelves a su ventana.
- **Convertir MOBI, AZW3 y PDF a EPUB**: añádelos con «Añadir libro», arrastrándolos o con «Abrir con». La conversión ocurre en tu dispositivo, el resultado queda en la biblioteca y puedes guardar el EPUB aparte. Las carpetas conectadas siguen importando solo EPUB, para no llenar la biblioteca con los PDF de Descargas.
- **Definir**: abre la palabra en el diccionario de la RAE (o en Wiktionary si el libro no está en español). Necesita internet.
- Funciona **sin conexión** después de la primera carga, siempre que se sirva por http(s).

Atajos de teclado: ← → pasar página · T índice · / buscar · N notas · B marcador · A apariencia · + − tamaño de letra · Esc volver.

## Cómo usarla

### Opción A: en el PC sin instalar nada (lo más rápido)
Descomprime la carpeta y abre `index.html` con doble clic en Chrome o Edge. Puedes leer, subrayar y todo lo demás. Así no se instala como app ni funciona sin conexión, porque el navegador no permite el modo offline para archivos locales.

### Opción B: instalarla como app en el PC
Necesitas servirla por http. Si tienes Python instalado, ejecuta esto dentro de la carpeta:
```
python -m http.server 8080
```
Abre `http://localhost:8080` en Chrome o Edge y pulsa el icono **Instalar** en la barra de direcciones. Desde entonces se abre como una app aparte.

### Opción C: en el celular
El celular necesita que la app esté publicada en una dirección **https**. Estas opciones son gratuitas:
- **GitHub Pages**: sube la carpeta a un repositorio y activa Pages.
- **Netlify** o **Cloudflare Pages**: arrastra la carpeta a su panel.

Solo se publica el código de la app. Tus libros siguen guardados en cada dispositivo.
- **Android (Chrome)**: abre la URL, luego menú ⋮ → *Instalar app* / *Añadir a pantalla de inicio*.
- **iPhone (Safari)**: abre la URL, luego Compartir → *Añadir a pantalla de inicio*.

## Limitaciones conocidas
- **Descargar de las fuentes gratis toma dos pasos.** Gutenberg, Standard Ebooks e Internet Archive no permiten que otra web lea sus archivos directamente (bloqueo CORS del navegador). Por eso «Descargar EPUB» hace una descarga normal del navegador. Si conectaste la carpeta Descargas, Folio la importa sola; si no, pulsa «Importar archivo».
- Los resultados de Internet Archive son escaneos con OCR, de calidad variable y a veces muy pesados. Para clásicos conviene más Gutenberg o Wikisource.
- La Biblioteca Pública Digital y el préstamo de Open Library se abren en su propia web o app. Sus libros tienen DRM y Folio no puede abrirlos.
- Conectar carpetas solo funciona en Chrome o Edge de escritorio. Si abres `index.html` directamente, es posible que el navegador vuelva a pedir permiso cada vez que abras Folio (aparece un aviso con un botón «Permitir»).
- Sin conectar Google Drive, cada dispositivo tiene su propia biblioteca. Con Drive conectado, se sincronizan los libros, el progreso, las notas y los marcadores (ver la guía).
- iOS puede borrar los datos de una web que no usas durante varias semanas. Si la instalas en la pantalla de inicio, el riesgo baja. Exporta tus notas de vez en cuando.
- No abre libros con DRM (los de Kindle/Amazon o los que tienen Adobe DRM). Los EPUB de Calibre sin DRM funcionan.
- **Un PDF no guarda párrafos, solo letras en posiciones.** Folio los reconstruye: las novelas y ensayos suelen quedar bien, pero las tablas, fórmulas y diseños complejos se desordenan, y los dibujos vectoriales no se conservan. Si el PDF es un escaneo sin texto, cada página queda como imagen (Folio no hace OCR).
- No convierte KFX (el formato nuevo de Kindle) ni PDF con contraseña. La primera conversión necesita internet, y también la primera después de cada actualización de Folio.
- El diccionario necesita conexión. No hay un diccionario integrado sin conexión.

## Archivos
`index.html`, `css/app.css`, `js/app.js` (la lógica), `js/db.js` (el almacenamiento), `js/discover.js` (Descubrir y carpetas), `js/convert.js` (conversión de MOBI y PDF), `js/cloud.js` (Google Drive), `ayudante/Codigo.gs` (ayudante de descargas), `sw.js` (el modo offline), `manifest.webmanifest` y `vendor/` (epub.js 0.3.93 y JSZip 3.10.1, licencias BSD y MIT; foliate-js 1.0.1, MIT; PDF.js 6.5.438, Apache 2.0).
Si cambias archivos, sube `VERSION` en `sw.js` para que los dispositivos instalados reciban la actualización.
