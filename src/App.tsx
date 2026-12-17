import { Suspense, useEffect, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { usePageTracking } from "@/lib/analytics";
import { lazyRoute } from "@/lib/lazy-route";
import { seedLandingQueries } from "@/lib/snapshot";
import { browseToSearch } from "@/lib/search-routing";
import Index from "./pages/Index.tsx";

// Every other page is fetched when it is first opened.
const AiSearch = lazyRoute(() => import("./pages/AiSearch.tsx"));
const NotFound = lazyRoute(() => import("./pages/NotFound.tsx"));
const Docs = lazyRoute(() => import("./pages/Docs.tsx"));
const DocsMcp = lazyRoute(() => import("./pages/DocsMcp.tsx"));
const DocsSearch = lazyRoute(() => import("./pages/DocsSearch.tsx"));
const DocsProcessing = lazyRoute(() => import("./pages/DocsProcessing.tsx"));
const DocsLabels = lazyRoute(() => import("./pages/DocsLabels.tsx"));
const Search = lazyRoute(() => import("./pages/Find.tsx"));
const Analyze = lazyRoute(() => import("./pages/Analyze.tsx"));
const AnalyzeConnect = lazyRoute(() => import("./pages/AnalyzeConnect.tsx"));
const StudyDetail = lazyRoute(() => import("./pages/StudyDetail.tsx"));
const SampleRedirect = lazyRoute(() => import("./pages/SampleRedirect.tsx"));
const DataLicense = lazyRoute(() => import("./pages/DataLicense.tsx"));
const Terms = lazyRoute(() => import("./pages/Terms.tsx"));
const Privacy = lazyRoute(() => import("./pages/Privacy.tsx"));
const SplicePatternSpec = lazyRoute(() => import("./pages/SplicePatternSpec.tsx"));
const KnownIssues = lazyRoute(() => import("./pages/KnownIssues.tsx"));
const RecurringContrasts = lazyRoute(() => import("./pages/RecurringContrasts.tsx"));
const Compare = lazyRoute(() => import("./pages/Compare.tsx"));
const GpuEngine = lazyRoute(() => import("./pages/GpuEngine.tsx"));
const PlotGallery = lazyRoute(() => import("./pages/PlotGallery.tsx"));
const CampaignGate = lazyRoute(() => import("./pages/CampaignGate.tsx"));
const Benchmarking = lazyRoute(() => import("./pages/Benchmarking.tsx"));
const BenchmarkDetail = lazyRoute(() => import("./pages/BenchmarkDetail.tsx"));
const AuthCallback = lazyRoute(() => import("./pages/AuthCallback.tsx"));
const Account = lazyRoute(() => import("./pages/Account.tsx"));
const Brand = lazyRoute(() => import("./pages/Brand.tsx"));
const AdminAnalytics = lazyRoute(() => import("./pages/AdminAnalytics.tsx"));
const AdminMcp = lazyRoute(() => import("./pages/AdminMcp.tsx"));
const HpcOps = lazyRoute(() => import("./pages/HpcOps.tsx"));
const CohortDetail = lazyRoute(() => import("./pages/CohortDetail.tsx"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Client errors (4xx) will not change on retry; give transient failures one more go.
      retry: (failureCount, error) => {
        const status = (error as { status?: number } | null)?.status;
        if (status && status >= 400 && status < 500) return false;
        return failureCount < 1;
      },
    },
  },
});

// The home page paints from the build-time snapshot, then refetches (src/lib/snapshot.ts).
seedLandingQueries(queryClient);

/** Route-level error boundary that resets whenever the URL changes. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  return <ErrorBoundary resetKey={pathname + search}>{children}</ErrorBoundary>;
}

/** /series/:gse → /study/:gse (the edge also 301s this; this covers client-side nav). */
function SeriesRedirect() {
  const { gseId } = useParams<{ gseId: string }>();
  return <Navigate to={`/study/${(gseId ?? "").toUpperCase()}`} replace />;
}

