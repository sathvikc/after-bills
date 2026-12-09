import { emptyBook, upgradeBook } from '../domain/records.js';

const STORE = 'book';
const KEY = 'current';
// The book an import or restore replaced, kept on the device so the replacement can be undone.
const PREVIOUS = 'before-import';
// Each backup remote's settings, tokens included, and its sync state. They belong to this device, so they stay out
// of the book and backups.
const REMOTES = 'backup-remotes';
const scope = new URL('../../../', import.meta.url).pathname;

export const storageName = `after-bills:${scope}`;

function openDatabase(onChange) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(storageName, 2);
    let blocked = false;

    // Version 1 named the store `ledger`. Renaming it inside the upgrade moves every key at once, or none if the
    // upgrade fails.
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion === 0) request.result.createObjectStore(STORE);
      else if (oldVersion === 1) request.transaction.objectStore('ledger').name = STORE;
    };

    request.onerror = () => reject(request.error);

    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other After Bills tabs to unlock storage, then retry.'));
    };

    request.onsuccess = () => {
      const database = request.result;

      if (blocked) {
        database.close();

        return;
      }

      database.onclose = onChange;

      database.onversionchange = () => {
        database.close();
        onChange();
      };

      resolve(database);
    };
  });
}

/**
 * Read, apply a synchronous operation and write the snapshot in a single transaction. With `keepPrevious`, a
 * change also stores the book it replaced, in the same transaction.
 */
function transact(database, operation, keepPrevious = false) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, operation ? 'readwrite' : 'readonly');
    const store = transaction.objectStore(STORE);
    const request = store.get(KEY);
    let result;
    let failure;

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('The storage transaction was interrupted.'));

    request.onsuccess = () => {
      // Books saved before categories became tags are upgraded on read and stored on the next write.
      const current = upgradeBook(request.result ?? emptyBook());

      try {
        const next = operation ? operation(current) : current;

        result = next === current ? current : { ...next, revision: current.revision + 1 };

        if (next !== current) store.put(result, KEY);
        if (next !== current && keepPrevious) store.put({ book: current, savedAt: Date.now() }, PREVIOUS);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  });
}

function readKey(database, key) {
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(key);

    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

function writeKey(database, key, value) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite');

    transaction.objectStore(STORE).put(value, key);
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(transaction.error ?? new Error('The storage transaction was interrupted.'));
  });
}

/** The book kept before the last import or restore, upgraded like the current one, or null. */
async function readPrevious(database) {
  const previous = await readKey(database, PREVIOUS);

  if (!previous) return null;

  // Kept before version 2 under the store's old name.
  const { ledger, book = ledger, savedAt } = previous;

  return { book: upgradeBook(book), savedAt };
}

/**
 * Open the book store lazily. `onChange` runs when another tab upgrades or closes the connection. `write` takes
 * `{keepPrevious: true}` to keep the book it replaces, which `readPrevious` returns. The backup remotes' settings
 * are stored beside the book under their own key.
 * @param {() => void} onChange
 */
export function createDatabase(onChange) {
  let opening;

  function reset() {
    opening = undefined;
    onChange();
  }

  function open() {
    opening ??= openDatabase(reset).catch(error => {
      opening = undefined;

      throw error;
    });

    return opening;
  }

  return {
    read: async () => transact(await open()),
    write: async (operation, { keepPrevious = false } = {}) => transact(await open(), operation, keepPrevious),
    readPrevious: async () => readPrevious(await open()),
    readRemotes: async () => readKey(await open(), REMOTES),
    /** Delete everything stored on this device: the book, the one an import replaced and the remotes. */
    erase: async () => {
      const database = await open();

      await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readwrite');

        transaction.objectStore(STORE).clear();
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error ?? new Error('The storage transaction was interrupted.'));
      });
    },
    writeRemotes: async value => writeKey(await open(), REMOTES, value)
  };
}
