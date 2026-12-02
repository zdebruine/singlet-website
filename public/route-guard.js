// A page prerendered for one path (html[data-page]) can be served for another: Cloudflare Pages falls back to
// index.html for paths it has no file for. Mark that case before first paint so the wrong page is never shown;
// src/main.tsx clears the mark when the app has drawn the right one.
(function () {
  var d = document.documentElement;
  var page = d.getAttribute("data-page");
  var path = location.pathname.replace(/\/+$/, "") || "/";
  if (page && page !== path) d.setAttribute("data-shell", "");
})();
