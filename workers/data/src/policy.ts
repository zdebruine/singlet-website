// Release policy for /s1/* (and /v2/*): withheld studies and excluded samples are not served. The catalog never
// lists them; this is the second line, for anyone who requests a key directly. The deployed builds alias the earlier catalog's
// policy/alpha-policy.json to policy/beta-policy.json (wrangler.toml), so the lists in the former do not apply.
import policy from "../policy/alpha-policy.json";
// Withdrawn files, blocked by exact key (so a corrected reprocessing, with new keys, is served) and before the edge cache.
import withdrawn from "../policy/withdrawn.json";

export const POLICY_VERSION: string = policy.version;
const WITHHELD = new Set<string>([...policy.withheld_studies, ...withdrawn.withheld_studies]);
const WITHDRAWN = new Set<string>(withdrawn.blocked_keys);
const EXCLUDED = new Set<string>(policy.excluded_samples);

const STUDY_RE = /^\/?(?:s1|v2)\/(?:m|cells|x)\/(GSE\d+)(?:\.(?:json|cells)|\/[0-9a-f]{32}\.pb1)$/;
const SAMPLE_RE = /^\/?(?:s1|v2)\/[sa]\/(GSM\d+)\//;

/** True when a path or R2 key names a withheld study's manifest, cell table or expression summary, or an excluded sample's object or label sidecar. */
export function isBlocked(path: string): boolean {
  if (WITHDRAWN.has(path.replace(/^\//, "").replace(/^v2\//, "s1/"))) return true;
  const s = STUDY_RE.exec(path);
  if (s) return WITHHELD.has(s[1]);
  const m = SAMPLE_RE.exec(path);
  return m ? EXCLUDED.has(m[1]) : false;
}
