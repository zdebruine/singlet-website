import { ArrowDown, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** A real query as the vocabulary reads it (organism, tissue and cell type come from explicit words). */
export const PARSE_EXAMPLE = {
  q: "microglia in the aging mouse brain",
  parts: [
    { word: "microglia", field: "cell type", value: "microglia" },
    { word: "aging", field: "keyword", value: "aging" },
    { word: "mouse", field: "organism", value: "Mus musculus" },
    { word: "brain", field: "tissue", value: "Brain / CNS" },
  ],
};

/** How a question becomes filters, for the home page, the About page and the AI Search page. */
export function QueryParse({ large = false }: { large?: boolean }) {
  return (
    <div>
      <p className="mb-4 text-[12.5px] font-medium text-muted-foreground uppercase tracking-wider">How a question becomes filters</p>
      <div className={cn("rounded-[8px] border border-[var(--fig-line)] bg-background px-4", large ? "py-3.5 text-[17px]" : "py-2.5 text-[14px]")}>
        {PARSE_EXAMPLE.q.split(" ").map((word, i) => {
          const hit = PARSE_EXAMPLE.parts.some((p) => p.word === word);
          return (
            <span key={i} className={cn(hit && "font-semibold lp-accent underline decoration-[var(--tile-3)] decoration-2 underline-offset-[5px]")}>
              {word}{" "}
            </span>
          );
        })}
      </div>
      <div className="my-3 flex justify-center text-muted-foreground" aria-hidden="true">
        <ArrowDown size={16} />
      </div>
      <ul className={cn("grid gap-2", large ? "grid-cols-2 lg:grid-cols-4" : "grid-cols-2")}>
        {PARSE_EXAMPLE.parts.map((p) => (
          <li key={p.field} className="rounded-[6px] border border-[var(--fig-line)] bg-[var(--fig)] px-3 py-2">
            <span className="block font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{p.field}</span>
            <span className={cn("font-medium", large ? "text-[15px]" : "text-[14px]")}>{p.value}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
        <span className="rounded-[5px] bg-[var(--art-fill)] px-2 py-1 text-foreground">vocabulary</span>
        <ArrowRight size={13} aria-hidden="true" />
        <span className="rounded-[5px] border border-dashed border-[var(--border-strong)] px-2 py-1">AI, only for words it cannot place</span>
      </div>
    </div>
  );
}
