// Owner review 2026-12-14: every "?" on the site goes to a docs section that exists, and every docs page keeps the docs sidebar.
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }), useSignedIn: () => false }));

import Docs from "../pages/Docs";
import DocsMcp from "../pages/DocsMcp";
import DocsSearch from "../pages/DocsSearch";
import DocsProcessing from "../pages/DocsProcessing";
import DocsLabels from "../pages/DocsLabels";
import { DOCS_NAV, pageAnchors, START_SECTIONS } from "../lib/docs-nav";
import { FIELDS } from "../lib/cube";
import { LAYERS } from "../lib/find-api";

const PAGES: Record<string, () => JSX.Element> = {
  "/docs": Docs,
  "/docs/mcp": DocsMcp,
  "/docs/search": DocsSearch,
  "/docs/processing": DocsProcessing,
  "/docs/labels": DocsLabels,
};

function show(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [pathname] = path.split("#");
  const Page = PAGES[pathname];
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={pathname} element={<Page />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The ids rendered for a docs path: /docs shows one section at a time, so each of its sections is rendered by its hash. */
function renderedIds(pathname: string): Set<string> {
  const ids = new Set<string>();
  const hashes = pathname === "/docs" ? START_SECTIONS.map((s) => `#${s.id}`) : [""];
  for (const h of hashes) {
    const { container } = show(pathname + h);
    container.querySelectorAll("[id]").forEach((el) => ids.add(el.id));
    cleanup();
  }
  return ids;
}

/** Every "/docs…#anchor" the search page and its parts link to. */
function searchPageTargets(): string[] {
  const src = ["src/pages/Find.tsx", ...fs.readdirSync("src/components/find").map((f) => `src/components/find/${f}`)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const literal = [...src.matchAll(/["'`](\/docs[^"'`\s#]*#[\w-]+)["'`]/g)].map((m) => m[1]);
  return [...new Set([...literal, ...FIELDS.map((f) => f.doc), ...LAYERS.map((l) => l.doc)])];
}

afterEach(() => cleanup());

describe("docs links", { timeout: 60_000 }, () => {
  const rendered = new Map<string, Set<string>>();
  const ids = (p: string) => rendered.get(p) ?? rendered.set(p, renderedIds(p)).get(p)!;

  it("every section and anchor the sidebar lists exists on its page", () => {
    for (const page of DOCS_NAV) {
      const have = ids(page.to);
      for (const a of pageAnchors(page.to)) expect(have.has(a), `${page.to}#${a}`).toBe(true);
    }
  });

  it("every field's ? and every other ? on the search page points to an anchor that exists", () => {
    const targets = searchPageTargets();
    expect(targets.length).toBeGreaterThanOrEqual(20);
    for (const t of targets) {
      const [path, anchor] = t.split("#");
      expect(Object.keys(PAGES), t).toContain(path);
      expect(ids(path).has(anchor), t).toBe(true);
    }
    // each field has its own section on the labels page
    for (const f of FIELDS) expect(f.doc, f.key).toMatch(/^\/docs\/labels#/);
  });

  it("sample source explains the older tissue type and sample kind, and their links still land", () => {
    const { container } = show("/docs/labels");
    expect(container.querySelector("#sample-source")?.textContent ?? "").toMatch(/tissue_type.*sample_kind/s);
    for (const id of ["tissue-type", "sample-kind"]) expect(container.querySelector(`#${id}`), id).not.toBeNull();
  });

  it("every docs page keeps the sidebar, with every page listed and the current one marked", () => {
    for (const page of DOCS_NAV) {
      const { container } = show(page.to);
      const nav = container.querySelector('nav[aria-label="Docs"]');
      expect(nav, page.to).not.toBeNull();
      const links = [...nav!.querySelectorAll("a.docs-nav-page")].map((a) => a.getAttribute("href"));
      expect(links).toEqual(DOCS_NAV.map((p) => p.to));
      expect(nav!.querySelector('[aria-current="page"]')?.getAttribute("href"), page.to).toBe(page.to);
      // the current page's sections are listed under it
      expect(nav!.querySelectorAll(`a[href^="#"]`).length, page.to).toBeGreaterThanOrEqual(page.sections.length);
      cleanup();
    }
  });

  it("/docs marks the section it shows", () => {
    const { container } = show("/docs#api-keys");
    const nav = container.querySelector('nav[aria-label="Docs"]')!;
    expect(nav.querySelector('[aria-current="location"]')?.getAttribute("href")).toBe("#api-keys");
  });
});

describe("the assistant anchors", () => {
  it("/docs/mcp has a section for each assistant the home page shows, and the sidebar lists them", async () => {
    const { ASSISTANTS } = await import("../pages/Home");
    const { ASSISTANT_ANCHORS } = await import("../pages/DocsMcp");
    expect(ASSISTANT_ANCHORS.map((a) => a.name)).toEqual(ASSISTANTS.map((a) => a.name));
    const { container } = show("/docs/mcp");
    for (const a of ASSISTANT_ANCHORS) {
      const el = container.querySelector(`#${a.id}`);
      expect(el, a.id).not.toBeNull();
      expect(el!.querySelector("h3")?.textContent).toBe(a.name);
    }
    cleanup();
    // arriving at one assistant's anchor opens "Set it up" in the sidebar, with every assistant under it
    const nav = show("/docs/mcp#claude").container.querySelector('nav[aria-label="Docs"]')!;
    for (const a of ASSISTANT_ANCHORS) expect(nav.querySelector(`a[href="#${a.id}"]`), a.id).not.toBeNull();
    expect(nav.querySelector('[aria-current="location"]')?.getAttribute("href")).toBe("#claude");
  });
});
