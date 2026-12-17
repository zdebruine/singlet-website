#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
Study results for the study page (docs/STUDY-RESULTS.md): pseudobulk differential expression for every curated contrast and cell
lineage, and one 2-D embedding of the study's cells colored by lineage. Computed ahead of time; the site only reads the files.

Output per study (format singlet-study-results/1):
    <out>/s1/r/<GSE>.json             the index: inputs, method, one entry per (contrast, lineage) with byte offsets (mutable name)
    <out>/s1/r/<GSE>/<32 hex>.bin     the blocks, each one zstd frame, read by HTTP Range (content-addressed, immutable)

Cells are never replicates. Counts are summed per independent unit (the donor when the curated design records donors, else the
sample) and per lineage; a side needs MIN_UNITS units with at least MIN_CELLS cells of the lineage to be tested. With fewer, the
block holds effect sizes only and the index says why.

Usage:
    python build_study_results.py GSE138867 GSE248205 --out results/ --dry-run
    python build_study_results.py GSE138867 --out results/ --objects /path/to/s1 --designs /path/to/s1/d
    python build_study_results.py --studies studies.txt --out results/ --objects ... --designs ...

Inputs:
    the study manifest       --manifests DIR (<GSE>.json) or https://data.singlet.bio/s1/m/<GSE>.json
    the approved samples     https://singlet.bio/api/gse/<GSE>: processed, not low QC, counts in the file (what the study page lists)
    the curated design       --designs DIR (<GSE>.design.json, singlet-design-catalog-0.1, with donors) or
                             https://singlet.bio/api/gse/<GSE>/design (no donors: the unit is the sample)
    the sample objects       --objects DIR (<GSM>.s1, or the s1/s/<GSM>/<hex>.s1 tree) or the data host
    the previous index       --previous DIR or https://data.singlet.bio/s1/r/<GSE>.json: a study whose inputs did not change is skipped

Requests to singlet.bio and data.singlet.bio are spaced MIN_INTERVAL seconds apart (at most 8 a minute) and never retried in a loop.
Nothing is uploaded: docs/STUDY-RESULTS.md gives the two `wrangler r2 object put` lines per study.

Requires: singlet>=1.4, numpy, scipy, pandas, zstandard, pydeseq2>=0.5, umap-learn.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import os
import sys
import time
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

SCHEMA = "singlet-study-results/1"
METHOD_VERSION = "de-pseudobulk/1;embedding/1"
SITE = os.environ.get("SINGLET_SITE", "https://singlet.bio")
DATA = os.environ.get("SINGLET_DATA", "https://data.singlet.bio")
MIN_INTERVAL = 7.5  # seconds between requests to the site or the data host (8 a minute)
MIN_CELLS = 10  # cells of a lineage for a unit to count
MIN_UNITS = 3  # units per side for a test; 1-2 per side gives effect sizes only
MAX_EMBED_CELLS = 20_000
TOP_GENES = 8
LEVEL = 2  # lineage: level 2 of the labeller's cell type path (compartment > lineage > cell type > subtype)
UA = {"user-agent": "singlet study-results job"}

DE_METHOD = (
    "Counts summed per {unit} and lineage (at least 10 cells); DESeq2 Wald test (PyDESeq2) on side{paired}, "
    "Benjamini-Hochberg adjusted. Cells are never replicates."
)
EFFECT_METHOD = "Counts summed per {unit} and lineage; log2 ratio of mean counts per million (+1). No test: {reason}."
EMBED_METHOD = (
    "UMAP (umap-learn, 15 neighbors, seed 0) of 30 principal components of log-normalized counts (2,000 most variable genes), "
    "{n} cells sampled evenly across samples."
)


# ── network ────────────────────────────────────────────────────────────────

_last = [0.0]


def fetch(url: str, *, binary: bool = False, allow_404: bool = False):
    """One GET, spaced MIN_INTERVAL from the last. None on a 404 when allow_404."""
    wait = _last[0] + MIN_INTERVAL - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    _last[0] = time.monotonic()
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        if allow_404 and e.code == 404:
            return None
        raise SystemExit(f"{url}: HTTP {e.code} (not retried; run again later)")
    return body if binary else json.loads(body)


