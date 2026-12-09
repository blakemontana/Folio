# Folio en la nube y en tu Android

Son 4 pasos que se hacen una sola vez, unos 25 minutos en total. El orden importa: los pasos 2 a 4 necesitan la dirección web del paso 1.

---

## 1. Publicar Folio en una dirección https (5 min)
Google solo permite iniciar sesión, y Android solo instala la app, si Folio está en una web https. Se publica **solo el código**: tus libros van a tu Drive, no a esta web.

**Opción A: Netlify (la haces tú, sin instalar nada)**
1. Entra a https://app.netlify.com/drop y crea una cuenta gratuita (puedes entrar con tu cuenta de Google).
2. Descomprime el zip de Folio y arrastra la **carpeta completa** a la página.
3. Te dará una dirección como `https://nombre-raro-123.netlify.app`. En *Site configuration → Change site name* puedes cambiarla, por ejemplo a `folio-jm.netlify.app`.
4. Para publicar una versión nueva más adelante: *Deploys* → arrastra la carpeta otra vez.

**Opción B: GitHub Pages (la hago yo)**: conecta GitHub en Claude y pídemelo. Las actualizaciones futuras las publico yo.

> Desde aquí en adelante, «TU-URL» es la dirección que obtuviste, por ejemplo `https://folio-jm.netlify.app`.

---

## 2. Crear el acceso a Google Drive (10 min)
1. Entra a https://console.cloud.google.com/ con tu cuenta de Google. Arriba, crea un proyecto llamado `Folio`.
2. Menú ☰ → **APIs y servicios → Biblioteca** → busca **Google Drive API** → **Habilitar**.
3. Menú ☰ → **APIs y servicios → Pantalla de consentimiento de OAuth** (o *Google Auth Platform*):
   - Tipo de usuario: **Externo**. Nombre de la app: `Folio`. Pon tu correo en los dos campos de contacto.
   - En **Público / Usuarios de prueba**, añade **tu propio correo de Gmail**.
   - Deja la app en modo **Prueba**. No hace falta publicarla ni que Google la verifique.
4. Menú ☰ → **APIs y servicios → Credenciales** → **Crear credenciales → ID de cliente de OAuth**:
   - Tipo: **Aplicación web**.
   - **Orígenes de JavaScript autorizados**: añade `TU-URL` (sin barra al final).
   - Crear. Copia el **ID de cliente** (termina en `.apps.googleusercontent.com`).
5. Abre Folio en TU-URL → icono de **nube** ☁ arriba → pega el ID → **Conectar Google Drive**.
   - Google mostrará el aviso «Google no ha verificado esta app». Es normal, porque la app es tuya: elige **Continuar**.
6. Folio crea la carpeta **Folio** en tu Drive y sube tus libros. Si tienes muchos, tarda un rato la primera vez.

Si me pasas el ID de cliente, lo dejo puesto dentro de Folio y no tendrás que pegarlo en cada equipo. El ID no es secreto.

---

## 3. Ayudante de descargas: los libros de «Descubrir» entran directo a tu biblioteca (5 min)
Las webs de libros gratis no dejan que otra página baje sus archivos. Este pequeño script corre gratis en tu cuenta de Google, baja el EPUB y se lo pasa a Folio. Solo acepta Project Gutenberg, Standard Ebooks e Internet Archive.

1. Entra a https://script.google.com → **Nuevo proyecto**. Llámalo `Folio ayudante`.
2. Borra lo que aparece y pega el contenido del archivo `ayudante/Codigo.gs` que viene en el zip. Guarda (💾).
3. **Implementar → Nueva implementación** → engranaje ⚙ → **Aplicación web**:
   - Ejecutar como: **Yo**.
   - Quién tiene acceso: **Cualquier usuario**. Es necesario para que Folio pueda llamarlo. Solo descarga libros de esas tres webs.
4. **Implementar** → autoriza con tu cuenta. Si aparece «no verificada», entra a *Configuración avanzada → Ir a Folio ayudante*.
5. Copia la **URL de la aplicación web** (termina en `/exec`).
6. En Folio: **Descubrir → «Descarga directa a tu biblioteca»** → pega la URL → **Guardar** → **Probar**.

Desde entonces, «Descargar EPUB» añade el libro al instante, con un botón **Leer ahora**, y se sube a tu Drive. Si una descarga falla (por ejemplo, un escaneo de más de 45 MB), Folio vuelve a la descarga normal del navegador.

---

## 4. Instalar en tu Android
**Opción rápida (sin archivo):** abre TU-URL en Chrome del celular → menú ⋮ → **Instalar app**. Queda con su ícono, como cualquier app.

**Si quieres el archivo .apk:**
1. En el PC, entra a https://www.pwabuilder.com → pega TU-URL → **Package for stores** → **Android** → **Generate** → descarga el zip.
2. Dentro del zip está el archivo `.apk`. Envíalo a tu celular (por Drive, cable o correo) y ábrelo. Android pedirá permitir **instalar apps de fuentes desconocidas** para esa app.
3. Guarda también el archivo `signing.keystore` y la contraseña que vienen en el zip: sirven para generar actualizaciones.
4. Opcional: el zip trae `assetlinks.json`. Si lo pones en `TU-URL/.well-known/assetlinks.json`, la app se abre sin la barra de direcciones. Pásamelo y lo dejo en la carpeta correcta.

También puedo generar el .apk directamente en tu PC con las herramientas de Android que ya tienes instaladas, si lo prefieres.

---

### Cómo funciona la sincronización
- Cada libro, su portada y un archivo `folio-biblioteca.json` con tu progreso, subrayados, notas y marcadores quedan en la carpeta **Folio** de tu Drive.
- En otro equipo, conecta Drive y verás tus libros con ☁. Se descargan al abrirlos.
- Se sincroniza al abrir Folio, al volver a su ventana y unos segundos después de leer o subrayar. El icono de nube se pone verde cuando todo está al día y rojo si hay que reconectar.
- La sesión de Google dura una hora. Después, el icono se pone rojo: tócalo y se reconecta.
- Si lees el mismo libro en dos equipos sin conexión, al sincronizar gana el que leíste más recientemente, notas incluidas.
- Borrar un libro lo borra de todos tus equipos y lo manda a la papelera de Drive, de donde se puede recuperar durante 30 días.
