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