def read_json(local: Path | None, url: str, *, allow_404: bool = False):
    if local and local.exists():
        return json.loads(local.read_text())
    return fetch(url, allow_404=allow_404)


# ── inputs ─────────────────────────────────────────────────────────────────


@dataclass
class Side:
    name: str
    gsms: list[str]


@dataclass
class Contrast:
    id: str
    factor: str
    factor_type: str
    grade: str
    stated: bool
    test: Side
    reference: Side
    confounds: list[str]
    donor_of: dict[str, str | None] = field(default_factory=dict)
    # the public view counts donors but does not name them: when a side has fewer donors than samples, samples share donors
    shared_donors: bool = False


def approved_samples(gse: str) -> set[str]:
    """The samples the study page lists: processed, not low QC, with counts in the published file."""
    d = fetch(f"{SITE}/api/gse/{gse}")
    empty = set(d["series"].get("unusable_gsm_ids") or [])
    return {
        s["gsm_id"]
        for s in d["samples"]
        if s.get("status") in ("DONE", "DONE_QC_WARN") and not s.get("low_qc") and s["gsm_id"] not in empty
    }


def contrasts_from_sidecar(rec: dict) -> list[Contrast]:
    """Contrasts of a singlet-design-catalog-0.1 sidecar, sides as GSMs (pooled units, listing several levels, are left out)."""
    factors = {f["id"]: f for f in rec.get("factors", [])}
    units = rec.get("units", [])
    donor_of = {u["gsm"]: (u.get("donor") or None) for u in units if u.get("gsm")}
    out = []
    for c in rec.get("contrasts", []):
        if c.get("grade") == "D":
            continue
        f = factors.get(c.get("factor_id"))
        if not f:
            continue

        def level_ids(name, lid):
            if lid:
                return {lid}
            if name is None:
                return None
            return {l["id"] for l in f["levels"] if name in (l.get("id"), l.get("label"), l.get("standard"))}

        t_ids = level_ids(c.get("test"), c.get("test_level"))
        r_ids = level_ids(c.get("reference") or c.get("other_arm"), c.get("reference_level"))
        if not t_ids:
            continue
        if r_ids is None:  # "the rest": every other level of the factor
            r_ids = {l["id"] for l in f["levels"]} - t_ids

        def side(ids):
            gsms = []
            for u in units:
                v = (u.get("levels") or {}).get(f["id"])
                vs = v if isinstance(v, list) else [v] if v else []
                if len(vs) == 1 and vs[0] in ids and u.get("gsm"):
                    gsms.append(u["gsm"])
            return sorted(set(gsms))

        out.append(
            Contrast(
                id=c["id"], factor=f.get("name") or f["id"], factor_type=f.get("type") or c.get("factor_type") or "other",
                grade=c["grade"], stated=c.get("kind") == "author_stated",
                test=Side(c.get("test") or "", side(t_ids)), reference=Side(c.get("reference") or "the rest", side(r_ids)),
                confounds=list(c.get("confounds") or []), donor_of=donor_of,
            )
        )
    return out


def contrasts_from_view(view: dict) -> list[Contrast]:
    """Contrasts of the public view (/api/gse/<GSE>/design): levels carry GSMs, donors are not given, so the unit is the sample."""
    factors = {f["id"]: f for f in view.get("factors", [])}
    out = []
    for c in view.get("comparisons", []) + view.get("weaker", []):
        f = factors.get(c["factor_id"])
        if not f:
            continue
        by_name = {}
        for l in f["levels"]:
            for k in (l["id"], l["label"], l["standard"]):
                by_name.setdefault(k, l)
        t = by_name.get(c.get("test_level") or c["test"])
        if not t:
            continue
        if c.get("reference_level") or c.get("reference"):
            r = by_name.get(c.get("reference_level") or c["reference"])
            ref_levels = [r] if r else []
        else:
            ref_levels = [l for l in f["levels"] if l["id"] != t["id"]]
        tg = set(t["gsms"])
        rg = set(g for l in ref_levels for g in l["gsms"])
        both = tg & rg  # pooled libraries listed on both sides
        out.append(
            Contrast(
                id=c["id"], factor=c["factor"], factor_type=f["type"], grade=c["grade"], stated=c["stated"],
                test=Side(c["test"], sorted(tg - both)), reference=Side(c.get("reference") or "the rest", sorted(rg - both)),
                confounds=c.get("confounds") or [],
                shared_donors=any(
                    d is not None and d < n for d, n in ((c.get("donors_test"), c["n_test"]), (c.get("donors_reference"), c["n_reference"]))
                ),
            )
        )
    return out


