import { useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import DATA from "@/generated/home-design.json";
import { armGroup, choices, designHref, designTable, FEW_SAMPLES, groupWords, MAX_ARMS, shared, tally, type Arm, type DesignData, type Group, type Tally } from "@/lib/home-design";
import { compactCells, useNarrow } from "./Showcase";

// A case-control experiment, set up by selecting. The baseline is the control group: a value chosen for some of the atlas's
// variables (organ, origin, disease, called sex, called ancestry, treatment, cells or nuclei, assay), any value for the rest.
// An arm is the baseline with one variable changed. The table reads as an experiment sheet: a row for each variable, a column for
// the baseline and for each arm, the changed value marked, and under them the samples, cells and studies each group has
// (src/lib/home-design.ts counts them as the search page does). The list beside the table is where values are chosen: for the
// baseline, or as the alternatives of the variable being varied, each with the samples it would have while everything else is
// held. "Search these groups" opens /search with the baseline as the filters of every group and each arm as a comparison.

const data = DATA as unknown as DesignData;
const table = designTable(data);
const F = data.fields.length;
const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
const fieldAt = (name: string) => data.fields.findIndex((f) => f.field === name);
const valueAt = (f: number, label: string) => (f < 0 ? -1 : data.fields[f].options.findIndex((o) => o.label === label));

/** The example the section opens on: healthy lung tissue against idiopathic pulmonary fibrosis. */
export function example(): { base: Group; arms: Arm[] } {
  const base: Group = data.fields.map(() => null);
  const set = (field: string, label: string) => {
    const f = fieldAt(field);
    const v = valueAt(f, label);
    if (v > 0) base[f] = v;
    return v > 0;
  };
  const ok = [set("tissue_general", "lung"), set("sample_source", "tissue"), set("disease", "healthy")].every(Boolean);
  const f = fieldAt("disease");
  const v = valueAt(f, "idiopathic pulmonary fibrosis");
  return ok && v > 0 ? { base, arms: [{ f, v }] } : { base: data.fields.map(() => null), arms: [] };
}

/** What the list is choosing: a value of the baseline, or the alternatives of a variable. */
type Open = { f: number; mode: "base" | "vary" };
/** What an arm's numbers say about it as an experiment. */
export function armNotes(arm: Tally, base: Tally, baseAny: boolean): string[] {
  const notes: string[] = [];
  if (arm.samples < FEW_SAMPLES) notes.push(arm.samples === 1 ? "one sample" : "few samples");
  if (baseAny) notes.push("the baseline includes it");
  else if (!shared(arm, base)) notes.push("no study has both groups");
  else if (arm.studies === 1) notes.push("one study");
  return notes;
}

export default function DesignBuilder() {
  const nav = useNavigate();
  const narrow = useNarrow();
  const first = useMemo(example, []);
  const [base, setBase] = useState<Group>(first.base);
  const [arms, setArms] = useState<Arm[]>(first.arms);
  const [open, setOpen] = useState<Open>(first.arms.length ? { f: first.arms[0].f, mode: "vary" } : { f: 0, mode: "base" });
  const [all, setAll] = useState(false);
  const own = base !== first.base || arms !== first.arms;
  const empty = base.every((v) => v == null);

  const baseTally = useMemo(() => tally(table, base), [base]);
  const armTallies = useMemo(() => arms.map((a) => tally(table, armGroup(base, a))), [base, arms]);
  const list = useMemo(() => choices(table, base, open.f), [base, open.f]);
  // a start: the values most samples have, to begin a baseline from
  const tops = useMemo(() => (empty ? data.fields.map((_, f) => choices(table, base, f).filter((c) => c.v > 0).slice(0, narrow ? 2 : 4)) : []), [empty, base, narrow]);

  const show = (o: Open) => {
    setOpen(o);
    setAll(false);
  };
  const setValue = (f: number, v: number | null) => {
    setBase(base.map((x, i) => (i === f ? v : x)));
    // an arm that changed this variable to the baseline's new value is no longer a change
    setArms(arms.filter((a) => !(a.f === f && a.v === v)));
  };
  const toggleArm = (f: number, v: number) => {
    const at = arms.findIndex((a) => a.f === f && a.v === v);
    if (at >= 0) setArms(arms.filter((_, i) => i !== at));
    else if (arms.length < MAX_ARMS) setArms([...arms, { f, v }]);
  };
  const choose = (v: number) => {
    if (open.mode === "base") {
      setValue(open.f, base[open.f] === v ? null : v);
      return;
    }
    if (base[open.f] !== v) toggleArm(open.f, v);
  };
  const startOwn = () => {
    setBase(data.fields.map(() => null));
    setArms([]);
    show({ f: 0, mode: "base" });
  };
  const useExample = () => {
    setBase(first.base);
    setArms(first.arms);
    show(first.arms.length ? { f: first.arms[0].f, mode: "vary" } : { f: 0, mode: "base" });
  };
  const href = designHref(data, base, arms);
  const go = (e: { preventDefault(): void; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    nav(href);
  };

  const field = data.fields[open.f];
  const limit = narrow ? 6 : 11;
  const shown = all ? list : list.slice(0, limit);
  // bars are in proportion among the named values in view; "not stated", often the most by far, fills its track
  const most = Math.max(1, ...shown.filter((c) => c.v > 0).map((c) => c.samples));
  const full = arms.length >= MAX_ARMS;
  const armOf = (v: number) => arms.findIndex((a) => a.f === open.f && a.v === v);
  const words = groupWords(data, base);
  const varied = [...new Set(arms.map((a) => data.fields[a.f].title))];
  const len = (n: number): CSSProperties => ({ width: `max(2px, ${Math.min(100, (100 * n) / most).toFixed(2)}%)` });
  const columns = [{ name: "Baseline", t: baseTally }, ...arms.map((_, i) => ({ name: `Arm ${i + 1}`, t: armTallies[i] }))];

  return (
    <div className={`xb${empty ? " start" : ""}`}>
      <div className="sd-top">
        <p className="sd-read" aria-live="polite">
          {empty ? (
            <>
              <b>Choose a baseline</b>
              <span>the group every arm is compared with</span>
              <em>
                Select a value for any variable.
                <button type="button" className="xb-alt" onClick={useExample}>
                  Use the example
                </button>
              </em>
            </>
          ) : (
            <>
              <b>{words.join(" · ")}</b>
              <span>{arms.length ? `against ${arms.map((a) => data.fields[a.f].options[a.v].label).join(" and ")}` : `${plural(baseTally.samples, "sample")} · vary one variable to add an arm`}</span>
              <em>
                <a className="xb-go" href={href} onClick={go}>
                  {arms.length ? "Search these groups" : "Search these cells"}
                </a>
                {own ? (
                  <button type="button" className="xb-alt" onClick={useExample}>
                    Use the example
                  </button>
                ) : null}
                <button type="button" className="xb-alt" onClick={startOwn}>
                  Start your own
                </button>
              </em>
            </>
          )}
        </p>
      </div>
      <div className="xb-body">
        <table className="xb-sheet" aria-label="The experiment: what is held constant and what varies">
          <thead>
            <tr>
              <th scope="col">
                <span className="xb-quiet">{varied.length ? `varying ${varied.join(" and ")}` : "nothing varies yet"}</span>
              </th>
              <th scope="col">Baseline</th>
              {arms.map((a, i) => (
                <th scope="col" key={`${a.f}.${a.v}`} className="xb-arm">
                  Arm {i + 1}
                  <button type="button" className="xb-x" onClick={() => setArms(arms.filter((_, j) => j !== i))} aria-label={`Remove arm ${i + 1}`} title="Remove this arm">
                    ×
                  </button>
                </th>
              ))}
              <th scope="col" className="xb-do" />
            </tr>
          </thead>
          <tbody>
            {data.fields.map((fd, f) => {
              const v = base[f];
              const isVaried = arms.some((a) => a.f === f);
              const at = open.f === f;
              return (
                <tr key={fd.field} className={`${isVaried ? "varied" : ""}${at ? " at" : ""}`}>
                  <th scope="row">{fd.title}</th>
                  <td className="xb-base">
                    {empty ? (
                      <span className="xb-tops">
                        {tops[f]?.map((c) => (
                          <button type="button" key={c.v} onClick={() => (setValue(f, c.v), show({ f, mode: "base" }))} title={plural(c.samples, "sample")}>
                            {c.label}
                          </button>
                        ))}
                        <button type="button" className="xb-more" onClick={() => show({ f, mode: "base" })} aria-pressed={at && open.mode === "base"}>
                          more
                        </button>
                      </span>
                    ) : (
                      <button type="button" className={v == null ? "any" : ""} onClick={() => show({ f, mode: "base" })} aria-pressed={at && open.mode === "base"} title={`Choose the baseline's ${fd.title}`}>
                        {v == null ? "any" : fd.options[v].label}
                      </button>
                    )}
                  </td>
                  {arms.map((a, i) =>
                    a.f === f ? (
                      <td key={i} className="xb-arm changed">
                        <button type="button" onClick={() => show({ f, mode: "vary" })} title={`Choose another ${fd.title} for this arm`}>
                          {fd.options[a.v].label}
                        </button>
                      </td>
                    ) : (
                      <td key={i} className="xb-arm same">
                        {v == null ? "any" : fd.options[v].label}
                      </td>
                    ),
                  )}
                  <td className="xb-do">
                    {!empty && (
                      <button type="button" onClick={() => show({ f, mode: "vary" })} aria-pressed={at && open.mode === "vary"} title={`See the samples other values of ${fd.title} would have`}>
                        vary
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {!empty && (
            <tfoot>
              {(["samples", "cells", "studies"] as const).map((k) => (
                <tr key={k} className={`xb-${k}`}>
                  <th scope="row">{k}</th>
                  {columns.map((c, i) => (
                    <td key={i} className={i ? "xb-arm" : "xb-base"}>
                      {k === "cells" ? compactCells(c.t.cells) : fmt(c.t[k])}
                    </td>
                  ))}
                  <td className="xb-do" />
                </tr>
              ))}
              {arms.length > 0 && (
                <tr className="xb-notes">
                  <th scope="row" />
                  <td className="xb-base" />
                  {arms.map((a, i) => {
                    const notes = armNotes(armTallies[i], baseTally, base[a.f] == null);
                    const both = shared(armTallies[i], baseTally);
                    return (
                      <td key={i} className={`xb-arm${notes.length ? " warn" : ""}`}>
                        {notes.length ? notes.join(", ") : `${plural(both, "study", "studies")} ${both === 1 ? "has" : "have"} both`}
                      </td>
                    );
                  })}
                  <td className="xb-do" />
                </tr>
              )}
            </tfoot>
          )}
        </table>
        <div className="xb-pick" role="group" aria-label={open.mode === "base" ? `The baseline's ${field.title}` : `Other values of ${field.title}`}>
          <p className="xb-pick-h">
            <b>{open.mode === "base" ? `Baseline ${field.title}` : `Vary ${field.title}`}</b>
            <span>
              {open.mode === "base"
                ? base[open.f] == null
                  ? "samples with each value, the rest of the baseline held"
                  : "select another value, or the same one again for any"
                : full
                  ? `${MAX_ARMS} arms at most; remove one to add another`
                  : `select a value to ${arms.length ? "add another arm" : "add an arm"}`}
            </span>
          </p>
          <ol className="xb-list">
            {shown.map((c) => {
              const isBase = base[open.f] === c.v;
              const arm = open.mode === "vary" ? armOf(c.v) : -1;
              const dead = open.mode === "vary" && (isBase || (full && arm < 0));
              return (
                <li key={c.v} className={`${isBase ? "base" : ""}${arm >= 0 ? " arm" : ""}${c.v === 0 ? " none" : ""}`}>
                  <button type="button" onClick={() => choose(c.v)} disabled={dead} aria-pressed={open.mode === "base" ? isBase : arm >= 0} aria-label={`${field.title}: ${c.label}, ${plural(c.samples, "sample")}`}>
                    <span className="xb-name">{c.label}</span>
                    <span className="xb-bar">
                      <i style={len(c.samples)} />
                    </span>
                    <span className="xb-n">
                      <b>{fmt(c.samples)}</b>
                      <span className="xb-quiet">
                        {isBase ? " baseline" : arm >= 0 ? ` arm ${arm + 1}` : ` · ${compactCells(c.cells)} cells · ${plural(c.studies, "study", "studies")}`}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {list.length > limit && (
            <button type="button" className="xb-all" onClick={() => setAll(!all)}>
              {all ? "Fewer" : `${fmt(list.length - limit)} more`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
