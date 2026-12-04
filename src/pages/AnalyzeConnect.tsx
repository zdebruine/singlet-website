/**
 * /analyze/connect — the account's connected machines. A machine joins by running `singlet-connect` with a one-time pairing code
 * shown here; it then holds an outbound connection to the relay, reports its cores, memory, GPUs and scheduler, and runs library
 * tools as the user. No port is opened and singlet.bio stores no credential for the machine.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Cpu, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePageMeta } from "@/hooks/usePageMeta";
import { listConnected, type ConnectedTargetRow } from "@/lib/workspace/targets";

interface Pairing {
  code: string;
  target: string;
  label: string;
  expires_in_s: number;
  relay: string;
}

export default function AnalyzeConnect() {
  usePageMeta({ title: "Connected machines — singlet.bio", description: "Connect your own machine to run analyses of atlas cells.", noindex: true });
  const { user, loading, openSignIn } = useAuth();
  const [rows, setRows] = useState<ConnectedTargetRow[]>([]);
  const [label, setLabel] = useState("");
  const [pair, setPair] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(() => {
    listConnected()
      .then((r) => {
        setRows(r.targets);
        if (r.message) setErr(r.message);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (user) refresh();
  }, [user, refresh]);
  // while a code is open, look for the machine to arrive every few seconds
  useEffect(() => {
    if (!pair) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [pair, refresh]);
  const arrived = pair ? rows.find((r) => r.target === pair.target && r.paired) : null;

  const newCode = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/workspace/targets/pair", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ label }) });
      const j = (await r.json()) as Pairing & { message?: string };
      if (!r.ok) throw new Error(j.message ?? `The relay answered ${r.status}.`);
      setPair(j);
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (t: string) => {
    await fetch(`/api/workspace/targets/${t}/revoke`, { method: "POST", credentials: "same-origin" });
    refresh();
  };

  const cmd = pair ? `singlet-connect run --relay ${pair.relay} --code ${pair.code} --label "${pair.label}"` : "";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar search={false} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <p className="mb-1 text-[13px]">
          <Link to="/analyze" className="text-primary hover:underline">
            ← Analyze cells
          </Link>
        </p>
        <h1 className="mb-2">Connected machines</h1>
        <p className="mb-6 text-muted-foreground">
          Analyses too large for this browser run on a machine you connect: a laptop, a workstation, a cluster login node or a cloud VM. The machine connects outward to singlet.bio, reads cells straight from the public data host, and runs only tools from the workspace library, as you.
        </p>
        {loading ? null : !user ? (
          <div className="rounded-md border border-border p-4">
            <p className="mb-3">Sign in to connect a machine. Everything else in the workspace works without an account.</p>
            <button type="button" className="h-9 rounded-md bg-primary px-4 text-primary-foreground" onClick={() => openSignIn()}>
              Sign in
            </button>
          </div>
        ) : (
          <>
            <section className="mb-8 rounded-md border border-border p-4" aria-labelledby="pair-h">
              <h2 id="pair-h" className="mb-2" style={{ fontSize: 17, lineHeight: "24px" }}>
                Connect a machine
              </h2>
              <div className="flex flex-wrap gap-2">
                <input className="h-9 min-w-[200px] flex-1 rounded-md border border-input bg-background px-2" placeholder="Name, for example lab-workstation" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Machine name" />
                <button type="button" className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-4 text-primary-foreground disabled:opacity-60" disabled={busy} onClick={newCode}>
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Get a pairing code
                </button>
              </div>
              {err && <p className="mt-2 text-[13px] text-destructive">{err}</p>}
              {pair && (
                <div className="mt-4 grid gap-2">
                  <p className="text-[13px] text-muted-foreground">On the machine, run this within {Math.round(pair.expires_in_s / 60)} minutes. The code works once.</p>
                  <div className="flex items-start gap-2 rounded-md bg-muted p-3 font-mono text-[12.5px]">
                    <code className="flex-1 break-all">{cmd}</code>
                    <button type="button" aria-label="Copy command" onClick={() => navigator.clipboard?.writeText(cmd)} className="text-muted-foreground hover:text-foreground">
                      <Copy className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="text-[13px]" aria-live="polite">
                    {arrived ? (
                      <span className="text-primary">{arrived.label} is connected.</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for the machine
                      </span>
                    )}
                  </p>
                  <p className="text-[12px] text-muted-foreground">After the first run the machine reconnects with `singlet-connect run` alone. `singlet-connect log` shows every job it ran; `singlet-connect forget` disconnects it.</p>
                </div>
              )}
            </section>

            <section aria-labelledby="list-h">
              <h2 id="list-h" className="mb-2" style={{ fontSize: 17, lineHeight: "24px" }}>
                Your machines
              </h2>
              {rows.length === 0 ? (
                <p className="text-muted-foreground">None yet.</p>
              ) : (
                <ul className="grid gap-2">
                  {rows.map((r) => (
                    <li key={r.target} className="rounded-md border border-border p-3 text-[13.5px]">
                      <div className="flex items-center gap-2">
                        <Cpu className="h-4 w-4" />
                        <span className="font-medium">{r.label}</span>
                        <span className={`h-2 w-2 rounded-full ${r.connected ? "bg-primary" : "bg-muted-foreground"}`} aria-hidden />
                        <span className="text-muted-foreground">{r.connected ? "connected" : r.paired ? "offline" : "waiting for pairing"}</span>
                        <button type="button" className="ml-auto text-[12.5px] text-muted-foreground underline hover:text-foreground" onClick={() => revoke(r.target)}>
                          Forget
                        </button>
                      </div>
                      {r.env && (
                        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[12.5px] sm:grid-cols-3">
                          <div>
                            <dt className="inline text-muted-foreground">System </dt>
                            <dd className="inline">{r.env.os ?? "?"}</dd>
                          </div>
                          <div>
                            <dt className="inline text-muted-foreground">Cores </dt>
                            <dd className="inline">{r.env.cores ?? "?"}</dd>
                          </div>
                          <div>
                            <dt className="inline text-muted-foreground">Memory </dt>
                            <dd className="inline">{r.env.mem_gb ?? "?"} GB</dd>
                          </div>
                          <div>
                            <dt className="inline text-muted-foreground">GPUs </dt>
                            <dd className="inline">{r.env.gpus?.length ? r.env.gpus.map((g) => `${g.count}× ${g.model}`).join(", ") : "none"}</dd>
                          </div>
                          <div>
                            <dt className="inline text-muted-foreground">Scheduler </dt>
                            <dd className="inline">{r.env.scheduler?.type ?? "none"}</dd>
                          </div>
                          <div>
                            <dt className="inline text-muted-foreground">Data host </dt>
                            <dd className="inline">{r.env.net?.data_host_mbps ? `${Math.round(r.env.net.data_host_mbps)} Mb/s` : "?"}</dd>
                          </div>
                          <div className="col-span-full">
                            <dt className="inline text-muted-foreground">Tools </dt>
                            <dd className="inline">{(r.env.library?.tools ?? []).join(", ") || "none"}</dd>
                          </div>
                        </dl>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
