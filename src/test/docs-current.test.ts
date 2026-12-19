// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PUBLIC_TOOL_NAMES } from "../../functions/mcp";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n"); // a Windows checkout (autocrlf) has CRLF line ends
const DOCS = [
  "src/pages/Docs.tsx",
  "src/pages/DocsMcp.tsx",
  "public/llms.txt",
  "README.md",
  "src/pages/Terms.tsx",
  "src/pages/DataLicense.tsx",
  "src/pages/KnownIssues.tsx",
];

describe("the docs are current", () => {
  // Owner: singlet.bio has arrived (no preview label), and only the website is cited.
  it("never mention a research preview, a preprint or Nature Methods", () => {
    for (const f of DOCS) expect(read(f), f).not.toMatch(/research preview|preprint|Nature Methods|bioRxiv/i);
  });

  it("do not offer the no-account endpoint as a way to start", () => {
    // Getting started is the connector with sign-in; /mcp/public appears only in the endpoint reference table.
    expect(read("src/pages/Docs.tsx")).not.toMatch(/mcp\/public|MCP_PUBLIC_URL/);
    expect(read("public/llms.txt")).not.toMatch(/mcp\/public/);
    const mcp = read("src/pages/DocsMcp.tsx");
    const body = mcp.slice(mcp.indexOf("export default function DocsMcp"));
    const ref = body.indexOf('id="endpoints"');
    expect(ref).toBeGreaterThan(0);
    const beforeRef = body.slice(0, ref);
    expect(beforeRef).not.toMatch(/MCP_PUBLIC_URL|mcp\/public|without an account|Try it/);
    expect(body).not.toMatch(/MCP_PUBLIC_URL|mcp\/public/);
  });

  it("list every MCP tool the server offers", () => {
    const mcp = read("src/pages/DocsMcp.tsx");
    const table = mcp.slice(mcp.indexOf("const TOOLS"), mcp.indexOf("export const ASSISTANT_ANCHORS"));
    const listed = new Set([...table.matchAll(/name: "([a-z_]+)"/g)].map((m) => m[1]));
    const served = new Set([...PUBLIC_TOOL_NAMES, "save_cohort"]);
    expect([...served].filter((t) => !listed.has(t))).toEqual([]);
    expect([...listed].filter((t) => !served.has(t))).toEqual([]);
  });

  it("give the setup for every client, and lead with the connector", () => {
    const mcp = read("src/pages/DocsMcp.tsx");
    // one anchored section per assistant the home page shows (its logos link to them), with Claude Code and Codex inside
    for (const id of ["claude", "chatgpt-codex", "cursor", "copilot"]) expect(mcp).toContain(`<Assistant id="${id}">`);
    for (const snippet of ["claudeCodeConfigNoKey", "codexConfigNoKey", "cursorConfigNoKey", "vscodeConfigNoKey"]) expect(mcp).toContain(`code={${snippet}}`);
    expect(read("src/lib/mcp-snippets.ts")).toContain("codex mcp add singlet --url ${MCP_URL}\ncodex mcp login singlet");
    const docs = read("src/pages/Docs.tsx");
    expect(docs.indexOf("Connect your AI assistant")).toBeLessThan(docs.indexOf("Use the Python or R package"));
    expect(docs.indexOf("Use the Python or R package")).toBeLessThan(docs.indexOf("Search on the website"));
  });

  it("cite the website with its author, name the lab, and point at /search rather than /browse", () => {
    for (const f of ["src/pages/Docs.tsx", "public/llms.txt", "src/pages/DataLicense.tsx"]) {
      expect(read(f), f).toMatch(/DeBruine, Z\. J\. singlet\.bio: public single-cell RNA-seq studies, reprocessed from raw reads\. https:\/\/singlet\.bio \((\$\{|\{|\d|YEAR)/);
    }
    for (const f of ["src/pages/Docs.tsx", "src/pages/DocsMcp.tsx", "README.md", "public/llms.txt"]) expect(read(f), f).toMatch(/DeBruine Lab at Grand Valley State University/);
    for (const f of DOCS) expect(read(f), f).not.toMatch(/to="\/browse|singlet\.bio\/browse|\bAlpha\b|\bBeta\b/);
  });

  it("do not name the storage format or say genotypes are not stored", () => {
    for (const f of DOCS) {
      expect(read(f), f).not.toMatch(/\.singlet(?![\w.-])|\.s1\b|\.1pz\b|\bpz2\b|read_1pz/);
      expect(read(f), f).not.toMatch(/(genotype|variant)[^.]{0,60}not stored/i);
    }
  });
});
