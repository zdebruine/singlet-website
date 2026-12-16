/**
 * Release channel. singlet.bio is the one production channel (CHANNEL=production, wrangler.toml). The former beta.singlet.bio project
 * (wrangler.beta.toml, CHANNEL=beta) binds the same database and bucket and only receives the campaign's uploads until the shippers
 * post to singlet.bio; its pages redirect (workers/beta-proxy).
 *
 * `alpha_exclusions` / `alpha_withheld` are D1 tables, so each channel has its own lists by virtue of having its own database.
 *
 * Rolling ingest (api/ingest/s1-object, s1-publish) writes objects to the bucket bound as SINGLET_DATA. It answers only when CHANNEL names
 * the rolling channel.
 */
import { SAMPLE_KEY_RE } from "./s1-catalog";
import { isPrivateKey } from "./restricted";
import { SPATIAL_KEY_RE } from "./s1-spatial";

export interface ChannelEnv {
  CHANNEL?: string;
}

let SITE_ORIGIN = "https://singlet.bio";
/** The public origin of this deployment, for links the API hands out (export, slice). Set once per request from CHANNEL; each Pages project is one channel. */
export const siteOrigin = () => SITE_ORIGIN;
export function configureSiteOrigin(env: ChannelEnv) {
  SITE_ORIGIN = (env.CHANNEL ?? "").trim().toLowerCase() === "beta" ? "https://beta.singlet.bio" : "https://singlet.bio";
}

/**
 * Whether this deployment serves the rolling catalog (campaign ingest, curated designs). One production channel: CHANNEL=production on
 * singlet.bio. CHANNEL=beta is still accepted while beta.singlet.bio forwards the campaign's uploads (D-180 transition); any other value,
 * or none, keeps ingest closed so a misconfigured project never writes.
 */
export const isRollingChannel = (env: ChannelEnv) => ["production", "beta"].includes((env.CHANNEL ?? "").trim().toLowerCase());

export type ObjectClass =
  | { ok: true; kind: "sample" | "label" | "spatial" | "pack" | "cells" | "design" | "cidx" | "refindex"; digest: string | null }
  | { ok: false; error: string };

const LABEL_KEY_RE = /^s1\/a\/GSM\d+\/([0-9a-f]{32})\.parquet$/;
const PACK_KEY_RE = /^s1\/ref\/([0-9a-f]{32})\.pack$/;
const CELLS_KEY_RE = /^s1\/cells\/GSE\d+\.cells$/;
const DESIGN_KEY_RE = /^s1\/d\/(GSE\d+|[SED]RP\d+)\.design\.json$/; // curated study design sidecar (docs/CONTRASTS_CATALOG_SCHEMA.md)
// the cell index (docs/format-s1-cell-index.md section 2): objects are content-addressed, the version directory is immutable, current.json is the one mutable key
const CIDX_OBJ_KEY_RE = /^s1\/cidx\/obj\/([0-9a-f]{32})\.(scx|json|parquet)$/;
const CIDX_DIR_KEY_RE = /^s1\/cidx\/(v\/\d{8}T\d{4}Z-[0-9a-f]{8}|current)\.json$/;

/**
 * Which objects the rolling ingest may write. Content-addressed keys carry the first 16 bytes of the object's SHA-256 (docs/format-s1.md
 * section 2), so the digest of the bytes must match the key. Manifests are written by s1-publish only, after their objects. Anything under
 * `private/` (the restricted sidecar: genotypes, reads) is refused: it never goes into the public bucket.
 */
export function classifyObjectKey(key: string): ObjectClass {
  if (isPrivateKey(key)) return { ok: false, error: "private/* is the restricted sidecar and is never written to the public bucket" };
  const s = SAMPLE_KEY_RE.exec(key);
  if (s && key.startsWith("s1/")) return { ok: true, kind: "sample", digest: s[2] };
  const l = LABEL_KEY_RE.exec(key);
  if (l) return { ok: true, kind: "label", digest: l[1] };
  const sp = SPATIAL_KEY_RE.exec(key); // Visium author files, s1/sp/<GSM>/<32hex>.<ext> (_shared/s1-spatial)
  if (sp) return { ok: true, kind: "spatial", digest: sp[1] };
  const p = PACK_KEY_RE.exec(key);
  if (p) return { ok: true, kind: "pack", digest: p[1] };
  if (CELLS_KEY_RE.test(key)) return { ok: true, kind: "cells", digest: null };
  if (DESIGN_KEY_RE.test(key)) return { ok: true, kind: "design", digest: null };
  if (key === "s1/ref/index.json") return { ok: true, kind: "refindex", digest: null }; // the list of packs (mutable, max-age=300)
  const ci = CIDX_OBJ_KEY_RE.exec(key);
  if (ci) return { ok: true, kind: "cidx", digest: ci[1] };
  if (CIDX_DIR_KEY_RE.test(key)) return { ok: true, kind: "cidx", digest: null };
  return { ok: false, error: "key is not an s1 sample, label, pack, cells or cell-index object (manifests go through s1-publish)" };
}
