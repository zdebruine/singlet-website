/**
 * The feedback box (owner, 2026-12-11): a thank-you, one plain text box and a chat-style send button. No category to
 * pick; Enter sends, Shift+Enter starts a new line.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const send = vi.fn(async () => undefined);
vi.mock("@/integrations/api/client", async (orig) => ({
  ...(await orig<typeof import("@/integrations/api/client")>()),
  apiClient: { feedback: { send: (input: unknown) => send(input) } },
}));
import { FeedbackButton } from "@/components/FeedbackDialog";

function open(props: Parameters<typeof FeedbackButton>[0] = {}) {
  render(
    <MemoryRouter initialEntries={["/search"]}>
      <FeedbackButton {...props}>Send feedback</FeedbackButton>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  return screen.getByRole("textbox", { name: "Your feedback" });
}

describe("feedback box", () => {
  it("is a thank-you, one text box and a send button, with no category picker", () => {
    open();
    expect(screen.getByRole("heading", { name: "Thank you for providing feedback!" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("sends on Enter, keeps Shift+Enter for a new line, and files the caller's category", async () => {
    send.mockClear();
    const box = open({ category: "data", prefill: "About GSE138867: " });
    expect((box as HTMLTextAreaElement).value).toBe("About GSE138867: ");
    fireEvent.change(box, { target: { value: "About GSE138867: a sample is missing" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: "About GSE138867: a sample is missing", category: "data", page: "/search" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Sent.");
  });
});
