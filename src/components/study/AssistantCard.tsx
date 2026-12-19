import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Check, Copy, Sparkles } from "lucide-react";
import type { StudyAsk } from "@/lib/study-prompts";

/** Ready requests for an assistant with the singlet connector. The page itself has no chat: each is copied, or opened in Claude. */
export function AssistantCard({ asks, bare = false }: { asks: StudyAsk[]; /** inside the study page's action row: no box, no heading */ bare?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (a: StudyAsk) =>
    void navigator.clipboard?.writeText(a.prompt).then(() => {
      setCopied(a.key);
      setTimeout(() => setCopied(null), 1600);
    });
  return (
    <section className={bare ? "getp" : "sc"} aria-labelledby={bare ? undefined : "assistant-h"} aria-label={bare ? "Analyze with AI" : undefined}>
      {!bare && (
        <h2 id="assistant-h">
          <Sparkles size={15} aria-hidden="true" /> Continue with your assistant
        </h2>
      )}
      <ul className="asks">
        {asks.map((a) => (
          <li key={a.key}>
            <button type="button" className="ask" aria-expanded={open === a.key} onClick={() => setOpen(open === a.key ? null : a.key)}>
              <span>{a.title}</span>
              <small>{a.how}</small>
            </button>
            {open === a.key && (
              <div className="said">
                <pre className="codebox long">{a.prompt}</pre>
                <div className="row2">
                  <button type="button" className="bt sm k" onClick={() => copy(a)}>
                    {copied === a.key ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    {copied === a.key ? "Copied" : "Copy"}
                  </button>
                  <a className="bt sm" href={`https://claude.ai/new?q=${encodeURIComponent(a.prompt)}`} target="_blank" rel="noopener noreferrer">
                    Open in Claude <ArrowUpRight size={13} aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="tiny">
        Each is a full request for Claude, ChatGPT or any assistant that has the singlet connector.{" "}
        <Link to="/docs/mcp#setup" className="u">
          Set up the connector
        </Link>
      </p>
    </section>
  );
}
