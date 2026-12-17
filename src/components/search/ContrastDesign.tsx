import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchContrast, fieldName, type ContrastResult } from "@/integrations/api/cells";
import { fmtInt } from "@/lib/catalog-display";
import type { Group } from "@/lib/groups";

type Draft = { name: string; where: unknown };
type Control = ContrastResult["controls"][number];
type Confound = Control["confounds"][number];

/**
 * How the first two groups meet as a comparison (/api/cells/contrast): inside the same studies or only across studies, every control
 * the first group has (best first, the best one selected), whether the same donor sits on both sides, the curated contrasts of the
 * studies it covers, and a matched control from other studies. Each offer is one click that sets the groups.
 */
export function ContrastDesign({ groups, onAdd, onSet }: { groups: Group[]; onAdd: (d: Draft) => void; onSet: (d: Draft[]) => void }) {
  const a = groups[0];
  const b = groups[1];
  const q = useQuery({
    queryKey: ["contrast", JSON.stringify(a?.where ?? null), JSON.stringify(b?.where ?? null)],
    queryFn: ({ signal }) => fetchContrast(a.where, b?.where ?? null, b ? { names: [a.name || "Group 1", b.name || "Group 2"] } : {}, signal),
    enabled: !!a,
    staleTime: 300_000,
    retry: false,
  });
  if (!a) return null;
  const r: ContrastResult | undefined = q.data;
  const nameA = a.name || "Group 1";
  const nameB = b?.name || "Group 2";
  const rest = groups.slice(2).map((g) => ({ name: g.name, where: g.where }));
  // the API answers 400 when a lone group names nothing that has a natural control: that is a prompt, not a failure
  const noControl = !b && q.isError && (q.error as { status?: number } | null)?.status === 400;
  // with both groups given the matched control has its own offer above the list, so the list leaves it out
  const others = (r?.controls ?? []).filter((c) => !(b && r?.matched_control && c.tier === 7));

  return (
    <section aria-label="Study design" aria-busy={q.isLoading} className="mt-2 border-t pt-4 lp-hair">
      <h3 className="text-[14.5px] font-semibold">Study design</h3>
      {q.isLoading ? (
        <p className="mt-1.5 text-[14px] text-muted-foreground">Checking…</p>
      ) : noControl ? (
        <p className="mt-1.5 text-[14px] text-muted-foreground">Nothing in {nameA} has a natural control. Add a second group to compare.</p>
      ) : q.isError || !r ? (
        <p className="mt-1.5 text-[14px] text-muted-foreground">
          The design check is not available right now.{" "}
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => q.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <div className="mt-1.5 space-y-3 text-[14px] leading-relaxed">
          {b && <p>{designText(r, nameA, nameB)}</p>}
          {b && r.within_study.where && r.design === "mixed" && (
            <button type="button" className="sc-action" onClick={() => onSet([{ name: nameA, where: r.within_study.where!.a }, { name: nameB, where: r.within_study.where!.b }, ...rest])}>
              Keep only the {r.within_study.studies === 1 ? "study" : `${fmtInt(r.within_study.studies)} studies`} that hold both
            </button>
          )}
          {!b && !r.groups[0]?.cells && <p className="text-muted-foreground">{nameA} has no cells, so there is nothing to compare yet.</p>}
          {!b && !!r.groups[0]?.cells && (r.controls?.length ?? 0) > 0 && (
            <ControlPicker key={JSON.stringify(r.groups[0]?.where ?? null)} r={r} nameA={nameA} onAdd={(c) => onAdd({ name: "Control", where: c.where })} />
          )}
          {!b && !!r.groups[0]?.cells && !(r.controls?.length ?? 0) && <p className="text-muted-foreground">Add a second group to compare, or use a contrast below.</p>}
          {b && r.matched_control && (
            <div>
              <p>
                {nameB} can be limited to the {matchedFields(r.matched_control.where, r.groups[1]?.where ?? b.where)} most of {nameA} has, so the groups differ less by study.
              </p>
              <button type="button" className="sc-action mt-2" onClick={() => onSet([{ name: nameA, where: a.where }, { name: nameB, where: r.matched_control!.where }, ...rest])}>
                Match {nameB} to {nameA}
              </button>
            </div>
          )}
          {r.donor_pairing && (b || !!r.groups[0]?.cells) && <DonorPairing r={r} nameA={nameA} nameB={b ? nameB : null} onKeep={(w) => onSet([{ name: nameA, where: w.a }, { name: b ? nameB : "Control", where: w.b }, ...(b ? rest : [])])} />}
          {b && others.length > 0 && (
            <OtherControls controls={others} r={r} nameA={nameA} nameB={nameB} onUse={(c) => onSet([{ name: nameA, where: a.where }, { name: nameB, where: c.where }, ...rest])} />
          )}
          {r.curated.length > 0 && (
            <div>
              <p className="text-muted-foreground">Contrasts the studies themselves make:</p>
              <ul className="mt-1">
                {r.curated.slice(0, 5).map((c) => (
                  <li key={c.contrast_id} className="flex items-baseline justify-between gap-3 py-1">
                    <span className="min-w-0 truncate" title={`${c.label} (${c.gse_id})`}>
                      {c.label} <span className="text-muted-foreground">· {c.gse_id}</span>
                    </span>
                    <button type="button" className="lp-tool !h-7 shrink-0 !text-[13px]" onClick={() => onSet(curatedDrafts(c))} aria-label={`Use ${c.label} (${c.gse_id})`}>
                      Use
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {visibleNotes(r.notes).map((n) => (
            <p key={n} className="text-[13px] text-muted-foreground">
              {n}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/** Group a alone: every control it has, best first and the best one selected; one button adds the selected one as the second group. */
function ControlPicker({ r, nameA, onAdd }: { r: ContrastResult; nameA: string; onAdd: (c: Control) => void }) {
  const usable = r.controls.filter((c) => c.cells > 0);
  const [picked, setPicked] = useState(0);
  const chosen = r.controls[picked] ?? r.controls[0];
  return (
    <fieldset>
      <legend className="font-medium">Controls for {nameA}</legend>
      <p className="text-[13px] text-muted-foreground">
        {usable.length > 1 ? `Best first. ${fmtInt(usable.length)} hold cells.` : "The only one that holds cells."}
      </p>
      <ul className="mt-1.5 space-y-1.5">
        {r.controls.map((c, i) => {
          const id = `control-${c.rank}`;
          return (
            <li key={c.rank}>
              <label
                htmlFor={id}
                className={`flex gap-2.5 rounded-[8px] border p-2.5 lp-hair ${c.cells ? "cursor-pointer" : "opacity-60"} ${picked === i ? "border-[var(--tile-3)] bg-[var(--bar-track)]" : ""}`}
              >
                <input id={id} type="radio" name="contrast-control" className="mt-1 shrink-0" checked={picked === i} disabled={!c.cells} onChange={() => setPicked(i)} />
                <ControlBody c={c} r={r} nameA={nameA} best={i === 0 && c.cells > 0} />
              </label>
            </li>
          );
        })}
      </ul>
      <button type="button" className="sc-action mt-2.5" disabled={!chosen?.cells} onClick={() => chosen && onAdd(chosen)}>
        Add this control
      </button>
    </fieldset>
  );
}

/** Group b given: the controls group a has besides it, folded away until asked for. */
function OtherControls({ controls, r, nameA, nameB, onUse }: { controls: Control[]; r: ContrastResult; nameA: string; nameB: string; onUse: (c: Control) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="text-[13.5px] text-muted-foreground underline underline-offset-2 hover:text-foreground" aria-expanded={open} aria-controls="contrast-other-controls" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} other controls for {nameA} ({fmtInt(controls.length)})
      </button>
      {open && (
        <ul id="contrast-other-controls" className="mt-1.5 space-y-1.5">
          {controls.map((c) => (
            <li key={c.rank} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 rounded-[8px] border p-2.5 lp-hair">
              <ControlBody c={c} r={r} nameA={nameA} best={false} />
              <button type="button" className="lp-tool !h-7 shrink-0 !text-[13px]" disabled={!c.cells} onClick={() => onUse(c)} aria-label={`Use ${controlTitle(c, r)} as ${nameB}`}>
                Use as {nameB}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One control: what it is, why it ranks where it does, its counts, where it sits against group a and what it is confounded with. */
function ControlBody({ c, r, nameA, best }: { c: Control; r: ContrastResult; nameA: string; best: boolean }) {
  return (
    <span className="block min-w-0 flex-1">
      <span className="block font-medium">
        {controlTitle(c, r)}
        {best && <span className="ml-1.5 text-[12.5px] font-normal text-muted-foreground">best match</span>}
      </span>
      <span className="block text-[13px] text-muted-foreground">{REASONS[c.tier] ?? ""}</span>
      <span className="block text-[13px] tabular">{countsText(c)}</span>
      <span className="block text-[13px] text-muted-foreground">{placeText(c, nameA)}</span>
      {c.confounds.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-1.5">
          {c.confounds.map((x) => (
            <span key={x.id} className="rounded-full border px-2 text-[12px] lp-hair" title={confoundNote(x)}>
              {confoundLabel(x, c.design)}
            </span>
          ))}
        </span>
      )}
      {c.confounds.length > 0 && <span className="sr-only">{c.confounds.map(confoundNote).join(" ")}</span>}
    </span>
  );
}

/** Whether the same donor is on both sides: possible inside a study, never across studies. */
function DonorPairing({ r, nameA, nameB, onKeep }: { r: ContrastResult; nameA: string; nameB: string | null; onKeep: (w: { a: unknown; b: unknown }) => void }) {
  const w = r.donor_pairing.within_study;
  const other = nameB ?? "the best control";
  const n = w.donors;
  return (
    <div>
      <p className="font-medium">Same donor in both groups</p>
      {w.available ? (
        <>
          <p>
            {fmtInt(n)} {n === 1 ? "donor has" : "donors have"} samples in both {nameA} and {other} ({w.studies === 1 ? "one study" : `${fmtInt(w.studies)} studies`}), so each can be compared with themselves.
          </p>
          {w.where && (
            <button type="button" className="sc-action mt-2" onClick={() => onKeep(w.where!)}>
              Keep only {n === 1 ? "this donor" : "these donors"}
            </button>
          )}
        </>
      ) : (
        <p>
          No donor has samples in both {nameA} and {other}.{" "}
          <span className="text-muted-foreground">
            {fmtInt(w.coverage.a_samples_with_donor)} of {fmtInt(w.coverage.a_samples)} samples in {nameA} record a donor.
          </span>
        </p>
      )}
      <p className="mt-1 text-[13px] text-muted-foreground">Across studies: not available. A donor cannot be recognised from one study to another, so donors are never paired across studies.</p>
    </div>
  );
}

/** Why each kind of control ranks where it does, keyed by the API's tier (the tier itself is not shown). */
const REASONS: Record<number, string> = {
  1: "The authors' own comparison.",
  2: "The level the study's design compares against.",
  3: "Handled the same way, without the active agent.",
  4: "Each donor is compared with themselves.",
  5: "Other donors; the rest of the filter is kept.",
  6: "Normal tissue taken next to the tumour.",
  7: "Narrowed to what most of the group has, to differ less by study.",
};

/** What a control is, in words: the API's `why`, except the matched control, whose `why` names fields. */
export function controlTitle(c: Control, r: ContrastResult): string {
  if (c.tier === 7) return `Matched on ${matchedFields(c.where, r.groups[1]?.where ?? null)}`;
  const t = c.why.trim();
  return t ? t[0].toUpperCase() + t.slice(1) : "Control";
}

export function countsText(c: Control): string {
  const n = (x: number, one: string, many: string) => `${fmtInt(x)} ${x === 1 ? one : many}`;
  if (!c.cells) return "No cells in the catalog";
  const parts = [n(c.cells, "cell", "cells"), n(c.samples, "sample", "samples")];
  if (typeof c.donors === "number") parts.push(c.donors ? n(c.donors, "donor", "donors") : "no donors recorded");
  parts.push(n(c.studies, "study", "studies"));
  return parts.join(" · ");
}

/** Where a control sits against group a, by study. */
export function placeText(c: Control, nameA: string): string {
  switch (c.design) {
    case "within":
      return `Same studies as ${nameA}`;
    case "mixed":
      return `Shares ${c.shared_studies === 1 ? "one study" : `${fmtInt(c.shared_studies)} studies`} with ${nameA}; the rest are other studies`;
    case "between":
      return `No study in common with ${nameA}`;
    default:
      return "";
  }
}

const CONFOUND_LABELS: Record<string, string> = {
  vehicle_exposure: "Vehicle exposure",
  donor_pool: "Different donors",
  donor_status_unreliable: "Often unlabelled",
};
const CONFOUND_NOTES: Record<string, string> = {
  study: "Lab, protocol and batch differ with the group. Correct for study.",
  vehicle_exposure: "The control cells received a vehicle or a non-targeting construct.",
  donor_pool: "Other donors, so age, sex and genotype can differ.",
  donor_status_unreliable: "Rests on a label most tumour samples lack, so it may be incomplete.",
};
/** A caveat in a few words. The study caveat follows where the control actually sits (the API rates a matched control's study caveat high even when it shares studies). */
export const confoundLabel = (x: Confound, design?: Control["design"]): string =>
  x.id === "study" ? ((design ? design === "mixed" : x.severity !== "high") ? "Partly different studies" : "Different studies") : (CONFOUND_LABELS[x.id] ?? x.id.replace(/_/g, " "));
const confoundNote = (x: Confound): string => CONFOUND_NOTES[x.id] ?? x.note;

/** The API's notes, less the ones the panel already says in its own words. */
function visibleNotes(notes: string[]): string[] {
  return notes.filter((n) => !/^Group b was suggested|listed in `controls`/.test(n));
}

/** The fields a matched control adds to the second group, in words. */
function matchedFields(where: unknown, before: unknown): string {
  const leaves = (e: unknown): string[] => {
    if (!e || typeof e !== "object") return [];
    const o = e as Record<string, unknown>;
    if (typeof o.field === "string") return [o.field];
    return [...(Array.isArray(o.and) ? o.and : []), ...(Array.isArray(o.or) ? o.or : []), ...(o.not ? [o.not] : [])].flatMap(leaves);
  };
  const had = new Set(leaves(before));
  const added = [...new Set(leaves(where).filter((f) => !had.has(f)))].map((f) => fieldName(f));
  return added.length > 1 ? `${added.slice(0, -1).join(", ")} and ${added[added.length - 1]}` : (added[0] ?? "fields");
}

function curatedDrafts(c: ContrastResult["curated"][number]): Draft[] {
  const [test, ref] = c.label.split(/\s+vs\.?\s+/i);
  return [
    { name: (test || "Test").slice(0, 48), where: c.where.a },
    { name: (ref || "Reference").slice(0, 48), where: c.where.b },
  ];
}

/** One sentence on where the two groups meet. */
export function designText(r: ContrastResult, a: string, b: string): string {
  const n = r.within_study.studies;
  const both = n === 1 ? "one study holds both groups" : `${fmtInt(n)} studies hold both groups`;
  switch (r.design) {
    case "within":
      return `Every sample sits in a study that holds both groups (${both}), so the comparison can be made inside each study.`;
    case "mixed":
      return `${both[0].toUpperCase()}${both.slice(1)}. The rest of ${a} and ${b} come from different studies, where study and group cannot be told apart.`;
    case "between":
      return `No study holds both groups, so ${a} and ${b} differ by study as well as by what you chose. A matched control or a curated contrast avoids that.`;
    default:
      return "One of the groups has no samples.";
  }
}

export default ContrastDesign;
