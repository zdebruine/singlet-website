import { ArrowDown, ArrowRight } from "lucide-react";
import { fieldName } from "@/integrations/api/cells";
import { LEAD_SEARCH } from "@/lib/snapshot";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A question the atlas answers today, and the filters the built-in vocabulary read from it when the page was built. */
export function QueryParse() {
  const marks = LEAD_SEARCH.readings.map((r) => r.text).sort((a, b) => b.length - a.length);
  const pieces = marks.length ? LEAD_SEARCH.q.split(new RegExp(`(${marks.map(esc).join("|")})`, "i")) : [LEAD_SEARCH.q];
  const marked = (piece: string) => marks.some((m) => m.toLowerCase() === piece.toLowerCase());
  return (
    <div>
      <p className="mb-3 text-[14px] text-muted-foreground">How a question becomes filters</p>
      <div className="rounded-[10px] bg-[var(--bar-track)] px-4 py-3 text-[16px]">
        {pieces.map((piece, i) =>
          marked(piece) ? (
            <span key={i} className="font-semibold lp-accent">
              {piece}
            </span>
          ) : (
            <span key={i}>{piece}</span>
          )
        )}
      </div>
      <div className="my-2.5 flex justify-center text-muted-foreground" aria-hidden="true">
        <ArrowDown size={16} />
      </div>
      <ul className="flex flex-wrap gap-2">
        {LEAD_SEARCH.readings.map((r) => (
          <li key={r.field} className="lp-pill">
            <span className="text-muted-foreground">{fieldName(r.field)}</span>
            <span className="font-medium">{r.label}</span>
          </li>
        ))}
      </ul>
      <p className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
        <span>A built-in vocabulary reads the question</span>
        <ArrowRight size={13} aria-hidden="true" />
        <span>AI only for words it cannot place</span>
      </p>
    </div>
  );
}
