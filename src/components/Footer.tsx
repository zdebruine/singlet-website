import { Link } from "react-router-dom";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { Logo } from "@/components/Logo";
import { GITHUB_ISSUES, GITHUB_REPO } from "@/lib/install-snippets";

/** `reload`: a page served by Functions (the blog), so the link loads it in full instead of routing in the app. */
type FootLink = { label: string; to?: string; href?: string; reload?: boolean };

const COLUMNS: { title: string; links: FootLink[] }[] = [
  {
    title: "Explore",
    links: [
      { label: "Browse studies", to: "/browse" },
      { label: "AI Search", to: "/ai-search" },
      { label: "Blog", to: "/blog/", reload: true },
    ],
  },
  {
    title: "Use",
    links: [
      { label: "Get started", to: "/#get-started" },
      { label: "Docs", to: "/docs" },
      { label: "MCP", to: "/docs/mcp" },
      { label: "GitHub", href: GITHUB_REPO },
    ],
  },
  {
    title: "Project",
    links: [
      { label: "About", to: "/about" },
      { label: "Cite", to: "/about#cite" },
      { label: "Brand", to: "/brand" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms", to: "/terms" },
      { label: "Privacy", to: "/privacy" },
      { label: "License", to: "/data-license" },
    ],
  },
];

const linkClass = "inline-flex items-center min-h-7 text-[14px] text-muted-foreground hover:text-foreground transition-colors";

const Footer = () => (
  <footer className="mt-auto border-t border-border bg-background">
    <div className="container-site py-12 md:py-14 grid gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]">
      <div className="max-w-[360px]">
        <Logo variant="lockup" theme="auto" height={26} />
        <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">
          Public single-cell RNA-seq studies from GEO, reprocessed from raw reads with one pipeline. Developed at Grand Valley State University.
        </p>
        <p className="mt-4 text-[13px] text-muted-foreground">Data CC0 · Code MIT · No account to download</p>
      </div>
      <nav aria-label="Footer" className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-8">
        {COLUMNS.map((c) => (
          <div key={c.title}>
            <p className="font-mono text-[11.5px] font-medium uppercase tracking-[0.09em] text-foreground">{c.title}</p>
            <ul className="mt-3 space-y-1">
              {c.links.map((l) => (
                <li key={l.label}>
                  {l.href ? (
                    <a href={l.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                      {l.label}
                    </a>
                  ) : (
                    <Link to={l.to!} reloadDocument={l.reload} className={linkClass}>
                      {l.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </div>
    <div className="border-t border-border">
      {/* The support contact for the site, the API and the MCP connector (no email address exists). */}
      <p className="container-site py-4 text-[13px] text-muted-foreground">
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

export default Footer;
