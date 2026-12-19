import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Github, Menu, X } from "lucide-react";
import { Logo } from "@/components/Logo";
import { SearchBox } from "@/components/SearchBox";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { useSignedIn } from "@/components/auth/AuthProvider";
import { SiteNotice } from "@/components/SiteNotice";
import { GITHUB_REPO } from "@/lib/install-snippets";
import { isWideFrame } from "@/lib/wide-frame";
import { cn } from "@/lib/utils";

/** Public navigation. */
/** `reload`: a page served by Functions (the blog), not a route of this app, so the link loads it in full. */
const NAV: { to: string; label: string; title?: string; wide?: boolean; reload?: boolean }[] = [
  { to: "/search", label: "Search" },
  { to: "/explore", label: "Explore" },
  { to: "/docs", label: "Docs" },
  { to: "/blog/", label: "Blog", reload: true },
];

/**
 * A translucent bar: logo on the left, the links, then the search, GitHub, the account and one filled action on the right. A link marked `wide` drops out of the
 * bar below lg so the search keeps its room; the footer links it.
 * Exactly one search input per page: the header search is hidden on pages that render their own
 * (home hero, /browse sticky bar, 404 page).
 */
const Navbar = ({ search = true }: { search?: boolean }) => {
  const location = useLocation();
  const signedIn = useSignedIn();
  const [open, setOpen] = useState(false);
  const isHome = location.pathname === "/";
  const showSearch = search && !isHome && location.pathname !== "/browse" && location.pathname !== "/search";

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  // the home page, the search page and the docs share a wider frame (src/styles/clearing.css), so nothing moves between them
  const box = isWideFrame(location.pathname) ? "container-wide" : "container-site";

  const isActive = (to: string) => location.pathname === to || location.pathname.startsWith(to + "/");

  return (
    <header className={cn("site-navbar sticky top-0 z-40 bg-[color-mix(in_srgb,var(--background)_88%,transparent)] backdrop-blur-md", !isHome && "border-b border-[var(--hair,var(--border))]")}>
      {!isHome && !["/search", "/browse"].includes(location.pathname) && !location.pathname.startsWith("/docs") && <SiteNotice />}
      <nav className={cn(box, "h-14 flex items-center gap-7")} aria-label="Main">
        <Logo variant="lockup" theme="auto" height={26} />

        <div className="hidden md:flex items-center gap-5">
          {NAV.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              reloadDocument={l.reload}
              title={l.title}
              className={cn("inline-flex items-center h-9 text-[14px] transition-colors", l.wide && "hidden lg:inline-flex", isActive(l.to) ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}
            >
              {l.label}
            </Link>
          ))}
        </div>

        <div className="flex-1" />

        <div className="hidden md:flex items-center gap-5">
          {showSearch && <SearchBox variant="compact" className="w-56 lg:w-64 xl:w-72" />}
          <a href={GITHUB_REPO} target="_blank" rel="noopener noreferrer" aria-label="singlet on GitHub" className="grid place-items-center h-9 w-9 rounded-[6px] text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors">
            <Github size={18} aria-hidden="true" />
          </a>
          <AccountMenu className="navbar-account" />
          {/* signed in, there is nothing left to get started with */}
          {!isHome && !signedIn && (
            <Link to="/#get-started" className="lp-btn-primary !h-9 !px-4 !text-[14px]">
              Get started
            </Link>
          )}
        </div>

        <button
          type="button"
          className="md:hidden grid place-items-center h-10 w-10 -mr-2 text-foreground rounded-[6px]"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={open ? "Close menu" : "Open menu"}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </nav>

      {open && (
        <div className="md:hidden border-t border-border bg-background">
          <div className={cn(box, "py-4 flex flex-col gap-3")}>
            {showSearch && <SearchBox id="site-search-mobile" variant="compact" className="w-full" onSubmitted={() => setOpen(false)} />}
            {NAV.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                reloadDocument={l.reload}
                className={cn("text-[15px] py-1", isActive(l.to) ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}
              >
                {l.label}
              </Link>
            ))}
            {!signedIn && (
              <Link to="/#get-started" className="text-[15px] py-1 text-muted-foreground hover:text-foreground">
                Get started
              </Link>
            )}
            <div className="border-t border-border pt-3">
              <AccountMenu className="navbar-account text-sm" variant="menu" />
            </div>
          </div>
        </div>
      )}
    </header>
  );
};

export default Navbar;
