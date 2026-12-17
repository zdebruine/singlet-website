/**
 * Running a download on the search page: its files fetched two at a time (src/lib/find-api.ts downloadPart), a file the export
 * refuses as too much to read split and asked again, a file of the uniform sample followed by the next file of the same draw, and
 * the files joined into one zip in a worker (src/lib/merge-zip.ts). The rail and each sample's row of the studies table use it.
 */
import { downloadPart, overBudget, saveBlob, splitPart, type Part } from "./find-api";
import { mergeInWorker } from "./merge-zip";
import { drawBalanced, drawUniform, FILE_CELLS, reachOf, seedOf, type UniSample } from "./uniform";
import { scoped } from "./choices";

export type DlState =
  | { kind: "idle" }
  | { kind: "getting"; part: number; parts: number }
  | { kind: "downloading"; part: number; parts: number; bytes: number }
  | { kind: "joining"; share: number }
  | { kind: "done"; files: string[]; cells: number; apart?: boolean; name: string }
  | { kind: "error"; message: string; /** an account gets past it */ signIn?: boolean };

const STEPS = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7];

/**
 * The amounts the download control offers: the steps below what the download can hold (the matching cells of the studies it draws
 * from, uniform.ts reachOf), then all of them. No cap on cells, the same for every visitor.
 */
export function amountSteps(cells: number, asked?: number): number[] {
  const cap = Math.max(0, Math.floor(cells));
  // the amount a question named is a step of its own
  const steps = asked && !STEPS.includes(asked) ? [...STEPS, asked].sort((a, b) => a - b) : STEPS;
  return [...steps.filter((s) => s < cap), cap];
}

/** The seed of a selection's draw: the same selection picks the same studies and the same cells. */
export const drawSeed = (where: unknown, low: boolean) => seedOf(JSON.stringify(where ?? null) + (low ? "|low" : ""));

/** What a download of the selection can hold (uniform.ts reachOf), with the selection's own seed. */
export const downloadReach = (samples: UniSample[], where: unknown, low: boolean) => reachOf(samples, drawSeed(where, low));

/** What a balanced download can hold (uniform.ts drawBalanced), and the selection's studies. */
export const balancedReach = (samples: UniSample[], where: unknown, low: boolean) => {
  const d = drawBalanced(samples, Infinity, drawSeed(where, low));
  return { cells: d.total, studies: d.studies, of: new Set(samples.filter((s) => s.cells > 0).map((s) => s.study)).size };
};

export const busy = (s: DlState) => s.kind === "getting" || s.kind === "downloading" || s.kind === "joining";

/** Past this many bytes the browser keeps the files apart rather than join them in memory. */
const MAX_JOIN_BYTES = 1.5e9;

/** Files a part still stands for: itself and the files that continue its draw. */
const filesOf = (p: Part) => 1 + Math.ceil((p.draw?.rest ?? 0) / FILE_CELLS);

/** The files of a uniform sample of `samples` (the selection's matching cells per sample), `target` cells in all. */
export function uniformParts(samples: UniSample[], target: number, where: unknown, low: boolean): Part[] {
  const d = drawUniform(samples, target, drawSeed(where, low));
  return d.bins.map((b) => {
    const first = Math.min(FILE_CELLS, b.take);
    return {
      where: scoped(where, b.samples.map((s) => s.gsm)),
      maxCells: first,
      low,
      base: where,
      samples: b.samples.map((s) => ({ gsm: s.gsm, cells: s.cells })),
      draw: { total: d.total, studies: d.studies, rest: b.take - first },
    };
  });
}

/** The files of a balanced download: the same number of cells from each study. */
export function balancedParts(samples: UniSample[], target: number, where: unknown, low: boolean): Part[] {
  return drawBalanced(samples, target, drawSeed(where, low)).files.map((f) => ({
    where: scoped(where, f.samples.map((s) => s.gsm)),
    maxCells: f.take,
    low,
    base: where,
    samples: f.samples.map((s) => ({ gsm: s.gsm, cells: s.cells })),
    even: true,
  }));
}

