/** A study's samples, under its row in the studies table: what tells them apart, their cells in the selection, and a download of each. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/integrations/api/client";
import { choicesWhere } from "@/lib/choices";
import { ageText, NONE, type Choices, type Cube } from "@/lib/cube";
import { busy, runDownload, uniformParts, type DlState } from "@/lib/download";
import { downloads } from "@/lib/find-api";
import { uniSamples } from "@/lib/plan";
import { Badge } from "./Contrasts";
import { fmt, fmtK, SearchMark } from "./parts";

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

export function StudySamples({ gse, study, cube, sets, layers, gated }: { gse: string; study: number; cube: Cube; sets: Counted[]; layers: Set<string>; gated: () => boolean }) {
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
  const [dl, setDl] = useState<{ gsm: string; s: DlState } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // a cell in both groups is one cell
  const cellsOf = (i: number) => Math.min(size[i], sets.reduce((a, s) => a + s.per[i], 0));
  // a sample (its index) or the whole study (-1): every selected cell, with no cap
  const get = async (i: number) => {
    if (gated()) return;
    const key = i < 0 ? gse : cube.w.samples.gsm[i];
    const plan = sets.flatMap((s) => {
      const xs = uniSamples(cube, s.per, i < 0 ? { study } : { sample: i });
      const n = xs.reduce((k, x) => k + Math.floor(x.cells), 0);
      return n ? uniformParts(xs, n, choicesWhere(cube, { ...s.choices, studies: new Set() }), s.choices.low) : [];
    });
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const done = await runDownload(plan, [...layers], ctl.signal, (s) => setDl({ gsm: key, s }));
      downloads.bump();
      setDl({ gsm: key, s: done });
    } catch (e) {
      setDl({ gsm: key, s: (e as Error).name === "AbortError" ? { kind: "idle" } : { kind: "error", message: (e as Error).message } });
    }
  };
  const running = !!dl && busy(dl.s);
  const all = idx.reduce((k, i) => k + cellsOf(i), 0);
  const state = (key: string, n: number, label: string, title: string, i: number) => {
    const mine = dl?.gsm === key ? dl.s : null;
    return (
      <>
        {mine && busy(mine) ? (
          <span className="st">
            <SearchMark size={11} busy />
            {mine.kind === "joining" ? "joining" : mine.kind === "downloading" ? `${(mine.bytes / 1e6).toFixed(1)} MB` : mine.kind === "getting" && mine.parts > 1 ? `file ${mine.part} of ${mine.parts}` : "getting"}
          </span>
        ) : mine?.kind === "done" ? (
          <span className="st ok">✓ {fmtK(mine.cells)}</span>
        ) : (
          <button type="button" className="lnk" disabled={n <= 0 || running} title={n > 0 ? title : "No cells in your selection"} onClick={() => void get(i)}>
            {label}
          </button>
        )}
        {mine?.kind === "error" && <span className="err">{mine.message}</span>}
      </>
    );
  };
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
                <td className="kd">{state(gsm, n, "Download", `Download the ${fmt(n)} cells of ${gsm} in your selection`, i)}</td>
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
              <td className="kd">{state(gse, all, "Download all", `Download the ${fmt(all)} cells of ${gse} in your selection, every sample`, -1)}</td>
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
