/**
 * Build-time rendering of the pages listed in App.tsx PRERENDER (scripts/prerender.mjs runs this after the browser
 * build). It renders the same tree as the browser, under a StaticRouter, and reports the page's head metadata.
 */
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { AppProviders, AppRoutes, PRERENDER } from "./App";
import type { SsrMeta } from "./hooks/usePageMeta";

export const routes = Object.keys(PRERENDER);

export async function render(url: string): Promise<{ html: string; meta: SsrMeta | null }> {
  await PRERENDER[url]?.();
  const sink = globalThis as { __SSR_META__?: SsrMeta | null };
  sink.__SSR_META__ = null;
  const html = renderToString(
    <AppProviders>
      <StaticRouter location={url}>
        <AppRoutes />
      </StaticRouter>
    </AppProviders>
  );
  return { html, meta: sink.__SSR_META__ ?? null };
}
