import { getStore } from "@netlify/blobs";
import type { KVStore } from "./types.ts";

export function blobStore(): KVStore {
  const store = getStore({ name: "api-health", consistency: "strong" });
  return {
    async get<T>(key: string) {
      return ((await store.get(key, { type: "json" })) as T | null) ?? null;
    },
    async set(key: string, value: unknown) {
      await store.setJSON(key, value);
    },
  };
}