def load_design(gse: str, designs: Path | None) -> tuple[list[Contrast], str | None, str]:
    side = designs / f"{gse}.design.json" if designs else None
    if side and side.exists():
        rec = json.loads(side.read_text())
        return contrasts_from_sidecar(rec), rec.get("rev") or hashlib.sha256(side.read_bytes()).hexdigest()[:16], "sidecar"
    view = fetch(f"{SITE}/api/gse/{gse}/design", allow_404=True)
    if not view or "factors" not in view:
        return [], None, "none"
    return contrasts_from_view(view), view.get("rev"), "public view (no donors)"


def unit_of(c: Contrast, gsm: str) -> str:
    return c.donor_of.get(gsm) or gsm


# ── plan ───────────────────────────────────────────────────────────────────


def plan_study(gse: str, args) -> dict:
    manifest = read_json(args.manifests / f"{gse}.json" if args.manifests else None, f"{DATA}/s1/m/{gse}.json")
    approved = approved_samples(gse)
    contrasts, design_rev, design_source = load_design(gse, args.designs)
    samples = [s for s in manifest["samples"] if s["gsm"] in approved]
    sha = {s["gsm"]: s["sha256"][:32] for s in samples}
    labels = (manifest.get("annotations_default") or "") + ";" + ";".join(
        sorted({(s.get("annotations") or {}).get(manifest.get("annotations_default") or "", {}).get("model_version", "") for s in samples})
    )
    planned = []
    for c in contrasts:
        t = [g for g in c.test.gsms if g in sha]
        r = [g for g in c.reference.gsms if g in sha]
        tu = sorted({unit_of(c, g) for g in t})
        ru = sorted({unit_of(c, g) for g in r})
        paired = bool(tu) and set(tu) == set(ru) and any(c.donor_of.get(g) for g in t)
        n_min = min(len(tu), len(ru))
        expect = "skipped" if n_min == 0 else "effect_only" if n_min < MIN_UNITS or c.shared_donors else "tested"
        digest = hashlib.sha256(
            json.dumps({"m": METHOD_VERSION, "labels": labels, "t": {g: sha[g] for g in t}, "r": {g: sha[g] for g in r}, "units": [tu, ru]}, sort_keys=True).encode()
        ).hexdigest()[:16]
        planned.append(
            {
                "contrast": c, "test_gsms": t, "reference_gsms": r, "test_units": tu, "reference_units": ru, "paired": paired,
                "unit": "donor" if any(c.donor_of.get(g) for g in t + r) else "sample",
                "expect": expect,
                "digest": digest,
            }
        )
    embed_digest = hashlib.sha256(json.dumps({"m": METHOD_VERSION, "labels": labels, "s": sha}, sort_keys=True).encode()).hexdigest()[:16]
    prev = None
    if not args.force:
        pfile = args.previous / f"{gse}.json" if args.previous else None
        prev = read_json(pfile, f"{DATA}/s1/r/{gse}.json", allow_404=True)
    unchanged = bool(prev) and prev.get("inputs", {}).get("digest") == study_digest(planned, embed_digest)
    return {
        "gse": gse, "manifest": manifest, "samples": samples, "approved": approved, "design_rev": design_rev, "design_source": design_source,
        "labels": labels, "planned": planned, "embed_digest": embed_digest, "unchanged": unchanged,
        "bytes": sum(s["bytes"] for s in samples),
    }


def study_digest(planned, embed_digest) -> str:
    return hashlib.sha256(json.dumps([p["digest"] for p in planned] + [embed_digest]).encode()).hexdigest()[:16]


