/**
 * Document figures drawn by the plot system's renderer: each pinned plot spec becomes a one-page vector PDF (`@/plot/render/pdf`),
 * which the LaTeX bundle ships as is and the typeset document embeds as a form XObject. Same frames as the page, light theme.
 */
import { buildFrame, DEFAULT_SIZE, LIGHT } from "@/plot";
import { toRenderer } from "./plot-adapter";
import type { DocModel } from "./doc";

/** Figure PDFs keyed `${pinIndex}-${specIndex}`. A spec the renderer cannot take is left out (the document falls back). */
export async function documentFigures(doc: DocModel): Promise<Map<string, Uint8Array>> {
  const { exportPDF } = await import("@/plot/render/pdf");
  const out = new Map<string, Uint8Array>();
  for (const [i, pin] of doc.pins.entries()) {
    for (const [k, spec] of pin.result.plot_specs.entries()) {
      const bound = toRenderer(spec, pin.result.artifacts);
      if (!bound) continue;
      const [width, height] = DEFAULT_SIZE[bound.spec.template] ?? [560, 420];
      const frame = buildFrame({ spec: bound.spec, table: bound.table, theme: LIGHT, width, height, view: bound.spec.view, forExport: true });
      out.set(`${i}-${k}`, await exportPDF(frame));
    }
  }
  return out;
}

/** One page of a PDF, ready to embed: its size, its content stream as a form XObject and the objects that form refers to. */
export interface EmbeddedPage {
  w: number;
  h: number;
  /** object bodies by their number in the source file; the form itself is under `form` */
  objs: Map<number, Uint8Array>;
  form: number;
}

const latin = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};

/** The dictionary at `at` (which points at "<<"), with nested dictionaries. */
function dictAt(s: string, at: number): string {
  let depth = 0;
  for (let i = at; i < s.length - 1; i++) {
    if (s[i] === "<" && s[i + 1] === "<") (depth++, i++);
    else if (s[i] === ">" && s[i + 1] === ">") {
      depth--;
      i++;
      if (!depth) return s.slice(at, i + 1);
    }
  }
  throw new Error("unterminated dictionary");
}

/**
 * Read the first page of a PDF written with a classic xref table and no object streams (what the renderer's exporter writes).
 * Only dictionaries are parsed; stream bytes are copied untouched.
 */
export function readFirstPage(pdf: Uint8Array): EmbeddedPage {
  const s = latin(pdf);
  const xrefAt = Number(s.slice(s.lastIndexOf("startxref") + 9).trim().split(/\s+/)[0]);
  const head = /^xref\s+0\s+(\d+)\s+/.exec(s.slice(xrefAt));
  if (!head) throw new Error("no xref table");
  const n = Number(head[1]);
  const offsets: number[] = [];
  for (let i = 0, p = xrefAt + head[0].length; i < n; i++, p += 20) offsets.push(Number(s.slice(p, p + 10)));
  const ends = [...offsets.slice(1).filter((o) => o > 0), xrefAt].sort((a, b) => a - b);
  const body = new Map<number, string>();
  for (let i = 1; i < n; i++) {
    const start = offsets[i];
    const end = ends.find((e) => e > start)!;
    const chunk = s.slice(start, end);
    const open = chunk.indexOf("obj") + 3;
    body.set(i, chunk.slice(open, chunk.lastIndexOf("endobj")).trim());
  }
  const pageNo = [...body].find(([, b]) => /\/Type\s*\/Page\b/.test(b))?.[0];
  if (!pageNo) throw new Error("no page");
  const page = body.get(pageNo)!;
  const box = /\/MediaBox\s*\[\s*([\d.\s-]+)\]/.exec(page)![1].trim().split(/\s+/).map(Number);
  const contentNo = Number(/\/Contents\s+(\d+)\s+0\s+R/.exec(page)![1]);
  const resources = dictAt(page, page.indexOf("<<", page.indexOf("/Resources")));

  // the content stream becomes the form: its filter and bytes, with the page's resources and box
  const content = body.get(contentNo)!;
  const cdict = dictAt(content, content.indexOf("<<"));
  const filter = /\/Filter\s*(\/\w+)/.exec(cdict)?.[1];
  const len = Number(/\/Length\s+(\d+)/.exec(cdict)![1]);
  const data = content.slice(content.indexOf("stream", cdict.length) + 6).replace(/^\r?\n/, "").slice(0, len);
  const objs = new Map<number, Uint8Array>();
  const form = n; // a number the source does not use
  objs.set(form, concat([bytes(`<< /Type /XObject /Subtype /Form /BBox [${box.join(" ")}] /Resources ${resources}${filter ? ` /Filter ${filter}` : ""} /Length ${len} >>\nstream\n`), bytes(data), bytes("\nendstream")]));

  // everything the resources reach, by reference, through dictionaries only
  const todo = [...resources.matchAll(/(\d+)\s+0\s+R/g)].map((m) => Number(m[1]));
  while (todo.length) {
    const k = todo.pop()!;
    if (objs.has(k) || !body.has(k)) continue;
    const b = body.get(k)!;
    objs.set(k, bytes(b));
    const d = b.startsWith("<<") ? dictAt(b, 0) : b;
    for (const m of d.matchAll(/(\d+)\s+0\s+R/g)) todo.push(Number(m[1]));
  }
  return { w: box[2] - box[0], h: box[3] - box[1], objs, form };
}

/** Rewrite "N 0 R" in an object's dictionary (never its stream bytes) through `map`. */
export function renumber(obj: Uint8Array, map: (n: number) => number): Uint8Array {
  const s = latin(obj);
  const at = s.startsWith("<<") ? dictAt(s, 0).length : s.length;
  return concat([bytes(s.slice(0, at).replace(/(\d+)\s+0\s+R/g, (_, k) => `${map(Number(k))} 0 R`)), obj.subarray(at)]);
}
