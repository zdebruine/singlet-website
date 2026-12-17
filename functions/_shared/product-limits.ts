/** What a visitor can do signed out and signed in. One place for the numbers: the API enforces them and the page reads them. */
export const LIMITS = {
  /** group comparisons open at once */
  contrasts: { signedOut: 2, signedIn: 10 },
  /** cells in one download (all its files together) */
  downloadCells: { signedOut: 100_000 },
} as const;
