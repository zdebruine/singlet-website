import { Link } from "react-router-dom";
import { Logo } from "@/components/Logo";
import { DocsFrame } from "@/components/site/docs-shell";
import { CodeBlock } from "@/components/CodeBlock";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePageMeta } from "@/hooks/usePageMeta";
import { DATA_BASE, EXAMPLE_GSE, GITHUB_ISSUES } from "@/lib/install-snippets";
import { SITE_BASE } from "@/lib/channel";
import {
  MCP_PUBLIC_URL,
  MCP_URL,
  claudeCodeConfig,
  claudeCodeConfigNoKey,
  codexConfigNoKey,
  cursorConfig,
  cursorConfigNoKey,
  vscodeConfig,
  vscodeConfigNoKey,
} from "@/lib/mcp-snippets";

const KEY = "sk_live_…";
const DATA_HOST = DATA_BASE.replace("https://", "");
const SITE_HOST = SITE_BASE.replace("https://", "");
/** Example studies: they must be served by the current catalog. */
const GSE = EXAMPLE_GSE;
const GSM = "GSM8866101";
const GSE_2 = "GSE138867";

const EXAMPLES: { ask: string; tools: string; gets: string }[] = [
  {
    ask: "Give me female CD8 T cells from lung adenocarcinoma, and how much GZMB and PDCD1 they express.",
    tools: "search_cells, export_cells",
    gets: "The count, the studies and samples, a download link to a zip of those cells' gene counts with their labels, and per cell type the mean and fraction expressing of each gene.",
  },
  {
    ask: "Find mouse brain studies with at least 20,000 cells.",
    tools: "search_datasets",
    gets: "A ranked list of studies with a one-line reason each and the loader command.",
  },
  {
    ask: `Is ${GSE} usable for an RNA velocity analysis?`,
    tools: "assess_study",
    gets: "What is in the file, sample counts, QC, missing metadata and a yes/no on intron-aware layers.",
  },
  {
    ask: `What does the QC look like for ${GSE}?`,
    tools: "get_sample_qc",
    gets: "Per-sample cells, UMI, genes, mapping and mito for the approved samples.",
  },
  {
    ask: `Does ${GSE} have splice junctions? How do I read them in R?`,
    tools: "get_modalities",
    gets: "Every layer the samples carry, such as splicing and immune receptor genes, with the Python and R line that reads each one.",
  },
  {
    ask: `Get me just ${GSM}'s counts from ${GSE}, not the whole study.`,
    tools: "get_partial_download",
    gets: "A byte range, a curl command and a Python snippet that fetch that one part.",
  },
  {
    ask: `Which cells in ${GSE} have more than 5,000 UMIs? Give me just their counts.`,
    tools: "find_cells, slice_cells",
    gets: "The matching cells as column runs per sample, then the byte ranges that cover just those cells' matrix chunks.",
  },
  {
    ask: `What was compared in ${GSE}, and which contrasts can I test?`,
    tools: "get_design, find_contrasts",
    gets: "The study's factors, levels and units, and the test-versus-reference contrasts it supports, each graded and marked as a model-curated candidate until confirmed.",
  },
  {
    ask: `Find healthy control studies that match ${GSE}.`,
    tools: "find_matched_controls",
    gets: "Candidate studies with the reason they match, plus caveats about study-level labels.",
  },
  {
    ask: "Compare lung samples treated with dexamethasone to their vehicle controls.",
    tools: "build_contrast",
    gets: "The two groups, the studies that hold both, a suggested control when one side is left open, and the fields where the groups differ.",
  },
  {
    ask: `Compare ${GSE} and ${GSE_2}: what would confound merging them?`,
    tools: "compare_studies",
    gets: "A side-by-side table and an explicit list of the fields where they disagree.",
  },
  {
    ask: "Save these studies as a cohort called 'lung controls'.",
    tools: "save_cohort",
    gets: "A cohort in your account, pinned to the current catalog, that you can share by link or load from Python and R.",
  },
  {
    ask: "Give me a script that downloads every human PBMC study in the atlas.",
    tools: "export_manifest",
    gets: "A ready-to-run script (or TSV/JSON/Python/R), the study count and the total download size.",
  },
];

