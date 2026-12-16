"""
Ontology-backed sample fields (singlet-agents docs/ONTOLOGY_PROPOSAL.md), as idempotent SQL for D1. Metadata only: no sample is
re-run and no existing row is rewritten; every new row carries source, confidence, evidence and version.

  sample_source     sample_property: one field for tissue / primary cell culture / organoid / cell line / stem cell line /
                    xenograft, from the stored tissue_type and sample_kind rows (the two old fields become aliases of it)
  suspension_type   sample_property: cell / nucleus / na, from the intron share of each sample's reads (sample_qc), its
                    chemistry, and explicit "nuclei" / "snRNA-seq" text in its GEO fields
  donor             sample_attr: donor identifiers from more GEO keys (patient, subject, individual, participant ...)
  perturbation      sample_perturbation (schema/047): one row per agent, typed, grounded to ChEBI / PR / NCBITaxon / Ensembl,
                    dose and duration in UO units, from the curated designs and the GEO treatment / genotype / agent fields
  assay terms       ontology_term / ontology_closure / ontology_label rows for the EFO assay terms the chemistry maps to

Inputs (read-only exports of the production catalog, one wrangler call each; see README.md): gsm.json, props.json,
design.json. Agent lookups go to the EBI OLS API (a few per second) and are cached in agents.json next to this file, so a
rerun is offline. Output: out/*.sql, out/summary.json, out/perturbation-review.csv.

  python scripts/ontology-fields/build.py --in <export dir> [--offline]
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = "ontology-fields-2026-12-16"

# ── sample source ────────────────────────────────────────────────────────────

SAMPLE_SOURCES = ["tissue", "primary cell culture", "organoid", "cell line", "stem cell line", "xenograft"]
KIND_TO_SOURCE = {"primary": "tissue", "cell_line": "cell line", "stem_cell": "stem cell line", "organoid": "organoid", "xenograft": "xenograft"}


def sample_source(tt: str | None, sk: str | None) -> tuple[str | None, bool]:
    """(sample_source, needs_review) from CELLxGENE tissue_type and the older sample_kind; mirrors functions/_shared/sample-source.ts."""
    if tt is None and sk is None:
        return None, False
    if tt is None:
        return KIND_TO_SOURCE.get(sk), False
    if tt == "tissue":
        if sk in (None, "primary"):
            return "tissue", False
        if sk == "xenograft":
            return "xenograft", False
        return KIND_TO_SOURCE[sk], True
    if tt == "organoid":
        return "organoid", False
    if tt == "primary cell culture":
        return "primary cell culture", sk not in (None, "primary")
    if tt == "cell line":
        if sk == "stem_cell":
            return "stem cell line", False
        return "cell line", sk not in (None, "cell_line")
    return None, False


# ── suspension type ──────────────────────────────────────────────────────────

NUC_TEXT = re.compile(r"\bnuclei\b|\bsnrna|single[- ]nucle(us|i)|\bsn-?seq\b|\bnucleus\b", re.I)
NOT_NUC = re.compile(r"mononuclear|nucleated", re.I)
THREE_PRIME = {"10xv2", "10xv3", "10xv4", "10xv1"}
FIVE_PRIME = {"10xv2-5p", "10xv3-5p", "10xv4-5p"}


def suspension(row: dict) -> tuple[str, str, float, str] | None:
    """(value, source, confidence, evidence) or None. Thresholds from the 2026-12-16 calibration in README.md."""
    chem = row.get("protocol") or ""
    if chem == "10x-visium":
        return ("na", "pipeline", 0.99, "spatial spots (10x Visium): CELLxGENE suspension_type na")
    if chem == "10x-arc-gex":
        return ("nucleus", "pipeline", 0.99, "10x Multiome gene expression is always from nuclei")
    i, e = row.get("intronic_fraction"), row.get("exonic_fraction")
    ratio = i / (i + e) if i is not None and e is not None and (i + e) > 0 else None
    text = " ".join(str(row.get(k) or "") for k in ("title", "source", "characteristics"))
    said = bool(NUC_TEXT.search(text)) and not NOT_NUC.search(text)
    if ratio is None:
        return ("nucleus", "geo", 0.8, "GEO text names nuclei") if said else None
    if chem in THREE_PRIME:
        hi, lo = 0.5, 0.3
    elif chem in FIVE_PRIME:
        hi, lo = 0.4, 0.2
    else:
        return ("nucleus", "geo", 0.8, "GEO text names nuclei") if said else None
    ev = f"intronic share of reads {ratio:.2f} ({chem})"
    if ratio >= hi:
        return ("nucleus", "pipeline", 0.97 if said else 0.93, ev + ("; GEO text names nuclei" if said else ""))
    if ratio < lo:
        if said:
            return None  # reads and text disagree: no call
        return ("cell", "pipeline", 0.95, ev)
    if said:
        return ("nucleus", "geo", 0.85, ev + "; GEO text names nuclei")
    return None


# ── donors ───────────────────────────────────────────────────────────────────

DONOR_KEYS = {"donor", "donor id", "donor_id", "donorid", "individual", "patient", "patient id", "patient_id", "subject", "subject id",
              "subject_id", "participant", "participant id", "paper participant_number", "donors", "individual id", "case id", "patient number",
              "donor number"}
NULLISH = re.compile(r"^(na|n/a|none|null|-|unknown|not applicable|nan|yes|no|healthy|control|normal|patient|donor|pooled|mixed|multiple)$", re.I)


def donors(c: dict) -> list[tuple[str, str]]:
    out = []
    for k, v in c.items():
        if k.lower().strip() in DONOR_KEYS and v is not None:
            s = str(v).strip()
            if s and len(s) <= 40 and not NULLISH.match(s):
                out.append((s, f"{k}: {s}"))
    return out[:1]


# ── perturbation ─────────────────────────────────────────────────────────────

# type -> EFO / OBI anchor (labels checked on OLS 2026-12-16; None where neither has a term)
PERTURBATION_TYPES = {
    "CRISPRko": "EFO:0000510",  # genetic modification
    "CRISPRi": "EFO:0000510",
    "CRISPRa": "EFO:0000510",
    "base editing": "EFO:0022873",  # Base editing
    "siRNA or shRNA": "OBI:0002626",  # RNAi gene knockdown
    "overexpression": "EFO:0000510",
    "germline knockout or knock-in": "EFO:0000510",
    "natural genetic variant": "EFO:0004828",  # genetic variation
    "small molecule": "EFO:0000369",  # compound based treatment
    "cytokine or growth factor": "EFO:0000369",
    "antibody": "EFO:0000369",
    "cell therapy": None,
    "infection": "EFO:0000544",  # infection
    "vaccine": "EFO:0004292",  # vaccination
    "irradiation": "EFO:0000554",  # irradiate
    "other physical": None,
    "diet": "EFO:0002755",  # diet
    "injury or surgery": "EFO:0002571",  # medical procedure
    "co-culture": "OBI:0000153",  # cell co-culturing
    "other": None,
}
GENETIC_TYPES = {"CRISPRko", "CRISPRi", "CRISPRa", "base editing", "siRNA or shRNA", "overexpression", "germline knockout or knock-in", "natural genetic variant"}

DOSE_UNITS = {
    "nm": ("nanomolar", "UO:0000065"), "um": ("micromolar", "UO:0000064"), "µm": ("micromolar", "UO:0000064"), "μm": ("micromolar", "UO:0000064"),
    "mm": ("millimolar", "UO:0000063"), "ng/ml": ("nanogram per milliliter", "UO:0000275"), "ug/ml": ("microgram per milliliter", "UO:0000274"),
    "µg/ml": ("microgram per milliliter", "UO:0000274"), "μg/ml": ("microgram per milliliter", "UO:0000274"), "mg/ml": ("milligram per milliliter", "UO:0000176"),
    "mg/kg": ("milligram per kilogram", "UO:0000308"), "mg/l": ("milligram per liter", "UO:0000273"), "gy": ("gray", "UO:0000134"), "%": ("percent", "UO:0000187"),
}
TIME_UNITS = {"min": ("minute", "UO:0000031"), "h": ("hour", "UO:0000032"), "d": ("day", "UO:0000033"), "wk": ("week", "UO:0000034"), "mo": ("month", "UO:0000035")}
DOSE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(nM|uM|µM|μM|mM|ng/ml|ug/ml|µg/ml|μg/ml|mg/ml|mg/kg|mg/l|Gy|%)(?![A-Za-z])", re.I)
TIME_RE = re.compile(r"(\d+(?:\.\d+)?)\s*-?\s*(minutes?|mins?|hours?|hrs?|h|days?|d|weeks?|wks?|months?)\b", re.I)


def time_unit(u: str) -> str:
    u = u.lower()
    if u.startswith("mi"):
        return "min"
    if u.startswith("h"):
        return "h"
    if u.startswith("d"):
        return "d"
    if u.startswith("w"):
        return "wk"
    return "mo"


CTRL_NT = re.compile(r"non[- ]?target|scrambl|\bsg-?nt\b|\bnt\b|\bntc\b|sh-?ctrl|si-?ctrl|sh-?control|si-?control|\bsgctrl\b|control (guide|sgrna|shrna|sirna)|safe[- ]?harbou?r|aavs1", re.I)
CTRL_VEH = re.compile(r"\bdmso\b|vehicle|\bpbs\b|\bsaline\b|\bveh\b|\bh2o\b|\bwater\b", re.I)
CTRL_MOCK = re.compile(r"\bmock\b|uninfected|non-?infected|not infected|bystander", re.I)
CTRL_WT = re.compile(r"wild[- ]?t?ype|\bwt\b|\+/\+|isogenic control|parental|\bcontrol line\b", re.I)
CTRL_UNTREATED = re.compile(r"^(none|no|untreated|control|ctrl|ctl|naive|naïve|baseline|unstimulated|no treatment|not treated|placebo|sham|normal|healthy|steady state|resting|unexposed|pre[- ]?treatment|pre)\b|\bcontrol\b|untreated|unstimulated|placebo|\bsham\b|no stimulation|not stimulated|resting", re.I)
# a species, or the kind of material, written where a design level or GEO field names a perturbation
NOT_AN_AGENT = re.compile(r"^(human|mouse|homo sapiens|mus musculus|rat|human \(homo sapiens\)?|mouse \(mus musculus\)?)$|\b(organoids?|derived|tissue|biopsy|pbmcs?)\b$", re.I)
# a status that says the agent is absent: HPV-negative, uninfected, unexposed
NEGATIVE = re.compile(r"(-|\s)negative\b|\bnegative for\b|\buninfected\b|\bunexposed\b|\bnon-?infected\b", re.I)
NOT_PERTURBATION_FACTOR = re.compile(r"\b(cell ?line|line|strain|background|donor|clone|patient|individual|subject|sex|ancestry|psc line|ipsc line|hpsc line|reporter)\b", re.I)

GENE_STOP = {"WT", "KO", "KD", "OE", "NT", "CTRL", "CTL", "CAR", "PBS", "DMSO", "LPS", "HD", "ALS", "PD", "AD", "II", "III", "IV", "DNA", "RNA",
             "GFP", "RFP", "YFP", "CRISPR", "CAS9", "SG", "SH", "SI", "MOCK", "NA", "ND", "MS", "SLE", "UC", "CD", "IPSC", "ESC", "HIV", "SARS", "COV",
             "MAX", "MIN", "SET", "CAT", "IMPACT", "PC", "NK", "TCR", "BCR", "MHC", "HLA", "CRE", "LOX", "VS", "AND", "OR", "FOR", "ON", "OFF", "HET",
             "HOM", "DEL", "DUP", "INS", "DOX", "TAM", "EGFP", "CTR", "PRE", "POST", "DAY", "WEEK", "TYPE", "MUT", "MUTANT", "NULL", "CL", "XX", "XY",
             "PDX", "AAV", "LV", "T", "B", "E", "S", "A", "C", "G", "TET", "ON", "TP", "ER", "PR", "AR"}


def load_hgnc(path: str) -> tuple[dict, dict]:
    sym, alias = {}, defaultdict(set)
    with open(path, encoding="utf-8") as f:
        r = csv.DictReader(f, delimiter="\t")
        for row in r:
            if row.get("status") != "Approved":
                continue
            ens = row.get("ensembl_gene_id") or None
            s = row["symbol"]
            sym[s] = ens
            for a in (row.get("alias_symbol") or "").replace('"', "").split("|") + (row.get("prev_symbol") or "").replace('"', "").split("|"):
                a = a.strip()
                if a:
                    alias[a].add(s)
    ali = {a: next(iter(s)) for a, s in alias.items() if len(s) == 1 and a not in sym}
    return sym, ali


TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9\-\.]*")


def genes_in(text: str, sym: dict, ali: dict) -> list[tuple[str, str | None]]:
    out = []
    for t in TOKEN.findall(text):
        t = re.sub(r"^(sg|sh|si|cr|ko-?|oe-?)(?=[A-Z0-9])", "", t)
        t = re.sub(r"(-?(KO|KD|OE|null|del|mut|ko|kd)|[-+/]+)$", "", t).strip(".-")
        u = t.upper()
        if len(u) < 2 or u in GENE_STOP or u.isdigit() or t != u and not re.match(r"^[A-Z][a-z0-9]+$", t):
            continue
        if u in sym:
            out.append((u, sym[u]))
        elif u in ali and len(u) >= 3:
            out.append((ali[u], sym.get(ali[u])))
    seen, res = set(), []
    for g in out:
        if g[0] not in seen:
            seen.add(g[0])
            res.append(g)
    return res[:8]


def classify_type(t: str, factor_type: str) -> str:
    s = t.lower()
    if factor_type == "infection":
        return "infection"
    if re.search(r"crispri|dcas9-?krab|crispr interference|\bkrab\b", s):
        return "CRISPRi"
    if re.search(r"crispra|dcas9-?vp|crispr activation|dcas9-?vpr|\bsam\b", s):
        return "CRISPRa"
    if re.search(r"base edit|\babe\d|\bcbe\d", s):
        return "base editing"
    if re.search(r"crispr|cas9|sgrna|guide rna|\bgrna", s) or re.search(r"\bsg[A-Z0-9]", t):
        return "CRISPRko"
    if re.search(r"shrna|sirna|knock ?down|\bkd\b|rnai|antisense|\baso\b", s) or re.search(r"\b(sh|si)[A-Z0-9]", t):
        return "siRNA or shRNA"
    if re.search(r"overexpress|over-expression|\boe\b|ectopic|transduced with|\b-?ox\b", s):
        return "overexpression"
    if factor_type == "genetic":
        if re.search(r"knock ?out|\bko\b|-/-|null|deficien|knock-?in|transgenic|\bcre\b|flox|deleted|deletion|\bdel\b|engineered|edited|mutant|mutation", s):
            return "germline knockout or knock-in"
        return "natural genetic variant"
    if re.search(r"car[- ]?t\b|cell therapy|adoptive|\bcar\b", s):
        return "cell therapy"
    if re.search(r"vaccin|\bbcg\b|bnt162|mrna-1273|immuniz", s):
        return "vaccine"
    if re.search(r"irradiat|radiation|\bgy\b|x-ray|\buv[ab]?\b|ionizing", s):
        return "irradiation"
    if re.search(r"\bdiet\b|fasting|high[- ]fat|\bfeeding\b|\bfood\b|butter|calori", s):
        return "diet"
    if re.search(r"injur|surgery|surgical|resection|ligation|transplant|wound|lesion|\bsham\b|amputat|bypass", s):
        return "injury or surgery"
    if re.search(r"co-?cultur|cocultur|conditioned medium", s):
        return "co-culture"
    if re.search(r"infect|\bvirus\b|viral|bacteri|\bmoi\b|sars|influenza|\bhiv\b|cmv|mycobacter|\bmtb\b|plasmodium|falciparum|salmonella|pylori|toxoplasma", s):
        return "infection"
    if re.search(r"\banti-|antibod|mab\b|umab\b|ximab|zumab|checkpoint|blockade|\bpd-?1\b", s):
        return "antibody"
    if re.search(r"\bil-?\d|\bifn|interferon|\btnf|\btgf|\begf\b|\bfgf|\bbmp\d?|\bwnt|\bshh\b|\bvegf|gm-csf|\bcsf\b|\blif\b|cytokine|chemokine|\binsulin\b|activin|noggin|\bccl\d|\bcxcl\d|growth factor", s):
        return "cytokine or growth factor"
    if re.search(r"hypoxi|normoxi|temperature|\bheat\b|\bcold\b|stretch|shear|oxygen|pressure|glucose|starv|serum|microgravity", s):
        return "other physical"
    if DOSE_RE.search(t) or DRUGLIKE.search(s):
        return "small molecule"
    return "other"


def control_role(t: str, factor_type: str, ptype: str) -> str | None:
    s = t.strip()
    if CTRL_NT.search(s) and ptype in GENETIC_TYPES:
        return "non-targeting guide control"
    if factor_type == "infection" and (CTRL_MOCK.search(s) or CTRL_UNTREATED.search(s)):
        return "mock control"
    if factor_type == "genetic" and CTRL_WT.search(s):
        return "wild-type control"
    if CTRL_VEH.search(s) and not re.search(r"\+|plus| and |with (?!vehicle)", s, re.I):
        return "vehicle control"
    if CTRL_MOCK.search(s):
        return "mock control"
    if CTRL_UNTREATED.search(s) or NEGATIVE.search(s):
        return "mock control" if factor_type == "infection" or ptype == "infection" else "untreated control"
    return None


DRUGLIKE = re.compile(r"(inib|tinib|ciclib|rafenib|mab|stat|mycin|micin|cillin|platin|olol|azole|prazole|tide|vir|parin|semide|sone|olone|asone|mustine|rubicin|taxel|trexate|abine|idine|amide|amine|azine|epam|oxacin|cycline|lukast|sartan|pril|dipine|tinib|lisib|parib|zomib|nostat|tecan)\b|\b(dexamethasone|tamoxifen|estradiol|oestrogen|estrogen|testosterone|retinoic acid|forskolin|chir\d*|lps|lipopolysaccharide|pma|ionomycin|nicotine|ethanol|alcohol|cocaine|morphine|cisplatin|doxycycline|dox|metformin|rapamycin|sirolimus|tacrolimus|cyclosporin|ciclosporin|azacitidine|aza|dac|decitabine|venetoclax|ibrutinib|bortezomib|melphalan|prednisolone|prednisone|steroid|steroids|chemotherapy|drug|inhibitor|agonist|antagonist|compound|statin|hormone|vitamin|acid)\b", re.I)
STRIP = re.compile(r"\b(treated with|treatment with|treatment|treated|stimulation with|stimulated with|stimulation|stimulated|exposure to|exposure|exposed to|incubated with|incubation with|in vitro|cells?)\b", re.I)


def clean_agent(t: str) -> str:
    s = DOSE_RE.sub(" ", t)
    s = TIME_RE.sub(" ", s)
    s = STRIP.sub(" ", s)
    s = re.sub(r"\(\s*\)|,\s*,", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" ,;:-()")
    return s or t.strip()


class Resolver:
    """Agent name -> ontology id through EBI OLS exact search, cached in agents.json."""

    def __init__(self, path: str, offline: bool):
        self.path = path
        self.offline = offline
        self.cache = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
        self.calls = 0

    def save(self) -> None:
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(dict(sorted(self.cache.items())), f, indent=0, ensure_ascii=False)

    def lookup(self, name: str, ontologies: str) -> tuple[str, str] | None:
        key = f"{ontologies}|{name.lower()}"
        if key in self.cache:
            v = self.cache[key]
            return (v[0], v[1]) if v else None
        if self.offline or len(name) > 60 or len(name) < 2:
            return None
        u = "https://www.ebi.ac.uk/ols4/api/search?" + urllib.parse.urlencode({"q": name, "ontology": ontologies, "exact": "true", "rows": 5, "fieldList": "obo_id,label,ontology_name,is_obsolete"})
        hit = None
        for attempt in range(3):
            try:
                d = json.load(urllib.request.urlopen(u, timeout=30))
                docs = [x for x in d["response"]["docs"] if x.get("obo_id") and not x.get("is_obsolete")]
                # PR: prefer the human protein ("(human)") or the generic gene product
                docs.sort(key=lambda x: (0 if "(human)" in x.get("label", "") else 1 if x.get("ontology_name") == "chebi" else 2))
                if docs:
                    hit = [docs[0]["obo_id"], docs[0]["label"]]
                break
            except Exception:
                time.sleep(2 * (attempt + 1))
        self.calls += 1
        time.sleep(0.25)  # about 4 requests a second
        self.cache[key] = hit
        if self.calls % 100 == 0:
            self.save()
            print(f"  OLS lookups: {self.calls}", file=sys.stderr)
        return (hit[0], hit[1]) if hit else None


ONTOLOGY_FOR = {
    "small molecule": "chebi",
    "cytokine or growth factor": "pr,chebi",
    "antibody": "chebi",
    "infection": "ncbitaxon",
    "vaccine": "vo,chebi",
}


def perturbation_rows(text: str, factor_type: str, design_role: str | None, sym, ali, res: Resolver) -> list[dict]:
    """Rows for one level / GEO value. Empty when it names no perturbation."""
    t = (text or "").strip()
    if not t or NULLISH.match(t) and not CTRL_UNTREATED.match(t):
        return []
    if NOT_AN_AGENT.search(t):
        return []
    rows = []
    parts = [p for p in re.split(r"\s\+\s|\s+plus\s+|;\s*|\s&\s", t) if p.strip()] or [t]
    for part in parts[:6]:
        ptype = classify_type(part, factor_type)
        role = control_role(part, factor_type, ptype)
        if role is None and design_role == "reference" and len(parts) == 1:
            role = "wild-type control" if factor_type == "genetic" else "mock control" if factor_type == "infection" else "untreated control"
        if role is None:
            role = "perturbed"
        dose = DOSE_RE.search(part)
        dur = TIME_RE.search(part)
        base = {
            "perturbation_type": ptype,
            "type_term_id": PERTURBATION_TYPES[ptype],
            "dose_value": float(dose.group(1)) if dose and role == "perturbed" else None,
            "dose_unit": DOSE_UNITS[dose.group(2).lower()][0] if dose and role == "perturbed" else None,
            "dose_unit_id": DOSE_UNITS[dose.group(2).lower()][1] if dose and role == "perturbed" else None,
            "duration_value": float(dur.group(1)) if dur else None,
            "duration_unit": TIME_UNITS[time_unit(dur.group(2))][0] if dur else None,
            "duration_unit_id": TIME_UNITS[time_unit(dur.group(2))][1] if dur else None,
            "role": role,
        }
        if ptype in GENETIC_TYPES:
            gl = genes_in(part, sym, ali)
            if role != "perturbed" and not gl:
                rows.append({**base, "agent": clean_agent(part), "agent_id": None, "target_gene_id": None, "target_gene_symbol": None})
            for g, ens in gl or [(None, None)]:
                rows.append({**base, "agent": g or clean_agent(part), "agent_id": ens, "target_gene_id": ens, "target_gene_symbol": g})
            continue
        agent = clean_agent(part)
        agent_id = None
        if role == "perturbed" and ptype == "other" and len(agent) <= 40:
            hit = res.lookup(agent, "chebi")
            if hit:
                ptype = "small molecule"
                base["perturbation_type"], base["type_term_id"] = ptype, PERTURBATION_TYPES[ptype]
                agent_id = hit[0]
        if role == "perturbed" and ptype in ONTOLOGY_FOR and agent_id is None:
            hit = res.lookup(agent, ONTOLOGY_FOR[ptype])
            if hit is None and ptype == "infection":
                short = re.sub(r"\b(infection|infected|strain|isolate|virus|positive)\b.*$", "", agent, flags=re.I).strip()
                if short and short != agent:
                    hit = res.lookup(short, "ncbitaxon")
            if hit:
                agent_id = hit[0]
        elif role == "vehicle control":
            m = CTRL_VEH.search(part)
            veh = {"dmso": ("dimethyl sulfoxide", "CHEBI:28262"), "pbs": ("phosphate-buffered saline", None), "saline": ("saline", None)}.get(m.group(0).lower()) if m else None
            if veh:
                agent, agent_id = veh
        rows.append({**base, "agent": agent, "agent_id": agent_id, "target_gene_id": None, "target_gene_symbol": None})
    return rows


# agents build.py could not ground, matched by a model and checked against OLS and HGNC (verify_matches.py)
_MATCHES_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "agent-matches.json")
MATCHES: dict = json.load(open(_MATCHES_PATH, encoding="utf-8")) if os.path.exists(_MATCHES_PATH) else {}


def apply_match(x: dict) -> int:
    """Fill a perturbed row's agent and target from agent-matches.json; 1 when it did."""
    m = MATCHES.get(x["agent"])
    if not m or x["role"] != "perturbed" or x["agent_id"] or x["target_gene_id"]:
        return 0
    x["agent_id"] = m["agent_id"]
    x["target_gene_id"], x["target_gene_symbol"] = m["target_gene_id"], m["target_gene_symbol"]
    if x["perturbation_type"] == "other" and m["agent_id"]:
        t = "small molecule" if m["agent_id"].startswith("CHEBI:") else "infection" if m["agent_id"].startswith("NCBITaxon:") else "cytokine or growth factor"
        x["perturbation_type"], x["type_term_id"] = t, PERTURBATION_TYPES[t]
    x["confidence"] = round(min(float(x.get("confidence") or 1), m["confidence"]), 2)
    label = m.get("agent_label") or m.get("target_gene_symbol")
    x["evidence"] = f"{x.get('evidence') or ''}; agent matched by model to {label} ({m['confidence']})".lstrip("; ")
    return 1


