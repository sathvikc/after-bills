import { emptyLedger, upgradeLedger } from '../domain/records.js';

const STORE = 'ledger';
const KEY = 'current';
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

/** Read, apply a synchronous operation and write the snapshot in a single transaction. */
function transact(database, operation) {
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
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  });
}

/**
 * Open the ledger store lazily. `onChange` runs when another tab upgrades or closes the connection.
 * @param {() => void} onChange
 * @returns {{read: () => Promise<import('../domain/records.js').Ledger>, write: (operation: (ledger: import('../domain/records.js').Ledger) => import('../domain/records.js').Ledger) => Promise<import('../domain/records.js').Ledger>}}
 */
export function createDatabase(onChange) {
  let opening;

  function reset() {
    opening = undefined;
    onChange();
  }

  async function run(operation) {
    opening ??= openDatabase(reset).catch(error => {
      opening = undefined;

      throw error;
    });

    return transact(await opening, operation);
  }

  return { read: () => run(), write: operation => run(operation) };
}
