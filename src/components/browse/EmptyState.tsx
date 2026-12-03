import { fmtInt, organismLabel } from "@/lib/catalog-display";
import type { Suggestion } from "@/integrations/api/types";
import { FIELD_LABEL } from "./browse-state";

interface Props {
  level: "gse" | "gsm";
  suggestions: Suggestion[];
  hasFilters: boolean;
  onApply: (params: string) => void;
  onClear: () => void;
  onSamples?: () => void;
}

function suggestionText(s: Suggestion): { verb: string; what: string } {
  if (s.keep) {
    const label = s.keep.field === "organism" ? organismLabel(s.keep.value) : s.keep.value;
    return { verb: "Keep only", what: `${FIELD_LABEL[s.keep.field] ?? s.keep.field}: ${label}` };
  }
  if (s.drop) {
    if (s.drop.field === "all_filters") return { verb: "Search", what: `“${s.drop.value}” alone` };
    if (s.drop.field === "q") return { verb: "Drop keywords", what: `“${s.drop.value}”` };
    const label = s.drop.field === "organism" ? organismLabel(s.drop.value) : s.drop.value;
    return { verb: "Remove", what: `${FIELD_LABEL[s.drop.field] ?? s.drop.field}: ${label}` };
  }
  return { verb: "Try", what: "a broader search" };
}

export function EmptyState({ level, suggestions, hasFilters, onApply, onClear, onSamples }: Props) {
  const noun = level === "gse" ? "studies" : "samples";
  return (
    <div className="max-w-[640px] py-8">
      <h2 className="lp-h3">No {noun} match all of that together</h2>
      <p className="lp-text mt-2">Every part of the question has to hold, and nothing is loosened without saying so. Change one part:</p>

      {suggestions.length > 0 ? (
        <ul className="mt-3">
          {suggestions.map((s, i) => {
            const t = suggestionText(s);
            return (
              <li key={i} className={i > 0 ? "border-t lp-hair" : undefined}>
                <button type="button" onClick={() => onApply(s.params)} className="group flex w-full items-baseline justify-between gap-4 py-3 text-left text-[15.5px]">
                  <span>
                    <span className="text-muted-foreground">{t.verb} </span>
                    <span className="font-medium text-foreground underline-offset-4 group-hover:underline">{t.what}</span>
                  </span>
                  <span className="whitespace-nowrap text-muted-foreground tabular">
                    {fmtInt(s.total)} {s.total === 1 ? "study" : "studies"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="lp-text mt-3">No single change brings any back.</p>
      )}

      <p className="mt-4 text-[14.5px] text-muted-foreground">More studies are added every day, so one you expect may not be here yet.</p>

      <div className="mt-5 flex flex-wrap gap-3">
        {hasFilters && (
          <button type="button" onClick={onClear} className="lp-btn-quiet">
            Start over
          </button>
        )}
        {level === "gse" && onSamples && (
          <button type="button" onClick={onSamples} className="lp-btn-quiet">
            Look at samples instead
          </button>
        )}
      </div>
    </div>
  );
}

export default EmptyState;
