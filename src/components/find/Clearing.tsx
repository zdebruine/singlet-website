/**
 * The question field of the search page, alone in its band. Typing changes nothing on the page: the grey text after the caret only
 * finishes the word being typed (Tab or → takes it). Return asks, and the page shows how the whole description was read.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SearchMark } from "./parts";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The rest of a word or name being typed, from a list ordered most common first: "" when nothing fits. */
export function completion(text: string, vocab: readonly string[]): string {
  if (!text || /\s$/.test(text)) return "";
  const words = text.split(/\s+/);
  for (let k = Math.min(3, words.length); k >= 1; k--) {
    const tail = words.slice(-k).join(" ").toLowerCase();
    if (tail.length < 2) continue;
    const hit = vocab.find((v) => v.length > tail.length && v.toLowerCase().startsWith(tail));
    if (hit) return hit.slice(tail.length);
  }
  return "";
}

/** What the empty field says: shared by every page that asks for cells in this style. */
export const ASK = "Describe the cells you need, in one or more groups";

export function Clearing({ value, asked, onChange, onSubmit, busy, vocab, label = ASK, big }: { value: string; /** the description the page shows */ asked: string; onChange: (v: string) => void; onSubmit: () => void; busy?: boolean; vocab: readonly string[]; label?: string; big?: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [focused, setFocused] = useState(false);
  useIsoLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, big]);
  // only while writing: a description already asked is not finished again
  const rest = focused && atEnd && value.trim() !== asked ? completion(value, vocab) : "";
  const take = () => {
    onChange(value + rest);
    setAtEnd(true);
  };
  const where = () => {
    const el = ta.current;
    setAtEnd(!!el && el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
  };
  return (
    <form
      className={`clf${big ? " big" : ""}`}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      <div className="clw">
        <div className="clg" aria-hidden="true">
          <span className="clt">{value}</span>
          <span className="clr">{rest}</span>
        </div>
        <textarea
          ref={ta}
          rows={1}
          value={value}
          aria-label={label}
          placeholder={label}
          spellCheck
          autoComplete="off"
          onChange={(e) => {
            onChange(e.target.value);
            setAtEnd(e.target.selectionStart === e.target.value.length);
          }}
          onSelect={where}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (!busy) onSubmit();
            } else if ((e.key === "Tab" || e.key === "ArrowRight") && rest && !e.shiftKey) {
              e.preventDefault();
              take();
            }
          }}
        />
      </div>
      {busy && (
        <span className="clbusy" aria-label="Reading">
          <SearchMark size={14} busy />
        </span>
      )}
    </form>
  );
}