/** Every tool the server lists (functions/mcp.ts, _shared/cells/mcp.ts, _shared/mcp-design.ts), with a one-line purpose. */
const TOOLS: { name: string; input: string; returns: string }[] = [
  { name: "search_cells", input: "where? / question?, include_low_qc?, limit?, offset?", returns: "Counts and locates cells across the atlas by cell type, sex, ancestry, tissue, disease, stage, assay and more; ontology terms match their descendants." },
  { name: "export_cells", input: "where? / question?, include_low_qc?, genes?, max_cells?, modality?, cursor?", returns: "A plain download link (no account needed) to the matching cells as a 10x-style zip with each cell's labels; up to 10,000 cells from 10 studies a link. With up to 20 genes, also each gene's mean and fraction expressing per cell type." },
  { name: "get_cells_page", input: "where? / question?, include_low_qc?, page_cells?, cursor?, modalities?", returns: "One page (up to 10,000 cells) of the cells a search matches, with the byte ranges of their matrix chunks; singlet.atlas.gather turns it into AnnData." },
  { name: "list_cell_fields", input: "fields?", returns: "Every field search_cells accepts, with its ontology, coverage and most common values." },
  { name: "search_datasets", input: "query, interpret?, level?, limit?, page?, organism?, tissue?, disease?, assay?, min_cells?, cell_type_label?, sex_genetic?, ancestry_genetic?, sample_source?, suspension_type?, tissue_type?, tumor_sample_type?, cell_line?, include_unbuilt?, include_low_qc?, include_unclassified?", returns: "Studies or samples matching a question or filters, each with the reason it matched, the download link and loaders." },
  { name: "get_study", input: "gse_id, known_rev?", returns: "Everything known about one study: title, abstract, groups, conditions, samples, file link and loaders." },
  { name: "assess_study", input: "gse_id, purpose?", returns: "A deterministic usability report: what the files contain, QC, missing metadata and fit checks for your purpose." },
  { name: "get_sample_qc", input: "gse_id, gsm_ids?, known_rev?", returns: "Per-sample QC read from the study's own files, with study totals and warnings." },
  { name: "get_modalities", input: "gse_id, gsm_id?, modalities?, known_rev?", returns: "What the samples carry beyond gene counts, with the Python and R line that reads each layer." },
  { name: "get_download_url", input: "gse_id, include_samples?, modalities?, limit?, after?", returns: "The study's download link, size and one-line Python and R loaders." },
  { name: "list_bundle_files", input: "gse_id, gsm_id?, detail?, modalities?, limit?, after?, known_rev?", returns: "Every part of a study's samples with its size." },
  { name: "get_partial_download", input: "gse_id, gsm_id, file?, modalities?, known_rev?", returns: "The URL and byte range of one part of one sample, with curl and Python." },
  { name: "find_cells", input: "gse_ids? / gsm_ids? / sample_filter?, cell_filter?, cell_labels?, limit_samples?, max_runs_per_sample?, after?", returns: "Within chosen samples, the cells matching per-cell statistics or labels, as column runs." },
  { name: "slice_cells", input: "gse_id, gsm_id, file?, runs? / indices? / range?, max_ranges?, modalities?", returns: "The byte ranges that cover just those cells in a sample's count matrices." },
  { name: "resolve_features", input: "indices, pack? / gse_id, gsm_id, file?, axis?", returns: "Feature names for matrix row numbers (or barcodes for column numbers)." },
  { name: "find_matched_controls", input: "gse_id, min_samples?, same_assay?, tissue?, include_unclassified?", returns: "Candidate control studies for a study, with reasons and caveats." },
  { name: "build_contrast", input: "a, b?, scope?, names?, include_low_qc?, limit?", returns: "Two groups of samples from any two filters: whether they meet within one study or only across studies, every control the first group has (best first, each with its caveats and counts), whether the same donor is on both sides, curated contrasts that match, and the fields where the groups differ." },
  { name: "compare_studies", input: "gse_ids (2 to 8)", returns: "A side-by-side comparison and the fields where the studies differ." },
  { name: "get_design", input: "study", returns: "A study's curated experimental design: factors, levels, units and the contrasts it supports." },
  { name: "find_contrasts", input: "factor_type?, term?, tissue?, min_grade?, status?, include_candidate?, limit?", returns: "Test-versus-reference contrasts across curated designs. Designs are model-curated candidates until confirmed; pass include_candidate to search them." },
  { name: "get_contrast", input: "id", returns: "One contrast in full: arms, grade, replication unit, counts, pairing and confound flags." },
  { name: "get_sample_status", input: "study? / sample?, limit?", returns: "Where samples stand in processing, with the counts link once available." },
  { name: "export_manifest", input: "query? / filters? / gse_ids?, include_low_qc?, format", returns: "A download manifest or script (TSV, JSON, curl, wget, Python or R) for up to 2,000 studies." },
  { name: "get_cohort", input: "id, token?", returns: "A saved, version-pinned cohort and its studies. A share-link token (sco_…) opens a link cohort." },
  { name: "save_cohort", input: "name, gse_ids, notes?, visibility?, workspace_id?", returns: "Saves up to 2,000 studies as a cohort in your account, pinned to the current catalog." },
  { name: "get_atlas_stats", input: "none", returns: "The live atlas size: studies, usable samples and cells in published files." },
];

