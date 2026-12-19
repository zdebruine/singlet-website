/**
 * Code in the docs, in the clearing style (src/styles/docs.css): a quiet block on the code ground, its language in small grey type
 * above it, and a copy button like the home page's install lines. Lines that start with `#` are comments and are drawn lighter,
 * as is a trailing "   # note".
 */
import { useState } from "react";

function CopyButton({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="dxc-cp"
      aria-label={ok ? "Copied" : "Copy code"}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1400);
        });
      }}
    >
      {ok ? (
        "copied"
      ) : (
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M11 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      )}
    </button>
  );
}

export function DocCode({ code, label, wrap = false }: { code: string; label?: string; wrap?: boolean }) {
  const lines = code.replace(/\n$/, "").split("\n");
  return (
    <div className="dxc">
      <div className="dxc-h">
        <span>{label ?? ""}</span>
        <CopyButton text={code} />
      </div>
      {/* A block that scrolls sideways takes focus, so the keyboard can scroll it. */}
      <pre tabIndex={wrap ? undefined : 0} className={wrap ? "wrap" : undefined}>
        {lines.map((line, i) => {
          const t = line.trimStart();
          if (t.startsWith("#") && !t.startsWith("#!")) return <div key={i} className="cm">{line}</div>;
          const at = line.indexOf("   #");
          if (at > 0)
            return (
              <div key={i}>
                {line.slice(0, at)}
                <span className="cm">{line.slice(at)}</span>
              </div>
            );
          return <div key={i}>{line.length ? line : " "}</div>;
        })}
      </pre>
    </div>
  );
}

/** The same task in Python and R: side by side, or one above the other when a line would not fit half the column. */
export function PyR({ py, r }: { py: string; r: string }) {
  const wide = Math.max(...`${py}\n${r}`.split("\n").map((l) => l.length)) > 46;
  return (
    <div className={wide ? "dxc-pair" : "dxc-pair two"}>
      <DocCode label="Python" code={py} />
      <DocCode label="R" code={r} />
    </div>
  );
}

/** Code inside a sentence. */
export const Mono = ({ children }: { children: React.ReactNode }) => <code>{children}</code>;
