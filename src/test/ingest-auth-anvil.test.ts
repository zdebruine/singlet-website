import { describe, expect, it } from "vitest";
import { sha256Hex } from "../../functions/_shared/hash";
import { acceptedDigests, tokenAccepted } from "../../functions/_shared/ingest-auth";

describe("INGEST_TOKEN_SHA256_ANVIL", () => {
  it("accepts a token whose digest is only in the Anvil list", async () => {
    const main = await sha256Hex("main-token");
    const anvil = await sha256Hex("anvil-token");
    const env = { INGEST_TOKEN_SHA256: main, INGEST_TOKEN_SHA256_ANVIL: ` ${anvil.toUpperCase()} ` };
    expect(acceptedDigests(env)).toEqual([main, anvil]);
    expect(await tokenAccepted(env, "anvil-token")).toBe(true);
    expect(await tokenAccepted(env, "main-token")).toBe(true);
    expect(await tokenAccepted(env, "other")).toBe(false);
  });
  it("fails closed with both lists unset", async () => {
    expect(await tokenAccepted({}, "anything")).toBe(false);
  });
});
