/**
 * The broad group a disease belongs to, from its MONDO id and every term above it. The search page lists diseases under these groups,
 * and the curation job can import `diseaseGroup` to store the same one, so there is a single definition.
 *
 * Ids, not words: MONDO files idiopathic pulmonary fibrosis under pneumonia and so under infectious disease, and a word rule read that
 * as an infection. MONDO gives most diseases several parents, so the rules are in order and the first that applies wins; `EXACT` holds
 * the diseases whose MONDO parents lead to a group nobody would look in. Pass the full ancestor list: a shortened one loses the
 * body-system terms the rules test. Checked 2026-12-16 against the 194 MONDO terms the atlas uses.
 */
export const DISEASE_GROUPS = [
  "Healthy",
  "Cancer and tumors",
  "Infectious",
  "Autoimmune",
  "Blood and immune",
  "Brain and nerve",
  "Cardiovascular",
  "Lung and airway",
  "Kidney and liver",
  "Gut and digestive",
  "Metabolic and endocrine",
  "Skin",
  "Eye",
  "Bone, joint and muscle",
  "Pregnancy and reproductive",
  "Other",
] as const;
export type DiseaseGroup = (typeof DISEASE_GROUPS)[number];

/** PATO "normal": a donor stated to be healthy. */
const HEALTHY = "PATO:0000461";

const EXACT: Record<string, DiseaseGroup> = {
  "MONDO:0100244": "Blood and immune", // paroxysmal nocturnal hemoglobinuria (MONDO: also kidney, metabolic)
  "MONDO:0008538": "Cardiovascular", // temporal arteritis (also central nervous system)
  "MONDO:0009735": "Skin", // Netherton syndrome (also eye)
  "MONDO:0010519": "Brain and nerve", // alpha thalassemia-X-linked intellectual disability syndrome (also reproductive)
  "MONDO:0023006": "Cardiovascular", // doxorubicin induced cardiomyopathy (no parents in the current release)
  "MONDO:0005076": "Other", // periodontitis (under skeletal system)
  "MONDO:0006937": "Other", // pulpitis (under infection and skeletal system)
};

/** In order: the first rule with the disease or one of its ancestors wins. */
const RULES: [DiseaseGroup, string[]][] = [
  ["Cancer and tumors", ["MONDO:0005070", "MONDO:0023370"]], // neoplasm; neoplastic disease or syndrome
  ["Lung and airway", ["MONDO:0002429"]], // idiopathic interstitial pneumonia, before infection: MONDO puts pneumonia there
  ["Infectious", ["MONDO:0005550"]],
  ["Metabolic and endocrine", ["MONDO:0005015"]], // diabetes mellitus, type 1 with the others
  ["Gut and digestive", ["MONDO:0005265", "MONDO:0005130"]], // inflammatory bowel disease; celiac disease
  ["Kidney and liver", ["MONDO:0005240", "MONDO:0002515"]], // kidney disorder; hepatobiliary disorder
  ["Autoimmune", ["MONDO:0007179"]],
  ["Eye", ["MONDO:0005328"]],
  ["Skin", ["MONDO:0005093"]],
  ["Brain and nerve", ["MONDO:0005559", "MONDO:0002025", "MONDO:0002602"]], // neurodegenerative; psychiatric; central nervous system
  ["Pregnancy and reproductive", ["MONDO:0024575"]], // pregnancy disorder, before vascular (preeclampsia)
  ["Lung and airway", ["MONDO:0005087"]], // respiratory system disorder
  ["Cardiovascular", ["MONDO:0004995"]],
  ["Gut and digestive", ["MONDO:0004335"]],
  ["Pregnancy and reproductive", ["MONDO:0005039"]],
  ["Blood and immune", ["MONDO:0005570", "MONDO:0005046", "MONDO:0019751"]], // hematologic; immune system; autoinflammatory
  ["Metabolic and endocrine", ["MONDO:0005066", "MONDO:0005151"]],
  ["Bone, joint and muscle", ["MONDO:0002081"]],
  ["Brain and nerve", ["MONDO:0005071"]], // nervous system disorder
];

