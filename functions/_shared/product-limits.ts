/**
 * What a visitor may do before signing in, and after. One place, read by the site, the API and the data Worker. How much anyone may use in
 * a month is the usage allowance, not this file.
 */
export const LIMITS = {
  /** comparisons (A against B) held at once on the search page */
  contrasts: { signedOut: 2, signedIn: 10 },
  /** cells in one download (all its files together) without an account */
  downloadCells: { signedOut: 100_000 },
} as const;
