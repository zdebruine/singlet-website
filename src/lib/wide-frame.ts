/**
 * The pages laid out in the wider frame of the clearing style (src/styles/clearing.css: 1312px of content), so the navbar and the
 * footer line up with the page between them: the home page, the search page, the docs and the legal pages.
 */
const WIDE = new Set(["/", "/search", "/data-license", "/terms", "/privacy"]);

export function isWideFrame(pathname: string): boolean {
  return WIDE.has(pathname) || pathname === "/docs" || pathname.startsWith("/docs/");
}