function Section({ id, title, children, collapsible }: { id: string; title: string; children: React.ReactNode; collapsible?: boolean }) {
  if (collapsible) {
    return (
      <details id={id} className="pb-6 mb-6 border-b border-border scroll-mt-20">
        <summary className="cursor-pointer text-[20px] font-semibold">{title}</summary>
        <div className="mt-4">{children}</div>
      </details>
    );
  }
  return (
    <section id={id} className="pb-12 mb-12 border-b border-border scroll-mt-20">
      <h2 className="mb-4">{title}</h2>
      {children}
    </section>
  );
}

export default function DocsMcp() {
  usePageMeta({
    title: "Use singlet.bio from your AI assistant",
    description: "Connect Claude, Claude Code, Codex, ChatGPT, Cursor or VS Code to singlet.bio: find cells and studies, check QC, and get the data as a download link or loading code. Sign in with Google or GitHub; downloads need no account.",
    path: "/docs/mcp",
  });
  const signIn = <>Sign in to {SITE_HOST} with Google or GitHub when the browser opens. The first sign-in creates your free account.</>;

  return (
    <DocsFrame>
        <article className="prose-doc max-w-[760px]">
          <Logo variant="mark" height={28} link={false} className="docs-brand-mark mb-4" />
          <h1 className="text-[36px] md:text-[42px] mb-3">Ask your AI assistant for single-cell data</h1>
          <p className="text-lg text-muted-foreground">
            Connect singlet.bio to the assistant you already use. It finds cells and studies across the atlas, checks QC, and hands
            you the data as a download link or as Python and R code.
          </p>
          <p className="text-sm text-muted-foreground">
            <strong className="text-foreground">Contact:</strong>{" "}
            <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer">
              GitHub Issues
            </a>{" "}
            for support, bugs and questions about the connector · <Link to="/privacy">Privacy policy</Link>
          </p>

          <Section id="setup" title="Set it up">
            <ol>
              <li>Add the connector address to your app, or run one command (steps below).</li>
              <li>Sign in with Google or GitHub. The first sign-in creates your free singlet.bio account; there is no key to copy.</li>
              <li>Ask for cells, studies or QC in your conversation.</li>
            </ol>
            <CodeBlock label="connector address" code={MCP_URL} />
            <Tabs defaultValue="claude" className="mt-6">
              <TabsList className="flex-wrap h-auto">
                <TabsTrigger value="claude">Claude</TabsTrigger>
                <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
                <TabsTrigger value="codex">Codex</TabsTrigger>
                <TabsTrigger value="chatgpt">ChatGPT</TabsTrigger>
                <TabsTrigger value="cursor">Cursor</TabsTrigger>
                <TabsTrigger value="vscode">VS Code</TabsTrigger>
              </TabsList>
              <TabsContent value="claude" className="mt-4">
                <ol className="text-sm">
                  <li>In Claude on the web, the desktop app or your phone, open Settings, then Connectors. Claude for Science uses the same connectors.</li>
                  <li>Choose <strong>Add custom connector</strong> and paste the connector address.</li>
                  <li>Press <strong>Connect</strong>. {signIn}</li>
                </ol>
                <p className="text-sm text-muted-foreground">Disconnect any time from <Link to="/account#connectors">your account</Link>.</p>
              </TabsContent>
              <TabsContent value="claude-code" className="mt-4">
                <p className="text-sm text-muted-foreground">Run this in your terminal, then type <code className="code-inline">/mcp</code> in Claude Code and choose singlet. {signIn}</p>
                <CodeBlock label="terminal" code={claudeCodeConfigNoKey} />
              </TabsContent>
              <TabsContent value="codex" className="mt-4">
                <p className="text-sm text-muted-foreground">Run these two lines in your terminal. The second opens the sign-in. {signIn}</p>
                <CodeBlock label="terminal" code={codexConfigNoKey} />
              </TabsContent>
              <TabsContent value="chatgpt" className="mt-4">
                <ol className="text-sm">
                  <li>Turn on Developer mode, then open Settings, then Connectors, and choose <strong>Create</strong>.</li>
                  <li>Paste the connector address and choose OAuth for authentication.</li>
                  <li>{signIn}</li>
                </ol>
              </TabsContent>
              <TabsContent value="cursor" className="mt-4">
                <p className="text-sm text-muted-foreground">
                  Put this in <code className="code-inline">~/.cursor/mcp.json</code> (or <code className="code-inline">.cursor/mcp.json</code> in
                  a project), then turn the singlet server on in Cursor's settings. {signIn}
                </p>
                <CodeBlock label="~/.cursor/mcp.json" code={cursorConfigNoKey} />
              </TabsContent>
              <TabsContent value="vscode" className="mt-4">
                <p className="text-sm text-muted-foreground">
                  Put this in <code className="code-inline">.vscode/mcp.json</code>, then start the server from the file or the MCP view. {signIn}
                </p>
                <CodeBlock label=".vscode/mcp.json" code={vscodeConfigNoKey} />
              </TabsContent>
            </Tabs>

            <h3 className="mt-8" id="api-key">With an API key instead</h3>
            <p className="text-sm text-muted-foreground">
              For scripts, CI and clients that cannot sign in, create a personal key at <Link to="/account#api-keys">Account → API keys</Link>{" "}
              and send it as <code className="code-inline">Authorization: Bearer {KEY}</code> (or <code className="code-inline">X-API-Key</code>).
              Calls with a key count against its owner's account.
            </p>
            <div className="grid gap-3">
              <CodeBlock label="claude code" code={claudeCodeConfig(KEY)} />
              <CodeBlock label="cursor (~/.cursor/mcp.json)" code={cursorConfig(KEY)} />
              <CodeBlock label="vs code (.vscode/mcp.json)" code={vscodeConfig(KEY)} />
            </div>

            <h3 className="mt-8">Check it is reachable</h3>
            <p className="text-sm text-muted-foreground">
              Listing the tools needs no sign-in. Without a sign-in or a key, <code className="code-inline">initialize</code> and every{" "}
              <code className="code-inline">tools/call</code> answer HTTP 401 with a <code className="code-inline">WWW-Authenticate</code>{" "}
              header and <code className="code-inline">sign_in_required</code>, which is what makes a client start sign-in.
            </p>
            <CodeBlock
              label="bash"
              code={`curl -sX POST ${MCP_URL} -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 400`}
            />
          </Section>

          <Section id="ask" title="What you can ask">
            <table tabIndex={0}>
              <thead>
                <tr>
                  <th>Ask</th>
                  <th>Tool</th>
                  <th>You get back</th>
                </tr>
              </thead>
              <tbody>
                {EXAMPLES.map((e) => (
                  <tr key={e.ask}>
                    <td>{e.ask}</td>
                    <td className="whitespace-nowrap">
                      {e.tools.split(", ").map((t) => (
                        <code key={t} className="code-inline block w-fit mb-1">{t}</code>
                      ))}
                    </td>
                    <td>{e.gets}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm text-muted-foreground">
              The server also offers three guided workflows your assistant can pick up as prompts:{" "}
              <code className="code-inline">assemble_cohort</code>, <code className="code-inline">qc_review</code> and{" "}
              <code className="code-inline">load_and_summarise</code>. To work with the data in code, see the{" "}
              <Link to="/docs#install">Python and R packages</Link>.
            </p>
          </Section>

          <Section id="tools" title="Tool reference">
            <table tabIndex={0}>
              <thead>
                <tr>
                  <th>Tool</th>
                  <th>Input</th>
                  <th>What it does</th>
                </tr>
              </thead>
              <tbody>
                {TOOLS.map((t) => (
                  <tr key={t.name}>
                    <td className="whitespace-nowrap">
                      <code className="code-inline">{t.name}</code>
                    </td>
                    <td className="text-xs text-muted-foreground">{t.input}</td>
                    <td className="text-sm">{t.returns}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm text-muted-foreground">
              Every tool also returns the machine-readable version of its answer, so an assistant can act on the numbers rather than
              re-typing them. Answers about a study carry a <code className="code-inline">rev</code>; sent back as{" "}
              <code className="code-inline">known_rev</code>, it returns <code className="code-inline">{"{unchanged: true}"}</code> instead of
              the same answer again.
            </p>
            <h3 className="mt-8" id="endpoints">Endpoints</h3>
            <table tabIndex={0}>
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Access</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code className="code-inline">{MCP_URL}</code></td>
                  <td className="text-sm">Every tool. Sign-in (OAuth) or a personal API key.</td>
                </tr>
                <tr>
                  <td><code className="code-inline">{MCP_PUBLIC_URL}</code></td>
                  <td className="text-sm">Read-only tools (no <code className="code-inline">save_cohort</code>), no account, rate-limited per network address; search reads questions with the built-in vocabulary only.</td>
                </tr>
              </tbody>
            </table>
          </Section>

          <Section id="limits" title="Limits" collapsible>
            <ul>
              <li>
                Tool calls are counted per account and tool, and limited to 60 a minute per account. There is no daily or monthly cap
                on calls.
              </li>
              <li>
                Cells drawn from the cell index (export_cells and downloads from the Search page) count against a daily
                limit: 200,000 cells a day without an account, 2,000,000 a day signed in or with an API key, reset at 00:00 UTC.
                One request returns at most 10,000 cells from 10 studies.
              </li>
              <li>
                <code className="code-inline">search_datasets</code> reads questions with the built-in vocabulary by default and runs no
                model: your assistant puts what it understood into the structured filters. With{" "}
                <code className="code-inline">interpret: "ai"</code> the server's model reads what the vocabulary cannot. Those readings
                count against 200 a day per account (reset at 00:00 UTC) and a monthly AI token allowance; what is left comes back in{" "}
                <code className="code-inline">_meta.quota</code> (<code className="code-inline">used</code>,{" "}
                <code className="code-inline">limit</code>, <code className="code-inline">remaining</code>,{" "}
                <code className="code-inline">resets_at</code>). When a limit is reached the question is still answered with the
                vocabulary, and the answer says so (<code className="code-inline">quota_exceeded: true</code>).
              </li>
              <li>
                Every number, match reason and caveat is computed from the catalog or read from the study's own files. Quote them;
                don't paraphrase them.
              </li>
              <li>
                Cell counts in the catalog and in a file's QC can differ. Where they do, the file is the truth, and the tools say so.
              </li>
              <li>
                Disease and tissue labels for studies come from GEO text. Matched controls are candidates to check, not drop-in
                replacements. Curated designs and contrasts are model-curated candidates until confirmed.
              </li>
              <li>Data is CC0, and downloads from <code className="code-inline">{DATA_HOST}</code> never need a key or an account.</li>
            </ul>
          </Section>

          <Section id="troubleshooting" title="If something goes wrong" collapsible>
            <ul>
              <li>
                <strong>"Unknown API key", or a key that "was revoked" or "has expired"</strong>: the whole request is refused (HTTP
                401) while a bad key is sent. Create a new key in <Link to="/account">your account</Link>.
              </li>
              <li>
                <strong>Your app shows Connect, or asks you to sign in again</strong>: the server answers HTTP 401 to a client with no
                valid sign-in. Connect and sign in; a connection disconnected from <Link to="/account#connectors">your account</Link>{" "}
                needs a new sign-in.
              </li>
              <li>
                <strong>The AI reading is used up for today or this month</strong>: the search still answers, read with the built-in
                vocabulary. The daily count resets at 00:00 UTC; the monthly allowance renews on the date in{" "}
                <code className="code-inline">_meta.quota.resets_at</code>.
              </li>
              <li>
                <strong>A first call on a very large study is slow</strong>: the study's file list is read over the network and then
                remembered. Ask again and it is fast.
              </li>
              <li>
                <strong>No tools show up</strong>: check that the configuration file parses, then restart the app completely.
              </li>
            </ul>
            <p>
              Still stuck? Open an issue on GitHub (see <a href="#support">Support</a> below), or read the rest of the{" "}
              <Link to="/docs">documentation</Link>.
            </p>
          </Section>

          <Section id="support" title="Support">
            <p>
              <strong>Contact:</strong>{" "}
              <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer">
                GitHub Issues
              </a>{" "}
              (<code className="code-inline">{GITHUB_ISSUES.replace(/^https:\/\//, "")}</code>). Use it for connector problems, wrong
              answers from a tool, a study that looks wrong, or feature requests; include the tool name and its arguments if you can.
              The connector is developed by the DeBruine Lab at Grand Valley State University, and what it stores is described in
              the <Link to="/privacy">privacy policy</Link>.
            </p>
          </Section>
        </article>
    </DocsFrame>
  );
}
