import { describe, expect, it } from "vitest";

import { isRelicVaulted } from "../../services/relicVaulting";

describe("isRelicVaulted", () => {
  const drop = [{ location: "Void/Hepit", chance: 0.1 }] as never;

  it("vaults a relic that drops nowhere, whatever its flag says", () => {
    expect(isRelicVaulted({ vaulted: true, drops: [] } as never)).toBe(true);
    expect(isRelicVaulted({ vaulted: true } as never)).toBe(true);
    // Lith C15 after the Tau update: flagged unvaulted, gone from every drop table.
    expect(isRelicVaulted({ vaulted: false } as never)).toBe(true);
    expect(isRelicVaulted({ vaulted: false, drops: [] } as never)).toBe(true);
    expect(isRelicVaulted({ dropCount: 0 })).toBe(true);
  });

  it("keeps a relic that still drops unvaulted, whatever its flag says", () => {
    expect(isRelicVaulted({ vaulted: true, drops: drop } as never)).toBe(false);
    expect(isRelicVaulted({ vaulted: false, drops: drop } as never)).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 3 } as never)).toBe(false);
  });

  it("prefers a downloaded row's dropCount to the bundled drop list", () => {
    expect(isRelicVaulted({ dropCount: 0, drops: drop })).toBe(true);
    expect(isRelicVaulted({ dropCount: 2, drops: [] })).toBe(false);
  });
});
