/**
 * The questions a study page hands to an assistant that has the singlet connector: each is a full request, naming the study, the
 * comparison and the rule the answer must follow, so it can be pasted as it stands. Pure.
 */
import type { ContrastRowView } from "./study-contrasts";

export interface StudyAsk {
  key: string;
  /** the question as the page lists it */
  title: string;
  /** what the assistant uses for it */
  how: string;
  prompt: string;
}

export interface AskStudy {
  gse: string;
  title: string | null;
  organism: string;
  tissue: string;
  samples: number;
}

const RULE = "Sum the counts per sample within each cell type and test with one value per sample, or per donor where the record names donors. Never treat cells as replicates.";

export function studyAsks(s: AskStudy, contrast: ContrastRowView | null): StudyAsk[] {
  const open = `Use the singlet connector. Open study ${s.gse}${s.title ? ` ("${s.title}")` : ""}`;
  const link = `\n\nStudy page: https://singlet.bio/study/${s.gse}`;
  const asks: StudyAsk[] = [];
  if (contrast) {
    const [a, b] = [contrast.test, contrast.reference];
    const unit = a.donors != null && b.donors != null ? "donors" : "samples";
    const n = (x: typeof a) => (unit === "donors" ? x.donors : x.gsms.length);
    const which = `comparison ${contrast.id} (${a.name} against ${b.name}, ${n(a)} and ${n(b)} ${unit})`;
    asks.push(
      {
        key: "differ",
        title: `Which genes differ between ${a.name} and ${b.name}?`,
        how: `Uses comparison ${contrast.id}`,
        prompt: `${open}, ${which}.\n\nFind the genes that differ between the two groups in each main cell type. ${RULE} Leave out a cell type with fewer than 3 samples of 10 or more cells on either side, and say which ones you left out.\n\nFor each cell type give the number of genes that pass a 5% false discovery rate, the strongest genes in each direction with their effect sizes, and whether any result rests on one sample.${link}`,
      },
      {
        key: "agree",
        title: "Do other studies find the same?",
        how: "Searches the atlas for matching comparisons",
        prompt: `${open}, ${which}.\n\nSearch the atlas for other studies that make the same comparison${s.tissue ? `, in ${s.tissue} first and then in other tissues` : ""}. List each with its samples per group, its assay and how strong its design is. Then pick the best matched ones and check whether the leading differences in ${s.gse} point the same way there. ${RULE}${link}`,
      },
      {
        key: "confounds",
        title: "What else differs between the groups?",
        how: "Reads the study design and the sample records",
        prompt: `${open}, ${which}.\n\nRead the study design and every sample's record. Tell me what else differs between the two groups: donor sex and age, tissue site, assay, batch, sequencing depth, cells called and cell type shares. Say which of these cannot be separated from the comparison, which the record does not state, and how that limits what I can conclude.${link}`,
      }
    );
  } else {
    asks.push(
      {
        key: "cells",
        title: "Which cells are in this study, and how do I know?",
        how: "Reads cell labels and marker genes",
        prompt: `${open}.\n\nList the main cell types with their cells per sample. For each, show the marker genes that support the label, and point out any type that rests on one sample or on few cells.${link}`,
      },
      {
        key: "controls",
        title: "Which controls match these samples?",
        how: "Searches the atlas for matched samples",
        prompt: `${open}.\n\nFind samples in other studies that could serve as controls for it: same organism${s.organism ? ` (${s.organism})` : ""}, same tissue${s.tissue ? ` (${s.tissue})` : ""}, same assay, and close in age and sex where those are stated. List them with samples and cells per study, and say what still differs.${link}`,
      }
    );
  }
  asks.push({
    key: "similar",
    title: "Which studies could I combine with this one?",
    how: "Compares studies by tissue, assay and design",
    prompt: `${open}.\n\nFind the studies that are closest to it in tissue, condition and assay. Compare them on samples, donors, cells per sample and design, and tell me which I could combine with ${s.gse} and what I would have to correct for.${link}`,
  });
  return asks.slice(0, 4);
}