/** /browse was the study catalog; /search finds studies too (src/lib/search-routing.ts). */
function BrowseRedirect() {
  const { search } = useLocation();
  return <Navigate to={browseToSearch(search)} replace />;
}

/** /cells was the first cell search; its links land on /search with the same question or filter. */
function CellsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/search${search}`} replace />;
}

/**
 * /data (which had absorbed /about) became /docs/processing, its labels row /docs/labels and its citation the home page's
 * (owner, 2026-12-11). Old anchors of both land on the row that now holds them.
 */
const DATA_ANCHORS: Record<string, string> = {
  cite: "/#cite",
  labels: "/docs/labels",
  qc: "/docs/processing#qc",
  made: "/docs/processing#made",
  processing: "/docs/processing#made",
  references: "/docs/processing#made",
  protocol: "/docs/processing#made",
  sources: "/docs/processing#made",
  status: "/docs/processing#made",
  layers: "/docs/processing#layers",
  file: "/docs/processing#layers",
  who: "/docs/processing#who",
};
function DataRedirect() {
  const { hash } = useLocation();
  return <Navigate to={DATA_ANCHORS[decodeURIComponent(hash.slice(1))] ?? "/docs/processing"} replace />;
}

/** External redirect (notebooks live on GitHub). */
function ExternalRedirect({ href }: { href: string }) {
  useEffect(() => {
    window.location.replace(href);
  }, [href]);
  return null;
}

/** Website analytics: one page view per route (src/lib/analytics.ts). */
function PageTracking() {
  usePageTracking();
  return null;
}

/** Reset scroll on route change, except when navigating to a hash. */
function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

const NOTEBOOKS_URL = "https://github.com/Singlet-Bio/singlet/tree/main/notebooks";

/** Shown for the moment a page's code is on its way: the page ground, so nothing flashes. */
const RouteFallback = () => <div className="min-h-screen bg-background" aria-busy="true" />;

/** Providers that do not depend on the router. */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        {children}
      </TooltipProvider>
    </QueryClientProvider>
  );
}

/**
 * Pages written into the build as HTML (scripts/prerender.mjs), each with the loader that must finish before it renders.
 * Only pages whose content does not depend on the visitor or the query string belong here.
 */
export const PRERENDER: Record<string, () => Promise<void>> = {
  "/": async () => {},
  "/docs": Docs.preload,
  "/docs/mcp": DocsMcp.preload,
  "/docs/search": DocsSearch.preload,
  "/docs/processing": DocsProcessing.preload,
  "/docs/labels": DocsLabels.preload,
  "/known-issues": KnownIssues.preload,
  "/data-license": DataLicense.preload,
  "/terms": Terms.preload,
  "/privacy": Privacy.preload,
};

/** Everything inside the router: BrowserRouter in the browser (below), StaticRouter when prerendering (entry-server.tsx). */
export const AppRoutes = () => (
  <>
        <ScrollToTop />
        <PageTracking />
        <AuthProvider>
          <RouteBoundary>
           <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/browse" element={<BrowseRedirect />} />
              <Route path="/search" element={<Search />} />
              <Route path="/analyze" element={<Analyze />} />
              <Route path="/analyze/connect" element={<AnalyzeConnect />} />
              <Route path="/cells" element={<CellsRedirect />} />
              <Route path="/ai-search" element={<AiSearch />} />
              <Route path="/quickstart" element={<Navigate to="/#get-started" replace />} />
              <Route path="/study/:gse" element={<StudyDetail />} />
              <Route path="/docs" element={<Docs />} />
              <Route path="/docs/mcp" element={<DocsMcp />} />
              <Route path="/docs/search" element={<DocsSearch />} />
              <Route path="/docs/processing" element={<DocsProcessing />} />
              <Route path="/docs/labels" element={<DocsLabels />} />
              <Route path="/start" element={<Navigate to="/#get-started" replace />} />
              <Route path="/fast-search" element={<Navigate to="/docs/search" replace />} />
              <Route path="/data" element={<DataRedirect />} />
              <Route path="/ai-ready" element={<Navigate to="/docs/labels" replace />} />
              <Route path="/about" element={<DataRedirect />} />
              <Route path="/brand" element={<Brand />} />
              <Route path="/known-issues" element={<KnownIssues />} />
              <Route path="/contrasts" element={<RecurringContrasts />} />
              <Route path="/compare" element={<Compare />} />
              <Route path="/gpu-engine" element={<GpuEngine />} />
              <Route path="/plot-gallery" element={<PlotGallery />} />
              <Route path="/campaign/:token" element={<CampaignGate />} />
              <Route path="/benchmarking" element={<Benchmarking />} />
              <Route path="/benchmarking/:capability" element={<BenchmarkDetail />} />

              {/* Accessions */}
              <Route path="/series/:gseId" element={<SeriesRedirect />} />
              <Route path="/sample/:gsmId" element={<SampleRedirect />} />

              {/* Sign-in round-trip (Google / GitHub) + account page */}
              <Route path="/auth/callback" element={<AuthCallback />} />
              <Route path="/auth" element={<Navigate to="/auth/callback" replace />} />
              <Route path="/account" element={<Account />} />
              <Route path="/admin/analytics" element={<AdminAnalytics />} />
              <Route path="/admin/mcp" element={<AdminMcp />} />
              <Route path="/c/:id" element={<CohortDetail />} />
              {/* "Your data" (private projects and workspaces) is off the site (owner, 2026-12-14); the API, tables and files stay. */}
              <Route path="/my-data" element={<Navigate to="/account" replace />} />
              <Route path="/projects/:id" element={<Navigate to="/account" replace />} />
              <Route path="/p/:projectId/:studyId" element={<Navigate to="/account" replace />} />
              <Route path="/workspaces/:slug" element={<Navigate to="/account" replace />} />
              <Route path="/join/:token" element={<Navigate to="/account" replace />} />

              {/* Legal + technical reference (linked from footer / docs) */}
              <Route path="/data-license" element={<DataLicense />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/specs/splice-patterns" element={<SplicePatternSpec />} />
              {/* Owner-only HPC dashboard (the API checks for an admin). Route matching ignores case, so /HPC-dashboard works. */}
              <Route path="/hpc-dashboard" element={<HpcOps />} />

              {/* Retired routes → their new home */}
              <Route path="/download" element={<Navigate to="/docs#install" replace />} />
              <Route path="/docs/access" element={<Navigate to="/docs" replace />} />
              <Route path="/docs/data-objects" element={<Navigate to="/docs#singlet-file" replace />} />
              <Route path="/byod" element={<Navigate to="/docs#pipeline" replace />} />
              <Route path="/pipeline" element={<Navigate to="/docs/processing#made" replace />} />
              <Route path="/notebooks" element={<ExternalRedirect href={NOTEBOOKS_URL} />} />
              <Route path="/benchmarks" element={<Navigate to="/benchmarking" replace />} />
              <Route path="/blog" element={<Navigate to="/" replace />} />
              <Route path="/blog/*" element={<Navigate to="/" replace />} />
              <Route path="/validation" element={<Navigate to="/benchmarking" replace />} />
              <Route path="/atlas-docs" element={<Navigate to="/docs" replace />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/invest" element={<Navigate to="/" replace />} />
              <Route path="/invest/*" element={<Navigate to="/" replace />} />
              <Route path="/pricing" element={<Navigate to="/" replace />} />
              <Route path="/enterprise" element={<Navigate to="/" replace />} />
              <Route path="/intelligence" element={<Navigate to="/" replace />} />
              <Route path="/target-explorer" element={<Navigate to="/" replace />} />
              <Route path="/gene-programs" element={<Navigate to="/" replace />} />
              <Route path="/dev-progress" element={<Navigate to="/" replace />} />
              <Route path="/beta" element={<Navigate to="/" replace />} />
              <Route path="/beta/*" element={<Navigate to="/" replace />} />

              <Route path="*" element={<NotFound />} />
            </Routes>
           </Suspense>
          </RouteBoundary>
        </AuthProvider>
  </>
);

const App = () => (
  <AppProviders>
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  </AppProviders>
);

export default App;