def display(r: dict) -> str:
    if r["role"] != "perturbed":
        return r["role"] + (f" ({r['agent']})" if r["role"] == "vehicle control" and r["agent"] else "")
    if r["perturbation_type"] in GENETIC_TYPES and r["target_gene_symbol"]:
        return f"{r['perturbation_type']}, {r['target_gene_symbol']}"
    s = r["agent"]
    if r["dose_value"] is not None:
        u = {"nanomolar": "nM", "micromolar": "µM", "millimolar": "mM", "nanogram per milliliter": "ng/ml", "microgram per milliliter": "µg/ml",
             "milligram per milliliter": "mg/ml", "milligram per kilogram": "mg/kg", "milligram per liter": "mg/l", "gray": "Gy", "percent": "%"}[r["dose_unit"]]
        s += f" {r['dose_value']:g} {u}"
    if r["duration_value"] is not None:
        u = {"minute": "min", "hour": "h", "day": "d", "week": "wk", "month": "mo"}[r["duration_unit"]]
        s += f", {r['duration_value']:g} {u}"
    return s[:160]


def summary_of(rows: list[dict]) -> str | None:
    """The old three-value perturbation, computed: genetic beats treated beats control."""
    if any(r["role"] == "perturbed" and r["perturbation_type"] in GENETIC_TYPES - {"natural genetic variant"} for r in rows):
        return "genetic"
    if any(r["role"] == "perturbed" and r["perturbation_type"] not in GENETIC_TYPES for r in rows):
        return "treated"
    if rows and all(r["role"] != "perturbed" for r in rows):
        return "control"
    return None


