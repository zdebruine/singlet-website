/**
 * Documents from pinned results. Two outputs from one document model:
 *   - a PDF typeset here, in the browser, in well under a second (Helvetica text; figures are the plot renderer's vector PDFs from
 *     ./figures.ts, embedded as form XObjects, with the interim scenes in ./plot.ts as the fallback);
 *   - a LaTeX source bundle (main.tex, one PDF per figure, each table as CSV) that compiles with pdflatex or Tectonic wherever the
 *     user has TeX, including a connected machine.
 * A TeX engine is not run in the browser (a wasm TeX needs tens of megabytes of engine and fonts before the first page) or in a
 * Worker (no native binaries); see docs/WORKSPACE.md. Methods text comes from each tool's template, filled from recorded values.
 */
import { writeStoredZip, type ZipEntry } from "@/lib/zip";
import { inkColor, layoutPlot, PRINT_PALETTE, type Palette, type Scene } from "./plot";
import { readFirstPage, renumber, type EmbeddedPage } from "./figures";
import type { ResultEnvelope } from "./types";

export interface Pin {
  id: string;
  title: string;
  result: ResultEnvelope;
  pinned_at: string;
}

export interface DocModel {
  title: string;
  subtitle: string;
  pins: Pin[];
}

// ── text metrics (Helvetica, AFM widths for 32..126) ────────────────────────

const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722,
  778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Characters outside ASCII, as WinAnsi bytes (or an ASCII stand-in). */
const WIN: Record<string, number | string> = { "–": 0x96, "—": 0x97, "“": 0x93, "”": 0x94, "‘": 0x91, "’": 0x92, "•": 0x95, "…": 0x85, "×": 0xd7, "−": "-", "→": "->", "←": "<-", "µ": 0xb5, "≤": "<=", "≥": ">=", "·": 0xb7 };

function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) out.push(c);
    else if (WIN[ch] !== undefined) {
      const w = WIN[ch];
      if (typeof w === "number") out.push(w);
      else for (const x of w) out.push(x.charCodeAt(0));
    } else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else out.push(63);
  }
  return out;
}

const charW = (b: number) => (b >= 32 && b < 127 ? HELV[b - 32] : 556);
export const textWidth = (s: string, size: number, bold = false) => (winAnsi(s).reduce((n, b) => n + charW(b), 0) * size * (bold ? 1.05 : 1)) / 1000;

function wrap(s: string, size: number, width: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of s.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) > width && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

const pdfStr = (s: string) =>
  "(" +
  winAnsi(s)
    .map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : b < 32 || b > 126 ? `\\${b.toString(8).padStart(3, "0")}` : String.fromCharCode(b)))
    .join("") +
  ")";

const rgb = (hex: string, alpha = 1) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (alpha * v + (1 - alpha) * 255) / 255);
  return ch.map((v) => v.toFixed(3)).join(" ");
};

// ── page drawing ────────────────────────────────────────────────────────────

