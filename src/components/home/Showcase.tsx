import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * One section of the home page, a browser high: one of the atlas's numbers as its headline, a line that says what the figure
 * shows, a short caption, and the figure. The figure's code and data are fetched only once the section is near the window, so the
 * page opens on the first screen alone.
 */
export function Showcase({ id, number, unit, title, caption, children }: { id: string; number: string; unit: string; title: string; caption: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "60% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  const wait = <div className="hm-wait" aria-hidden="true" />;
  return (
    <section id={id} ref={ref} className="hm-sec hm-show" aria-labelledby={`${id}-h`}>
      <div className="frame hm-show-in">
        <header>
          <p className="hm-num" aria-live="polite">
            <b>{number}</b>
            <span>{unit}</span>
          </p>
          <div>
            <h2 id={`${id}-h`}>{title}</h2>
            <p>{caption}</p>
          </div>
        </header>
        <div className="hm-fig">{near ? <Suspense fallback={wait}>{children}</Suspense> : wait}</div>
      </div>
    </section>
  );
}

/** True on a narrow screen, where each figure draws its simpler form. */
export function useNarrow(): boolean {
  const q = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

export const compactCells = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(Math.round(v)));
export const share = (v: number, of: number) => `${((100 * v) / (of || 1)).toFixed(v / (of || 1) < 0.01 ? 2 : 1)}%`;
