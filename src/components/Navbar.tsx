import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { Logo } from "@/components/Logo";
import { SearchBox } from "@/components/SearchBox";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { SiteNotice } from "@/components/SiteNotice";
import { cn } from "@/lib/utils";

/** Public navigation. "Your data" lives in the account menu, not here. */
/** `reload`: a page served by Functions (the blog), not a route of this app, so the link loads it in full. */
const NAV: { to: string; label: string; title?: string; wide?: boolean; reload?: boolean }[] = [
  { to: "/browse", label: "Browse" },
  { to: "/docs", label: "Docs" },
  { to: "/benchmarking", label: "Benchmarks", wide: true },
  { to: "/blog/", label: "Blog", reload: true },
  { to: "/about", label: "About" },
  { to: "/campaign", label: "Campaign", title: "Live progress of the reprocessing campaign" },
];

/**
 * A plain white bar: logo on the left, the links, the search and the account on the right. Benchmarks drops out of the
 * bar below lg so the search keeps its room; the footer links it.
 * Exactly one search input per page: the header search is hidden on pages that render their own
 * (home hero, /browse sticky bar, 404 page).
 */
const Navbar = ({ search = true }: { search?: boolean }) => {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const isHome = location.pathname === "/";
  const showSearch = search && !isHome && location.pathname !== "/browse";

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  const isActive = (to: string) => location.pathname === to || location.pathname.startsWith(to + "/");

  return (
    <header className={cn("site-navbar sticky top-0 z-40 bg-background", !isHome && "border-b border-border")}>
      <SiteNotice />
      <nav className="container-site h-14 flex items-center gap-6" aria-label="Main">
        {!isHome && (
          <Logo variant="lockup" theme="auto" height={24} />
        )}

        <div className="hidden md:flex items-center gap-5">
          {NAV.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              reloadDocument={l.reload}
              title={l.title}
              className={cn("text-[14px] transition-colors", l.wide && "hidden lg:inline", isActive(l.to) ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}
            >
              {l.label}
            </Link>
          ))}
        </div>

        <div className="flex-1" />

        <div className="hidden md:flex items-center gap-6">
          {showSearch && <SearchBox variant="compact" className="w-56 lg:w-64 xl:w-72" />}
          <AccountMenu className="navbar-account" />
        </div>

        <button
          type="button"
          className="md:hidden text-foreground p-1 rounded"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={open ? "Close menu" : "Open menu"}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </nav>

      {open && (
        <div className="md:hidden border-t border-border bg-background">
          <div className="container-site py-4 flex flex-col gap-3">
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
