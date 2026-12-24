// The ontology draft pages are static files that only listed accounts may read (functions/_shared/ontology.ts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mayReadOntology, ONTOLOGY_PAGE_HEADERS } from "../../functions/_shared/ontology";

describe("ontology draft pages", () => {
  it("are readable only by listed accounts", () => {
    expect(mayReadOntology("a", { ANALYTICS_ADMINS: "a, b" })).toBe(true);
    expect(mayReadOntology("c", { ANALYTICS_ADMINS: "a, b" })).toBe(false);
    expect(mayReadOntology(undefined, { ANALYTICS_ADMINS: "a" })).toBe(false);
    expect(mayReadOntology("a", {})).toBe(false);
  });

  it("use ONTOLOGY_READERS in place of the admin list when it is set", () => {
    expect(mayReadOntology("r", { ONTOLOGY_READERS: "r", ANALYTICS_ADMINS: "a" })).toBe(true);
    expect(mayReadOntology("a", { ONTOLOGY_READERS: "r", ANALYTICS_ADMINS: "a" })).toBe(false);
  });

  it("are routed through the function, so the static files are never served directly", () => {
    const routes = JSON.parse(readFileSync("public/_routes.json", "utf8")) as { include: string[]; exclude: string[] };
    expect(routes.include).toContain("/ontology");
    expect(routes.include).toContain("/ontology/*");
    expect(routes.exclude.some((p) => p.startsWith("/ontology"))).toBe(false);
  });

  it("are never cached or indexed", () => {
    expect(ONTOLOGY_PAGE_HEADERS["Cache-Control"]).toBe("private, no-store");
    expect(ONTOLOGY_PAGE_HEADERS["X-Robots-Tag"]).toContain("noindex");
    expect(readFileSync("public/robots.txt", "utf8")).toContain("Disallow: /ontology");
  });
});
