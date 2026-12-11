import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ArrowUp, Check, Loader2, MessageSquare } from "lucide-react";
import { apiClient, isApiError } from "@/integrations/api/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type FeedbackCategory = "bug" | "data" | "idea" | "other";

interface Props {
  /** Filed with the message, unseen by the visitor (the study page uses "data"). */
  category?: FeedbackCategory;
  /** Text put in front of the message box, e.g. "About GSE138867: ". */
  prefill?: string;
  className?: string;
  /** Button content; defaults to an icon and "Send feedback". */
  children?: ReactNode;
}

/**
 * A button that opens the feedback box: a thank-you, one plain text box and a send button, like a chat message.
 * Enter sends, Shift+Enter starts a new line. Anyone can send; the page it was sent from is saved with it.
 */
export function FeedbackButton({ category = "other", prefill = "", className, children }: Props) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const [message, setMessage] = useState(prefill);
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setMessage(prefill);
      setState("idle");
      setError("");
    }
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (state === "sending" || !message.trim()) return;
    setState("sending");
    setError("");
    try {
      await apiClient.feedback.send({ message, category, page: pathname, website });
      setState("sent");
      setMessage("");
    } catch (err) {
      setState("idle");
      setError(isApiError(err) ? err.message : "Could not send. Check your connection and try again.");
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const canSend = state !== "sending" && !!message.trim();
  return (
    <>
      <button type="button" onClick={() => onOpenChange(true)} className={className ?? "inline-flex items-center gap-1.5 text-[13px] hover:underline underline-offset-2"}>
        {children ?? (
          <>
            <MessageSquare size={13} /> Send feedback
          </>
        )}
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Thank you for providing feedback!</DialogTitle>
          </DialogHeader>
          {state === "sent" ? (
            <p className="inline-flex items-center gap-1.5 text-[14px] font-medium" role="status">
              <Check size={15} className="text-primary" aria-hidden="true" /> Sent.
            </p>
          ) : (
            <form onSubmit={submit}>
              <div className="relative">
                <label htmlFor="feedback-message" className="sr-only">
                  Your feedback
                </label>
                <textarea
                  id="feedback-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={onKeyDown}
                  rows={4}
                  maxLength={4000}
                  required
                  autoFocus
                  enterKeyHint="send"
                  className="input block h-auto w-full resize-none py-2.5 pr-12"
                />
                <button
                  type="submit"
                  aria-label="Send"
                  disabled={!canSend}
                  className="absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
                >
                  {state === "sending" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={16} strokeWidth={2.4} aria-hidden="true" />}
                </button>
              </div>
              {/* Honeypot: people never see or fill this. */}
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                className="absolute -left-[9999px] h-0 w-0 opacity-0"
              />
              {error && (
                <p role="alert" className="mt-2 text-[12.5px] text-destructive">
                  {error}
                </p>
              )}
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
