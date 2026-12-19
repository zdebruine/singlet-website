import type { ReactNode } from "react";
import { Download } from "lucide-react";

/** A figure on the study page: what it shows, how to read it, the drawing, and what it rests on. */
export function Figure({ title, cap, meta, actions, children }: { title: string; cap: ReactNode; meta: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <figure className="fig">
      <figcaption className="hd">
        <h3>{title}</h3>
        <p className="cap">{cap}</p>
      </figcaption>
      <div className="body">{children}</div>
      <div className="ft">
        <span className="meta">{meta}</span>
        {actions}
      </div>
    </figure>
  );
}

/** Saves text the page already holds as a file. */
export function SaveTable({ name, text }: { name: string; text: () => string }) {
  const save = () => {
    const url = URL.createObjectURL(new Blob([text()], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <button type="button" className="bt sm" onClick={save}>
      <Download size={13} aria-hidden="true" /> Table
    </button>
  );
}

/** Fill and outline of a level of the factor the study is about: open gray for the reference, then green, violet and the rest. */
// --lv1 to --lv4 are set on the study page (study.css) to the search page's group colors; elsewhere the older colors stand.
const LEVELS = ["var(--lv1, var(--act))", "var(--lv2, var(--vio))", "var(--lv3, var(--c3))", "var(--lv4, var(--c5))", "var(--c4)", "var(--c6)", "var(--c1)", "var(--c0)"];
export function levelPaint(level: number, hasReference: boolean): { fill: string; stroke: string; dark: boolean } {
  if (level < 0) return { fill: "none", stroke: "var(--hair2)", dark: false };
  if (hasReference && level === 0) return { fill: "var(--card)", stroke: "var(--ctl)", dark: false };
  const c = LEVELS[(level - (hasReference ? 1 : 0)) % LEVELS.length];
  return { fill: c, stroke: c, dark: true };
}

/** Whether text of this many characters fits a width, at the figures' 12 px size. */
export const fits = (text: string, width: number) => text.length * 6.3 + 10 <= width;