def print_plan(p: dict) -> None:
    print(f"\n{p['gse']}: {len(p['samples'])} approved samples, {p['bytes'] / 1e6:.0f} MB of sample objects; design from {p['design_source']}")
    if p["unchanged"]:
        print("  inputs unchanged since the published index: nothing to do")
        return
    for q in p["planned"]:
        c = q["contrast"]
        print(
            f"  {c.id} [{c.grade}] {c.test.name} vs {c.reference.name}: {len(q['test_units'])} vs {len(q['reference_units'])} {q['unit']}s"
            f"{' (paired)' if q['paired'] else ''} -> {q['expect']} for each lineage with {MIN_CELLS}+ cells per {q['unit']}"
        )
    if not p["planned"]:
        print("  no curated contrast: embedding only")
    print(f"  writes s1/r/{p['gse']}.json and one s1/r/{p['gse']}/<32 hex>.bin (about 0.2-0.5 MB per tested lineage, 0.1 MB for the embedding)")


# ── compute ────────────────────────────────────────────────────────────────


def load_cells(p: dict, args):
    """One AnnData of the approved samples (gene counts in X, the cells table in obs)."""
    import anndata as ad
    import singlet

    parts = []
    for s in p["samples"]:
        path = None
        if args.objects:
            for cand in (args.objects / f"{s['gsm']}.s1", args.objects / p["gse"] / f"{s['gsm']}.s1", args.objects / s["key"], args.objects / s["key"].removeprefix("s1/")):
                if cand.exists():
                    path = cand
                    break
        if path is None:
            cache = (args.cache or args.out / "_cache") / p["gse"]
            cache.mkdir(parents=True, exist_ok=True)
            path = cache / f"{s['gsm']}.s1"
            if not path.exists():
                path.write_bytes(fetch(f"{DATA}/{s['key']}", binary=True))
        a = singlet.load(str(path))
        a.obs["gsm"] = s["gsm"]
        a.obs_names = [f"{s['gsm']}_{i}" for i in range(a.n_obs)]
        parts.append(a)
    adata = ad.concat(parts, join="inner", merge="same")
    adata.var = parts[0].var.loc[adata.var_names]
    return adata


def cl_names_from(obj, out: dict[str, str] | None = None) -> dict[str, str]:
    """Every {"id": "CL:...", "label": ...} pair anywhere in a JSON document (the atlas snapshot nests them)."""
    out = {} if out is None else out
    if isinstance(obj, dict):
        if isinstance(obj.get("id"), str) and obj["id"].startswith("CL:") and isinstance(obj.get("label"), str):
            out.setdefault(obj["id"], obj["label"])
        for v in obj.values():
            cl_names_from(v, out)
    elif isinstance(obj, list):
        for v in obj:
            cl_names_from(v, out)
    return out


def lineage_ids(adata, names: dict[str, str]) -> list[str | None]:
    """Each cell's lineage (level 2 of its cell type path) as a CL id; `names` gains the labels the cells table holds."""
    for cl, lab in zip(adata.obs.get("cell_type_cl", []), adata.obs.get("cell_type_label", [])):
        if isinstance(cl, str) and isinstance(lab, str):
            names.setdefault(cl, lab)
    out = []
    for path in adata.obs["cell_type_path"].astype(object):
        parts = path.split(">") if isinstance(path, str) else []
        out.append(parts[LEVEL - 1] if len(parts) >= LEVEL else None)
    return out


def pseudobulk(X, rows_by_unit: dict[str, "np.ndarray"]):
    import numpy as np

    keys = list(rows_by_unit)
    M = np.vstack([np.asarray(X[rows_by_unit[k]].sum(axis=0)).ravel() for k in keys]) if keys else np.zeros((0, X.shape[1]))
    return keys, M


def sig(x: float, n: int = 4) -> str:
    if x is None or (isinstance(x, float) and (math.isnan(x) or math.isinf(x))):
        return ""
    if x == 0:
        return "0"
    return f"{x:.{n}g}"


