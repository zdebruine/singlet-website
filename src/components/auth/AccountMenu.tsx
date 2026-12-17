import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CircleUserRound, KeyRound, Loader2, LogOut, UserRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UsageMeter } from "@/components/UsageMeter";
import { cn } from "@/lib/utils";
import { useAuth } from "./AuthProvider";

/** Nav slot: "Sign in" when anonymous, a small account popover when signed in. */
export function AccountMenu({ className, variant = "nav" }: { className?: string; variant?: "nav" | "menu" }) {
  const { user, loading, signOut, openSignIn } = useAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  // A stale error shouldn't greet the next opening; nor should the popover
  // spring back open if the visitor signs in again without a reload.
  useEffect(() => {
    if (!open) setSignOutError(null);
  }, [open]);
  useEffect(() => {
    if (!user) setOpen(false);
  }, [user]);

  const handleSignOut = async () => {
    setSignOutError(null);
    setSigningOut(true);
    const ok = await signOut();
    setSigningOut(false);
    if (ok) setOpen(false);
    else setSignOutError("Couldn't sign out. Check your connection and try again.");
  };

  if (loading) {
    return <span className={cn("inline-block h-4 w-12 rounded bg-secondary animate-pulse", className)} aria-hidden="true" />;
  }

  if (!user) {
    return (
      <span className={cn("inline-flex items-center gap-4", variant === "menu" && "flex-col items-start gap-3")}>
        <button
          type="button"
          onClick={() => openSignIn()}
          aria-label="Sign in"
          title="Sign in"
          className={cn("inline-flex items-center gap-2 rounded-full text-muted-foreground hover:text-foreground transition-colors", className)}
        >
          <CircleUserRound size={26} strokeWidth={1.5} />
          {variant === "menu" && <span className="text-[14px]">Sign in</span>}
        </button>
      </span>
    );
  }

  const email = user.email ?? user.displayName ?? "Signed in";
  const initial = (user.displayName?.[0] ?? user.email?.[0] ?? "?").toUpperCase();

  return (
    <span className={cn("inline-flex items-center gap-4", variant === "menu" && "flex-col items-start gap-3")}>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-2 rounded px-1 text-[13px] text-muted-foreground hover:text-foreground transition-colors",
            className,
          )}
          aria-label={`Account: ${email}`}
        >
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt="" width={24} height={24} className="h-6 w-6 rounded-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
              {initial}
            </span>
          )}
          {variant === "menu" && <span className="truncate max-w-[220px]">{email}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0 rounded border-border">
        <div className="px-3 py-2.5 border-b border-border">
          <p className="text-[12px] text-muted-foreground">Signed in as</p>
          <p className="text-[13px] font-medium text-foreground truncate" title={email}>
            {email}
          </p>
        </div>
        <UsageMeter className="px-3 py-2.5" />
        <div className="border-t border-border p-1.5 space-y-0.5">
          <Link to="/account" onClick={() => setOpen(false)} className="btn-ghost w-full justify-start">
            <UserRound size={14} />
            Account
          </Link>
          <Link to="/account#api-keys" onClick={() => setOpen(false)} className="btn-ghost w-full justify-start">
            <KeyRound size={14} />
            API keys
          </Link>
          <button type="button" onClick={() => void handleSignOut()} disabled={signingOut} className="btn-ghost w-full justify-start">
            {signingOut ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />}
            Sign out
          </button>
          {signOutError && (
            <p role="alert" className="px-2 pb-1 text-[12px] leading-snug text-destructive">
              {signOutError}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
    </span>
  );
}

export default AccountMenu;
