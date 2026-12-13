import { describe, expect, it } from "vitest";
import type { GameStoreBackend, StoredGame } from "./index";
import { GameStore } from "./index";

function memoryBackend(): GameStoreBackend & {
  rows: Map<number, StoredGame>;
} {
  const rows = new Map<number, StoredGame>();
  let nextId = 1;
  return {
    rows,
    async put(game) {
      const id = game.id ?? nextId++;
      rows.set(id, { ...game, id });
      return id;
    },
    async getAll() {
      return [...rows.values()].sort((a, b) =>
        a.savedAt.localeCompare(b.savedAt),
      );
    },
    async get(id) {
      return rows.get(id);
    },
    async delete(id) {
      rows.delete(id);
    },
    async clear() {
      rows.clear();
    },
  };
}

describe("local game archive", () => {
  it("saves, lists, loads, and removes PGN records", async () => {
    const backend = memoryBackend();
    const store = new GameStore(backend);
    const id = await store.save({
      savedAt: "2026-12-13T12:00:00.000Z",
      pgn: "1. e4 e5",
      language: "en",
      color: "w",
      moves: 2,
    });
    expect(id).toBe(1);
    expect(await store.list()).toEqual([
      expect.objectContaining({ id: 1, pgn: "1. e4 e5", moves: 2 }),
    ]);
    expect(await store.load(id)).toMatchObject({ language: "en" });
    await store.remove(id);
    expect(await store.load(id)).toBeUndefined();
    await store.save({
      savedAt: "2026-12-13T13:00:00.000Z",
      pgn: "1. d4",
      language: "it",
      color: "b",
      moves: 1,
    });
    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it("returns no archive when IndexedDB is unavailable", async () => {
    const { createGameStore } = await import("./index");
    expect(await createGameStore()).toBeNull();
  });
});