def de_block(adata, lineage, q: dict, lin: str, label: str):
    """One (contrast, lineage): the TSV block and its index entry."""
    import numpy as np
    import pandas as pd

    c: Contrast = q["contrast"]
    lin_mask = np.asarray([x == lin for x in lineage])
    gsm = adata.obs["gsm"].to_numpy()

    def side_rows(gsms):
        rows = {}
        for g in gsms:
            idx = np.flatnonzero((gsm == g) & lin_mask)
            u = unit_of(c, g)
            rows[u] = np.concatenate([rows[u], idx]) if u in rows else idx
        return {u: r for u, r in rows.items() if len(r) >= MIN_CELLS}

    tr, rr = side_rows(q["test_gsms"]), side_rows(q["reference_gsms"])
    n_t, n_r = len(tr), len(rr)
    cells_t = int(sum(len(r) for r in tr.values()))
    cells_r = int(sum(len(r) for r in rr.values()))
    entry = {
        "cell_type": label, "cell_type_id": lin, "n": {"test": n_t, "reference": n_r}, "cells": {"test": cells_t, "reference": cells_r},
        "units": {"test": sorted(tr), "reference": sorted(rr)}, "digest": q["digest"],
    }
    if n_t == 0 and n_r == 0:
        return None, None
    if min(n_t, n_r) == 0:
        return None, {**entry, "status": "skipped", "reason": f"no {q['unit']} on {'the test' if n_t == 0 else 'the reference'} side has {MIN_CELLS} or more of these cells"}
    X = adata.X
    tk, Mt = pseudobulk(X, tr)
    rk, Mr = pseudobulk(X, rr)
    M = np.vstack([Mt, Mr])
    lib = M.sum(axis=1)
    cpm = M / np.maximum(lib, 1)[:, None] * 1e6
    # filterByExpr-like: a gene is kept when its CPM reaches 10 counts at the median library size in at least the smaller side's units
    thr = 10 / max(np.median(lib), 1) * 1e6
    keep = (cpm >= thr).sum(axis=0) >= max(1, min(n_t, n_r))
    var = adata.var
    gene_id = np.asarray(var.index)[keep]
    gene = np.asarray(var["gene_name"] if "gene_name" in var else var.index)[keep]
    mean_t = cpm[:n_t, keep].mean(axis=0)
    mean_r = cpm[n_t:, keep].mean(axis=0)
    Xt = X[np.concatenate(list(tr.values()))][:, keep]
    Xr = X[np.concatenate(list(rr.values()))][:, keep]
    frac_t = np.asarray((Xt > 0).sum(axis=0)).ravel() / max(cells_t, 1)
    frac_r = np.asarray((Xr > 0).sum(axis=0)).ravel() / max(cells_r, 1)
    tested = min(n_t, n_r) >= MIN_UNITS and not c.shared_donors
    if tested:
        from pydeseq2.dds import DeseqDataSet
        from pydeseq2.ds import DeseqStats

        names = [f"t{i}" for i in range(n_t)] + [f"r{i}" for i in range(n_r)]
        meta = pd.DataFrame({"side": ["test"] * n_t + ["reference"] * n_r}, index=names)
        design = "~side"
        if q["paired"]:
            meta["donor"] = tk + rk
            design = "~donor + side"
        counts = pd.DataFrame(M[:, keep].astype(np.int64), index=names, columns=gene_id)
        dds = DeseqDataSet(counts=counts, metadata=meta, design=design, refit_cooks=True, quiet=True, n_cpus=1)
        dds.deseq2()
        ds = DeseqStats(dds, contrast=["side", "test", "reference"], quiet=True, n_cpus=1)
        ds.summary()
        res = ds.results_df.reindex(gene_id)
        lfc, se, stat, pv, padj = (res[k].to_numpy() for k in ("log2FoldChange", "lfcSE", "stat", "pvalue", "padj"))
    else:
        lfc = np.log2((mean_t + 1) / (mean_r + 1))
        se = stat = pv = padj = np.full(len(gene_id), np.nan)
    order = np.lexsort((-np.abs(np.nan_to_num(lfc)), np.nan_to_num(padj, nan=2.0))) if tested else np.argsort(-np.abs(lfc))
    lines = ["gene_id\tgene\tlog2fc\tlfc_se\tstat\tpvalue\tpadj\tcpm_test\tcpm_reference\tfrac_test\tfrac_reference"]
    for i in order:
        lines.append("\t".join([gene_id[i], str(gene[i]), sig(lfc[i]), sig(se[i], 3), sig(stat[i]), sig(pv[i], 3), sig(padj[i], 3), sig(mean_t[i]), sig(mean_r[i]), sig(frac_t[i], 3), sig(frac_r[i], 3)]))
    body = ("\n".join(lines) + "\n").encode()
    ok = ~np.isnan(lfc)
    if tested:
        hit = ok & (np.nan_to_num(padj, nan=1) < 0.05)
        up = [str(gene[i]) for i in order if hit[i] and lfc[i] > 0][:TOP_GENES]
        down = [str(gene[i]) for i in order if hit[i] and lfc[i] < 0][:TOP_GENES]
        entry.update(status="tested", n_padj_05=int(hit.sum()))
    else:
        big = ok & (np.maximum(mean_t, mean_r) >= 10)
        up = [str(gene[i]) for i in order if big[i] and lfc[i] > 0][:TOP_GENES]
        down = [str(gene[i]) for i in order if big[i] and lfc[i] < 0][:TOP_GENES]
        reason = (
            "some samples come from the same donor and the design at hand does not say which"
            if c.shared_donors and min(n_t, n_r) >= MIN_UNITS
            else f"{n_t} vs {n_r} {q['unit']}s; a test needs {MIN_UNITS} on each side"
        )
        entry.update(status="effect_only", reason=reason)
    entry.update(genes=int(keep.sum()), top={"up": up, "down": down})
    return body, entry


