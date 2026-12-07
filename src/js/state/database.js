import { emptyLedger, upgradeLedger } from '../domain/records.js';

const STORE = 'ledger';
const KEY = 'current';
// The ledger an import or restore replaced, kept on the device so the replacement can be undone.
const PREVIOUS = 'before-import';
// Each backup remote's settings, tokens included, and its sync state. They belong to this device, so they stay out
// of the ledger and backups.
const REMOTES = 'backup-remotes';
const scope = new URL('../../../', import.meta.url).pathname;

export const storageName = `after-bills:${scope}`;

function openDatabase(onChange) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(storageName, 1);
    let blocked = false;

    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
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
 * change also stores the ledger it replaced, in the same transaction.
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
      // Ledgers saved before categories became tags are upgraded on read and stored on the next write.
      const current = upgradeLedger(request.result ?? emptyLedger());

      try {
        const next = operation ? operation(current) : current;

        result = next === current ? current : { ...next, revision: current.revision + 1 };

        if (next !== current) store.put(result, KEY);
        if (next !== current && keepPrevious) store.put({ ledger: current, savedAt: Date.now() }, PREVIOUS);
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

/** The ledger kept before the last import or restore, upgraded like the current one, or null. */
async function readPrevious(database) {
  const previous = await readKey(database, PREVIOUS);

  return previous ? { ...previous, ledger: upgradeLedger(previous.ledger) } : null;
}

/**
 * Open the ledger store lazily. `onChange` runs when another tab upgrades or closes the connection. `write` takes
 * `{keepPrevious: true}` to keep the ledger it replaces, which `readPrevious` returns. The backup remotes' settings
 * are stored beside the ledger under their own key.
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
    /** Delete everything stored on this device: the ledger, the one an import replaced and the remotes. */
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
