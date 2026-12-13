import type { Color, Language } from "../contracts";

/** A completed or in-progress game the user chose to keep locally. */
export interface StoredGame {
  id?: number;
  savedAt: string;
  pgn: string;
  language: Language;
  color: Color;
  moves: number;
}

/** Small storage seam so the archive is testable without a browser. */
export interface GameStoreBackend {
  put(game: StoredGame): Promise<number>;
  getAll(): Promise<StoredGame[]>;
  get(id: number): Promise<StoredGame | undefined>;
  delete(id: number): Promise<void>;
  clear(): Promise<void>;
}

export class GameStore {
  constructor(private readonly backend: GameStoreBackend) {}

  save(game: StoredGame): Promise<number> {
    return this.backend.put(game);
  }

  list(): Promise<StoredGame[]> {
    return this.backend.getAll();
  }

  load(id: number): Promise<StoredGame | undefined> {
    return this.backend.get(id);
  }

  remove(id: number): Promise<void> {
    return this.backend.delete(id);
  }

  clear(): Promise<void> {
    return this.backend.clear();
  }
}

const databaseName = "voxchess-games";
const storeName = "games";
let database: Promise<IDBDatabase> | undefined;

function request<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open(databaseName, 1);
    opening.onupgradeneeded = () => {
      if (!opening.result.objectStoreNames.contains(storeName)) {
        opening.result.createObjectStore(storeName, {
          keyPath: "id",
          autoIncrement: true,
        });
      }
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () =>
      reject(opening.error ?? new Error("IndexedDB could not open"));
    opening.onblocked = () =>
      reject(new Error("IndexedDB is blocked by another tab"));
  });
  return database;
}

/**
 * Open the optional local game archive. Returns null when IndexedDB is absent
 * or blocked, so the rest of the application can continue without storage.
 */
export async function createGameStore(): Promise<GameStore | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openDatabase();
    const backend: GameStoreBackend = {
      put: async (game) => {
        const transaction = db.transaction(storeName, "readwrite");
        const writing = request<IDBValidKey>(
          transaction.objectStore(storeName).put(game),
        ).then((key) => Number(key));
        const [key] = await Promise.all([writing, committed(transaction)]);
        return key;
      },
      getAll: () => {
        const transaction = db.transaction(storeName, "readonly");
        return request(transaction.objectStore(storeName).getAll());
      },
      get: (id) => {
        const transaction = db.transaction(storeName, "readonly");
        return request(transaction.objectStore(storeName).get(id));
      },
      delete: async (id) => {
        const transaction = db.transaction(storeName, "readwrite");
        const deleting = request(transaction.objectStore(storeName).delete(id));
        await Promise.all([deleting, committed(transaction)]);
      },
      clear: async () => {
        const transaction = db.transaction(storeName, "readwrite");
        const clearing = request(transaction.objectStore(storeName).clear());
        await Promise.all([clearing, committed(transaction)]);
      },
    };
    return new GameStore(backend);
  } catch {
    database = undefined;
    return null;
  }
}
