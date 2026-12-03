// A page prerendered for one path (html[data-page]) can be served for another: Cloudflare Pages falls back to
// index.html for paths it has no file for. Mark that case before first paint so the wrong page is never shown;
// src/main.tsx clears the mark when the app has drawn the right one.
(function () {
  var d = document.documentElement;
  var page = d.getAttribute("data-page");
  var path = location.pathname.replace(/\/+$/, "") || "/";
  if (page && page !== path) d.setAttribute("data-shell", "");
  // The home page greets a returning visitor with a different question each time, by name when signed in
  // (src/lib/greetings.ts). Keep the greeting out of sight until the app has picked one, so it is never seen
  // changing; on a slow connection it shows after a moment regardless.
  try {
    if (path === "/" && (localStorage.getItem("singlet.seen") || localStorage.getItem("singlet.name"))) {
      d.setAttribute("data-greet", "");
      setTimeout(function () {
        d.removeAttribute("data-greet");
      }, 1500);
    }
  } catch (e) {
    /* no storage: the greeting the page was built with */
  }
})();
