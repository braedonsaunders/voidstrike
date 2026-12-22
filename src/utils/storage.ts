/** Keeps large things, such as maps, in the browser's database. */

const DATABASE = 'voidstrike_storage';
const STORE = 'keyvalue';

export interface StorageResult<T> {
  success: boolean;
  data?: T;
  /** Why it failed. */
  message?: string;
}

interface Entry {
  key: string;
  /** JSON, compressed with deflate. */
  value: Uint8Array;
  timestamp: number;
}

let opening: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

async function run<T>(
  mode: IDBTransactionMode,
  ask: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = ask(database.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Sends data through a compression or decompression stream. */
async function pass(
  data: BlobPart,
  through: CompressionStream | DecompressionStream
): Promise<Response> {
  return new Response(new Blob([data]).stream().pipeThrough(through));
}

export async function compress(text: string): Promise<Uint8Array> {
  const response = await pass(text, new CompressionStream('deflate'));
  return new Uint8Array(await response.arrayBuffer());
}

export async function decompress(data: Uint8Array): Promise<string> {
  const response = await pass(data as BlobPart, new DecompressionStream('deflate'));
  return response.text();
}

function describe(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return 'This browser is out of storage. Delete a saved map and try again.';
  }
  return error instanceof Error ? error.message : 'The browser could not be reached';
}

export async function setLargeData<T>(key: string, value: T): Promise<StorageResult<void>> {
  try {
    const entry: Entry = {
      key,
      value: await compress(JSON.stringify(value)),
      timestamp: Date.now(),
    };
    await run('readwrite', (store) => store.put(entry));
    return { success: true };
  } catch (error) {
    return { success: false, message: describe(error) };
  }
}

/** Succeeds without data if there is nothing under this key. */
export async function getLargeData<T>(key: string): Promise<StorageResult<T>> {
  try {
    const entry = await run<Entry | undefined>('readonly', (store) => store.get(key));
    if (!entry) return { success: true };
    return { success: true, data: JSON.parse(await decompress(entry.value)) as T };
  } catch (error) {
    return { success: false, message: describe(error) };
  }
}

export async function removeLargeData(key: string): Promise<void> {
  // What cannot be reached needs no removing
  await run('readwrite', (store) => store.delete(key)).catch(() => undefined);
}
