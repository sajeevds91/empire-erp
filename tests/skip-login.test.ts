import { afterEach, describe, expect, it, vi } from "vitest";
import { loginSkipped } from "@/lib/skip-login";

describe("skip login switch", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is off unless SKIP_LOGIN=1", () => {
    vi.stubEnv("SKIP_LOGIN", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(loginSkipped()).toBe(false);
  });

  it("is on in development with SKIP_LOGIN=1", () => {
    vi.stubEnv("SKIP_LOGIN", "1");
    vi.stubEnv("NODE_ENV", "development");
    expect(loginSkipped()).toBe(true);
  });

  it("never works in a production build", () => {
    vi.stubEnv("SKIP_LOGIN", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(loginSkipped()).toBe(false);
  });
});
