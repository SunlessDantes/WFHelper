import { describe, expect, it } from "vitest";

import { readLiveAlertState } from "../../../src/lib/marketAlerts/liveRefresh";

describe("readLiveAlertState", () => {
  it("returns both reads when both succeed", async () => {
    const result = await readLiveAlertState(
      () => Promise.resolve(["hit"]),
      () => Promise.resolve("ok"),
    );

    expect(result).toEqual({ hits: ["hit"], status: "ok" });
  });

  it("keeps the hits when the status call fails", async () => {
    const result = await readLiveAlertState(
      () => Promise.resolve(["hit"]),
      () => Promise.reject(new Error("status down")),
    );

    expect(result).toEqual({ hits: ["hit"], status: null });
  });

  it("reports a failed hits read as null, not as an empty list", async () => {
    const result = await readLiveAlertState(
      () => Promise.reject(new Error("hits down")),
      () => Promise.resolve("ok"),
    );

    expect(result).toEqual({ hits: null, status: "ok" });
  });
});
