import { describe, expect, it } from "vitest";

import { overlayMessages, setOverlayLocale } from "../../../ipc/overlayI18n";
import tr from "../../../src/i18n/tr.json";
import { en } from "../../../src/i18n/en";

// Dedicated Turkish catalogue suite (mirrors tests/main/spanish/i18nEs.test.ts)
// so upstream i18n tests stay untouched for easier merges.

const ENGLISH_ONLY = [
  "common.whisperBuy",
  "common.whisperSell",
  "common.whisperBuyBulk",
  "common.whisperSellBulk",
];

const LANGUAGE_NEUTRAL = /^(appearance\.label\.grade|inventory\.wt[bs]|relics\.tier\.)/;

// Proper nouns, Warframe terms, abbreviations and format-only strings that stay
// as English fallback because they read the same in a Turkish client.
const PROPER_NOUN_FALLBACK = new Set([
  "pt.tab",
  "pt.element.viral",
  "arbi.col.rotations",
  "arbi.col.vitus",
  "arbi.clearMap.cellPlain",
  "arbisched.nodeCount",
  "arbisched.nodeCountSelected",
  "stats.aya",
  "stats.endo",
  "browse.endoValue",
  "customCss.placeholder",
  "mods.group.mod",
  "mods.filter.set",
  "mods.slot.warframe",
  "mods.slot.aura",
  "mods.slot.archwing",
  "mods.slot.necramech",
  "mods.slot.parazon",
  "mods.slot.kdrive",
  "mods.slot.railjack",
  "equipment.category.warframe",
  "equipment.category.archwing",
  "mastery.category.necramech",
  "mastery.category.railjack",
  "mastery.duviri",
  "rivens.type.archgun",
  "rivens.type.kitgun",
  "rivens.type.riven",
  "rivens.type.zaw",
  "settings.inventorySourceAleca",
  "settings.inventorySourceShortManual",
  "common.prime",
  "drops.kind.dojo",
  "filters.ducatonator",
  "mastery.roadmap.categoryAccessLine",
  "mastery.roadmap.xpAmount",
  "mastery.viewCodex",
  "orderbook.rankOption",
  "orderbook.wtb",
  "orderbook.wts",
  "overlay.reward.setParts",
  "rivens.detail.wfmLink",
  "rivens.rerollCount",
  "settings.creditCommunityValue",
  "settings.creditGameDataValue",
  "settings.linuxDisplayX11",
  "settings.webhookUrlPlaceholder",
  "stats.wfmBadge",
  "stats.resource.kuva",
  "stats.resource.vosfor",
  "stats.resource.forma",
  "stats.resource.hexenon",
  "world.baroKiteer",
  "world.cycle.fass",
  "world.cycle.vome",
  "world.railjack",
  "world.tau",
  "world.spBadge",
  "world.vs",
  "dailies.groupNightwave",
  "dailies.task.palladino",
  "inventory.value.atLeast",
  "pet.letter",
  "marketAlerts.kindBaro",
  "analysis.flowDetail",
  "analysis.unitsShort",
  "analysis.source.gdpr",
  "profile.warframe",
  "profile.syandana",
  "profile.ephemera",
  "profile.signa",
  "incarnon.genesis",
  "dashboard.lastMission.pickerOption",
  "mastery.viewIncarnon",
  "world.fornaxDocks",
  "world.fornaxJunkyard",
  "world.fornaxCasino",
]);

const placeholders = (value: string): string[] =>
  [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

const dict: Record<string, string> = tr;

describe("Turkish catalogue", () => {
  it("keeps placeholders identical to English", () => {
    const mismatched = Object.entries(dict)
      .filter(([key, value]) => {
        const source = en[key as keyof typeof en];
        return source !== undefined && placeholders(source).join() !== placeholders(value).join();
      })
      .map(([key]) => key);

    expect(mismatched).toEqual([]);
  });

  it("has no entry for strings sent to other players", () => {
    for (const key of ENGLISH_ONLY) expect(dict).not.toHaveProperty(key);
  });

  it("has no key English does not define", () => {
    expect(Object.keys(dict).filter((key) => !(key in en))).toEqual([]);
  });

  it("leaves a key out rather than copying the English text", () => {
    const copied = Object.entries(dict)
      .filter(([key, value]) => en[key as keyof typeof en] === value)
      .map(([key]) => key);

    expect(copied).toEqual([]);
  });

  it("translates every key except the documented fallbacks", () => {
    const untranslated = Object.keys(en).filter(
      (key) =>
        !(key in dict) &&
        !ENGLISH_ONLY.includes(key) &&
        !LANGUAGE_NEUTRAL.test(key) &&
        !PROPER_NOUN_FALLBACK.has(key),
    );

    expect(untranslated).toEqual([]);
  });

  it("spells ellipses as three ASCII dots", () => {
    expect(Object.keys(dict).filter((key) => dict[key].includes("\u2026"))).toEqual([]);
  });

  it("uses no typographic dash in interface text", () => {
    expect(Object.keys(dict).filter((key) => /[\u2013\u2014]/.test(dict[key]))).toEqual([]);
  });

  it("resolves non-empty overlay messages when Turkish is active", () => {
    setOverlayLocale("tr");
    const { locale, messages } = overlayMessages();
    expect(locale).toBe("tr");
    expect(Object.keys(messages).length).toBeGreaterThan(0);
    expect(messages["overlay.riven.waitingForRoll"]).toBe(dict["overlay.riven.waitingForRoll"]);
    const blank = Object.entries(messages)
      .filter(([, value]) => typeof value !== "string" || !value.trim())
      .map(([key]) => key);
    expect(blank).toEqual([]);
    setOverlayLocale("en");
  });
});
