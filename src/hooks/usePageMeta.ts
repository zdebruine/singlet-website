import { useEffect } from "react";
import { SITE_BASE } from "@/lib/channel";

const SITE = SITE_BASE;
const SITE_NAME = "singlet.bio";
const DEFAULT_TITLE = "singlet.bio: public single-cell RNA-seq, reprocessed from raw reads";
const DEFAULT_DESC =
  "Public human single-cell RNA-seq studies from GEO, reprocessed from every read in SRA with one pipeline. Search in plain English, load a study in one line of Python or R, or connect Claude. Free, CC0 data, no account.";
const DEFAULT_IMAGE = `${SITE}/og-default.png`;

/** What a server render reports for the page's <head> (read by scripts/prerender.mjs). */
export interface SsrMeta {
  title: string;
  description: string;
  url: string;
  noindex: boolean;
  jsonLd: string | null;
  describedBy: string | null;
}

function setMeta(selector: string, attr: string, value: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement("meta");
    const [k, v] = selector.replace(/^meta\[/, "").replace(/\]$/, "").split("=");
    el.setAttribute(k, v.replace(/"/g, ""));
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

function setCanonical(href: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", "canonical");
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

/**
 * Per-route head metadata (client-side). Sets title, description, canonical and
 * the og:/twitter: equivalents. `path` should be the route path, e.g. "/docs".
 */
export function usePageMeta(opts: {
  title?: string;
  description?: string;
  path?: string;
  noindex?: boolean;
  /** Structured data for this route (schema.org). Removed when the route unmounts. */
  jsonLd?: Record<string, unknown> | null;
  /** URL of a JSON-LD document that describes this page's data (Croissant), as `<link rel="describedby">`. */
  describedBy?: string | null;
}) {
  const { title, description, path, noindex, jsonLd, describedBy } = opts;
  const jsonLdText = jsonLd ? JSON.stringify(jsonLd) : null;
  if (typeof document === "undefined") {
    (globalThis as { __SSR_META__?: SsrMeta | null }).__SSR_META__ = {
      title: title ? `${title} · ${SITE_NAME}` : DEFAULT_TITLE,
      description: description ?? DEFAULT_DESC,
      url: `${SITE}${path ?? "/"}`,
      noindex: !!noindex,
      jsonLd: jsonLdText,
      describedBy: describedBy ?? null,
    };
  }
  useEffect(() => {
    if (!describedBy) return;
    const el = document.createElement("link");
    el.rel = "describedby";
    el.type = "application/ld+json";
    el.href = describedBy;
    document.head.appendChild(el);
    return () => {
      el.remove();
    };
  }, [describedBy]);
  useEffect(() => {
    const id = "route-jsonld";
    let el = document.getElementById(id) as HTMLScriptElement | null;
    if (!jsonLdText) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("script");
      el.id = id;
      el.type = "application/ld+json";
      document.head.appendChild(el);
    }
    el.textContent = jsonLdText;
    return () => {
      document.getElementById(id)?.remove();
    };
  }, [jsonLdText]);
  useEffect(() => {
    const fullTitle = title ? `${title} · ${SITE_NAME}` : DEFAULT_TITLE;
    const desc = description ?? DEFAULT_DESC;
    const url = `${SITE}${path ?? window.location.pathname}`;
    document.title = fullTitle;
    setMeta('meta[name="description"]', "content", desc);
    setMeta('meta[property="og:title"]', "content", fullTitle);
    setMeta('meta[property="og:description"]', "content", desc);
    setMeta('meta[property="og:url"]', "content", url);
    setMeta('meta[property="og:site_name"]', "content", SITE_NAME);
    // TODO: switch study pages to /og/:gse.png once a Pages-compatible PNG renderer is available.
    setMeta('meta[property="og:image"]', "content", DEFAULT_IMAGE);
    setMeta('meta[name="twitter:title"]', "content", fullTitle);
    setMeta('meta[name="twitter:description"]', "content", desc);
    setMeta('meta[name="twitter:image"]', "content", DEFAULT_IMAGE);
    setCanonical(url);
    const robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (noindex) {
      setMeta('meta[name="robots"]', "content", "noindex, follow");
    } else if (robots) {
      robots.remove();
    }
  }, [title, description, path, noindex]);
}

export default usePageMeta;