/** The group of a disease term; `ancestors` is its whole closure. "Other" when no rule applies. */
export function diseaseGroup(id: string, ancestors: readonly string[] = []): DiseaseGroup {
  if (id === HEALTHY) return "Healthy";
  if (EXACT[id]) return EXACT[id];
  const above = new Set([id, ...ancestors]);
  return RULES.find(([, ids]) => ids.some((x) => above.has(x)))?.[0] ?? "Other";
}

// ── the tree under the groups ─────────────────────────────────────────────────

/**
 * The MONDO terms that make the branches of the tree, under the group they belong to: the levels people look a disease up by. MONDO's own
 * upper levels ("disease by body system or component") and its one-child links are left out; every link kept is one MONDO states.
 * Ids and names checked on OLS 2026-12-16. A parent comes before its branches, and where a disease sits in two branches of one
 * group the first listed wins.
 */
export const DISEASE_BRANCHES: { id: string; label: string; group: DiseaseGroup; parent?: string }[] = [
  { id: "MONDO:0044881", label: "hematopoietic and lymphoid cell neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0005059", label: "leukemia", group: "Cancer and tumors", parent: "MONDO:0044881" },
  { id: "MONDO:0005062", label: "lymphoma", group: "Cancer and tumors", parent: "MONDO:0044881" },
  { id: "MONDO:0004959", label: "plasma cell neoplasm", group: "Cancer and tumors", parent: "MONDO:0044881" },
  { id: "MONDO:0020076", label: "myeloproliferative neoplasm", group: "Cancer and tumors", parent: "MONDO:0044881" },
  { id: "MONDO:0021100", label: "breast neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0021117", label: "lung neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0021223", label: "digestive system neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0021085", label: "gastric neoplasm", group: "Cancer and tumors", parent: "MONDO:0021223" },
  { id: "MONDO:0021118", label: "intestinal neoplasm", group: "Cancer and tumors", parent: "MONDO:0021223" },
  { id: "MONDO:0021040", label: "pancreatic neoplasm", group: "Cancer and tumors", parent: "MONDO:0021223" },
  { id: "MONDO:0021068", label: "ovarian neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0021248", label: "nervous system neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0021042", label: "glioma", group: "Cancer and tumors", parent: "MONDO:0021248" },
  { id: "MONDO:0021066", label: "urinary system neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0002531", label: "skin neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0006856", label: "mesothelial neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0021581", label: "connective tissue neoplasm", group: "Cancer and tumors" },
  { id: "MONDO:0005108", label: "viral infectious disease", group: "Infectious" },
  { id: "MONDO:0005113", label: "bacterial infectious disease", group: "Infectious" },
  { id: "MONDO:0005135", label: "parasitic infectious disease", group: "Infectious" },
  { id: "MONDO:0005554", label: "rheumatic disorder", group: "Autoimmune" },
  { id: "MONDO:0700220", label: "disease related to transplantation", group: "Blood and immune" },
  { id: "MONDO:0002280", label: "anemia", group: "Blood and immune" },
  { id: "MONDO:0005559", label: "neurodegenerative disease", group: "Brain and nerve" },
  { id: "MONDO:0002025", label: "psychiatric disorder", group: "Brain and nerve" },
  { id: "MONDO:0019512", label: "congenital heart malformation", group: "Cardiovascular" },
  { id: "MONDO:0004994", label: "cardiomyopathy", group: "Cardiovascular" },
  { id: "MONDO:0018882", label: "vasculitis", group: "Cardiovascular" },
  { id: "MONDO:0005240", label: "kidney disorder", group: "Kidney and liver" },
  { id: "MONDO:0005154", label: "liver disorder", group: "Kidney and liver" },
  { id: "MONDO:0005015", label: "diabetes mellitus", group: "Metabolic and endocrine" },
  { id: "MONDO:0005283", label: "retinal disorder", group: "Eye" },
  { id: "MONDO:0005578", label: "arthritic joint disease", group: "Bone, joint and muscle" },
];
const BRANCH = new Map(DISEASE_BRANCHES.map((b) => [b.id, b]));
const depthOf = (id: string): number => (BRANCH.get(id)?.parent ? 1 + depthOf(BRANCH.get(id)!.parent!) : 0);

