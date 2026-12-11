import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Mark } from "@/components/Marks";
import { SitePage, Row } from "@/components/site/layout";
import { APPS, AppSetup, CodeTabs } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { MCP_URL } from "@/lib/mcp-snippets";
import { EXAMPLE_STUDY } from "@/lib/site-facts";

// Start: everything a new user needs, in the order the owner set (connector, then code, then downloads). Laid out as in
// the approved mockup (singlet-agents docs/website-beta-proposal/mockups/02-start).

const PROMPTS = [
  "How many female CD8 T cells from lung cancer are in singlet, and in which studies?",
  "Compare classical monocytes in COVID-19 and healthy blood. Give me the cells as a file.",
  `Load ${EXAMPLE_STUDY} and tell me what is in it and what metadata is missing.`,
];

const Start = () => {
  usePageMeta({
    title: "Start",
    description: "Connect Claude, Claude Code, Codex, ChatGPT or Cursor to singlet.bio in a minute, or load studies in Python and R.",
    path: "/start",
  });
  return (
    <SitePage title="Start in two minutes" lede="Add the connector to your AI app and sign in with Google or GitHub. Or load studies in Python and R.">
      <Row step={1} title="Connect your assistant" first>
        <ul className="grid gap-4 sm:grid-cols-2">
          {APPS.map((app) => (
            <li key={app.id} className="site-card min-w-0 p-5">
              <h3 className="flex items-center gap-2 text-[16.5px] font-semibold">
                <Mark name={app.mark} size={18} />
                {app.name}
              </h3>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{app.where}</p>
              <div className="mt-4">
                <AppSetup app={app} />
              </div>
            </li>
          ))}
          <li className="site-card min-w-0 p-5">
            <h3 className="text-[16.5px] font-semibold">Other MCP clients</h3>
            <p className="mt-0.5 text-[13px] text-muted-foreground">VS Code, Windsurf, Zed and others</p>
            <p className="mt-4 text-[15px] leading-relaxed">
              Add <code className="code-inline">{MCP_URL}</code> as a remote (Streamable HTTP) server. The client opens a browser to sign in. Clients that cannot sign in can send a
              personal API key from <Link to="/account" className="lp-link">your account</Link>.
            </p>
            <p className="mt-3">
              <Link to="/docs/mcp" className="lp-link">
                Connector reference <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </p>
          </li>
        </ul>
      </Row>
      <Row step={2} title="Ask">
        <ul className="grid gap-4 md:grid-cols-3">
          {PROMPTS.map((p) => (
            <li key={p} className="rounded-[12px] bg-[color-mix(in_srgb,var(--tile-lit)_8%,var(--background))] p-5 text-[15.5px] leading-relaxed">
              {p}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[14.5px] text-muted-foreground">Your assistant chooses the tools. Each answer quotes counts computed by singlet.bio, not generated.</p>
      </Row>
      <Row step={3} title="Or use code">
        <CodeTabs />
      </Row>
      <Row title="Downloads">
        <p className="text-[16px] leading-relaxed">
          Every file is a plain HTTPS link, with no account needed. Cell exports from the search page open with{" "}
          <code className="code-inline">scanpy.read_10x_mtx</code> or <code className="code-inline">Seurat::Read10X</code>. Machine-readable metadata:{" "}
          <a href="/croissant.json" className="lp-link">/croissant.json</a>.
        </p>
        <p className="mt-5">
          <Link to="/docs" className="lp-btn-quiet">
            Full reference <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </p>
      </Row>
    </SitePage>
  );
};

export default Start;
