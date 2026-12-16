"""
Check a model's agent matches before they reach the catalog, and keep the ones that hold up in agent-matches.json.

Input: JSON lists of {agent, agent_id, label, target_gene_symbol, confidence, note} written by a model pass over the
perturbation agents build.py could not ground (perturbation-review.csv rows with role perturbed and no agent_id). Each
CHEBI and NCBITaxon id is looked up on the EBI OLS API (a few calls a second) and dropped when OLS does not know it;
gene symbols, given either as the agent (a cytokine) or as the target, are turned into Ensembl ids through the HGNC table
and dropped when HGNC has no such symbol. Matches below --min-confidence are left out. build.py reads the result.

    python scripts/ontology-fields/verify_matches.py --hgnc hgnc.txt matched-1.json matched-2.json ...
"""
from __future__ import annotations

import argparse
import json
import os
import re
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "agent-matches.json")
OLS = "https://www.ebi.ac.uk/ols4/api/ontologies/{ont}/terms?obo_id={id}"


def hgnc_table(path: str) -> tuple[dict, dict]:
    import csv

    sym, prev = {}, {}
    with open(path, encoding="utf-8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            ens = row.get("ensembl_gene_id") or None
            if not ens:
                continue
            sym[row["symbol"].upper()] = (row["symbol"], ens)
            for k in ("alias_symbol", "prev_symbol"):
                for a in (row.get(k) or "").replace('"', "").split("|"):
                    if a:
                        prev.setdefault(a.upper(), (row["symbol"], ens))
    return sym, prev


def ols_label(oid: str, cache: dict) -> str | None:
    if oid in cache:
        return cache[oid]
    ont = oid.split(":")[0].lower()
    url = OLS.format(ont=ont, id=urllib.parse.quote(oid))
    label = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"Accept": "application/json"}), timeout=30) as r:
                d = json.load(r)
            terms = (d.get("_embedded") or {}).get("terms") or []
            label = terms[0]["label"] if terms else None
            break
        except Exception:
            time.sleep(2 * (attempt + 1))
    time.sleep(0.3)
    cache[oid] = label
    return label


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--hgnc", required=True)
    ap.add_argument("--min-confidence", type=float, default=0.6)
    ap.add_argument("files", nargs="+")
    a = ap.parse_args()
    sym, prev = hgnc_table(a.hgnc)
    gene = lambda s: sym.get(s.upper()) or prev.get(s.upper()) if s else None  # noqa: E731
    cache: dict = {}
    out: dict = {}
    stats = {"items": 0, "kept": 0, "low_confidence": 0, "id_not_in_ols": 0, "symbol_not_in_hgnc": 0}
    for path in a.files:
        for m in json.load(open(path, encoding="utf-8")):
            stats["items"] += 1
            conf = float(m.get("confidence") or 0)
            aid, tsym = m.get("agent_id"), m.get("target_gene_symbol")
            if not (aid or tsym):
                continue
            if conf < a.min_confidence:
                stats["low_confidence"] += 1
                continue
            rec = {"agent_id": None, "agent_label": None, "target_gene_id": None, "target_gene_symbol": None, "confidence": round(conf, 2), "note": m.get("note")}
            if aid and re.match(r"^(CHEBI|NCBITaxon):\d+$", aid):
                lab = ols_label(aid, cache)
                if lab is None:
                    stats["id_not_in_ols"] += 1
                else:
                    rec["agent_id"], rec["agent_label"] = aid, lab
            elif aid and re.match(r"^ENSG\d+$", aid):
                rec["agent_id"] = aid
            elif aid:  # a gene symbol given as the agent (a recombinant cytokine)
                g = gene(aid)
                if g:
                    rec["agent_id"], rec["agent_label"] = g[1], g[0]
                else:
                    stats["symbol_not_in_hgnc"] += 1
            if tsym:
                g = gene(tsym)
                if g:
                    rec["target_gene_symbol"], rec["target_gene_id"] = g
                else:
                    stats["symbol_not_in_hgnc"] += 1
            # a cytokine named only as its gene: the protein is the agent
            protein = re.search(r"cytokine|growth factor", m.get("type") or "", re.I) or (
                (m.get("type") or "") == "other" and re.search(r"interleukin|\bIL-?\d|interferon|\bIFN|\bTNF|\bTGF|growth factor|\bCSF|chemokine", m["agent"], re.I)
                and not re.search(r"anti-|inhibit|block|knock|mutant|deficien", m["agent"], re.I)
            )
            if not rec["agent_id"] and rec["target_gene_id"] and protein:
                rec["agent_id"], rec["agent_label"] = rec["target_gene_id"], rec["target_gene_symbol"]
                rec["target_gene_id"] = rec["target_gene_symbol"] = None
            if rec["agent_id"] or rec["target_gene_id"]:
                out[m["agent"]] = rec
                stats["kept"] += 1
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1, sort_keys=True)
    print(json.dumps(stats))


if __name__ == "__main__":
    main()
