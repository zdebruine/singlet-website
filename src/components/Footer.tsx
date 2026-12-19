import { Link, useLocation } from "react-router-dom";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { Logo } from "@/components/Logo";
import { useSignedIn } from "@/components/auth/AuthProvider";
import { GITHUB_ISSUES, GITHUB_REPO } from "@/lib/install-snippets";
import { isWideFrame } from "@/lib/wide-frame";

/** `reload`: a page served by Functions (the blog), so the link loads it in full instead of routing in the app. */
/** `guest`: shown only to a visitor who is not signed in. */
const LINKS: { label: string; to?: string; href?: string; reload?: boolean; guest?: boolean }[] = [
  { label: "Search", to: "/search" },
  { label: "Explore", to: "/explore" },
  { label: "Get started", to: "/#get-started", guest: true },
  { label: "How search works", to: "/docs/search" },
  { label: "Processing", to: "/docs/processing" },
  { label: "Labels", to: "/docs/labels" },
  { label: "Docs", to: "/docs" },
  { label: "MCP", to: "/docs/mcp" },
  { label: "Cite", to: "/#cite" },
  { label: "Blog", to: "/blog/", reload: true },
  { label: "GitHub", href: GITHUB_REPO },
  { label: "Terms", to: "/terms" },
  { label: "Privacy", to: "/privacy" },
  { label: "License", to: "/data-license" },
];

const link = "inline-flex items-center min-h-7 text-[14px] text-muted-foreground hover:text-foreground transition-colors";

const Footer = () => {
  const signedIn = useSignedIn();
  const { pathname } = useLocation();
  // as wide as the page above it: the home page, the search page and the docs share a wider frame
  const box = isWideFrame(pathname) ? "container-wide" : "container-site";
  return (
  <footer className="mt-auto bg-background">
    <div className={`${box} py-12 border-t border-[var(--hair,var(--border))]`}>
      <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
        <div className="max-w-[380px]">
          <Logo variant="lockup" theme="auto" height={24} />
          <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">Public human single-cell studies from GEO, reprocessed with one pipeline. Developed by the DeBruine Lab at Grand Valley State University. Data CC0, code MIT.</p>
        </div>
        <nav aria-label="Footer" className="flex max-w-[520px] flex-wrap gap-x-6 gap-y-1">
          {LINKS.filter((l) => !(l.guest && signedIn)).map((l) =>
            l.href ? (
              <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className={link}>
                {l.label}
              </a>
            ) : (
              <Link key={l.label} to={l.to!} reloadDocument={l.reload} className={link}>
                {l.label}
              </Link>
            )
          )}
        </nav>
      </div>
      {/* The support contact for the site, the API and the MCP connector (no email address exists). */}
      <p className="mt-8 text-[13px] text-muted-foreground">
        Contact and support (site, API, MCP connector):{" "}
        <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer" className="inline-block py-1 underline underline-offset-2 hover:text-foreground transition-colors">
          GitHub Issues
        </a>
        {" · "}
        <FeedbackButton className="inline-block py-1 underline underline-offset-2 hover:text-foreground transition-colors">Send feedback</FeedbackButton>
      </p>
    </div>
  </footer>
  );
};

export default Footer;
