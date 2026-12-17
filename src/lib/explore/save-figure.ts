/** Saves the figure on screen: its SVGs with their colors and fonts written in, the title above and what it rests on below. */
const PROPS = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "opacity", "fill-opacity", "font-family", "font-size", "font-style", "font-weight", "text-anchor", "paint-order"];
const NS = "http://www.w3.org/2000/svg";
const PAD = 24;

function wrap(text: string, chars: number): string[] {
  const out: string[] = [""];
  for (const w of text.split(/\s+/)) {
    if (out[out.length - 1] && (out[out.length - 1] + " " + w).length > chars) out.push(w);
    else out[out.length - 1] = `${out[out.length - 1]} ${w}`.trim();
  }
  return out;
}
const set = (el: Element, attrs: Record<string, string | number>) => Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));

export interface FigureFile {
  text: string;
  width: number;
  height: number;
}

export function figureSvg(svgs: SVGSVGElement[], title: string, note: string): FigureFile {
  const css = getComputedStyle(svgs[0].closest(".fig") ?? svgs[0]);
  const ink = css.color;
  const root = document.createElementNS(NS, "svg");
  // several drawings (a grid of slides) keep their places, and so do the names written above them in the page
  const names = [...(svgs[0].closest(".fig")?.querySelectorAll<HTMLElement>("[data-figure-label]") ?? [])];
  const boxes = [...svgs, ...names].map((s) => s.getBoundingClientRect());
  const [left, top] = [Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top))];
  const width = Math.ceil(Math.max(...boxes.map((b) => b.right)) - left) + 2 * PAD;
  const lines = wrap(title, Math.floor((width - 2 * PAD) / 8.4));
  const notes = wrap(note, Math.floor((width - 2 * PAD) / 5.8));
  const at = PAD + lines.length * 22 + 10;
  const bodyH = Math.ceil(Math.max(...boxes.map((b) => b.bottom)) - top);
  const height = at + bodyH + 14 + notes.length * 16 + PAD;
  const text = (s: string, x: number, y: number, size: number, weight: number) => {
    const t = document.createElementNS(NS, "text");
    set(t, { x, y, fill: ink, "font-family": "IBM Plex Sans, Arial, sans-serif", "font-size": size, "font-weight": weight });
    t.textContent = s;
    root.appendChild(t);
  };
  set(root, { width, height, viewBox: `0 0 ${width} ${height}` });
  const back = document.createElementNS(NS, "rect");
  set(back, { width, height, fill: css.backgroundColor });
  root.appendChild(back);
  lines.forEach((l, i) => text(l, PAD, PAD + 14 + i * 22, 16, 600));
  svgs.forEach((s, i) => {
    const c = s.cloneNode(true) as SVGSVGElement;
    const from = [s, ...s.querySelectorAll("*")];
    const to = [c, ...c.querySelectorAll("*")];
    from.forEach((el, k) => {
      const st = getComputedStyle(el);
      for (const p of PROPS) {
        const v = st.getPropertyValue(p);
        if (v) to[k].setAttribute(p, v);
      }
      for (const a of ["class", "style", "role", "tabindex", "aria-label", "aria-pressed"]) to[k].removeAttribute(a);
    });
    c.querySelectorAll("[data-hover]").forEach((x) => x.remove());
    set(c, { x: PAD + boxes[i].left - left, y: at + boxes[i].top - top, overflow: "visible" });
    root.appendChild(c);
  });
  names.forEach((n, i) => {
    const b = boxes[svgs.length + i];
    text((n.textContent ?? "").replace(/\s+/g, " ").trim(), PAD + b.left - left, at + b.bottom - top - 5, 13, 600);
  });
  notes.forEach((l, i) => text(l, PAD, at + bodyH + 26 + i * 16, 11, 400));
  return { text: new XMLSerializer().serializeToString(root), width, height };
}

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function pngOf(svg: FigureFile, scale = 3): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg.text], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = svg.width * scale;
    c.height = svg.height * scale;
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

const cell = (v: string | number | null) => (v === null || (typeof v === "number" && Number.isNaN(v)) ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
export const csv = (rows: (string | number | null)[][]) => rows.map((r) => r.map(cell).join(",")).join("\n") + "\n";
