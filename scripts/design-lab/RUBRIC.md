# Website scoring rubric

Fourteen measures in four families. Each is scored 1 to 10 as a whole number, from the screenshots and the measured
facts in the site's `evidence.md`. Score what the evidence shows, not the organisation's reputation. Use the full
range: 5 is an ordinary, competent site; 8 is clearly strong; 10 is among the best on the web for that measure;
3 or below means a visitor would be held back by it.

## Visual design
- `first_impression`: within five seconds of the first view, can a newcomer say what this is, who it is for and
  what to do next? Clear focal point and hierarchy. (2: a logo and a box with no explanation, or a cookie wall over
  the content. 5: a headline and a button, generic. 8: headline, supporting line, one obvious action and a visual
  that shows the product. 10: all of that, and it is memorable.)
- `visual_craft`: typography (scale, weights, line length), spacing rhythm, alignment, colour system, consistency
  between sections, finish of small details. (2: default styles, uneven spacing. 5: tidy template. 8: a deliberate
  system applied consistently. 10: every screen could be a portfolio piece.)
- `imagery`: illustrations, product visuals, diagrams and data graphics. Are they original, do they explain the
  product, are they well drawn, is there enough of them? Empty screens and stock decoration score low.
- `brand`: a distinctive, coherent identity (mark, colour, voice, motifs) that you would recognise again.

## Customer clarity
- `value_prop`: what it is, for whom, and why it differs from the alternatives, stated concretely.
- `action_clarity`: one primary action stands out; secondary actions are ranked below it; each kind of visitor
  (bench scientist, computational scientist, developer or AI agent) can see their next step.
- `trust`: evidence a careful scientist needs: real numbers, methods and provenance, quality control, licence,
  citation, who runs it, institutions, how current it is.
- `content`: scannable, concrete, well edited; headings carry the message; no filler, no unexplained jargon; a
  visitor can find the detail they came for.

## Usability
- `navigation`: labels, information architecture, wayfinding, search, footer.
- `mobile`: the phone layout: nothing cut off or overflowing, readable sizes, comfortable tap targets, sensible order.
- `accessibility`: contrast, semantic headings and landmarks, labels, alt text, target sizes, motion.
  Use the axe-core counts and the heading list.
- `performance`: how fast the first content appears and how heavy the page is. Use the measured timings and bytes.
  (FCP under 1 s and under 1.5 MB is strong; FCP over 3 s is poor.)

## Agent readiness
- `machine_readable_content`: what a program gets from one HTTP request without running JavaScript: is the page's
  content, with its headings and links, in the HTML? Use the raw-fetch facts. (1: an empty shell or an error.
  5: partial text. 9+: the full content with a clean heading outline.)
- `agent_affordances`: what helps a program or an AI assistant use the site: title and description, canonical and
  social metadata, structured data (JSON-LD), sitemap, robots.txt, llms.txt, and an API, client library, MCP
  server or copyable code that is visible from the home page.

## Overall
The overall score is a weighted mean: visual design 30%, customer clarity 30%, usability 20%, agent readiness 20%
(equal weight inside each family). The aggregator computes it; judges only give the fourteen scores.
