import { createRoot, hydrateRoot } from "react-dom/client";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import App, { PRERENDER } from "./App.tsx";
import "./index.css";

const root = document.getElementById("root")!;
// Set by scripts/prerender.mjs to the route whose HTML is already in #root.
const prerendered = root.dataset.prerendered;
const path = window.location.pathname.replace(/\/+$/, "") || "/";

async function start() {
  if (prerendered && prerendered === path) {
    await PRERENDER[path]?.();
    // The home page is hydrated in place, so a visitor already typing in the search box loses nothing.
    // Other prerendered pages are static reading matter: React redraws the same markup.
    if (path === "/") hydrateRoot(root, <App />);
    else createRoot(root).render(<App />);
    return;
  }
  // The HTML of another page (the fallback for a path with no file of its own): drop it, then show the app.
  if (prerendered) {
    root.replaceChildren();
    delete root.dataset.prerendered;
  }
  document.documentElement.removeAttribute("data-shell");
  createRoot(root).render(<App />);
}

void start();
