import { CidxQuota, type QuotaNamespaceLike } from "../../../workers/data/src/ledger";

/** The usage ledger's Durable Object namespace in memory: one CidxQuota per payer, with its storage open to look at. */
export class LedgerNamespace implements QuotaNamespaceLike {
  stores = new Map<string, Map<string, unknown>>();
  objects = new Map<string, CidxQuota>();
  alarms = new Map<string, number>();
  calls: string[] = [];
  down = false;

  idFromName(name: string) {
    return name;
  }
  object(name: string): CidxQuota {
    let o = this.objects.get(name);
    if (!o) {
      const kv = this.stores.get(name) ?? new Map<string, unknown>();
      this.stores.set(name, kv);
      o = new CidxQuota({
        storage: {
          get: async <T,>(k: string) => structuredClone(kv.get(k)) as T | undefined,
          put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
          deleteAll: async () => kv.clear(),
          setAlarm: async (at: number) => void this.alarms.set(name, at),
        },
      });
      this.objects.set(name, o);
    }
    return o;
  }
  /** As after an eviction: memory is gone, storage stays. */
  evict() {
    this.objects.clear();
  }
  used(name: string): number {
    return (this.stores.get(name)?.get("m") as { used: number } | undefined)?.used ?? 0;
  }
  get(id: unknown) {
    return {
      fetch: async (input: string, init?: RequestInit) => {
        if (this.down) throw new Error("ledger down");
        this.calls.push(`${String(id)} ${new URL(input).pathname}`);
        return this.object(String(id)).fetch(new Request(input, init));
      },
    };
  }
}