class Page {
  ops: string[] = [];
  constructor(readonly w: number, readonly h: number) {}
  text(x: number, y: number, s: string, size: number, o: { bold?: boolean; color?: string; anchor?: "start" | "middle" | "end"; rotate?: boolean } = {}) {
    const tw = textWidth(s, size, o.bold);
    const dx = o.anchor === "middle" ? -tw / 2 : o.anchor === "end" ? -tw : 0;
    const Y = this.h - y;
    const m = o.rotate ? `0 1 -1 0 ${x.toFixed(2)} ${(Y + dx).toFixed(2)}` : `1 0 0 1 ${(x + dx).toFixed(2)} ${Y.toFixed(2)}`;
    this.ops.push(`BT /${o.bold ? "F2" : "F1"} ${size} Tf ${rgb(o.color ?? "#1a1f24")} rg ${m} Tm ${pdfStr(s)} Tj ET`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color: string, w = 1, dash = false) {
    this.ops.push(`${rgb(color)} RG ${w} w ${dash ? "[3 2] 0 d" : "[] 0 d"} ${x1.toFixed(2)} ${(this.h - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.h - y2).toFixed(2)} l S`);
  }
  rect(x: number, y: number, w: number, h: number, color: string) {
    this.ops.push(`${rgb(color)} rg ${x.toFixed(2)} ${(this.h - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }
  dot(x: number, y: number, r: number, color: string, alpha = 1) {
    const k = 0.5523 * r;
    const Y = this.h - y;
    const f = (v: number) => v.toFixed(2);
    this.ops.push(
      `${rgb(color, alpha)} rg ${f(x + r)} ${f(Y)} m ${f(x + r)} ${f(Y + k)} ${f(x + k)} ${f(Y + r)} ${f(x)} ${f(Y + r)} c ${f(x - k)} ${f(Y + r)} ${f(x - r)} ${f(Y + k)} ${f(x - r)} ${f(Y)} c ${f(x - r)} ${f(Y - k)} ${f(x - k)} ${f(Y - r)} ${f(x)} ${f(Y - r)} c ${f(x + k)} ${f(Y - r)} ${f(x + r)} ${f(Y - k)} ${f(x + r)} ${f(Y)} c f`
    );
  }
  /** A form XObject (by resource name) of size fw x fh drawn with its top-left at (x, y), w x h points. */
  form(name: string, fw: number, fh: number, x: number, y: number, w: number, h: number) {
    this.ops.push(`q ${(w / fw).toFixed(5)} 0 0 ${(h / fh).toFixed(5)} ${x.toFixed(2)} ${(this.h - y - h).toFixed(2)} cm /${name} Do Q`);
  }
  scene(sc: Scene, x0: number, y0: number, scale: number, p: Palette = PRINT_PALETTE) {
    for (const it of sc.items) {
      if (it.k === "dot") this.dot(x0 + it.x * scale, y0 + it.y * scale, Math.max(0.6, it.r * scale), inkColor(it.ink, p), it.alpha ?? 1);
      else if (it.k === "line") this.line(x0 + it.x1 * scale, y0 + it.y1 * scale, x0 + it.x2 * scale, y0 + it.y2 * scale, inkColor(it.ink, p), (it.w ?? 1) * scale, it.dash);
      else if (it.k === "rect") this.rect(x0 + it.x * scale, y0 + it.y * scale, it.w * scale, it.h * scale, inkColor(it.ink, p));
      else this.text(x0 + it.x * scale, y0 + it.y * scale, it.s, it.size * scale, { color: inkColor(it.ink, p), anchor: it.anchor, rotate: it.rotate, bold: it.bold });
    }
  }
}

function pdfBytes(pages: Page[], title: string, forms: EmbeddedPage[] = []): Uint8Array {
  const objs: (string | Uint8Array)[] = [];
  const add = (o: string | Uint8Array) => objs.push(o);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // pages, filled below
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  add(`<< /Title ${pdfStr(title)} /Producer (singlet.bio workspace) >>`);
  // each embedded figure's objects, renumbered into this file
  const formRefs: string[] = [];
  forms.forEach((fp, i) => {
    const map = new Map<number, number>();
    for (const k of fp.objs.keys()) map.set(k, objs.length + map.size + 1);
    for (const [k, o] of fp.objs) objs[map.get(k)! - 1] = renumber(o, (n) => map.get(n) ?? n);
    formRefs.push(`/X${i} ${map.get(fp.form)} 0 R`);
  });
  const xobj = formRefs.length ? ` /XObject << ${formRefs.join(" ")} >>` : "";
  const kids: number[] = [];
  for (const pg of pages) {
    const content = pg.ops.join("\n");
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const contentId = objs.length;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pg.w} ${pg.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobj} >> /Contents ${contentId} 0 R >>`);
    kids.push(objs.length);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  // strings hold only single-byte characters (content streams are ASCII and octal escapes); figure objects are bytes already
  const toBytes = (o: string | Uint8Array) => (typeof o === "string" ? Uint8Array.from(o, (c) => c.charCodeAt(0) & 255) : o);
  const parts: Uint8Array[] = [toBytes("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")];
  let pos = parts[0].length;
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(pos);
    for (const p of [toBytes(`${i + 1} 0 obj\n`), toBytes(o), toBytes("\nendobj\n")]) {
      parts.push(p);
      pos += p.length;
    }
  });
  parts.push(toBytes(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** One figure as a one-page PDF at its natural size (for the LaTeX bundle). */
export function figurePdf(sc: Scene): Uint8Array {
  const pg = new Page(sc.width, sc.height);
  pg.scene(sc, 0, 0, 1);
  return pdfBytes([pg], sc.title);
}

const TOP_ROWS = 12;
const num = (v: unknown, d = 3) => {
  const x = Number(v);
  if (!Number.isFinite(x)) return String(v ?? "");
  return Math.abs(x) > 0 && Math.abs(x) < 1e-3 ? x.toExponential(1) : x.toFixed(d);
};

/** The columns of a result table worth printing, with how to show each. */
function printColumns(cols: string[]): { key: string; label: string; fmt: (v: unknown) => string }[] {
  const known: Record<string, { label: string; fmt: (v: unknown) => string }> = {
    gene: { label: "Gene", fmt: String },
    log2fc: { label: "log2 FC", fmt: (v) => num(v, 2) },
    padj: { label: "Adj. p", fmt: (v) => num(v) },
    p: { label: "p", fmt: (v) => num(v) },
    group: { label: "Group", fmt: String },
    value: { label: "Value", fmt: String },
    cells: { label: "Cells", fmt: (v) => Number(v).toLocaleString("en-US") },
    share: { label: "Share", fmt: (v) => `${(Number(v) * 100).toFixed(1)}%` },
    mean: { label: "Mean", fmt: (v) => num(v, 2) },
    frac_expressing: { label: "Fraction", fmt: (v) => num(v, 2) },
  };
  return cols.filter((c) => known[c]).map((c) => ({ key: c, ...known[c] }));
}

/** The document as a PDF, typeset here. `figures` (from documentFigures) are drawn where given; other plots use the interim scenes. */
export function documentPdf(doc: DocModel, figures: Map<string, Uint8Array> = new Map()): Uint8Array {
  const forms: EmbeddedPage[] = [];
  const W = 612;
  const H = 792;
  const M = 60;
  const CW = W - 2 * M;
  const pages: Page[] = [];
  let pg = new Page(W, H);
  pages.push(pg);
  let y = M;
  const need = (h: number) => {
    if (y + h > H - M) {
      pg = new Page(W, H);
      pages.push(pg);
      y = M;
    }
  };
  const para = (s: string, size: number, o: { bold?: boolean; color?: string; gap?: number } = {}) => {
    for (const l of wrap(s, size, CW, o.bold)) {
      need(size * 1.4);
      pg.text(M, y + size, l, size, o);
      y += size * 1.4;
    }
    y += o.gap ?? 6;
  };
  para(doc.title, 18, { bold: true, gap: 2 });
  para(doc.subtitle, 9.5, { color: "#5b6670", gap: 16 });
  doc.pins.forEach((pin, i) => {
    const r = pin.result;
    need(40);
    para(`${i + 1}. ${pin.title}`, 13, { bold: true, gap: 4 });
    r.plot_specs.forEach((spec, k) => {
      const fig = figures.get(`${i}-${k}`);
      const fp = fig ? readFirstPage(fig) : null;
      if (fp) {
        const scale = Math.min(1, CW / fp.w);
        need(fp.h * scale + 8);
        forms.push(fp);
        pg.form(`X${forms.length - 1}`, fp.w, fp.h, M + (CW - fp.w * scale) / 2, y, fp.w * scale, fp.h * scale);
        y += fp.h * scale + 6;
      } else {
        const sc = layoutPlot(spec, r.artifacts);
        const scale = Math.min(1, CW / sc.width);
        need(sc.height * scale + 8);
        pg.scene(sc, M + (CW - sc.width * scale) / 2, y, scale);
        y += sc.height * scale + 6;
      }
      para(`Figure ${i + 1}. ${[r.done, ...r.learned].join(" ")}`, 9.5, { color: "#1a1f24", gap: 8 });
    });
    const table = r.artifacts[0];
    if (table && table.rows.length) {
      const cols = printColumns(table.columns);
      if (cols.length) {
        const cw = CW / cols.length;
        need(18 * 3);
        cols.forEach((c, k) => pg.text(M + k * cw, y + 9, c.label, 9, { bold: true }));
        y += 13;
        pg.line(M, y - 2, M + CW, y - 2, "#5b6670", 0.6);
        for (const row of table.rows.slice(0, TOP_ROWS)) {
          need(12);
          cols.forEach((c, k) => pg.text(M + k * cw, y + 9, c.fmt(row[c.key]).slice(0, 34), 8.5));
          y += 12;
        }
        y += 4;
        para(`Table ${i + 1}. First ${Math.min(TOP_ROWS, table.rows.length)} of ${table.rows.length.toLocaleString("en-US")} rows; the full table is in the LaTeX bundle as CSV.`, 8.5, { color: "#5b6670", gap: 8 });
      }
    }
    if (r.caveats.length) para(`Notes. ${r.caveats.join(" ")}`, 9.5, { gap: 4 });
    para(`Methods. ${r.methods}`, 9.5, { gap: 18 });
  });
  pages.forEach((p, i) => p.text(W / 2, H - 30, `${i + 1}`, 8.5, { color: "#5b6670", anchor: "middle" }));
  return pdfBytes(pages, doc.title, forms);
}

// ── LaTeX ───────────────────────────────────────────────────────────────────

export const texEscape = (s: string) =>
  s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/−/g, "--")
    .replace(/→/g, "$\\rightarrow$")
    .replace(/←/g, "$\\leftarrow$");

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function documentTex(doc: DocModel): string {
  const out: string[] = [
    "% Made in the singlet.bio workspace. Compile with: pdflatex main.tex (or tectonic main.tex)",
    "\\documentclass[11pt]{article}",
    "\\usepackage[margin=1in]{geometry}",
    "\\usepackage[T1]{fontenc}",
    "\\usepackage{graphicx,booktabs,helvet}",
    "\\renewcommand{\\familydefault}{\\sfdefault}",
    `\\title{${texEscape(doc.title)}}`,
    `\\date{${texEscape(doc.subtitle)}}`,
    "\\author{}",
    "\\begin{document}",
    "\\maketitle",
  ];
  doc.pins.forEach((pin, i) => {
    const r = pin.result;
    out.push(`\\section{${texEscape(pin.title)}}`);
    r.plot_specs.forEach((_, k) => {
      out.push("\\begin{figure}[h]", "\\centering", `\\includegraphics[width=\\linewidth]{fig${i + 1}${k ? `-${k + 1}` : ""}.pdf}`, `\\caption{${texEscape([r.done, ...r.learned].join(" "))}}`, "\\end{figure}");
    });
    const table = r.artifacts[0];
    const cols = table ? printColumns(table.columns) : [];
    if (table && cols.length) {
      out.push("\\begin{table}[h]", "\\centering", "\\small", `\\begin{tabular}{${cols.map(() => "l").join("")}}`, "\\toprule", `${cols.map((c) => texEscape(c.label)).join(" & ")} \\\\`, "\\midrule");
      for (const row of table.rows.slice(0, TOP_ROWS)) out.push(`${cols.map((c) => texEscape(c.fmt(row[c.key]))).join(" & ")} \\\\`);
      out.push("\\bottomrule", "\\end{tabular}", `\\caption{First ${Math.min(TOP_ROWS, table.rows.length)} of ${table.rows.length} rows (full table: table${i + 1}.csv).}`, "\\end{table}");
    }
    if (r.caveats.length) out.push(`\\paragraph{Notes.} ${texEscape(r.caveats.join(" "))}`);
    out.push(`\\paragraph{Methods.} ${texEscape(r.methods)}`, "");
  });
  out.push("\\end{document}", "");
  return out.join("\n");
}

/** main.tex, one PDF per figure, each table as CSV and a short README, as one zip. */
export function latexBundle(doc: DocModel, figures: Map<string, Uint8Array> = new Map()): Blob {
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [{ name: "main.tex", data: enc.encode(documentTex(doc)) }];
  doc.pins.forEach((pin, i) => {
    pin.result.plot_specs.forEach((spec, k) => entries.push({ name: `fig${i + 1}${k ? `-${k + 1}` : ""}.pdf`, data: figures.get(`${i}-${k}`) ?? figurePdf(layoutPlot(spec, pin.result.artifacts)) }));
    const t = pin.result.artifacts[0];
    if (t) entries.push({ name: `table${i + 1}.csv`, data: enc.encode([t.columns.join(","), ...t.rows.map((r) => t.columns.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n") });
    entries.push({ name: `provenance${i + 1}.json`, data: enc.encode(JSON.stringify({ ...pin.result.provenance, plot_specs: pin.result.plot_specs }, null, 1)) });
  });
  entries.push({ name: "README.txt", data: enc.encode("Compile with pdflatex main.tex (TeX Live, MiKTeX) or tectonic main.tex.\nFigures are vector PDFs drawn by the singlet.bio plot renderer from the specs in provenance*.json; tables are CSV.\nData: singlet.bio, CC0.\n") });
  return writeStoredZip(entries);
}
