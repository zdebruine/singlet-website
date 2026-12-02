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
  id,
}: {
  variant?: "hero" | "compact";
  initialValue?: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  onSubmitted?: (text: string) => void;
  /** Override the input id when two compact boxes could be mounted at once (desktop + open mobile menu). */
  id?: string;
}) {
  const inputId = id ?? (variant === "hero" ? "hero-search" : "site-search");
  const navigate = useNavigate();
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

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
    const dest = searchDestination(value);
    if (!dest) return;
    onSubmitted?.(value.trim());
    navigate(dest);
  };

  if (variant === "hero") {
    return (
      <form onSubmit={submit} role="search" className={cn("w-full", className)}>
        <div className="flex items-center gap-2 bg-card rounded-[10px] border border-[var(--border-strong)] pl-4 pr-1.5 h-[60px] shadow-[0_1px_2px_rgba(15,31,29,0.06),0_10px_28px_-18px_rgba(15,31,29,0.35)] transition-[box-shadow,border-color] hover:border-[var(--accent-text,var(--primary))] focus-within:border-primary focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_22%,transparent)]">
          <label htmlFor={inputId} className="sr-only">
            Search the atlas
          </label>
          <Search size={19} className="shrink-0 text-muted-foreground" aria-hidden="true" />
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
            className="flex-1 min-w-0 bg-transparent h-full text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
          />
          {value && (
            <button
              type="button"
              onClick={() => {
                setValue("");
                inputRef.current?.focus();
              }}
              className="shrink-0 grid place-items-center h-9 w-9 rounded-[6px] text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
              aria-label="Clear search"
            >
              <X size={16} />
            </button>
          )}
          <button type="submit" aria-label="Search" className="shrink-0 inline-flex items-center justify-center gap-2 h-12 min-w-12 px-3.5 sm:px-5 rounded-[7px] bg-primary text-primary-foreground text-[15px] font-medium hover:bg-[var(--primary-hover)] transition-colors">
            <span className="hidden sm:inline">Search</span>
            <ArrowRight size={18} aria-hidden="true" />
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