/** Every file of `plan` in every layer, joined into one zip and saved. Reports progress through `show`. `tag` ends the file's name. */
export async function runDownload(plan: Part[], layers: string[], signal: AbortSignal, show: (s: DlState) => void, tag?: string): Promise<DlState> {
  const queue = layers.flatMap((layer) => plan.map((p) => ({ layer, p })));
  const files: string[] = [];
  const got_: { blob: Blob; name: string; layer: string }[] = [];
  const moving = new Map<number, { bytes: number; files: number }>();
  let cells = 0;
  let splits = 0;
  let seq = 0;
  const tell = () => {
    const total = files.length + queue.reduce((a, j) => a + filesOf(j.p), 0) + [...moving.values()].reduce((a, m) => a + m.files, 0);
    const bytes = [...moving.values()].reduce((a, m) => a + m.bytes, 0);
    show(bytes > 0 ? { kind: "downloading", part: files.length + 1, parts: total, bytes } : { kind: "getting", part: files.length + 1, parts: total });
  };
  // two files at a time: most of a file's time is the data Worker reading and decoding its cells, not the transfer
  const worker = async () => {
    for (;;) {
      const job = queue.shift();
      if (!job) {
        // a file still being fetched may yet be split, or continued
        if (!moving.size) return;
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      const id = seq++;
      moving.set(id, { bytes: 0, files: filesOf(job.p) });
      tell();
      let got: Awaited<ReturnType<typeof downloadPart>>;
      try {
        got = await downloadPart(job.p, job.layer, (n) => (moving.set(id, { bytes: n, files: filesOf(job.p) }), tell()), signal);
      } catch (e) {
        moving.delete(id);
        // too much to read in one file (cells scattered through large samples): the same cells in smaller files
        const ratio = overBudget(e);
        const smaller = ratio ? splitPart(job.p, ratio) : [];
        if (!smaller.length || splits++ > 24) throw e;
        queue.unshift(...smaller.map((p) => ({ layer: job.layer, p })));
        continue;
      }
      moving.delete(id);
      got_.push({ blob: got.blob, name: got.name, layer: job.layer });
      files.push(got.name);
      if (job.layer === layers[0]) cells += got.cells;
      // the next file of the same draw: the cells after these, in the same random order
      const d = job.p.draw;
      if (d && d.rest > 0 && got.next) {
        const n = Math.min(FILE_CELLS, d.rest);
        queue.unshift({ layer: job.layer, p: { ...job.p, maxCells: n, draw: { ...d, rest: d.rest - n, after: got.next } } });
      }
      tell();
    }
  };
  show({ kind: "getting", part: 1, parts: queue.reduce((a, j) => a + filesOf(j.p), 0) });
  const ctl = new AbortController();
  signal.addEventListener("abort", () => ctl.abort());
  await Promise.all([worker(), worker()]).catch((e) => {
    ctl.abort();
    throw e;
  });
  if (!got_.length) throw new Error("No cells came back.");
  // one file: the parts joined in the browser (each layer, and each species, its own folder inside)
  const name = got_[0].name.replace(/_part\d+(?=\.zip$)/, "").replace(/(?=\.zip$)/, tag ? `_${tag}` : "");
  const size = got_.reduce((a, g) => a + g.blob.size, 0);
  let apart = false;
  if (got_.length === 1) saveBlob(got_[0].blob, name);
  else if (size > MAX_JOIN_BYTES) {
    // too much to join in browser memory: the parts as they came, which read_cells reads as one
    apart = true;
    got_.forEach((g, i) => saveBlob(g.blob, name.replace(/\.zip$/, `_${g.layer}_part${String(i + 1).padStart(2, "0")}.zip`)));
  } else {
    show({ kind: "joining", share: 0 });
    const one = await mergeInWorker(
      got_.map((g) => ({ blob: g.blob, layer: g.layer })),
      name,
      (share) => show({ kind: "joining", share })
    );
    saveBlob(one, name);
  }
  const shown = apart ? name.replace(/\.zip$/, "_*.zip") : name;
  return { kind: "done", files: apart ? files : [name], cells, apart, name: shown };
}