GEO_PERTURBATION_KEYS = {"treatment": "treatment", "agent": "treatment", "stimulation": "treatment", "stimulus": "treatment", "drug": "treatment",
                         "infection": "infection", "genotype": "genetic", "genotype/variation": "genetic", "genetic modification": "genetic",
                         "transfection": "genetic", "transduction": "genetic", "crispr": "genetic", "sgrna": "genetic", "guide": "genetic", "knockdown": "genetic"}

# ── assay terms (EFO; labels and parents checked on OLS 2026-12-16) ─────────

EFO_TERMS = {
    "EFO:0009899": ("10x 3' v2", ["EFO:0030003"]),
    "EFO:0009922": ("10x 3' v3", ["EFO:0030003"]),
    "EFO:0022604": ("10x 3' v4", ["EFO:0030003"]),
    "EFO:0011025": ("10x 5' v1", ["EFO:0030004"]),
    "EFO:0009900": ("10x 5' v2", ["EFO:0030004"]),
    "EFO:0022605": ("10x 5' v3", ["EFO:0030004"]),
    "EFO:0030003": ("10x 3' transcription profiling", ["EFO:0030080"]),
    "EFO:0030004": ("10x 5' transcription profiling", ["EFO:0030080"]),
    "EFO:0030080": ("10x transcription profiling", ["EFO:0008995"]),
    "EFO:0030059": ("10x multiome", ["EFO:0008913", "EFO:0008995"]),
    "EFO:0010961": ("Visium Spatial Gene Expression", ["EFO:0008995", "EFO:0030005"]),
    "EFO:0008995": ("10x technology", []),
    "EFO:0008913": ("single-cell RNA sequencing", []),
    "EFO:0030005": ("spatial transcriptomics by high-throughput sequencing", []),
}


