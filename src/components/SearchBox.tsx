import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { searchDestination } from "@/lib/search-routing";

/** The one placeholder used by every search input on the site. */
export const SEARCH_PLACEHOLDER = "Describe what you're looking for — a tissue, disease, cell type, organism, or a GSE accession";

/**
 * Site search. There is exactly one search input per page; this component
 * renders it in two sizes:
 *  - "hero": the home page box, a pill with a soft shadow that lifts on hover and focus
 *  - "compact": the header input on pages that have no search of their own
 * Everything typed here is sent to the same AI-interpreted search (/browse?q=…);
 * accessions go straight to the study.
 */
export function SearchBox({
  variant = "compact",
  initialValue = "",
  placeholder,
  className,
  autoFocus,
  onSubmitted,
  onValueChange,
  emptyQuery,
  onSearch,
  label,
  id,
}: {
  variant?: "hero" | "compact";
  initialValue?: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  onSubmitted?: (text: string) => void;
  /** Lets the page answer the search itself; return true when it has, and the box goes nowhere. */
  onSearch?: (text: string) => boolean | void;
  /** The input's accessible name, when it does not search cells. */
  label?: string;
  /** Asked when the box is submitted empty: the example the placeholder shows. */
  emptyQuery?: string;
  /** Called with the text as it is typed (the home page answers while you type). */
  onValueChange?: (text: string) => void;
  /** Override the input id when two compact boxes could be mounted at once (desktop + open mobile menu). */
  id?: string;
}) {
  const inputId = id ?? (variant === "hero" ? "hero-search" : "site-search");
  const navigate = useNavigate();
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    onValueChange?.(value);
  }, [value, onValueChange]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target?.matches("input, textarea, select, [contenteditable=true]")) return;
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && value) {
      event.preventDefault();
      setValue("");
    }
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = value.trim() ? value : (emptyQuery ?? "");
    if (onSearch?.(text.trim())) return;
    const dest = searchDestination(text);
    if (!dest) return;
    onSubmitted?.(value.trim());
    navigate(dest);
  };

  if (variant === "hero") {
    return (
      <form onSubmit={submit} role="search" className={cn("w-full", className)}>
        <div className="flex items-center gap-2 bg-card rounded-[14px] border border-[var(--border-strong)] pl-5 pr-2 h-16 shadow-[0_1px_2px_rgba(15,31,29,0.05),0_14px_36px_-22px_rgba(15,31,29,0.4)] transition-[box-shadow,border-color] focus-within:border-primary focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_20%,transparent)]">
          <label htmlFor={inputId} className="sr-only">
            {label ?? "Describe the cells you need"}
          </label>
          <Search size={20} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            id={inputId}
            ref={inputRef}
            type="search"
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder={placeholder ?? SEARCH_PLACEHOLDER}
            className="flex-1 min-w-0 bg-transparent h-full text-[17px] text-foreground placeholder:text-muted-foreground focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
          />
          {value && (
            <button
              type="button"
              onClick={() => {
                setValue("");
                inputRef.current?.focus();
              }}
              className="shrink-0 grid place-items-center h-10 w-10 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
              aria-label="Clear search"
            >
              <X size={17} />
            </button>
          )}
          <button type="submit" aria-label="Search" className="shrink-0 grid place-items-center h-12 w-12 rounded-[10px] bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] transition-colors">
            <ArrowRight size={20} aria-hidden="true" />
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={submit} role="search" className={cn("relative", className)}>
      <label htmlFor={inputId} className="sr-only">
        Search the atlas
      </label>
      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
      <input
        id={inputId}
        ref={inputRef}
        type="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onInputKeyDown}
        placeholder={placeholder ?? SEARCH_PLACEHOLDER}
        title={SEARCH_PLACEHOLDER}
        className="input h-9 pl-8 pr-3 text-[13px] [&::-webkit-search-cancel-button]:appearance-none"
      />
    </form>
  );
}

export default SearchBox;
