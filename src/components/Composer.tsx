import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Where a visitor says what cells they need: a box to write a few sentences in, sent with Enter, the way a message is
 * sent to an assistant. It grows with what is typed, so a long description is as welcome as two words.
 * Shift+Enter starts a new line. "/" anywhere on the page puts the cursor here.
 */
export function Composer({
  id = "ask",
  label,
  placeholder,
  initialValue = "",
  emptyQuery,
  autoFocus,
  busy,
  size = "large",
  onSubmit,
  onValueChange,
  below,
  className,
}: {
  id?: string;
  /** The input's accessible name. */
  label: string;
  placeholder: string;
  initialValue?: string;
  /** Sent when the box is submitted empty (the example a page shows). */
  emptyQuery?: string;
  autoFocus?: boolean;
  busy?: boolean;
  size?: "large" | "normal";
  onSubmit: (text: string) => void;
  /** Called with the text as it is typed. */
  onValueChange?: (text: string) => void;
  /** Shown inside the box, left of the send button: a choice of what the message applies to, or a hint. */
  below?: ReactNode;
  className?: string;
}) {
  const [value, setValue] = useState(initialValue);
  const ref = useRef<HTMLTextAreaElement>(null);
  const large = size === "large";

  useEffect(() => {
    onValueChange?.(value);
  }, [value, onValueChange]);

  // as tall as what is typed, up to a few lines
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]")) return;
      event.preventDefault();
      ref.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const text = (value.trim() || emptyQuery || "").trim();
    if (!text || busy) return;
    onSubmit(text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    } else if (event.key === "Escape" && value) {
      event.preventDefault();
      setValue("");
    }
  };

  const canSend = !!(value.trim() || emptyQuery);
  return (
    <form onSubmit={send} role="search" className={cn("w-full", className)}>
      <div
        className={cn(
          "bg-card text-left border border-[var(--border-strong)] shadow-[0_1px_2px_rgba(15,31,29,0.05),0_18px_44px_-26px_rgba(15,31,29,0.45)] transition-[box-shadow,border-color] focus-within:border-primary focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_18%,transparent)]",
          large ? "rounded-[22px] px-5 pt-4 pb-3" : "rounded-[18px] px-4 pt-3 pb-2.5"
        )}
        onClick={(e) => e.target === e.currentTarget && ref.current?.focus()}
      >
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <textarea
          id={id}
          ref={ref}
          rows={large ? 2 : 1}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="send"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className={cn("block w-full resize-none bg-transparent leading-[1.5] text-foreground placeholder:text-muted-foreground focus:outline-none", large ? "text-[17px]" : "text-[16px]")}
        />
        <div className="mt-1.5 flex items-end justify-between gap-3">
          <div className="min-w-0 text-[13.5px] text-muted-foreground">{below}</div>
          <button
            type="submit"
            aria-label="Ask"
            aria-disabled={!canSend || busy || undefined}
            className={cn(
              "grid shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-[background-color,opacity] hover:bg-[var(--primary-hover)]",
              large ? "h-10 w-10" : "h-9 w-9",
              !canSend && "opacity-45"
            )}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={19} strokeWidth={2.4} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </form>
  );
}

export default Composer;
