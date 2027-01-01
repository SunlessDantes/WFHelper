import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_GAME_LOCALE, setGameLocale } from "../../../services/gameLocale";
import * as itemDb from "../../../services/itemDatabase";
import {
  cleanStatLabel,
  cleanTurkishStatLabel,
  getRivenStatLabelMap,
  getRivenStatNames,
  withLocalizedRivenStats,
} from "../../../services/rivenNames";
import { statTagToDisplayName } from "../../../config/shared/rivenStatDisplayNames";

beforeAll(() => {
  itemDb.buildDatabase();
});

afterEach(() => {
  setGameLocale(DEFAULT_GAME_LOCALE);
});

describe("Turkish riven stat labels", () => {
  it("cuts Turkish DE value templates down to the stat noun", () => {
    expect(cleanTurkishStatLabel("%|val| Kritik Şans")).toBe("Kritik Şans");
    expect(cleanTurkishStatLabel("|val|sn Kombo Süresi")).toBe("Kombo Süresi");
    expect(cleanTurkishStatLabel("%|val| <DT_FIRE_COLOR>Ateş")).toBe("Ateş");
    expect(cleanTurkishStatLabel("Grineer'a |val| Hasar verir")).toBe("Grineer'a Hasar");
    expect(cleanTurkishStatLabel("%|val|")).toBe("");
    expect(cleanStatLabel("|val|% Critical Chance")).toBe("Critical Chance");
  });

  it("keys every English label the app shows with Turkish text", () => {
    setGameLocale("tr");
    const names = getRivenStatNames();

    expect(names["critical chance"]).toBe("Kritik Şans");
    expect(names["critical damage"]).toBe("Kritik Hasar");
    expect(names["multishot"]).toBe("Çoklu Atış");
    expect(names["fire rate"]).toBe("Atış Hızı");
    expect(names["attack speed"]).toBe("Saldırı Hızı");
    expect(names["fire damage"] ?? names["heat"]).toBe("Ateş");
    expect(names["damage to grineer"]).toBe("Grineer'a Hasar");
    expect(names["combo duration"]).toBe("Kombo Süresi");
    expect(names["critical chance for slide attack"]).toBe("Kayarak Saldırı Kritik Şansı");
    expect(statTagToDisplayName("WeaponFireIterationsMod")).toBe("Multishot");
  });

  it("leaves no placeholder or percent junk in Turkish labels", () => {
    setGameLocale("tr");
    const names = getRivenStatNames();
    for (const [key, value] of Object.entries(names)) {
      expect(value, key).not.toMatch(/[|%<>]/);
      expect(value.trim(), key).not.toBe("");
    }
  });

  it("attaches Turkish display names for the overlay while keeping English keys", () => {
    setGameLocale("tr");
    const stats = [
      { name: "Critical Chance", positive: true, value: 95.4 },
      { name: "Multishot", positive: true, value: 83.3 },
    ];
    const localized = withLocalizedRivenStats(stats);
    expect(localized.map((stat) => stat.displayName)).toEqual(["Kritik Şans", "Çoklu Atış"]);
    expect(localized.map((stat) => stat.name)).toEqual(["Critical Chance", "Multishot"]);
    expect(getRivenStatLabelMap(["Critical Chance", "Multishot"])).toEqual({
      "Critical Chance": "Kritik Şans",
      Multishot: "Çoklu Atış",
    });
  });
});