def efo_ancestors(t: str) -> dict[str, int]:
    out = {t: 0}
    frontier = [(t, 0)]
    while frontier:
        x, d = frontier.pop()
        for p in EFO_TERMS[x][1]:
            if p not in out or out[p] > d + 1:
                out[p] = d + 1
                frontier.append((p, d + 1))
    return out


def norm_label(s: str) -> str:
    """functions/_shared ontology label_norm form."""
    import unicodedata
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"['\"`‘’]", "", s)
    s = re.sub(r"[_\-,/()\[\]{};:+]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


# ── SQL ──────────────────────────────────────────────────────────────────────


def q(v) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(float(v)) if isinstance(v, float) else str(v)
    return "'" + str(v).replace("'", "''") + "'"


def write_chunks(path_base: str, stmts: list[str], per_file: int = 4000) -> list[str]:
    files = []
    for k in range(0, max(len(stmts), 1), per_file):
        p = f"{path_base}-{k // per_file + 1:02d}.sql"
        with open(p, "w", encoding="utf-8") as f:
            f.write("\n".join(stmts[k : k + per_file]) + "\n")
        files.append(p)
    return files


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="indir", required=True)
    ap.add_argument("--hgnc", required=True, help="hgnc_complete_set.txt")
    ap.add_argument("--out", default=os.path.join(HERE, "out"))
    ap.add_argument("--offline", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    load = lambda n: json.load(open(os.path.join(a.indir, n), encoding="utf-8"))[0]["results"]
    gsm = load("gsm.json")
    props = load("props.json")
    design = load("design.json")
    served = {r["gsm_id"]: r for r in gsm}
    sym, ali = load_hgnc(a.hgnc)
    res = Resolver(os.path.join(HERE, "agents.json"), a.offline)
    summary: dict = {"version": VERSION, "served": len(served)}

    # sample_source
    pp: dict[str, dict] = defaultdict(dict)
    for r in props:
        pp[r["gsm_id"]][r["property"]] = (r["value"], r["confidence"])
    ss_stmts = [f"DELETE FROM sample_property WHERE property = 'sample_source' AND version = {q(VERSION)};"]
    ss_count, review = Counter(), []
    for g, p in pp.items():
        if g not in served:
            continue
        tt, sk = p.get("tissue_type", (None, None)), p.get("sample_kind", (None, None))
        val, flag = sample_source(tt[0], sk[0])
        if not val:
            continue
        conf = min(c for c in (tt[1], sk[1]) if c is not None)
        ev = f"tissue_type: {tt[0] or '-'}; sample_kind: {sk[0] or '-'}" + ("; review: the two fields disagree" if flag else "")
        if flag:
            review.append((g, served[g]["gse_id"], tt[0], sk[0], val))
        ss_count[val] += 1
        ss_stmts.append(
            f"INSERT OR REPLACE INTO sample_property (gsm_id, gse_id, property, value, source, confidence, evidence, version) VALUES ({q(g)}, {q(served[g]['gse_id'])}, 'sample_source', {q(val)}, 'geo', {round(conf * (0.8 if flag else 1), 3)}, {q(ev)}, {q(VERSION)});"
        )
    summary["sample_source"] = dict(ss_count)
    summary["sample_source_review"] = len(review)

    # suspension_type
    su_stmts = [f"DELETE FROM sample_property WHERE property = 'suspension_type' AND version = {q(VERSION)};"]
    su_count = Counter()
    for g, r in served.items():
        s = suspension(r)
        if not s:
            continue
        su_count[s[0]] += 1
        su_stmts.append(
            f"INSERT OR REPLACE INTO sample_property (gsm_id, gse_id, property, value, source, confidence, evidence, version) VALUES ({q(g)}, {q(r['gse_id'])}, 'suspension_type', {q(s[0])}, {q(s[1])}, {s[2]}, {q(s[3])}, {q(VERSION)});"
        )
    summary["suspension_type"] = dict(su_count)

    # donors
    do_stmts = []
    have_donor = set()
    for r in props:
        pass
    for g, r in served.items():
        try:
            c = json.loads(r.get("characteristics") or "{}")
        except Exception:
            c = {}
        if not isinstance(c, dict):
            continue
        for v, ev in donors(c):
            have_donor.add(g)
            do_stmts.append(
                f"INSERT OR IGNORE INTO sample_attr (gsm_id, gse_id, attr, value_raw, value_norm, source, confidence, evidence, extractor_version) VALUES ({q(g)}, {q(r['gse_id'])}, 'donor', {q(v)}, {q(v)}, 'geo', 0.9, {q(ev)}, {q(VERSION)});"
            )
    summary["donor_samples"] = len(have_donor)

    # perturbation
    by_gsm: dict[str, list] = defaultdict(list)
    for r in design:
        if r["gsm_id"] in served and r["type"] in ("treatment", "genetic", "infection"):
            if r["type"] == "genetic" and NOT_PERTURBATION_FACTOR.search(r.get("fname") or ""):
                continue
            by_gsm[r["gsm_id"]].append(r)
    pert: dict[str, list] = {}
    for g, lv in by_gsm.items():
        rows = []
        for r in lv:
            text = r.get("standard") or r.get("label") or ""
            for x in perturbation_rows(text, r["type"], r.get("role"), sym, ali, res):
                x.update(source="model", confidence=0.8 if r.get("role") in ("test", "reference") else 0.7, evidence=f"curated design {r['gse_id']} {r['factor_id']} '{r.get('fname')}': {text}")
                rows.append(x)
        if rows:
            pert[g] = rows
    for g, r in served.items():
        if g in pert:
            continue
        try:
            c = json.loads(r.get("characteristics") or "{}")
        except Exception:
            c = {}
        if not isinstance(c, dict):
            continue
        rows = []
        for k, v in c.items():
            ft = GEO_PERTURBATION_KEYS.get(k.lower().strip())
            if not ft or v is None:
                continue
            for x in perturbation_rows(str(v), ft, None, sym, ali, res):
                if x["perturbation_type"] == "natural genetic variant" and x["role"] == "perturbed" and not x["target_gene_id"]:
                    continue
                if x["perturbation_type"] == "other" and x["role"] == "perturbed":
                    continue
                x.update(source="geo", confidence=0.7, evidence=f"{k}: {v}")
                rows.append(x)
        if rows:
            pert[g] = rows
    res.save()
    pe_stmts = [f"DELETE FROM sample_perturbation WHERE version = {q(VERSION)};"]
    types, roles, grounded, n_rows, summ = Counter(), Counter(), 0, 0, Counter()
    review_rows = []
    cols = ["perturbation_type", "type_term_id", "agent", "agent_id", "target_gene_id", "target_gene_symbol", "dose_value", "dose_unit", "dose_unit_id", "duration_value", "duration_unit", "duration_unit_id", "role", "display", "source", "confidence", "evidence"]
    matched = 0
    for g, rows in pert.items():
        for x in rows:
            matched += apply_match(x)
        # one row per distinct agent and role
        seen, uniq = set(), []
        for x in rows:
            k = (x["perturbation_type"], x["agent"], x["role"], x["dose_value"], x["duration_value"])
            if k not in seen:
                seen.add(k)
                uniq.append(x)
        summ[summary_of(uniq)] += 1
        for i, x in enumerate(uniq[:12]):
            x["display"] = display(x)
            types[x["perturbation_type"]] += 1
            roles[x["role"]] += 1
            grounded += 1 if x["agent_id"] else 0
            n_rows += 1
            review_rows.append([g, served[g]["gse_id"], *[x[c] for c in cols]])
            pe_stmts.append(
                f"INSERT OR REPLACE INTO sample_perturbation (gsm_id, gse_id, idx, {', '.join(cols)}, version) VALUES ({q(g)}, {q(served[g]['gse_id'])}, {i}, {', '.join(q(x[c]) for c in cols)}, {q(VERSION)});"
            )
    summary["perturbation_model_matches"] = matched
    summary["perturbation"] = {"samples": len(pert), "rows": n_rows, "grounded_rows": grounded, "types": dict(types), "roles": dict(roles), "summary": {str(k): v for k, v in summ.items()}, "ols_calls": res.calls}

    # EFO assay terms
    on_stmts = []
    for t, (label, _) in EFO_TERMS.items():
        on_stmts.append(f"INSERT OR REPLACE INTO ontology_term (term_id, ontology, label, release, depth) VALUES ({q(t)}, 'EFO', {q(label)}, 'efo OLS 2026-12-16', NULL);")
        for anc, d in efo_ancestors(t).items():
            on_stmts.append(f"INSERT OR IGNORE INTO ontology_closure (term_id, ancestor_id, distance) VALUES ({q(t)}, {q(anc)}, {d});")
        on_stmts.append(f"INSERT OR IGNORE INTO ontology_label (label_norm, term_id, ontology, kind) VALUES ({q(norm_label(label))}, {q(t)}, 'EFO', 'label');")
        on_stmts.append(f"INSERT OR IGNORE INTO ontology_label (label_norm, term_id, ontology, kind) VALUES ({q(t.lower())}, {q(t)}, 'EFO', 'id');")

    files = []
    files += write_chunks(os.path.join(a.out, "sample-source"), ss_stmts)
    files += write_chunks(os.path.join(a.out, "suspension-type"), su_stmts)
    files += write_chunks(os.path.join(a.out, "donor"), do_stmts)
    files += write_chunks(os.path.join(a.out, "perturbation"), pe_stmts)
    files += write_chunks(os.path.join(a.out, "assay-terms"), on_stmts)
    summary["files"] = [os.path.basename(f) for f in files]
    with open(os.path.join(a.out, "perturbation-review.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["gsm_id", "gse_id", *cols])
        w.writerows(review_rows)
    with open(os.path.join(a.out, "sample-source-review.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["gsm_id", "gse_id", "tissue_type", "sample_kind", "sample_source"])
        w.writerows(review)
    with open(os.path.join(a.out, "summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=1)
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
