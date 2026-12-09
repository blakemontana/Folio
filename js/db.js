/* Almacenamiento local en IndexedDB.
   books:     metadatos de cada libro (título, autor, portada, posición, notas…)
   files:     el EPUB original (ArrayBuffer), por id
   locations: posiciones pre-calculadas para el % de progreso, por id
   handles:   carpetas conectadas (Descargas, Calibre) para importar automáticamente */
const DB = (() => {
  let dbPromise;
  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('folio', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('locations')) db.createObjectStore('locations');
        if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles', { keyPath: 'kind' });
      };
      req.onblocked = () => {
        // Otra pestaña o ventana con una versión anterior de Folio tiene la base de datos abierta.
        window.dispatchEvent(new CustomEvent('folio-db-blocked'));
      };
      req.onsuccess = () => {
        const db = req.result;
        // Si en el futuro se abre una versión más nueva en otra pestaña, cede la base de datos.
        db.onversionchange = () => { db.close(); dbPromise = null; window.dispatchEvent(new CustomEvent('folio-db-outdated')); };
        window.dispatchEvent(new CustomEvent('folio-db-ready'));
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }
  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  return {
    allBooks: () => run('books', 'readonly', s => s.getAll()),
    all: store => run(store, 'readonly', s => s.getAll()),
    get: (store, key) => run(store, 'readonly', s => s.get(key)),
    put: (store, value, key) => run(store, 'readwrite', s => (key === undefined ? s.put(value) : s.put(value, key))),
    del: (store, key) => run(store, 'readwrite', s => s.delete(key)),
  };
})();
