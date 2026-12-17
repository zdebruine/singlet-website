import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { usePageMeta } from "@/hooks/usePageMeta";

const Privacy = () => {
  usePageMeta({ title: "Privacy", description: "What singlet.bio stores when you browse, search, sign in, create an API key, use the MCP server or send feedback, and where AI processing happens.", path: "/privacy" });
  return (
  <div className="min-h-screen bg-background">
    <Navbar />
    <section className="py-12 md:py-16 px-6">
      <div className="max-w-3xl mx-auto">
        <h1 className="font-display text-3xl md:text-4xl font-bold text-foreground tracking-tightest mb-8">
          Privacy Policy
        </h1>
        <p className="text-xs text-muted-foreground mb-8 font-mono">Last updated: December 16, 2026</p>

        <div className="prose prose-sm max-w-none space-y-8 text-muted-foreground">
          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">1. When an Account Is Needed</h2>
            <p className="text-sm leading-relaxed">
              You do not need an account to browse this website, to search it, or to download from the atlas up to a free
              monthly amount. A free account raises that amount, is needed for larger downloads and for the MCP server,
              issues API keys, and holds any private projects, cohorts and workspaces you create.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">2. Your Data Stays on Your Machine</h2>
            <p className="text-sm leading-relaxed">
              The <span className="font-mono">singlet</span> software and pipeline run locally on your own computer, and
              your data is never sent to us unless you choose to add a .singlet file to a private project. Such a file is
              stored privately and can be read only by you, by members of a workspace you share the project with, or by
              someone you give the project's read link. We do not use any data to train models.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">3. Information We Collect</h2>
            <p className="text-sm leading-relaxed mb-2">
              We collect very little. Like most websites, our hosting and content-delivery providers automatically record
              standard technical logs when you visit or download files, which may include:
            </p>
            <ul className="list-disc list-inside text-sm space-y-1">
              <li>IP address and approximate region</li>
              <li>Browser and device type (user agent)</li>
              <li>Pages or files requested, and the date and time</li>
            </ul>
            <p className="text-sm leading-relaxed mt-2">
              We use this only in aggregate to understand traffic, keep the site reliable, and protect against abuse.
            </p>
            <p className="text-sm leading-relaxed mt-3">
              We also keep our own analytics of this website (section 10) to see how it is used: which pages are visited
              and for how long, how far they are scrolled, which site or campaign link brought a visit,
              and whether a visitor comes back.
            </p>
            <p className="text-sm leading-relaxed mt-3 mb-2">
              Everyone has a free amount of use each month (downloads, searches from scripts, the MCP server and AI
              readings together). To keep to it we hold one running total per person and month, with nothing about what
              was searched or downloaded:
            </p>
            <ul className="list-disc list-inside text-sm space-y-1">
              <li>
                Without an account: one total for your browser, keyed to the random id in a cookie (section 10), and one
                for your network address, keyed to a salted, one-way hash of it. The address itself is not stored.
              </li>
              <li>With an account or an API key: the total is keyed to your account.</li>
            </ul>
            <p className="text-sm leading-relaxed mt-2">
              These totals are erased after the month ends. When they cannot be reached, AI-assisted search falls back to a
              count per day, keyed to your account or to the same kind of hash.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">4. What Signing In Stores</h2>
            <p className="text-sm leading-relaxed mb-2">
              Signing in is optional and uses GitHub or Google; we never see or store a password. GitHub is asked only
              to read your profile and email addresses, Google only for your basic profile and email address. We keep:
            </p>
            <ul className="list-disc list-inside text-sm space-y-1">
              <li>
                Your account: the verified email address, display name and profile-picture link the provider shares,
                when the account was created and when you last signed in.
              </li>
              <li>
                Each linked sign-in: the provider (GitHub or Google), that provider's id for your account and the email
                it reported, so we recognise you next time. A GitHub and a Google account with the same verified email
                share one singlet.bio account.
              </li>
              <li>
                Each browser session: a one-way hash of the session token (the token itself lives only in your
                browser's cookie), when it was created, last used and expires (about 30 days after last use), and the
                browser type (user agent). Signing out deletes the session.
              </li>
              <li>
                While a sign-in is in progress, for at most 10 minutes: a hash of the one-time state value, the one-time
                PKCE verifier for that attempt, the site it started on and the page to return to. It is deleted when the
                sign-in completes or expires.
              </li>
              <li>
                API keys you create: a name, the first characters of the key, a one-way hash of the key, and when it was
                created, last used, expires and was revoked. The key itself is shown to you once and never stored.
              </li>
              <li>
                Anything you create while signed in: private projects and the .singlet files you add to them, cohorts,
                workspaces, their members, invitations (the invitee's email, if you enter one) and a workspace activity
                list (who added or changed what, and when).
              </li>
            </ul>
            <p className="text-sm leading-relaxed mt-2">
              The provider's access token is used once, during sign-in, to read the profile above, and is not kept.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">5. AI Processing</h2>
            <p className="text-sm leading-relaxed">
              A plain-English search is first read by our built-in vocabulary, on our own servers. Only when that leaves
              words it cannot place is the text of the search sent to a language model, which turns it into catalog
              filters. Signed-in users can also ask for one-sentence explanations of why each study matches; that sends
              the search text and the public descriptions of the studies on screen. Nothing else is sent: not your
              account, email or network address.
            </p>
            <p className="text-sm leading-relaxed mt-2">
              The model runs on Cloudflare Workers AI, called through Cloudflare AI Gateway, which can keep short-term
              logs of model requests and replies in our Cloudflare account for monitoring and abuse protection. If we
              configure it, Anthropic's API (Claude) is used instead of Workers AI, and receives the same text.
            </p>
            <p className="text-sm leading-relaxed mt-2">
              To avoid paying for the same question twice, we cache each interpretation by the normalised search text,
              and each explanation by the search text and study accession. Neither cache records who asked. We do not
              use searches to train models.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">6. The MCP Server</h2>
            <p className="text-sm leading-relaxed">
              The MCP server at <span className="font-mono">https://singlet.bio/mcp</span> lets an AI assistant you
              connect call singlet.bio tools, under your account. The server only ever receives the arguments of each tool call your
              assistant makes (for example a search question or a GEO accession), never the rest of your conversation. It
              keeps no session and does not store the results it returns. What it does record:
            </p>
            <ul className="list-disc list-inside text-sm space-y-1 mt-2">
              <li>
                A log entry for each tool call: the time, the tool, its arguments (cut to about 2 KB), whether it succeeded
                (with a short error if not), how long it took and the size of the answer, which app made the call (the name
                the app registered when you connected it, or the first word of its user agent), and your account. Only site
                administrators can see these entries; we use them to understand how the tools are used and to improve the
                service, and never sell or share them. Each entry is deleted after one year.
              </li>
              <li>
                A count of tool calls per account, tool and month, deleted after 24 months.
              </li>
              <li>
                Short-lived rate-limit counters (calls per minute per account), deleted after a few windows.
              </li>
              <li>
                A small addition to your account's monthly total from section 3.
              </li>
              <li>The interpretation cache from section 5, keyed by question text, with no identity.</li>
              <li>With an API key: the key's last-used time.</li>
              <li>A cohort, if you ask it to save one (its name, notes, accessions and visibility), in your account.</li>
            </ul>
            <p className="text-sm leading-relaxed mt-2">
              Search questions that need a fresh AI reading are processed as described in section 5. Every other tool
              is computed from the catalog or read from the public files, with no model call. Our hosting provider's
              standard request logs (section 3) apply as for any other request.
            </p>
          </section>

          <section id="feedback" className="scroll-mt-20">
            <h2 className="font-display text-lg font-bold text-foreground mb-3">7. Feedback and the Sign-up List</h2>
            <p className="text-sm leading-relaxed mb-2">
              The feedback form stores your message, the category you pick, the path of the page you sent it from (never its query
              string), your browser type (user agent), and an email address only if you give one. An earlier sign-up form stored your email address and, only if you filled
              them in, your name, institution, role and what you would use Singlet for, plus whether you opted in to updates. Neither stores your
              network address. For both:
            </p>
            <ul className="list-disc list-inside text-sm space-y-1">
              <li>If you are signed in, the entry is linked to your account.</li>
              <li>
                To limit abuse, each entry carries an identity key: a salted, one-way
                hash of your network address, or your account.
              </li>
              <li>
                We use a sign-up only to tell you about the reprocessed catalog and, if you opted in, to send occasional updates.
                We never sell or share it.
              </li>
              <li>To remove an entry, ask through the contact in section 12; we delete it.</li>
            </ul>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">8. Data Retention</h2>
            <p className="text-sm leading-relaxed">
              Standard technical logs are retained for a limited period for security and operational purposes, then
              discarded or aggregated. Expired sessions and unfinished sign-ins are deleted. Account data is kept while
              the account exists. Website analytics (section 10) are kept for 90 days, then deleted. The MCP tool-call log
              (section 6) is kept for one year; MCP tool-call counts are kept for 24 months per account. Monthly
              use totals (section 3) are erased after the month ends.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">9. Third-Party Services</h2>
            <p className="text-sm leading-relaxed">
              The website, its database, file storage, downloads and the default language model all run on Cloudflare
              (Pages, D1, R2, Workers AI, AI Gateway and Workers Analytics Engine). GitHub or Google handle sign-in if
              you choose them, and Anthropic receives AI search text only if we enable it (section 5). These providers
              process requests under their own privacy policies. We do not sell or share your data with advertisers.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">10. Cookies and Tracking</h2>
            <p className="text-sm leading-relaxed">
              We do not use third-party advertising or cross-site tracking cookies. Signing in sets one first-party
              cookie that keeps you signed in (and a short-lived one while the sign-in completes).
            </p>
            <p className="text-sm leading-relaxed mt-2">
              Without an account, the first download or other counted request sets one first-party cookie,{" "}
              <span className="font-mono">__Host-singlet_browser</span>. It holds a random id and a signature, and is used only
              to count this browser's free monthly use. It expires at the end of the month, is not readable by scripts, and is
              not linked to the analytics below. Deleting it does no harm.
            </p>
            <p className="text-sm leading-relaxed mt-2">
              Website analytics are our own, stored in our Cloudflare account; no analytics company receives them. The
              site keeps a random visitor id and session id in your browser's local storage (not a cookie), so a return
              visit is recognised. For each page it records the path, how long the page was visible and how far it was
              scrolled; for the first page of a visit, the referring site and any campaign tags in the link; and with
              each event the browser, operating system, device type and screen width, whether you were signed in (not
              who you are), and the country and region Cloudflare derives from your network address (the address itself
              is not stored). It does not record clicks, what you type or your screen, and the API, MCP server and data
              downloads are not tracked this way. Nothing is sent when your browser asks not to be tracked (Do Not Track
              or Global Privacy Control). Clearing this site's storage gives you a new visitor id.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">11. Changes to This Policy</h2>
            <p className="text-sm leading-relaxed">
              We may update this Privacy Policy from time to time. Material changes will be reflected on this page with an updated date.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-foreground mb-3">12. Contact</h2>
            <p className="text-sm leading-relaxed">
              For privacy-related questions, open an issue on{" "}
              <a href="https://github.com/Singlet-Bio/singlet/issues" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">GitHub Issues</a>.
            </p>
          </section>
        </div>
      </div>
    </section>
    <Footer />
  </div>
  );
};

export default Privacy;
