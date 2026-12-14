import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// Owner, 2026-12-14: "If logged in, the 'Get Started' button should never be visible", and "Your data" is off the site.
let signedIn = false;
vi.mock("@/components/auth/AuthProvider", () => ({
  useSignedIn: () => signedIn,
  useAuth: () => ({ user: signedIn ? { email: "a@b.c" } : null, loading: false, openSignIn: () => undefined, signOut: async () => true, refresh: async () => undefined }),
}));
vi.mock("@/components/auth/AccountMenu", () => ({ AccountMenu: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SiteNotice", () => ({ SiteNotice: () => null }));
vi.mock("@/components/FeedbackDialog", () => ({ FeedbackButton: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button> }));

import Navbar from "../components/Navbar";
import Footer from "../components/Footer";

const read = (p: string) => fs.readFileSync(p, "utf8");

function show(el: React.ReactElement, path = "/docs") {
  return render(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>);
}

describe("Get started", () => {
  it("shows in the navbar and footer to a visitor who is not signed in", () => {
    signedIn = false;
    show(
      <>
        <Navbar />
        <Footer />
      </>
    );
    expect(screen.getAllByRole("link", { name: "Get started" }).length).toBe(2);
  });
  it("is never shown once signed in: navbar, mobile menu and footer", () => {
    signedIn = true;
    show(
      <>
        <Navbar />
        <Footer />
      </>
    );
    expect(screen.queryAllByRole("link", { name: "Get started" })).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.queryAllByText("Get started")).toHaveLength(0);
  });
});

describe("Your data", () => {
  it("has no entry point on the site, and its old addresses redirect", () => {
    for (const f of ["src/components/auth/AccountMenu.tsx", "src/components/Navbar.tsx", "src/pages/Browse.tsx", "src/pages/Docs.tsx", "src/pages/Find.tsx", "src/components/Footer.tsx"]) {
      expect(read(f), f).not.toMatch(/Your data|\/my-data|private projects/i);
    }
    const app = read("src/App.tsx");
    for (const p of ["/my-data", "/projects/:id", "/p/:projectId/:studyId", "/workspaces/:slug", "/join/:token"]) expect(app).toMatch(new RegExp(`path="${p.replace(/[/:]/g, "\\$&")}" element={<Navigate`));
    for (const f of ["ProductHub", "ProjectDetail", "PrivateStudyDetail", "WorkspaceDetail", "JoinWorkspace"]) expect(fs.existsSync(`src/pages/${f}.tsx`), f).toBe(false);
    // the backend stays
    expect(fs.existsSync("schema/011_product.sql")).toBe(true);
  });
});
