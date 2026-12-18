/* SnapFox Pro - IndexedDB Disk-Backed Chunk Store with Automatic Memory Fallback */
(function (global) {
  'use strict';

  const DB_NAME = 'SnapFoxChunkStore';
  const DB_VERSION = 1;
  const STORE_NAME = 'chunks';

  let dbPromise = null;
  let useMemoryFallback = false;
  const memoryStore = new Map(); // taskId -> Map<index, Blob>

  function switchToMemoryFallback() {
    useMemoryFallback = true;
    dbPromise = null;
  }

  function openDb() {
    if (useMemoryFallback) {
      return Promise.reject(new Error('IDB_FALLBACK_ACTIVE'));
    }
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        if (typeof indexedDB === 'undefined') {
          switchToMemoryFallback();
          return reject(new Error('IDB_UNAVAILABLE'));
        }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: ['taskId', 'index'] });
            store.createIndex('byTask', 'taskId', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          switchToMemoryFallback();
          reject(req.error || new Error('IDB_OPEN_ERROR'));
        };
      } catch (err) {
        switchToMemoryFallback();
        reject(err);
      }
    });
    return dbPromise;
  }

  function putMemoryChunk(taskId, index, blob) {
    if (!memoryStore.has(taskId)) {
      memoryStore.set(taskId, new Map());
    }
    memoryStore.get(taskId).set(index, blob);
  }

  const SnapIdbStore = {
    isUsingMemoryFallback() {
      return useMemoryFallback;
    },

    async putChunk(taskId, index, data) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      if (useMemoryFallback) {
        putMemoryChunk(taskId, index, blob);
        return;
      }
      try {
        const db = await openDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put({ taskId, index, blob });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('IDB_TX_ABORT'));
        });
      } catch (_) {
        // Firefox Private Browsing / "Never remember history" / read-only IDB:
        // Seamlessly fall back to in-memory Blob storage so downloads never fail.
        switchToMemoryFallback();
        putMemoryChunk(taskId, index, blob);
      }
    },

    async assembleBlob(taskId, mimeType) {
      const memChunks = memoryStore.get(taskId);
      if (useMemoryFallback || (memChunks && memChunks.size > 0)) {
        const entries = memChunks ? Array.from(memChunks.entries()).sort((a, b) => a[0] - b[0]) : [];
        const parts = entries.map((e) => e[1]);
        return new Blob(parts, { type: mimeType || 'application/octet-stream' });
      }

      const db = await openDb();
      const blobs = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const range = IDBKeyRange.bound([taskId, -1], [taskId, Number.MAX_SAFE_INTEGER]);
        const req = store.openCursor(range);
        const parts = [];
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            parts.push(cursor.value.blob);
            cursor.continue();
          } else {
            resolve(parts);
          }
        };
        req.onerror = () => reject(req.error);
      });
      return new Blob(blobs, { type: mimeType || 'application/octet-stream' });
    },

    async deleteTask(taskId) {
      memoryStore.delete(taskId);
      if (useMemoryFallback) return;
      try {
        const db = await openDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const range = IDBKeyRange.bound([taskId, -1], [taskId, Number.MAX_SAFE_INTEGER]);
          const req = store.delete(range);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
      } catch (_) {}
    },

    async clearAll() {
      memoryStore.clear();
      if (useMemoryFallback) return;
      try {
        const db = await openDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (_) {}
    }
  };

  global.SnapIdbStore = SnapIdbStore;
})(typeof self !== 'undefined' ? self : window);
