/** A study's samples, under its row in the studies table: what tells them apart, their cells in the selection, and the line that loads each. */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/integrations/api/client";
import { ageText, NONE, type Choices, type Cube } from "@/lib/cube";
import { Badge } from "./Contrasts";
import { fmt, fmtK } from "./parts";

/** One set of cells the table counts: the selection, or a group of a comparison. `per` counts every study, left out or not. */
export interface Counted {
  choices: Choices;
  per: Float64Array;
}

/** Sample fields whose values tell a study's samples apart, in the order they are named. */
const TELL_FIELDS = ["disease", "donor_status", "tissue", "sample_source", "perturbation_agent", "perturbation", "cell_line", "tumor_sample_type", "sorted", "development_stage", "chemistry"];

/** For each sample, the values that differ between the samples listed (at most three fields), and the age when it differs. */
function tellApart(cube: Cube, idx: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>(idx.map((i) => [i, []]));
  let used = 0;
  for (const f of TELL_FIELDS) {
    if (used >= 3) break;
    const codes = cube.sampleCodes[f];
    if (!codes) continue;
    const text = (i: number) => [...codes[i]].filter((k) => k !== NONE).map((k) => cube.label(f, k)).join(", ");
    const vals = new Set(idx.map(text));
    if (vals.size < 2) continue;
    used++;
    for (const i of idx) {
      const t = text(i);
      if (t) out.get(i)!.push(t);
    }
  }
  const ages = new Set(idx.map((i) => cube.ages[i]).filter((a) => !Number.isNaN(a)));
  if (ages.size > 1) for (const i of idx) if (!Number.isNaN(cube.ages[i])) out.get(i)!.push(cube.ages[i] < 0 ? ageText([cube.ages[i], cube.ages[i]]) : `${+cube.ages[i].toFixed(1)} y`);
  return out;
}

export function StudySamples({ gse, study, cube, sets, layers }: { gse: string; study: number; cube: Cube; sets: Counted[]; layers: Set<string>; gated?: () => boolean }) {
  const pair = sets.length === 2;
  const titles = useQuery({ queryKey: ["gse-titles", gse], queryFn: () => apiClient.gse(gse), staleTime: 3_600_000, retry: 0 });
  const names = useMemo(() => new Map((titles.data?.samples ?? []).map((s) => [s.gsm_id, s.title ?? s.source ?? ""])), [titles.data]);
  const idx = useMemo(() => {
    const xs: number[] = [];
    for (let i = 0; i < cube.nSamples; i++) if (cube.w.samples.study[i] === study && (!cube.qcTier[i] || sets.some((s) => s.per[i] > 0))) xs.push(i);
    return xs.sort((a, b) => (cube.w.samples.gsm[a] < cube.w.samples.gsm[b] ? -1 : 1));
  }, [cube, study, sets]);
  const tell = useMemo(() => tellApart(cube, idx), [cube, idx]);
  const size = cube.sampleSize();
  // a sample (its index) or the whole study (-1): the line that loads it whole in Python, copied
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  // a cell in both groups is one cell
  const cellsOf = (i: number) => Math.min(size[i], sets.reduce((a, s) => a + s.per[i], 0));
  const copy = (i: number) => {
    const key = i < 0 ? gse : cube.w.samples.gsm[i];
    const gsms = i < 0 ? idx.filter((j) => cellsOf(j) > 0).map((j) => cube.w.samples.gsm[j]) : [key];
    const mods = [...layers].filter((l) => l !== "counts");
    const line = `adata = singlet.load(${gsms.length === 1 ? JSON.stringify(gsms[0]) : JSON.stringify(gsms)}${mods.length ? `, modalities=${JSON.stringify([...layers])}` : ""})`;
    void navigator.clipboard?.writeText(line);
    setCopied(key);
  };
  const all = idx.reduce((k, i) => k + cellsOf(i), 0);
  const state = (key: string, n: number, label: string, title: string, i: number) =>
    copied === key ? (
      <span className="st ok">✓ Copied</span>
    ) : (
      <button type="button" className="lnk" disabled={n <= 0} title={n > 0 ? title : "No cells in your selection"} onClick={() => copy(i)}>
        {label}
      </button>
    );
  return (
    <div className="kids">
      <table>
        <thead>
          <tr>
            <th>Sample</th>
            <th />
            {pair && <th>Group</th>}
            <th className="num">Selected cells</th>
            <th className="num">All cells</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {idx.map((i) => {
            const gsm = cube.w.samples.gsm[i];
            const n = cellsOf(i);
            const inA = pair && sets[0].per[i] > 0;
            const inB = pair && sets[1].per[i] > 0;
            return (
              <tr key={gsm} className={n > 0 ? "" : "z"}>
                <td className="gsm">{gsm}</td>
                <td className="kt">
                  {names.get(gsm) || (titles.isLoading ? "…" : "")}
                  {(tell.get(i) ?? []).length > 0 && <small>{tell.get(i)!.join(" · ")}</small>}
                </td>
                {pair && (
                  <td className="kg">
                    {inA && <Badge side="a" />}
                    {inB && <Badge side="b" />}
                    <span className="sr-only">{[inA && "A", inB && "B"].filter(Boolean).join(" and ")}</span>
                  </td>
                )}
                <td className="num">{fmtK(n)}</td>
                <td className="num">{fmtK(size[i])}</td>
                <td className="kd">{state(gsm, n, "Copy code", `Copy the Python line that loads ${gsm} whole`, i)}</td>
              </tr>
            );
          })}
        </tbody>
        {idx.length > 1 && (
          <tfoot>
            <tr>
              <td>All</td>
              <td />
              {pair && <td />}
              <td className="num">{fmtK(all)}</td>
              <td className="num">{fmtK(idx.reduce((k, i) => k + size[i], 0))}</td>
              <td className="kd">{state(gse, all, "Copy code", `Copy the Python line that loads the samples of ${gse} that hold your cells`, -1)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      <p className="kl">
        <a className="u" href={`/study/${gse}`}>
          Open the study page
        </a>
      </p>
    </div>
  );
}
