/**
 * The visitor's choices in the page's address, so a filtered search can be reloaded, bookmarked and sent to someone.
 *
 *   /search?f=1&disease=MONDO_0005101*PATO_0000461&not.sex=male&age=20_60
 *
 * `f=1` says the address carries every choice: they are used as they stand, and a question beside them only fills the box (without it, the
 * question is read and sets the boxes). A field lists the values kept, or with `not.` the values left out, whichever is shorter.
 * Values are named as the API names them (ontology ids with `_` for `:`), never by the page's codes, which change with every build of the
 * atlas; a name the atlas no longer has is skipped. `-` is "not recorded".
 */
import { valueNames } from "./choices";
import { FIELDS, noChoices, type Choices, type Cube } from "./cube";

const NONE_TOKEN = "-";
const SEP = "*";
const RANGES = ["age", "year", "umi", "genes"] as const;
/** Every parameter this file writes; anything else in the address is left alone. */
const OWN = new Set(["f", "no_age", "low", "samples", "not.studies", "studies", ...RANGES, ...FIELDS.flatMap((f) => [f.key, `not.${f.key}`])]);
/** The comparisons' own parameters (src/lib/contrasts.ts). */
const CONTRAST = /^(?:c\d+\.[ab]\..+|on)$/;
/** Past this the address would be refused somewhere on its way (thousands of studies unchecked one by one): the choices are left out of it. */
export const MAX_LINK = 7000;

const token = (name: string | null): string => (name === null ? NONE_TOKEN : name.replace(/^([A-Za-z]+):(\w+)$/, "$1_$2").replace(/[%*]/g, (c) => (c === "%" ? "%25" : "%2A")));

/** `all` split into kept and dropped, written the shorter way. */
function put(p: URLSearchParams, key: string, all: string[], dropped: (i: number) => boolean) {
  const out = all.filter((_, i) => dropped(i));
  const kept = all.filter((_, i) => !dropped(i));
  if (!out.length) return;
  if (kept.join(SEP).length <= out.join(SEP).length) p.set(key, kept.join(SEP));
  else p.set(`not.${key}`, out.join(SEP));
}

/**
 * The choices as parameters (none when nothing is chosen). `origin`: the samples a comparison or an example brought, which its own part
 * of the address already names; they are written as `samples=all` only once the visitor lets every sample back in.
 */
export function choiceParams(cube: Cube, c: Choices, origin: Set<number> | null = null): URLSearchParams {
  const p = new URLSearchParams();
  for (const f of FIELDS) {
    const out = c.out[f.key];
    if (!out?.size) continue;
    const vals = valueNames(cube, f.key);
    put(p, f.key, vals.map((v) => token(v.name)), (i) => out.has(vals[i].key));
  }
  if (c.studies.size) put(p, "studies", cube.w.studies.map((s) => s.gse), (i) => c.studies.has(i));
  const same = origin && c.keep && origin.size === c.keep.size && [...c.keep].every((i) => origin.has(i));
  if (c.keep && !same) p.set("samples", [...c.keep].sort((a, b) => a - b).map((i) => cube.w.samples.gsm[i]).join(SEP));
  else if (origin && !c.keep) p.set("samples", "all");
  for (const k of RANGES) if (c[k]) p.set(k, c[k]!.map((n) => String(+n.toFixed(4))).join("_"));
  if (c.noAge) p.set("no_age", "0");
  if (c.low) p.set("low", "1");
  return p;
}

/** Whether an address carries choices of its own. */
export const hasLink = (p: URLSearchParams): boolean => p.get("f") === "1";

/** `params` with its choices replaced by `own` (null: none, what the question or the comparison sets). */
export function withChoices(params: URLSearchParams, own: URLSearchParams | null): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of params) if (!OWN.has(k) && !CONTRAST.test(k)) out.append(k, v);
  if (!own || own.toString().length > MAX_LINK) return out;
  out.set("f", "1");
  for (const [k, v] of own) out.set(k, v);
  return out;
}

/** The choices an address carries. `origin` as in choiceParams. */
export function choicesFrom(cube: Cube, p: URLSearchParams, origin: Set<number> | null = null): Choices {
  const c = noChoices();
  const read = (key: string, all: string[]): Set<number> | null => {
    const kept = p.get(key);
    const said = new Set((kept ?? p.get(`not.${key}`) ?? "").split(SEP));
    const hit = new Set(all.flatMap((t, i) => (said.has(t) ? [i] : [])));
    // an empty list keeps nothing on purpose; one whose every name is gone says nothing
    if (kept === null || (!hit.size && kept !== "")) return hit.size ? hit : null;
    return new Set(all.flatMap((_, i) => (hit.has(i) ? [] : [i])));
  };
  for (const f of FIELDS) {
    const vals = valueNames(cube, f.key);
    const out = read(f.key, vals.map((v) => token(v.name)));
    if (out) c.out[f.key] = new Set([...out].map((i) => vals[i].key));
  }
  c.studies = read("studies", cube.w.studies.map((s) => s.gse)) ?? new Set();
  const samples = p.get("samples");
  if (samples === null) c.keep = origin;
  else if (samples !== "all") {
    const want = new Set(samples.split(SEP));
    c.keep = new Set(cube.w.samples.gsm.flatMap((g, i) => (want.has(g) ? [i] : [])));
  }
  for (const k of RANGES) {
    const [a, b, more] = (p.get(k) ?? "").split("_").map((x) => (x === "" ? NaN : Number(x)));
    if (Number.isFinite(a) && Number.isFinite(b) && more === undefined && a <= b) c[k] = [a, b];
  }
  if (p.get("no_age") === "0") c.noAge = true;
  if (p.get("low") === "1") c.low = true;
  return c;
}
