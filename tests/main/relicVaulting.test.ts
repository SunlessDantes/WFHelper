import { describe, expect, it } from "vitest";

import { hasRelicDropData, isRelicVaulted } from "../../services/relicVaulting";

const drop = [{ location: "Void/Hepit", chance: 0.1 }] as never;

describe("isRelicVaulted", () => {
  it("vaults a relic that drops nowhere, whatever its flag says", () => {
    expect(isRelicVaulted({ vaulted: true, drops: [] } as never, true)).toBe(true);
    expect(isRelicVaulted({ vaulted: true } as never, true)).toBe(true);
    // Lith C15 after the Tau update: flagged unvaulted, gone from every drop table.
    expect(isRelicVaulted({ vaulted: false } as never, true)).toBe(true);
    expect(isRelicVaulted({ vaulted: false, drops: [] } as never, true)).toBe(true);
    expect(isRelicVaulted({ dropCount: 0 } as never, true)).toBe(true);
  });

  it("keeps a relic that still drops unvaulted, whatever its flag says", () => {
    expect(isRelicVaulted({ vaulted: true, drops: drop } as never, true)).toBe(false);
    expect(isRelicVaulted({ vaulted: false, drops: drop } as never, true)).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 3 } as never, true)).toBe(false);
  });

  it("prefers a downloaded row's dropCount to the bundled drop list", () => {
    expect(isRelicVaulted({ dropCount: 0, drops: drop } as never, true)).toBe(true);
    expect(isRelicVaulted({ dropCount: 2, drops: [] } as never, true)).toBe(false);
  });

  it("falls back to the flag when the source carries no drop data", () => {
    expect(isRelicVaulted({ vaulted: true } as never, false)).toBe(true);
    expect(isRelicVaulted({ vaulted: false } as never, false)).toBe(false);
    expect(isRelicVaulted({} as never, false)).toBe(false);
    expect(isRelicVaulted({ vaulted: true, dropCount: 0 } as never, false)).toBe(true);
    expect(isRelicVaulted({ vaulted: false, drops: [] } as never, false)).toBe(false);
  });
});

describe("hasRelicDropData", () => {
  it("is false for no relics and for relics that all drop nowhere", () => {
    expect(hasRelicDropData([])).toBe(false);
    expect(hasRelicDropData([{ dropCount: 0 }, { drops: [] }, {}] as never)).toBe(false);
  });

  it("is true once any relic drops", () => {
    expect(hasRelicDropData([{ dropCount: 0 }, { drops: drop }] as never)).toBe(true);
  });

  it("counts both dropCount and the drop list", () => {
    expect(hasRelicDropData([{ dropCount: 2 }] as never)).toBe(true);
    expect(hasRelicDropData([{ drops: drop }] as never)).toBe(true);
    // dropCount wins over the bundled list, as in isRelicVaulted.
    expect(hasRelicDropData([{ dropCount: 0, drops: drop }] as never)).toBe(false);
  });
});
