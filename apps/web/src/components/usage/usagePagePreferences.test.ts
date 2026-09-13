import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readUsagePagePreferences, saveUsagePagePreferences } from "./usagePagePreferences";

const key = "t3code:usage-page-preferences:v1";
let values: Map<string, string>;
let storage: Pick<Storage, "getItem" | "setItem">;

beforeEach(() => {
  values = new Map();
  storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
  vi.stubGlobal("window", { localStorage: storage });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Usage page preferences", () => {
  it("preserves old preferences and remembers both pace modes", () => {
    values.set(key, '{"metric":"limits","windowDays":7}');
    expect(readUsagePagePreferences()).toEqual({ metric: "limits", windowDays: 7 });
    for (const paceMode of ["workdays", "all"] as const) {
      saveUsagePagePreferences({ ...readUsagePagePreferences(), paceMode });
      expect(readUsagePagePreferences()).toEqual({ metric: "limits", windowDays: 7, paceMode });
    }
  });
});