/** Terms too broad to nest anything under: they say no more than their group ("cancer", "neoplasm", "infectious disease"). */
const BROAD = new Set(["MONDO:0004992", "MONDO:0005070", "MONDO:0005550"]);

export interface DiseaseNode {
  /** the MONDO id, or null for a group of this page */
  id: string | null;
  label: string;
  /** every disease in this row or a row under it, as the index in `terms` */
  keys: number[];
  /** index of the row it sits in, in the returned list (a parent comes first) */
  parent?: number;
}

/**
 * The diseases an atlas holds as a tree: group, MONDO branch, then each disease under the narrowest disease of the atlas that MONDO puts
 * above it (lung adenocarcinoma in non-small cell lung carcinoma in lung cancer). `ancestorsOf` gives a term's whole closure. A branch
 * that would hold one disease is left out, and "normal" stays beside the groups.
 */
export function diseaseTree(terms: readonly (readonly [id: string, label: string])[], ancestorsOf: (id: string) => readonly string[]): DiseaseNode[] {
  const at = new Map(terms.map(([id], k) => [id, k]));
  const up = new Map(terms.map(([id]) => [id, new Set(ancestorsOf(id).filter((a) => a !== id))]));
  const group = new Map(terms.map(([id]) => [id, diseaseGroup(id, [...up.get(id)!])]));
  const branchOf = (id: string): string | null => {
    if (BRANCH.get(id)?.group === group.get(id)) return id;
    let best: string | null = null;
    for (const b of DISEASE_BRANCHES) if (b.group === group.get(id) && up.get(id)!.has(b.id) && (!best || depthOf(b.id) > depthOf(best))) best = b.id;
    return best;
  };
  // the row each disease sits in: the narrowest disease above it in the same branch, else the branch, else the group
  const above = new Map<string, string | null>();
  for (const [id] of terms) {
    const branch = branchOf(id);
    if (branch === id) {
      above.set(id, BRANCH.get(id)!.parent ?? null);
      continue;
    }
    let best: string | null = null;
    for (const a of up.get(id)!) {
      if (!at.has(a) || BROAD.has(a) || BRANCH.has(a) || group.get(a) !== group.get(id) || branchOf(a) !== branch) continue;
      if (!best || up.get(a)!.size > up.get(best)!.size) best = a;
    }
    above.set(id, best ?? branch);
  }
  const parentOf = (id: string): string | null => above.get(id) ?? BRANCH.get(id)?.parent ?? null;
  const held = new Map<string, number[]>();
  for (const [id] of terms) for (let x: string | null = id, n = 0; x && n < 24; x = parentOf(x), n++) held.set(x, [...(held.get(x) ?? []), at.get(id)!]);
  const out: DiseaseNode[] = [];
  const label = (id: string) => BRANCH.get(id)?.label ?? terms[at.get(id)!][1];
  for (const g of DISEASE_GROUPS) {
    if (g === "Healthy") continue;
    const mine = terms.flatMap(([id], k) => (group.get(id) === g ? [k] : []));
    if (!mine.length) continue;
    const root = out.push({ id: null, label: g, keys: mine }) - 1;
    // a branch whose diseases all sit in one row under it says nothing more than that row ("lung neoplasm" over "lung cancer")
    const repeated = new Set([...held].flatMap(([id, keys]) => (parentOf(id) && held.get(parentOf(id)!)?.length === keys.length ? [parentOf(id)] : [])));
    const rows = [...held].filter(([id, keys]) => keys.length > 1 && !repeated.has(id) && (BRANCH.get(id)?.group ?? group.get(id)) === g);
    const shown = new Set(rows.map(([id]) => id));
    const draw = (id: string | null, parent: number) => {
      for (const [x, keys] of rows) {
        let p = parentOf(x);
        while (p && !shown.has(p)) p = parentOf(p);
        if (p !== id) continue;
        draw(x, out.push({ id: x, label: label(x), keys, parent }) - 1);
      }
    };
    draw(null, root);
  }
  return out;
}
