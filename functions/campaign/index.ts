// Plain /campaign is not a public page (the campaign page is private, see src/pages/CampaignGate.tsx): answer 404 instead of the app.
export const onRequest: PagesFunction = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex" } });
