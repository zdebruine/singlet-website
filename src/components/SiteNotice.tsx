import { useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { FeedbackButton } from "@/components/FeedbackDialog";

const DISMISS_KEY = "singlet.siteNotice.dismissed.v1";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/** One slim line above the header: the catalog fills as studies are reprocessed. Dismissible per browser. */
export function SiteNotice() {
  const [hidden, setHidden] = useState(readDismissed);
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
          <span className="text-muted-foreground">The catalog fills as studies are reprocessed, and samples appear as they finish. </span>
          <Link to="/campaign" className="font-medium text-primary hover:underline underline-offset-2">
            campaign progress
          </Link>
          <span className="text-muted-foreground" aria-hidden="true"> · </span>
          <FeedbackButton category="idea" className="font-medium text-primary hover:underline underline-offset-2">
            send feedback
          </FeedbackButton>
          <span className="text-muted-foreground" aria-hidden="true"> · </span>
          <Link to="/known-issues" className="text-muted-foreground hover:text-foreground underline underline-offset-2">
            known issues
          </Link>
        </p>
        <button type="button" onClick={dismiss} className="shrink-0 p-0.5 rounded text-muted-foreground hover:text-foreground" aria-label="Dismiss the notice">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
