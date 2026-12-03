import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { FeedbackButton } from "@/components/FeedbackDialog";

const DISMISS_KEY = "singlet.siteNotice.dismissed.v2";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/** One slim line above the header: studies are added every day. Dismissible per browser. */
export function SiteNotice() {
  // Shown on the first render (which a prerendered page already holds); a stored dismissal hides it right after.
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (readDismissed()) setHidden(true);
  }, []);
  if (hidden) return null;

  const dismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* storage blocked: the notice just comes back on the next visit */
    }
  };

  return (
    <div className="site-notice" role="region" aria-label="Site notice">
      <div className="container-site flex items-center gap-3 py-1.5 text-[12.5px]">
        <p className="flex-1 min-w-0">
          <span className="text-muted-foreground">Studies are processed continuously, and more are added every day. </span>
          <FeedbackButton category="idea" className="inline-flex min-h-6 items-center font-medium text-primary hover:underline underline-offset-2">
            send feedback
          </FeedbackButton>
        </p>
        <button type="button" onClick={dismiss} className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground" aria-label="Dismiss the notice">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
