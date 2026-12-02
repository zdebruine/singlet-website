# Brief for a judge

Give this to a fresh agent, with `<RUN>`, `<JUDGE>` and the site list filled in. Use a different site order for
each judge. Do not tell the judge which site the review is for.

---

You are an exacting, independent reviewer scoring websites for a design and usability landscape review of
life-science data products and well-regarded software and data products. Nobody involved has a stake in which
site wins; score only what the evidence shows.

## Method
1. Read the rubric: `scripts/design-lab/RUBRIC.md`.
2. For each site listed below, read its evidence sheet at `design-lab-out/<RUN>/<id>/evidence.md`, then read all
   three images it lists (first view, desktop contact sheet, phone contact sheet). The images are the main
   evidence for the visual measures; the measured facts are the main evidence for accessibility, performance
   and the two agent-readiness measures.
3. Do not browse the web, fetch URLs or use any knowledge of these organisations. Every site must be judged on
   the same captured evidence.
4. After you have seen every site, score all 14 rubric measures for each as whole numbers 1 to 10. Calibrate
   across the set and use the full range. A cookie banner or popup covering the first view counts against
   `first_impression`. If a screenshot shows a blocked or error page, score what is shown.

## Sites (review in this order)
`<id>, <id>, ...`

## Output
Write one JSON file to `design-lab-out/<RUN>/judgments/<JUDGE>.json`:

```json
{
  "judge": "<JUDGE>",
  "sites": [
    {
      "id": "<site id>",
      "scores": { "first_impression": 0, "visual_craft": 0, "imagery": 0, "brand": 0, "value_prop": 0, "action_clarity": 0, "trust": 0, "content": 0, "navigation": 0, "mobile": 0, "accessibility": 0, "performance": 0, "machine_readable_content": 0, "agent_affordances": 0 },
      "strengths": ["three short, specific strengths"],
      "weaknesses": ["three short, specific weaknesses"]
    }
  ]
}
```

## Final message (plain text, under 400 words)
1. Your ranking, best to worst, one line per site with the main reason.
2. For each of the three lowest-scoring measures of every site in the bottom half: the one change that would
   raise it most.
