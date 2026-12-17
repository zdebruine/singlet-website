/**
 * What each analysis figure says, written from its numbers: a title never claims more than the figure shows. Also the request each
 * figure hands to an assistant with the singlet connector. Pure.
 */
import type { StudyAsk } from "@/lib/study-prompts";
import { CURATED_CONTRAST_RE, type ContrastRowView } from "@/lib/study-contrasts";
import { FDR, list, median, MIN_CELLS, MIN_UNITS, strongest, type Effects } from "./model";

/** Cell Ontology names end in a word that takes an s, or stay as they are. */
export const plural = (label: string): string => (/^[^,]*?\b(cell|cyte|blast) of /i.test(label) ? label.replace(/(cell|cyte|blast) of /i, "$1s of ") : /(cell|cyte|blast|clast|neuron|phage|phil|platelet|precursor|progenitor|thrombocyte)$/i.test(label) ? `${label}s` : label);
export const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function effectsTitle(e: Effects, name: (row: number) => string, test: string, type: string): { title: string; genes: string[] } {
  const s = strongest(e, 3);
  if (e.status === "effects") {
    const genes = [...s.up.slice(0, 2), ...s.down.slice(0, 1)].map(name);
    return { genes, title: genes.length ? `${list(genes)} change the most in ${plural(type)}, without a test` : "No gene has enough counts to compare" };
  }
  const pass = (xs: number[]) => xs.filter((i) => e.q[i] < FDR).map(name);
  const [up, down] = [pass(s.up), pass(s.down)];
  const genes = [...up, ...down];
  if (!genes.length) return { genes, title: `No gene passes a 5% false discovery rate in ${plural(type)}` };
  if (e.hits === 1) return { genes, title: `${genes[0]} is ${up.length ? "higher" : "lower"} in ${test}; no other gene passes` };
  const verb = (xs: string[]) => (xs.length === 1 ? "leads" : "lead");
  if (up.length && down.length) return { genes, title: `${list(up)} ${verb(up)} the increases; ${list(down)} ${verb(down)} the decreases` };
  return { genes, title: `${list(genes)} ${verb(genes)} the ${up.length ? "increases" : "decreases"}; none that pass go the other way` };
}

/** One gene between the two sides of a comparison, in one cell type. Values are per unit; null: too few cells. */
export function geneTitle(gene: string, test: (number | null)[], reference: (number | null)[], names: { test: string; reference: string; unit: string; type: string }): string {
  const on = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  const [t, r] = [on(test), on(reference)];
  const where = plural(names.type);
  if (!t.length || !r.length) return `${gene} in ${where}: too few cells to compare`;
  if (Math.max(...t, ...r) === 0) return `${gene} is not detected in ${where}`;
  const m = median(r);
  const [above, below] = [t.filter((x) => x > m).length, t.filter((x) => x < m).length];
  const up = above >= below;
  if (t.length >= 2 && r.length >= 2) {
    if (Math.min(...t) > Math.max(...r)) return `${gene} is higher in every ${names.test} ${names.unit} than in any ${names.reference} ${names.unit}, in ${where}`;
    if (Math.max(...t) < Math.min(...r)) return `${gene} is lower in every ${names.test} ${names.unit} than in any ${names.reference} ${names.unit}, in ${where}`;
  }
  const n = up ? above : below;
  if (n > t.length * 0.6) return `${gene} is ${up ? "above" : "below"} the ${names.reference} median in ${n} of ${t.length} ${names.test} ${names.unit}s, in ${where}`;
  return `${gene} overlaps between ${names.test} and ${names.reference} in ${where}`;
}

export interface Shift {
  gene: string;
  type: string;
  level: string;
  diff: number;
}
/** The dot matrix: the largest shift between a group and the first one, or where a gene is highest. */
export function matrixTitle(shift: Shift | null, highest: { gene: string; type: string } | null, against: string): string {
  if (shift && Math.abs(shift.diff) >= 1) return `${shift.gene} in ${plural(shift.type)} shifts the most: ${shift.diff > 0 ? "higher" : "lower"} in ${shift.level} than in ${against}`;
  if (shift) return "None of these genes shifts by as much as twofold between the groups";
  return highest ? `${highest.gene} is highest in ${plural(highest.type)}` : "These genes are not detected";
}

export function separates(genes: string[], test: string, reference: string, unit: string): string {
  if (!genes.length) return `None of these genes separates every ${test} ${unit} from every ${reference} ${unit}`;
  const some = genes.slice(0, 3);
  const more = genes.length - some.length;
  return `${more > 0 ? `${some.join(", ")} and ${more} more` : list(some)} ${genes.length === 1 ? "separates" : "separate"} every ${test} ${unit} from every ${reference} ${unit}`;
}

export function shareTitle(rows: { label: string; q: number; diff: number }[], test: string): string {
  const all = rows.filter((r) => r.q < FDR).sort((a, b) => a.q - b.q);
  // a group of cells without a finer call is a residue, so it is named only when nothing else passes
  const named = all.filter((r) => !/, no finer call$/.test(r.label));
  const pass = named.length ? named : all;
  const say = (xs: typeof rows) => list(xs.slice(0, 3).map((x) => plural(x.label)));
  const [up, down] = [pass.filter((r) => r.diff > 0), pass.filter((r) => r.diff < 0)];
  if (!pass.length) return "No cell type changes its share of cells enough to pass";
  if (up.length && down.length) return cap(`${say(up)} rise; ${say(down)} fall in ${test}`);
  return cap(`${say(pass)} ${up.length ? "rise" : "fall"} in ${test}`);
}

/** Measures whose values do not overlap between the two groups. */
export function qualityTitle(apart: string[], test: string, reference: string): string {
  if (!apart.length) return `Every quality measure overlaps between ${test} and ${reference}`;
  return cap(`${list(apart.slice(0, 3))} ${apart.length === 1 ? "does" : "do"} not overlap between ${test} and ${reference}`);
}

export const RULE = `Sum the counts per sample within each cell type and test with one value per sample, or per donor where the record names donors. A test needs ${MIN_UNITS} on each side with ${MIN_CELLS} or more cells. Never treat cells as replicates.`;

/** "ulcerative colitis against healthy", with the samples when the comparison has no id the connector knows. */
export function sayContrast(c: ContrastRowView): string {
  const sides = `${c.test.name} against ${c.reference.name}`;
  return CURATED_CONTRAST_RE.test(c.id) ? `comparison ${c.id} (${sides})` : `${sides} (samples ${c.test.gsms.slice(0, 12).join(", ")} against ${c.reference.gsms.slice(0, 12).join(", ")})`;
}
export function figureAsk(gse: string, title: string | null, question: string, body: string, link: string): StudyAsk {
  return { key: "figure", title: question, how: "About this figure", prompt: `Use the singlet connector. Open study ${gse}${title ? ` ("${title}")` : ""}.\n\n${body}\n\nThe figure: ${link}` };
}
