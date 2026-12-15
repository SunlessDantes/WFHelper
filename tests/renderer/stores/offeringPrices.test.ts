import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { offeringMarketItems, offeringValues } from "../../../src/lib/syndicates/offeringValue.js";
import { startupPriceCacheReady } from "../../../src/lib/startupLoader.js";
import { __test__ as priceCacheTest, setCachedPrice } from "../../../src/lib/wfm/priceCache.js";
import { wfmItems } from "../../../src/stores/data.js";
import { offeringPriceSource } from "../../../src/stores/offeringPrices.js";
import { priceCacheRevision } from "../../../src/stores/pricing.js";

const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
const db = { [SERRATION]: { name: "Serration", category: "Mods", tradable: true } };
const catalog = {
  serration: { url_name: "serration", item_name: "Serration", gameRef: SERRATION, maxRank: 10 },
};
const offering = {
  itemType: SERRATION,
  storeItem: SERRATION.replace("/Lotus/", "/Lotus/StoreItems/"),
  name: "Serration",
  iconUrl: null,
  iconFallbackUrl: null,
  category: "mods" as const,
  standingCost: 25000,
  creditsCost: 0,
  requiredRank: null,
};

function valueNow() {
  const rows = offeringMarketItems([offering], db, catalog);
  return offeringValues([offering], rows, get(offeringPriceSource)).get(SERRATION);
}

describe("offering price source", () => {
  beforeEach(() => {
    priceCacheTest.clearPriceCache();
    startupPriceCacheReady.set(false);
    wfmItems.set({});
  });
  afterEach(() => {
    priceCacheTest.clearPriceCache();
    startupPriceCacheReady.set(false);
    wfmItems.set({});
  });

  it("is a placeholder until both the price cache and the catalog have loaded", () => {
    wfmItems.set(catalog);
    expect(valueNow()?.loading).toBe(true);
    startupPriceCacheReady.set(true);
    wfmItems.set({});
    expect(get(offeringPriceSource).loaded).toBe(false);
    wfmItems.set(catalog);
    expect(valueNow()).toEqual({ plat: null, perThousand: null, loading: false });
  });

  it("shows the value when the snapshot lands and when an entry updates", () => {
    wfmItems.set(catalog);
    startupPriceCacheReady.set(true);
    expect(valueNow()?.plat).toBeNull();

    // A bulk import fills the cache, then bumps the revision signal.
    setCachedPrice("serration:rank-v3:r0", 40);
    priceCacheRevision.update((value) => value + 1);
    expect(valueNow()?.plat).toBe(40);

    // A later update for the same entry shows up on the next bump.
    setCachedPrice("serration:rank-v3:r0", 55);
    priceCacheRevision.update((value) => value + 1);
    expect(valueNow()?.plat).toBe(55);
  });

  it("ignores a max-rank price when rank 0 is not cached", () => {
    wfmItems.set(catalog);
    startupPriceCacheReady.set(true);
    setCachedPrice("serration:rank-v3:r10", 90);
    priceCacheRevision.update((value) => value + 1);
    expect(valueNow()).toEqual({ plat: null, perThousand: null, loading: false });
  });
});
