// File handles and revocable pairing codes never go into browser sync storage.
export async function links(action = 'list', value) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('set-memory', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pairs', { keyPath: 'root' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('pairs', action === 'list' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('pairs');
      const all = action === 'list' ? store.getAll() : null;
      if (action === 'add') store.add(value);
      if (action === 'remove') store.delete(value);
      if (action === 'status') {
        const get = store.get(value.root);
        get.onsuccess = () => {
          if (get.result) store.put({ ...get.result, status: value.status });
        };
      }
      tx.oncomplete = () => {
        db.close();
        resolve(all?.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
