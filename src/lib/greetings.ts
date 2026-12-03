/**
 * What the home page asks first. A visitor new to the site reads the first one; someone who has been here before
 * reads one picked at random, with their first name when they are signed in. Each is a question a researcher is
 * already asking themself, short enough for one or two lines of headline. Keep fifty: the test counts them.
 */
export const GREETINGS: readonly string[] = [
  "What cells do you need?",
  "Which cells would answer your question?",
  "What are you trying to compare?",
  "What's the hypothesis?",
  "Which cells are you missing?",
  "What would you like to test today?",
  "Need a control group?",
  "Which tissue, which disease, which cells?",
  "What should we look for?",
  "Which cells would settle it?",
  "What do you want to find out?",
  "Describe the cells. We'll find them.",
  "Tell us about your experiment.",
  "Which two groups do you want to compare?",
  "What cells would you sequence next?",
  "Looking for a second cohort?",
  "Which cell type are you working on?",
  "What does your reviewer want to see?",
  "Which donors do you need cells from?",
  "What would make a fair comparison?",
  "Need more cells of one kind?",
  "Which disease are you studying?",
  "What's missing from your dataset?",
  "Which cells would you check first?",
  "Want to test it before you plan it?",
  "What question is on your bench today?",
  "Which patients, and which cells?",
  "Have a gene in mind? Start with the cells.",
  "Which cells does your model need?",
  "What would you like to validate?",
  "Need healthy cells to compare against?",
  "Which cells are worth a closer look?",
  "What are you curious about?",
  "Describe your ideal dataset.",
  "What do you want to rule out?",
  "Which cohort would you build?",
  "What should the two groups differ in?",
  "Which cells would back up your result?",
  "Where should we start?",
  "What are you working on?",
  "Which cells could prove you wrong?",
  "Need a quick check on an idea?",
  "Which tissue are you thinking about?",
  "What do you want to know about your gene?",
  "Which cells would you ask for?",
  "What comparison have you been meaning to run?",
  "Which cells, from whom?",
  "What would you like to see in other studies?",
  "Need a replication cohort?",
  "What are you looking for today?",
];

/** The first name of a display name, or null when it is not something to greet by (an email address, a handle with digits). */
export function firstName(displayName: string | null | undefined): string | null {
  const first = (displayName ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first || first.length > 20 || /[@\d_]/.test(first) || !/^\p{L}[\p{L}'’-]*$/u.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/**
 * Greeting number `i` (any integer), addressed to `name` when there is one: a single question takes the name at its
 * end ("What cells do you need, Ada?"), anything else at its start ("Ada, describe the cells. We'll find them.").
 */
export function greetingFor(i: number, name: string | null | undefined): string {
  const g = GREETINGS[((Math.trunc(i) % GREETINGS.length) + GREETINGS.length) % GREETINGS.length];
  const first = firstName(name);
  if (!first) return g;
  const oneQuestion = g.endsWith("?") && !/[.?!] /.test(g);
  return oneQuestion ? `${g.slice(0, -1)}, ${first}?` : `${first}, ${g.charAt(0).toLowerCase()}${g.slice(1)}`;
}

/** Keys in this browser: that the visitor has been here, and the first name to greet a signed-in visitor by. */
export const SEEN_KEY = "singlet.seen";
export const NAME_KEY = "singlet.name";