def embedding_block(adata, lineage, names: dict[str, str], seed: int = 0):
    """Up to MAX_EMBED_CELLS cells, sampled evenly per sample: x, y (u16), lineage and sample (u8 codes)."""
    import numpy as np
    import scipy.sparse as sp

    rng = np.random.default_rng(seed)
    gsm = adata.obs["gsm"].to_numpy()
    samples = sorted(set(gsm))
    per = max(1, MAX_EMBED_CELLS // len(samples))
    pick = []
    for g in samples:
        idx = np.flatnonzero(gsm == g)
        pick.append(idx if len(idx) <= per else np.sort(rng.choice(idx, per, replace=False)))
    pick = np.concatenate(pick)
    X = adata.X[pick].astype(np.float32)
    lib = np.asarray(X.sum(axis=1)).ravel()
    X = sp.diags(1e4 / np.maximum(lib, 1)) @ X
    X.data = np.log1p(X.data)
    mean = np.asarray(X.mean(axis=0)).ravel()
    var = np.asarray(X.multiply(X).mean(axis=0)).ravel() - mean**2
    hv = np.argsort(-var)[:2000]
    Y = X[:, hv].toarray()
    Y -= Y.mean(axis=0)
    Y /= np.maximum(Y.std(axis=0), 1e-6)
    U, S, _ = np.linalg.svd(Y, full_matrices=False)
    pcs = U[:, :30] * S[:30]
    import umap

    xy = umap.UMAP(n_neighbors=15, min_dist=0.3, random_state=seed, compatibility_layout=True).fit_transform(pcs)
    lo, hi = xy.min(axis=0), xy.max(axis=0)
    q = np.round((xy - lo) / np.maximum(hi - lo, 1e-9) * 65535).astype("<u2")
    lin = [names.get(lineage[i], lineage[i]) if lineage[i] else "no lineage call" for i in pick]
    counts = {}
    for l in lin:
        counts[l] = counts.get(l, 0) + 1
    levels = sorted(counts, key=lambda k: (-counts[k], k))[:255]
    code = {l: i for i, l in enumerate(levels)}
    lin_codes = np.array([code.get(l, 255) for l in lin], dtype="u1")
    s_codes = np.array([samples.index(g) for g in gsm[pick]], dtype="u1")
    n = len(pick)
    body = q[:, 0].tobytes() + q[:, 1].tobytes() + lin_codes.tobytes() + s_codes.tobytes()
    columns = [
        {"name": "umap_1", "type": "u16", "offset": 0, "scale": 1 / 65535},
        {"name": "umap_2", "type": "u16", "offset": 2 * n, "scale": 1 / 65535},
        {"name": "lineage", "type": "u8", "offset": 4 * n, "levels": levels, "label": "Lineage"},
        {"name": "sample", "type": "u8", "offset": 5 * n, "levels": samples, "label": "Sample"},
    ]
    return body, {"n": n, "n_total": int(adata.n_obs), "columns": columns, "method": EMBED_METHOD.format(n=f"{n:,}")}


def build(p: dict, args) -> dict:
    import zstandard

    adata = load_cells(p, args)
    names = cl_names_from(json.loads(args.cl_labels.read_text())) if args.cl_labels and args.cl_labels.exists() else {}
    lineage = lineage_ids(adata, names)
    counts: dict[str, int] = {}
    for l in lineage:
        if l:
            counts[l] = counts.get(l, 0) + 1
    lineages = sorted(counts, key=lambda l: -counts[l])
    z = zstandard.ZstdCompressor(level=19)
    blob = io.BytesIO()

    def put(body: bytes) -> dict:
        frame = z.compress(body)
        off = blob.tell()
        blob.write(frame)
        return {"off": off, "len": len(frame), "out_len": len(body)}

    contrasts = []
    for q in p["planned"]:
        c: Contrast = q["contrast"]
        results = []
        for lin in lineages:
            body, entry = de_block(adata, lineage, q, lin, names.get(lin, lin))
            if entry is None:
                continue
            if body is not None:
                entry["block"] = put(body)
            results.append(entry)
        unit = q["unit"]
        contrasts.append(
            {
                "contrast_id": c.id, "factor": c.factor, "factor_type": c.factor_type, "grade": c.grade, "stated": c.stated,
                "test": c.test.name, "reference": c.reference.name, "unit": unit, "paired": q["paired"],
                "gsms": {"test": q["test_gsms"], "reference": q["reference_gsms"]},
                "method": DE_METHOD.format(unit=unit, paired=" with donor as a covariate" if q["paired"] else ""),
                "effect_method": EFFECT_METHOD.format(unit=unit, reason=f"fewer than {MIN_UNITS} {unit}s on a side"),
                "results": results,
            }
        )
    ebody, emeta = embedding_block(adata, lineage, names)
    emeta["block"] = put(ebody)
    data = blob.getvalue()
    digest = hashlib.sha256(data).hexdigest()
    key = f"s1/r/{p['gse']}/{digest[:32]}.bin"
    index = {
        "schema": SCHEMA, "study": p["gse"], "built_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "blob": {"key": key, "bytes": len(data), "sha256": digest},
        "inputs": {
            "digest": study_digest(p["planned"], p["embed_digest"]), "method": METHOD_VERSION, "design_rev": p["design_rev"],
            "design_source": p["design_source"], "manifest_rev": p["manifest"].get("rev"), "labels": p["labels"],
            "samples": {s["gsm"]: s["sha256"][:32] for s in p["samples"]},
        },
        "lineage_level": "lineage (level 2 of the labeller's cell type path)",
        "thresholds": {"min_cells": MIN_CELLS, "min_units": MIN_UNITS},
        "de": contrasts,
        "embedding": emeta,
    }
    out = args.out / "s1" / "r"
    (out / p["gse"]).mkdir(parents=True, exist_ok=True)
    (out / p["gse"] / f"{digest[:32]}.bin").write_bytes(data)
    (out / f"{p['gse']}.json").write_text(json.dumps(index, separators=(",", ":")))
    print(f"  wrote {key} ({len(data) / 1e6:.2f} MB) and s1/r/{p['gse']}.json")
    return index


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("studies", nargs="*")
    ap.add_argument("--studies", dest="study_file", type=Path, help="a file with one GSE per line")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--dry-run", action="store_true", help="read the inputs and print the plan; read no sample object, write nothing")
    ap.add_argument("--force", action="store_true", help="rebuild even when the inputs match the published index")
    ap.add_argument("--manifests", type=Path)
    ap.add_argument("--designs", type=Path)
    ap.add_argument("--objects", type=Path)
    ap.add_argument("--previous", type=Path)
    ap.add_argument("--cache", type=Path, help="where downloaded sample objects are kept (default <out>/_cache)")
    ap.add_argument("--cl-labels", type=Path, help="src/generated/atlas-snapshot.json, for lineage names")
    args = ap.parse_args(argv)
    studies = [s.strip().upper() for s in args.studies]
    if args.study_file:
        studies += [l.strip().upper() for l in args.study_file.read_text().splitlines() if l.strip() and not l.startswith("#")]
    if not studies:
        ap.error("name at least one study")
    for gse in studies:
        p = plan_study(gse, args)
        print_plan(p)
        if args.dry_run or p["unchanged"]:
            continue
        build(p, args)


if __name__ == "__main__":
    sys.exit(main())
