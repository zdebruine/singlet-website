import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { organismLabel } from "@/lib/catalog-display";
import type { AppliedFilters, DroppedValue } from "@/integrations/api/types";
import { activeFilters, FIELD_LABEL } from "./browse-state";

interface Props {
  applied: AppliedFilters;
  /** True when the parts came out of the plain-English reading of the question. */
  ai: boolean;
  dropped?: DroppedValue[];
  note?: string;
  /** Extras at the end of the line (the explain button, what is left of the AI allowance). */
  trailing?: ReactNode;
  onRemove: (field: string, value: string) => void;
  onClear: () => void;
  className?: string;
}

/** What the list is narrowed to: each part can be taken away. Drawn the same way as on /search. */
export function ActiveFiltersRow({ applied, ai, dropped, note, trailing, onRemove, onClear, className }: Props) {
  const chips = activeFilters(applied, organismLabel);
  if (!chips.length && !note && !dropped?.length) return null;

  return (
    <div className={className}>
      {(chips.length > 0 || trailing) && (
        <div className="flex flex-wrap items-center gap-2">
          {ai && chips.length > 0 && <span className="mr-1 text-[15px] text-muted-foreground">Read as</span>}
          {chips.map((c) => {
            const name = FIELD_LABEL[c.field];
            return (
              <span key={`${c.field}:${c.value}`} className="lp-pill !pr-1 max-w-full">
                {name && <span className="text-muted-foreground">{name.toLowerCase()}</span>}
                <span className="max-w-[280px] truncate font-medium">{c.label}</span>
                <button type="button" onClick={() => onRemove(c.field, c.value)} aria-label={`Remove ${name ? `${name.toLowerCase()} ` : ""}${c.label}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground">
                  <X size={14} />
                </button>
              </span>
            );
          })}
          {chips.length > 1 && (
            <button type="button" onClick={onClear} className="lp-link h-8 px-1 text-[14px]">
              Clear all
            </button>
          )}
          {trailing && <span className="ml-auto inline-flex flex-wrap items-center gap-x-4 gap-y-1">{trailing}</span>}
        </div>
      )}
      {(note || (dropped && dropped.length > 0)) && (
        <p className={cn("text-[14px] text-muted-foreground", chips.length > 0 && "mt-3")} role="status">
          {note}
          {dropped && dropped.length > 0 && (
            <>
              {note ? " " : ""}
              Not used, because the catalog does not record it:{" "}
              {dropped.map((d, i) => (
                <span key={`${d.field}:${d.value}`}>
                  {i > 0 && ", "}
                  {(FIELD_LABEL[d.field] ?? d.field).toLowerCase()} “{d.value}”
                </span>
              ))}
              .
            </>
          )}
        </p>
      )}
    </div>
  );
}

export default ActiveFiltersRow;
