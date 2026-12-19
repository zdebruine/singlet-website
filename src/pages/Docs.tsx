import { createContext, useContext, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { usePageMeta } from "@/hooks/usePageMeta";
import { DocHead, DocsFrame } from "@/components/site/docs-shell";
import { DocCode, Mono, PyR } from "@/components/site/DocCode";
import { START_SECTIONS } from "@/lib/docs-nav";
import { SITE_BASE } from "@/lib/channel";
import { MCP_URL } from "@/lib/mcp-snippets";
import { BUILD_DEPS, EXAMPLE_GSE, GITHUB_ISSUES, GITHUB_REPO, DATA_BASE, PY_INSTALL, R_INSTALL_STANDALONE, pyInstallExtra } from "@/lib/install-snippets";

const SECTIONS = START_SECTIONS;

const KEY_PLACEHOLDER = "sk_live_…";
/** The example study (every sample usable) and its first sample. */
const GSE = EXAMPLE_GSE;
const GSM = "GSM8866101";
/** Second study for the multi-study example. */
const GSE_2 = "GSE138867";
const COHORT_ID = "<cohort id>";
type SectionId = (typeof SECTIONS)[number]["id"];

/** Anchors inside a section, or old anchors, mapped to the section that holds them. */
const SUB_ANCHORS: Record<string, SectionId> = { modalities: "singlet-file", croissant: "bulk-manifests", mcp: "start", citation: "provenance", "install-python": "install", "install-r": "install" };

/**
 * One section at a time: the URL hash picks it (default: Get started). A hash that names an anchor inside a
 * section opens that section and scrolls to the anchor.
 */
function useSelectedSection(): SectionId {
  const { hash } = useLocation();
  const raw = decodeURIComponent(hash.slice(1));
  const ids = SECTIONS.map((x) => x.id) as readonly string[];
  const sel = (ids.includes(raw) ? raw : SUB_ANCHORS[raw] ?? "start") as SectionId;
  useEffect(() => {
    const t = setTimeout(() => {
      const target = raw && raw !== sel ? document.getElementById(raw) : null;
      if (target) target.scrollIntoView({ block: "start" });
      else window.scrollTo({ top: 0 });
    }, 40);
    return () => clearTimeout(t);
  }, [raw, sel]);
  return sel;
}

const SelectedSection = createContext<SectionId>("start");

/**
 * What each sample carries, with the name the loaders read it by. Layers without a loader name are listed per sample by
 * get_modalities. Genotypes and mtDNA alleles are kept but not published; ambient-RNA and doublet scores are unvalidated.
 */
const MODALITIES: [string, string, string][] = [
  ["Gene counts: spliced, unspliced and ambiguous", "counts, spliced, unspliced", "Default of load(); get_modalities lists the ambiguous layer"],
  ["Exon, intron and multimapping-read counts", "get_modalities", "Per cell"],
  ["Splice junctions and percent spliced in", "splice_junctions, psi", "Reads per junction and cell"],
  ["Poly(A) site counts", "get_modalities", "Per cell"],
  ["Transposable-element counts", "get_modalities", "Per cell"],
  ["V(D)J gene usage", "vdj", "Per-cell use of receptor V, D and J gene segments"],
  ["Cell calls and per-cell QC", "obs / colData", "Knee call (default) and an EmptyDrops-style call with its FDR; reads, saturation, mitochondrial reads, and exonic, intergenic and multimapped fractions"],
  ["Cell type, chromosomal sex, genetic ancestry, cell-cycle phase", "obs / colData, atlas cell index", "Cell Ontology cell type with scores; ancestry as HANCESTRO groups"],
  ["Donor", "obs / colData", "Demultiplexing of pooled samples; pools whose donors cannot be separated are held back"],
  ["Per-sample read QC", "open_study() / singlet_study()", "Saturation curves, rRNA report and non-host (microbial) read summaries"],
];

const Docs = () => {
  usePageMeta({
    title: "Docs",
    description: "Connect your AI assistant to singlet.bio, load studies and cells in Python or R, and search the atlas on the website.",
    path: "/docs",
  });
  const active = useSelectedSection();
  const idx = SECTIONS.findIndex((x) => x.id === active);
  const prev = SECTIONS[idx - 1];
  const next = SECTIONS[idx + 1];

  return (
    <DocsFrame current={active}>
          <article className="dx-doc">
            <DocHead title="Docs" lede="Use singlet.bio from your AI assistant, from Python or R, or on the website. Pick a topic from the contents." />
            <SelectedSection.Provider value={active}>

            {/* ── Get started ── */}
            <Section id="start" title="Get started">
              <p>
                singlet.bio is an open atlas of public single-cell RNA-seq studies from GEO, reprocessed from raw reads with one
                pipeline. More studies are added every day. The data is CC0, and everyday downloads need no account. Developed by the
                DeBruine Lab at Grand Valley State University.
              </p>
              <h3 id="mcp">1. Connect your AI assistant</h3>
              <p>
                Add the singlet.bio connector to Claude, ChatGPT, Codex, Cursor or Copilot in VS Code, then sign in with Google or
                GitHub. The first sign-in creates your free account, so there is no key to copy. Your assistant can then search the
                atlas, check a study's QC, compare groups, and hand you cells as a download link or as loading code.
              </p>
              <DocCode label="Connector address" code={MCP_URL} />
              <p>
                The steps for each assistant are on <Link to="/docs/mcp#setup">AI assistants</Link>, with the tool list and the
                limits.
              </p>
              <h3>2. Use the Python or R package</h3>
              <p>
                Load a whole study, one sample, or just the cells you need, as AnnData in Python or as SingleCellExperiment or Seurat
                in R. From there, write any format. See <a href="#install">Install</a> and <a href="#load">Load a study</a>.
              </p>
              <PyR
                py={`# ${PY_INSTALL}
import singlet
adata = singlet.load("${GSE}")`}
                r={`# see Install for the one-time setup
library(singlet)
sce <- singlet::load("${GSE}")`}
              />
              <h3>3. Search on the website</h3>
              <p>
                Describe the cells you want on <Link to="/search">Search</Link> and press Return. Nothing changes while you type.
                The page then reads your description back as terms you can correct, and shows the matching cells, samples and
                studies. The filters at the left refine the search, a second group sets up a comparison, and each study row opens
                that study's page. <Link to="/docs/search">How search works</Link> has the details.
              </p>
            </Section>

            {/* ── Install ── */}
            <Section id="install" title="Install">
              <h3 id="install-python">Python</h3>
              <p>
                Python 3.9 or newer, from PyPI. The wheels for Linux, macOS and Windows include the compiled codec, so no compiler is
                needed. Cells from across the atlas (<Mono>from singlet import atlas</Mono>) need singlet 1.4.11 or later, and{" "}
                <Mono>singlet.read_cells</Mono> needs 1.4.12 or later.
              </p>
              <DocCode label="Shell" code={PY_INSTALL} />
              <h3 id="install-r">R</h3>
              <p>
                R 4.2 or newer, from GitHub. The package compiles a small C++17 extension with Zstandard bundled, so you need a C++
                compiler. The Bioconductor packages below are needed for the default SingleCellExperiment return type.
              </p>
              <DocCode label="Shell" code={BUILD_DEPS} />
              <DocCode label="R" code={R_INSTALL_STANDALONE} />
              <p>
                No account, API key or configuration is needed to load data. Files are fetched from{" "}
                <a href={DATA_BASE} rel="noopener noreferrer">{DATA_BASE.replace("https://", "")}</a> on first use and cached
                locally. Upgrade with <Mono>pip install -U singlet</Mono>, and <Mono>singlet.__version__</Mono> tells you which
                version you have.
              </p>
              <h3>Optional extras (Python)</h3>
              <p>Extras add optional dependencies on top of the base install:</p>
              <DocCode label="Shell" code={pyInstallExtra("torch")} />
              <table>
                <thead>
                  <tr>
                    <th>Extra</th>
                    <th>Adds</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><Mono>[torch]</Mono></td>
                    <td>PyTorch datasets: <Mono>singlet.torch.AtlasCells</Mono> streams the cells of any atlas filter as shuffled mini-batches.</td>
                  </tr>
                  <tr>
                    <td><Mono>[gpu]</Mono></td>
                    <td>CuPy (CUDA 12) for GPU-accelerated analysis.</td>
                  </tr>
                  <tr>
                    <td><Mono>[mcp]</Mono></td>
                    <td>A local MCP server. The hosted connector needs no install; see <Link to="/docs/mcp">AI assistants</Link>.</td>
                  </tr>
                  <tr>
                    <td><Mono>[analysis]</Mono></td>
                    <td>scanpy, matplotlib, statsmodels and Leiden clustering for the analysis helpers.</td>
                  </tr>
                  <tr>
                    <td><Mono>[zarr]</Mono>, <Mono>[tiledb]</Mono></td>
                    <td>Write and read Zarr and TileDB-SOMA.</td>
                  </tr>
                  <tr>
                    <td><Mono>[all]</Mono></td>
                    <td>All of the above.</td>
                  </tr>
                </tbody>
              </table>
            </Section>

            {/* ── Load a study ── */}
            <Section id="load" title="Load a study">
              <p>
                Pass a GEO series accession. You get one object for the whole study: the called cells from every processed sample,
                with the sample id (<Mono>gsm_id</Mono>), organism, protocol, the sample's GEO characteristics and each cell's
                labels (cell type, chromosomal sex, genetic ancestry) in <Mono>obs</Mono> / <Mono>colData</Mono>. Cell names are{" "}
                <Mono>&lt;GSM&gt;_&lt;barcode&gt;</Mono>.
              </p>
              <PyR
                py={`import singlet

adata = singlet.load("${GSE}")                 # AnnData
adata.obs[["gsm_id", "cell_type", "sex_chrom"]].head()`}
                r={`library(singlet)

sce <- singlet::load("${GSE}")                  # SingleCellExperiment
seu <- singlet::load("${GSE}", as = "seurat")   # Seurat`}
              />
              <p className="note">
                In R, call <Mono>singlet::load()</Mono> and <Mono>singlet::find()</Mono> with the prefix: the package's{" "}
                <Mono>load()</Mono> and <Mono>find()</Mono> mask <Mono>base::load</Mono> and <Mono>utils::find</Mono>.
              </p>
              <h3>One sample, or several studies</h3>
              <p>
                A sample accession fetches only that sample. A list of accessions gives one combined object. Python concatenates with
                an <strong>outer join</strong> (the union of genes; <Mono>obs["source"]</Mono> records the accession), while R keeps
                only the <strong>genes shared</strong> by every study. Check that the studies share a reference build before merging
                them.
              </p>
              <PyR
                py={`adata = singlet.load("${GSM}")                    # one sample
adata = singlet.load(["${GSE}", "${GSE_2}"])  # two studies`}
                r={`sce <- singlet::load("${GSM}")                     # one sample
sce <- singlet::load(c("${GSE}", "${GSE_2}"))  # two studies`}
              />
              <h3>Only what you need</h3>
              <p>
                The loaders read only what you ask for: study metadata alone, one sample, some modalities, or the cells that match a
                condition on the per-cell table. Only those parts are downloaded.
              </p>
              <PyR
                py={`study = singlet.open_study("${GSE}")    # metadata only
sub = singlet.cells("${GSE}", where="n_umi_exon > 5000")
genes = singlet.load("${GSE}", genes=["CD3E", "MS4A1"])`}
                r={`st  <- singlet_study("${GSE}")           # metadata only
sub <- singlet_cells("${GSE}", n_umi_exon > 5000)`}
              />
              <p className="note">
                To work offline, point the loaders at a local copy of the data with <Mono>SINGLET_DATA_BASE</Mono>.
              </p>
            </Section>

            {/* ── Find cells ── */}
            <Section id="downloads" title="Get cells: whole samples, filtered on your computer">
              <p>
                Every sample's file downloads whole and free, and the Python and R packages keep it in a local cache. Your own computer
                then keeps the cells you want, by cell type, sex, ancestry, UMIs or any other per-cell column, so there is no limit on
                how many cells you take. The search page writes this code for any search, or a request you can paste into an assistant
                that runs code on your computer, such as Claude Code or Codex.
              </p>
              <PyR
                py={`import singlet

adata = singlet.load(["GSM4120733", "GSM4120734"])        # whole samples, cached
path = adata.obs["cell_type_path"].astype("string").fillna("").str.split(">").apply(set)
keep = path.apply(lambda p: "CL:0000084" in p)              # T cells, every subtype
keep &= adata.obs["sex_chrom"] == "female"
adata = adata[keep.to_numpy()].copy()`}
                r={`sce <- singlet::singlet_load(c("GSM4120733", "GSM4120734"))
path <- strsplit(ifelse(is.na(sce$cell_type_path), "", sce$cell_type_path), ">", fixed = TRUE)
keep <- vapply(path, function(p) "CL:0000084" %in% p, logical(1))  # T cells
keep <- keep & sce$sex_chrom %in% "female"
sce <- sce[, keep]`}
              />
              <p className="note">
                Without an account you can load up to 100 studies a day, and up to 1,000 with one. Both are free.
              </p>
            </Section>
            <Section id="cells" title="Find cells and load them">
              <p>
                The atlas cell index finds cells across every study by cell type, sex, ancestry, tissue, disease, organism and more.
                Cell type, tissue, disease and ancestry take ontology ids (CL, UBERON, MONDO, HANCESTRO) or labels, and match their
                descendants. Count first, then fetch the cells you want as one object.
              </p>
              <PyR
                py={`from singlet import atlas

where = dict(cell_type="T cell", sex="female", tissue="lung")
atlas.count_cells(**where, by=["study"])     # how many, per study
cells = atlas.find_cells(**where, n=2000)    # a seeded sample of cells
adata = atlas.gather(cells)                  # those cells, one AnnData`}
                r={`library(singlet)

where <- list(cell_type = "T cell", sex = "female", tissue = "lung")
hits <- singlet_search_cells(where)          # how many, per study
hits$totals
sce <- singlet_fetch_cells(where, max_cells = 2000)`}
              />
              <p className="note">
                <Mono>from singlet import atlas</Mono> needs singlet 1.4.11 or later. Each request returns at most 10,000 cells from 10
                studies; larger requests are fetched in pages. The fields you can filter on, with their coverage, are listed by{" "}
                <Mono>singlet_cell_fields()</Mono> in R and by <Mono>GET {SITE_BASE}/api/cells/fields</Mono>.
              </p>
              <h3>Without code</h3>
              <p>
                <Mono>GET /api/cells/export</Mono> takes the same filters and returns the cells as a zip of 10x-style files (
                <Mono>matrix.mtx.gz</Mono>, <Mono>features.tsv.gz</Mono>, <Mono>barcodes.tsv.gz</Mono>, and <Mono>obs.tsv.gz</Mono> with
                each cell's labels and its sample's facts, named as in CELLxGENE's schema where it has the column), up to 10,000 cells a request, sampled across the matching studies. A download of up to 100,000 cells needs no account. Open the zip with
                <Mono>singlet.read_cells("cells.zip")</Mono> in Python (1.4.12 or later) or <Mono>singlet::read_cells("cells.zip")</Mono> in R; the
                unzipped folder also opens with <Mono>scanpy.read_10x_mtx</Mono> or{" "}
                <Mono>Seurat::Read10X</Mono>. <Mono>format=summary&amp;genes=…</Mono> returns each gene's mean and fraction expressing
                per cell type instead.
              </p>
              <DocCode label="Shell" code={`curl -L "${SITE_BASE}/api/cells/export?cell_type=T%20cell&tissue=lung&max_cells=2000" -o cells.zip`} />
              <p className="note">
                The same search runs on the website at <Link to="/search">Search</Link>, and from an assistant with the{" "}
                <Mono>search_cells</Mono> and <Mono>export_cells</Mono> tools.
              </p>
            </Section>

            {/* ── Saved cohorts ── */}
            <Section id="cohorts" title="Load a saved cohort">
              <p>
                A cohort is a saved list of studies, pinned to the catalog version it was saved from. Save one from the website, or ask
                your assistant to (<Mono>save_cohort</Mono>). Each cohort has a page at <Mono>{SITE_BASE}/c/&lt;id&gt;</Mono> that lists its
                studies and exports them as a TSV with a <Mono>gse_id</Mono> column.
              </p>
              <p>
                To load a cohort from code, read its studies with an <a href="#api-keys">API key</a> and pass them to{" "}
                <Mono>load()</Mono>. A cohort shared by link also opens with its share token (<Mono>"token": "sco_…"</Mono>) instead of a
                key.
              </p>
              <PyR
                py={`import requests, singlet

r = requests.post("${SITE_BASE}/api/product",
    json={"action": "get_cohort", "id": "${COHORT_ID}"},
    headers={"Authorization": "Bearer ${KEY_PLACEHOLDER}"})
gses = [i["public_gse_id"] for i in r.json()["items"] if i.get("public_gse_id")]
adata = singlet.load(gses)`}
                r={`library(singlet)

res <- httr2::request("${SITE_BASE}/api/product") |>
  httr2::req_auth_bearer_token("${KEY_PLACEHOLDER}") |>
  httr2::req_body_json(list(action = "get_cohort", id = "${COHORT_ID}")) |>
  httr2::req_perform() |> httr2::resp_body_json()
gses <- unlist(lapply(res$items, \`[[\`, "public_gse_id"))
sce <- singlet::load(gses)`}
              />
              <p className="note">
                From the exported TSV: <Mono>singlet.load(list(pd.read_csv("cohort.tsv", sep="\t")["gse_id"]))</Mono> in Python, or{" "}
                <Mono>singlet::load(read.delim("cohort.tsv")$gse_id)</Mono> in R. Private studies in a cohort are listed but not loaded
                this way.
              </p>
            </Section>

            {/* ── Formats ── */}
            <Section id="formats" title="Write the format you need">
              <p>
                The packages return AnnData in Python and SingleCellExperiment or Seurat in R. Write any other format from there.
              </p>
              <PyR
                py={`adata = singlet.load("${GSE}")

adata.write_h5ad("${GSE}.h5ad")             # h5ad
singlet.to_mtx(adata, "${GSE}_10x/")         # 10x matrix.mtx.gz, features, barcodes
singlet.to_zarr(adata, "${GSE}.zarr")        # Zarr (singlet[zarr])
singlet.to_tiledb(adata, "${GSE}_soma")      # TileDB-SOMA (singlet[tiledb])
adata.obs.to_csv("${GSE}_cells.csv")         # the per-cell table`}
                r={`sce <- singlet::load("${GSE}")
saveRDS(sce, "${GSE}_sce.rds")               # SingleCellExperiment

seu <- singlet::load("${GSE}", as = "seurat")
saveRDS(seu, "${GSE}_seurat.rds")            # Seurat

zellkonverter::writeH5AD(sce, "${GSE}.h5ad")      # h5ad
DropletUtils::write10xCounts("${GSE}_10x", counts(sce))  # 10x`}
              />
              <p className="note">
                <Mono>zellkonverter</Mono> and <Mono>DropletUtils</Mono> are Bioconductor packages, installed separately. For a Seurat
                object from Python, write h5ad or 10x files and read them in R.
              </p>
            </Section>

            {/* ── Search from code ── */}
            <Section id="search" title="Search from code">
              <p>
                The study search that runs on the website is available in both packages. Plain English is read into catalog filters
                (organism, tissue, cell type, disease, protocol); accessions and keywords are matched directly.{" "}
                <Mono>find</Mono> returns study accessions (pass <Mono>level="gsm"</Mono> for samples) and <Mono>find_load</Mono> loads
                them. Keep <Mono>limit</Mono> small with <Mono>find_load</Mono>: every match is a full study download.
              </p>
              <PyR
                py={`accs = singlet.find("microglia in the aging brain")
adata = singlet.find_load("human PBMC, COVID-19, 10x 5'", limit=2)`}
                r={`accs <- singlet::find("microglia in the aging brain")
sce  <- singlet::find_load("human PBMC, COVID-19, 10x 5'", limit = 2)`}
              />
              <p>
                To filter the catalog yourself, read a manifest (see <a href="#bulk-manifests">Bulk downloads and manifests</a>) into a
                data frame:
              </p>
              <PyR
                py={`import pandas as pd

url = "${SITE_BASE}/api/manifest?organism=Homo+sapiens&tissue_group=Brain+%2F+CNS&format=tsv"
studies = pd.read_csv(url, sep="\\t", storage_options={"User-Agent": "singlet-docs"})`}
                r={`url <- "${SITE_BASE}/api/manifest?organism=Homo+sapiens&tissue_group=Brain+%2F+CNS&format=tsv"
studies <- read.delim(url)`}
              />
              <p className="note">
                Send a User-Agent as above from Python: requests with Python's default <Mono>Python-urllib</Mono> agent are refused
                (HTTP 403). The <Mono>singlet</Mono> package and <Mono>requests</Mono> set their own.
              </p>
              <p>
                The website, the packages and the MCP server all call the same public endpoint,{" "}
                <Mono>GET {SITE_BASE}/api/nl-search?q=…</Mono>, which returns the matched accessions and the filters it read. Most
                questions are read by the built-in vocabulary (organisms, tissues, diseases, assays, cell types, cell counts, years) at
                no cost. Model readings are cached per question text and are not tied to you.
              </p>
              <p>
                A question the vocabulary can't place costs a model call, which counts toward your free monthly use. Repeated questions
                come from cache and don't count. When the month is used up the endpoint still answers, reading the question with the
                built-in vocabulary only, and sets <Mono>quota_exceeded: true</Mono>. From a script, use an{" "}
                <a href="#api-keys">API key</a> to search under your own account.
              </p>
              <h3 id="limits">Free monthly use</h3>
              <p>
                Downloads, searches from scripts, the MCP server and AI readings share one free monthly allowance, shown as a percent.
                Reading the site and searching it with the built-in vocabulary are not counted. Signed in (free), the month covers about
                2,000 files of 10,000 cells. Without an account it covers about a tenth of that per browser or script, and everyone
                signed out on one network shares ten times that. <Mono>GET {SITE_BASE}/api/usage</Mono> gives{" "}
                <Mono>percent</Mono> and <Mono>resets_at</Mono>, and exports carry the percent in the <Mono>X-Usage-Percent</Mono>{" "}
                header. A used-up month answers <Mono>429</Mono> with <Mono>allowance_used</Mono> and starts again on the first of the
                next month (UTC).
              </p>
            </Section>

            {/* ── What each sample carries ── */}
            <Section id="singlet-file" title="What each sample carries">
              <p>
                <Mono>load()</Mono> returns gene-level counts (<Mono>X</Mono> = spliced + unspliced, with both halves as layers) and the
                per-cell table. Ask for other modalities by name with <Mono>modalities=</Mono>.
              </p>
              <PyR
                py={`adata = singlet.load("${GSM}", modalities=["counts", "splice_junctions", "psi"])
adata.obsm["psi"]`}
                r={`sce <- singlet::load("${GSM}", modalities = c("counts", "splice_junctions", "psi"))
singlet_study_modalities(singlet_study("${GSE}"))   # what each sample has`}
              />
              <h3 id="modalities">Modalities</h3>
              <table>
                <thead>
                  <tr>
                    <th>What</th>
                    <th>Name</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {MODALITIES.map(([what, name, note]) => (
                    <tr key={what}>
                      <td>{what}</td>
                      <td><Mono>{name}</Mono></td>
                      <td>{note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3>Cell labels</h3>
              <p>
                Every called cell carries <Mono>cell_type</Mono> (Cell Ontology, with its id, level and score),{" "}
                <Mono>sex_chrom</Mono> / <Mono>sex_score</Mono> and <Mono>ancestry_hancestro</Mono> / <Mono>ancestry_prob</Mono>.{" "}
                <Mono>cell_type</Mono> defaults to lineage level; deeper levels are previews (ask with <Mono>cell_type_level=6</Mono>).
                Cell type, sex and ancestry are searchable: <Mono>cell_type_label</Mono>, <Mono>sex_genetic</Mono> and{" "}
                <Mono>ancestry_genetic</Mono> filter <Mono>/api/search</Mono>, the manifests and the MCP tools, and the atlas cell index
                filters single cells by them (see <a href="#cells">Find cells</a>).
              </p>
              <p className="note">
                Genotypes and mitochondrial alleles are kept but not published. Ambient-RNA and doublet scores are not part of a default
                load because no benchmark supports them yet. Known limits are on <Link to="/known-issues">Known issues</Link>.
              </p>
            </Section>

            {/* ── Download part of a study ── */}
            <Section id="partial-download" title="Download part of a study">
              <p>
                Each sample is stored on its own, so one sample is one download and one part of it is one HTTP range. The Python and R
                loaders do this for you (<Mono>singlet.load("GSM…")</Mono>, <Mono>singlet.cells(…)</Mono>); the endpoints below give the
                same ranges to any client.
              </p>
              <p>
                <Mono>GET /api/bundle/:gse/index</Mono> lists every sample and its parts, and <Mono>GET /api/bundle/:gse/samples</Mono>{" "}
                the per-sample QC, without downloading anything:
              </p>
              <DocCode label="Shell" code={`curl "${SITE_BASE}/api/bundle/${GSE}/index"`} />
              <p>
                To fetch one part of one sample, ask your assistant: <Mono>get_partial_download</Mono> returns its URL, byte range and a
                curl command, <Mono>list_bundle_files</Mono> lists the parts, <Mono>find_cells</Mono> picks cells by their statistics or
                labels and <Mono>slice_cells</Mono> gives the ranges of just those cells' matrix chunks. In code, the loaders do the same:
              </p>
              <PyR
                py={`adata = singlet.load("${GSM}", modalities="spliced")   # one sample, one layer`}
                r={`sce <- singlet::load("${GSM}", modalities = "spliced")`}
              />
              <p className="note">
                Without either package, <a href="#cells">GET /api/cells/export</a> returns cells as plain matrix files.
              </p>
            </Section>

            {/* ── Bulk downloads and manifests ── */}
            <Section id="bulk-manifests" title="Bulk downloads and manifests">
              <p>
                <Mono>GET /api/manifest</Mono> takes the same filters as <Mono>/api/search</Mono> (q, organism, tissue_group,
                disease_group, assay_family, cell_type, cell_type_label, sex_genetic, ancestry_genetic, tissue_type,
                tumor_sample_type, sample_source, suspension_type, cell_line, min_cells, year_min, year_max) and returns every matching study, up to 2,000, as a manifest or a ready-to-run script, chosen with{" "}
                <Mono>format=</Mono>. Each row reports <Mono>n_samples_passing_qc</Mono> (<Link to="/docs/processing#qc">how QC works</Link>):
              </p>
              <table>
                <thead>
                  <tr>
                    <th>format</th>
                    <th>What you get</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><Mono>tsv</Mono> (default)</td>
                    <td>One row per study: accession, title, organism, tissue/disease/assay groups, cell and sample counts, reference build, size, download URL.</td>
                  </tr>
                  <tr>
                    <td><Mono>json</Mono></td>
                    <td>The same rows as structured JSON, plus the total match count and the filters that were applied.</td>
                  </tr>
                  <tr>
                    <td><Mono>curl</Mono> / <Mono>wget</Mono></td>
                    <td>A shell script / URL list with the download link of every matching study. To get the data itself, the <Mono>python</Mono> and <Mono>r</Mono> scripts are simpler.</td>
                  </tr>
                  <tr>
                    <td><Mono>python</Mono> / <Mono>r</Mono></td>
                    <td>A script that loads every matching study with <Mono>singlet.load()</Mono> / <Mono>singlet::load()</Mono>.</td>
                  </tr>
                </tbody>
              </table>
              <div className="dxc-pair">
                <DocCode
                  label="Shell: a Python script for a search"
                  code={`curl -L "${SITE_BASE}/api/manifest?disease_group=COVID-19&format=python" -o load_studies.py
python load_studies.py`}
                />
                <DocCode
                  label="Shell: an R script for a search"
                  code={`curl -L "${SITE_BASE}/api/manifest?disease_group=COVID-19&format=r" -o load_studies.R
Rscript load_studies.R`}
                />
              </div>
              <p className="note">
                Manifests are capped at 2,000 studies per request; the JSON response's <Mono>total</Mono> field tells you if a search
                matched more, so you can narrow the filters. All rows are CC0.
              </p>
              <h3 id="croissant">Croissant metadata</h3>
              <p>
                The atlas, every study and every sample are described in{" "}
                <a href="https://docs.mlcommons.org/croissant/">MLCommons Croissant 1.1</a>{" "}
                JSON-LD, with the Responsible AI fields (collection, preprocessing, annotation, biases, limitations, sensitive
                information, maintenance).
              </p>
              <table>
                <thead>
                  <tr>
                    <th>URL</th>
                    <th>What it describes</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><Mono>/croissant.json</Mono></td>
                    <td>The atlas and a <Mono>studies</Mono> record set (<Mono>/api/croissant/studies.csv</Mono>).</td>
                  </tr>
                  <tr>
                    <td><Mono>/api/croissant/&lt;GSE&gt;</Mono></td>
                    <td>One study: the record sets <Mono>samples</Mono>, <Mono>cells</Mono>, <Mono>cell_qc</Mono>, <Mono>spliced_counts</Mono>, <Mono>unspliced_counts</Mono>, <Mono>features</Mono>.</td>
                  </tr>
                  <tr>
                    <td><Mono>/api/croissant/&lt;GSE&gt;/&lt;GSM&gt;</Mono></td>
                    <td>One sample, so the <Mono>cells</Mono> record set reads that sample's label table alone.</td>
                  </tr>
                </tbody>
              </table>
              <DocCode
                label="Python: a study's samples and one sample's cells, with mlcroissant"
                code={`# pip install "mlcroissant[parquet]"
import mlcroissant as mlc
samples = mlc.Dataset("${SITE_BASE}/api/croissant/${GSE}").records("samples")
cells = mlc.Dataset("${SITE_BASE}/api/croissant/${GSE}/${GSM}").records("cells")`}
              />
              <p className="note">
                mlcroissant reads <Mono>samples</Mono>, <Mono>features</Mono> and a sample's <Mono>cells</Mono>; the count matrices and{" "}
                <Mono>cell_qc</Mono> are read with <Mono>singlet.load()</Mono>.
              </p>
            </Section>

            {/* ── API keys ── */}
            <Section id="api-keys" title="API keys">
              <p>
                Loading and downloading data works without a key. A key is for scripts: searches and downloads under your own
                account, private cohorts, and MCP clients that take a header instead of signing in. Assistants that sign in (Claude,
                ChatGPT, Claude Code, Codex, Cursor, VS Code) need no key; see <Link to="/docs/mcp">AI assistants</Link>.
              </p>
              <h3>Create a key</h3>
              <ol>
                <li>
                  <Link to="/account">Sign in</Link> (free, with Google or GitHub) and open{" "}
                  <Link to="/account#api-keys">Account → API keys</Link>.
                </li>
                <li>Give the key a name (and an expiry if you like) and click <strong>Create key</strong>.</li>
                <li>
                  Copy it right away. The full key is shown once; afterwards only its first characters are visible. Revoke it from
                  the same page at any time.
                </li>
              </ol>
              <p>
                Send the key as <Mono>Authorization: Bearer {KEY_PLACEHOLDER}</Mono> or as an <Mono>X-API-Key</Mono> header, to the API
                or to <Mono>{MCP_URL}</Mono>. Use counts toward the key owner's month, whichever key it came with, and an invalid, expired or revoked
                key is answered with <Mono>401</Mono>.
              </p>
              <DocCode
                label="Shell"
                code={`curl -H "Authorization: Bearer ${KEY_PLACEHOLDER}" \\
  "${SITE_BASE}/api/nl-search?q=microglia+in+the+aging+brain"`}
              />
              <h3>In the packages</h3>
              <p className="note">
                <Mono>find()</Mono> works without a key, but then reads every question with the built-in vocabulary only. With a key,
                a question that needs an AI reading counts toward your account's month. The key is
                only sent with searches; loading and downloading never use it.
              </p>
              <PyR
                py={`import singlet
singlet.set_api_key("${KEY_PLACEHOLDER}")
# or set the SINGLET_API_KEY environment variable

accs = singlet.find("microglia in the aging brain")`}
                r={`library(singlet)
singlet::set_api_key("${KEY_PLACEHOLDER}")
# or: Sys.setenv(SINGLET_API_KEY = "${KEY_PLACEHOLDER}")

accs <- singlet::find("microglia in the aging brain")`}
              />
              <p className="note">
                The Python package also ships a local stdio MCP server (<Mono>{pyInstallExtra("mcp")}</Mono>, then{" "}
                <Mono>python -m singlet.mcp</Mono>) that loads data on your machine. Questions or problems:{" "}
                <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer">GitHub Issues</a>.
              </p>
            </Section>

            {/* ── Provenance and citation ── */}
            <Section id="provenance" title="Provenance and citation">
              <p>
                Every study records which reference it was mapped to and which pipeline release produced it, so a number from the
                atlas can be traced back to how it was made:
              </p>
              <ul>
                <li><Mono>reference_build</Mono>: the genome build and annotation the sample was mapped to (see <Link to="/docs/processing#made">How the data is made</Link>). Recorded per cell in <Mono>obs["reference_build"]</Mono> and in the study metadata.</li>
                <li><Mono>singlet_version</Mono>: the pipeline release that produced the counts, in the study metadata, on the study page and from <Mono>/api/bundle/:gse/index</Mono>.</li>
                <li><Mono>created_at</Mono>: when the study's files were written. The study's <Mono>rev</Mono> changes whenever any of its files does.</li>
              </ul>
              <p>
                Every read of every run is used (see <Link to="/docs/processing#made">What a study goes through</Link>). Before merging
                studies, check that they share a reference build and pipeline release. The atlas data is <Mono>CC0</Mono> (public
                domain, no conditions on use), and we ask you to cite the original GEO study; the pipeline, packages and site code are <Mono>MIT</Mono> licensed. Details on the{" "}
                <Link to="/data-license">license page</Link>.
              </p>
              <h3 id="citation">How to cite</h3>
              <p>Please cite the original GEO study, whose authors made the data, and singlet.bio:</p>
              <DocCode
                label="Citation"
                code={`DeBruine, Z. J. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio (${new Date().getFullYear()}).`}
              />
            </Section>

            {/* ── How singlet compares ── */}
            <Section id="comparison" title="How singlet compares">
              <p>
                A comparison with the two other ways to get this data. "Depends" means it varies by study or by your setup.
              </p>
              <table>
                <thead>
                  <tr>
                    <th></th>
                    <th>singlet.bio</th>
                    <th>Download raw GEO/SRA yourself</th>
                    <th>Re-run a pipeline yourself</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Format</td>
                    <td>Loads as AnnData, SingleCellExperiment or Seurat in one line; write any format from there</td>
                    <td>Raw reads plus whatever matrix the authors uploaded, if any; the format varies per study</td>
                    <td>Whatever your pipeline emits</td>
                  </tr>
                  <tr>
                    <td>Uniformity across studies</td>
                    <td>One reference build and one pipeline; each study records the release that made it</td>
                    <td>None: each lab used its own protocol, reference and pipeline version</td>
                    <td>Uniform across the studies you process, with the version you chose</td>
                  </tr>
                  <tr>
                    <td>Time to first matrix</td>
                    <td>Seconds to minutes</td>
                    <td>Minutes to hours to fetch raw reads, then you still need to align and count them</td>
                    <td>Hours to days per study, plus pipeline setup</td>
                  </tr>
                  <tr>
                    <td>Compute needed</td>
                    <td>None: the counting already happened</td>
                    <td>None to download; substantial to process afterwards</td>
                    <td>A read aligner, a reference index and enough CPU and memory per sample</td>
                  </tr>
                  <tr>
                    <td>Cost</td>
                    <td>Free up to a monthly amount of use</td>
                    <td>Free (GEO/SRA are public); your own bandwidth and storage</td>
                    <td>Free software; your own compute cost</td>
                  </tr>
                  <tr>
                    <td>Control over parameters</td>
                    <td>None: fixed pipeline, documented in <Link to="/docs/processing">How the data is made</Link></td>
                    <td>Full</td>
                    <td>Full: your reference, your parameters, your pipeline version</td>
                  </tr>
                </tbody>
              </table>
              <p className="note">
                A matrix the original authors uploaded to GEO may load faster, but it was very likely made with different parameters or
                a different reference, so it is not directly comparable to another study's.
              </p>
            </Section>

            {/* ── Python reference ── */}
            <Section id="python" title="Python reference">
              <table>
                <thead>
                  <tr>
                    <th>Function</th>
                    <th>Returns</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><Mono>singlet.load(source, genes=, samples=, modalities=, obs_filter=)</Mono></td>
                    <td>
                      <Mono>AnnData</Mono> of the called cells. Takes a GSE or GSM accession, a local path, or a list of accessions
                      (concatenated with an outer join on genes). A GSM fetches only that sample.
                    </td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.open_study(gse)</Mono></td>
                    <td>The study's metadata and samples; nothing else is fetched.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.cells(source, where=, samples=)</Mono></td>
                    <td>A cell-level slice of a study that reads only the matrix chunks of the matching cells.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.find(query, level="gse", limit=50)</Mono></td>
                    <td>Accessions matching a plain-English or keyword query: studies by default, samples with <Mono>level="gsm"</Mono>.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.find_load(query, level="gse", limit=3)</Mono></td>
                    <td><Mono>find</Mono> then <Mono>load</Mono>, as one <Mono>AnnData</Mono>. Each match is a full study download.</td>
                  </tr>
                  <tr>
                    <td><Mono>atlas.count_cells(by=, **filters)</Mono></td>
                    <td>The number of matching cells across the atlas, or a DataFrame of counts grouped <Mono>by</Mono> organism, cell type, tissue, sex, ancestry, sample or study.</td>
                  </tr>
                  <tr>
                    <td><Mono>atlas.find_cells(**filters, n=)</Mono></td>
                    <td>A seeded sample of matching cells as a DataFrame; <Mono>df.attrs["cursor"]</Mono> gives the next page.</td>
                  </tr>
                  <tr>
                    <td><Mono>atlas.gather(cells, modalities=, genes=)</Mono></td>
                    <td>The given cells, from any number of samples, as one <Mono>AnnData</Mono>.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.to_h5ad</Mono>, <Mono>to_mtx</Mono>, <Mono>to_zarr</Mono>, <Mono>to_tiledb</Mono></td>
                    <td>Write an <Mono>AnnData</Mono> to that format; <Mono>from_h5ad</Mono>, <Mono>from_mtx</Mono>, <Mono>from_zarr</Mono> and <Mono>from_tiledb</Mono> read it back.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.read_cells(path)</Mono></td>
                    <td>The zip a download from the website or <Mono>export_cells</Mono> hands out (or the folder it unzips to) as one <Mono>AnnData</Mono>. Needs 1.4.12 or later.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet.set_api_key(key)</Mono></td>
                    <td>The key <Mono>find</Mono> sends; <Mono>SINGLET_API_KEY</Mono> works too.</td>
                  </tr>
                </tbody>
              </table>
              <h3>What you get back</h3>
              <ul>
                <li><Mono>adata.X</Mono>: raw UMI counts, cells × genes, sparse CSR. Exonic + intronic, with the two halves in <Mono>adata.layers["spliced"]</Mono> and <Mono>adata.layers["unspliced"]</Mono>.</li>
                <li><Mono>adata.obs</Mono>: <Mono>gsm_id</Mono>, <Mono>organism</Mono>, <Mono>protocol</Mono>, <Mono>reference_build</Mono>, the sample's GEO characteristics and facts (<Mono>tissue_type</Mono>, <Mono>disease</Mono>, …), the cell calls and QC, and the labels (<Mono>cell_type</Mono>, <Mono>sex_chrom</Mono>, <Mono>ancestry_hancestro</Mono>).</li>
                <li><Mono>adata.var</Mono>: indexed by <Mono>gene_id</Mono>, with <Mono>gene_name</Mono> from the reference annotation.</li>
                <li><Mono>adata.uns</Mono>: the study's GEO metadata and its file record (pipeline release, checksums).</li>
              </ul>
              <DocCode
                label="Python"
                code={`import singlet, scanpy as sc

adata = singlet.load("${GSE}")
sc.pp.filter_cells(adata, min_genes=200)
sc.pp.normalize_total(adata); sc.pp.log1p(adata)
sc.pp.highly_variable_genes(adata, batch_key="gsm_id")`}
              />
              <h3>PyTorch</h3>
              <p>
                The <Mono>[torch]</Mono> extra adds <Mono>singlet.torch.AtlasCells</Mono>, which streams the cells of any atlas filter by
                HTTP range reads as shuffled mini-batches, with study-held-out train, validation and test splits. See the package
                README for the full API.
              </p>
            </Section>

            {/* ── R reference ── */}
            <Section id="r" title="R reference">
              <table>
                <thead>
                  <tr>
                    <th>Function</th>
                    <th>Returns</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><Mono>singlet::load(x, as = "sce", modalities = NULL)</Mono></td>
                    <td>A <Mono>SingleCellExperiment</Mono> for one or more GSE or GSM accessions, a Seurat object with <Mono>as = "seurat"</Mono>, or a <Mono>SpatialExperiment</Mono> of a Visium sample with <Mono>as = "spe"</Mono>. Several studies keep the genes they share.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet_study(accession)</Mono>, <Mono>singlet_study_modalities(x)</Mono></td>
                    <td>A study's metadata, and what each of its samples holds.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet_cells(x, where, samples = NULL)</Mono></td>
                    <td>Only the cells matching a condition on the per-cell table, reading only their matrix chunks.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet::find(query, level = "gse")</Mono>, <Mono>singlet::find_load(query, limit = 10)</Mono></td>
                    <td>Accessions matching a plain-English query, or the matches loaded as one object.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet_search_cells(where, question)</Mono>, <Mono>singlet_cell_fields()</Mono></td>
                    <td>Counts and locates cells across the atlas; the fields you can filter on.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet_fetch_cells(where, max_cells, as = "sce")</Mono>, <Mono>singlet_gather(cells)</Mono></td>
                    <td>The cells a search matches, or a given list of cells, as one object.</td>
                  </tr>
                  <tr>
                    <td><Mono>singlet::read_cells(path, as = "sce")</Mono></td>
                    <td>The zip a download from the website or <Mono>export_cells</Mono> hands out, as one object.</td>
                  </tr>
                  <tr>
                    <td><Mono>set_api_key(key)</Mono></td>
                    <td>The key <Mono>find()</Mono> sends; <Mono>SINGLET_API_KEY</Mono> works too.</td>
                  </tr>
                </tbody>
              </table>
              <h3>Required and optional packages</h3>
              <ul>
                <li>
                  <Mono>SingleCellExperiment</Mono>, <Mono>SummarizedExperiment</Mono> and <Mono>S4Vectors</Mono> are needed for the
                  default return type. The snippet under <a href="#install">Install</a> adds them from Bioconductor.
                </li>
                <li><Mono>Seurat</Mono> is only needed for <Mono>as = "seurat"</Mono>.</li>
                <li>
                  The package itself depends on <Mono>Rcpp</Mono>, <Mono>Matrix</Mono>, <Mono>jsonlite</Mono> and <Mono>curl</Mono>,
                  plus a C++17 compiler to build. Matrices come back features × cells, the Bioconductor orientation.
                </li>
              </ul>
            </Section>

            {/* ── Run the pipeline ── */}
            <Section id="pipeline" title="Run the pipeline yourself (advanced)">
              <p>
                <strong>Advanced.</strong> The atlas is produced with the open-source C++ pipeline in the{" "}
                <a href={GITHUB_REPO} target="_blank" rel="noopener noreferrer">singlet repository</a>. Running it on your own reads is
                possible, but it is not part of the Python or R install: you build the pipeline from source and supply the reference
                indexes yourself.
              </p>
              <ul>
                <li>Build the pipeline with CMake from the repository, following its README. You need a C++17 toolchain and the reference you map to (see <Link to="/docs/processing#made">How the data is made</Link> for the builds the atlas uses).</li>
                <li>Plan for alignment-scale compute: tens of GB of memory for a human or mouse index, and hours per sample on a workstation.</li>
                <li><Mono>singlet.run_pipeline("SRR…", output_dir="results/")</Mono> runs the binary from Python, and <Mono>singlet.load_dir()</Mono> reads its output as <Mono>AnnData</Mono>.</li>
                <li>Build steps and the CLI reference are on <a href={GITHUB_REPO} target="_blank" rel="noopener noreferrer">GitHub</a>; questions and bugs go to <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer">GitHub Issues</a>.</li>
              </ul>
            </Section>
            </SelectedSection.Provider>
            <nav className="dx-pn" aria-label="Previous and next topic">
              {prev ? (
                <p>
                  <small>Previous</small>
                  <a href={`#${prev.id}`}>{prev.label}</a>
                </p>
              ) : <span />}
              {next ? (
                <p className="nx">
                  <small>Next</small>
                  <a href={`#${next.id}`}>{next.label}</a>
                </p>
              ) : <span />}
            </nav>
          </article>
    </DocsFrame>
  );
};

function Section({ id, title, children }: { id: SectionId; title: string; children: React.ReactNode }) {
  if (useContext(SelectedSection) !== id) return null;
  return (
    <section id={id} className="dx-sec">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export default Docs;
