import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { JA_RIVEN_STATS, parseRivenCardJa } from "../../ipc/overlay/rivenScanTextJa";
import { statTagToDisplayName } from "../../config/shared/rivenStatDisplayNames";
import cards from "../fixtures/riven-ja/windows-ocr.json";

const parseRivenStatsJa = (raw: string) => parseRivenCardJa(raw).stats;

// Text Windows OCR ("ja") returned for 1080p captures, card region upscaled 3x,
// next to what each card actually shows.
const VARIANT = "x3-inv";

const describeStats = (text: string): string[] =>
  parseRivenStatsJa(text).map((stat) => {
    const sign = stat.multiplier ? "x" : (stat.displayPositive ?? stat.positive) ? "+" : "-";
    return `${stat.name}|${stat.value === null ? "?" : sign + stat.value}`;
  });

// The OCR returned no digits past the decimal point on this card.
const UNREAD: Record<number, string> = { 14: "Damage to Infested|x0.63" };

describe("Japanese riven card text", () => {
  it.each(cards)("reads card $card", ({ card, expect: shown, ocr }) => {
    const want = shown.map(([name, value]) => `${name}|${value}`);
    const unread = UNREAD[card];
    expect(describeStats(ocr[VARIANT])).toEqual(
      want.map((entry) => (entry === unread ? `${entry.split("|")[0]}|?` : entry)),
    );
  });

  it("reads a recoil increase as a negative stat", () => {
    expect(parseRivenStatsJa("+50.8% リコイル")).toEqual([
      { name: "Weapon Recoil", positive: false, displayPositive: true, value: 50.8 },
    ]);
  });

  it("ignores the numbers inside qualifiers", () => {
    expect(describeStats("+141.1% 発射速度(弓は x2)\n-3% ズーム")).toEqual([
      "Fire Rate|+141.1",
      "Zoom|-3",
    ]);
  });

  // A name-first line that lost its number must not borrow the next line's.
  it.each([
    "+39.8初期コンボ コンボ持続時間 -50.1% 状態異常確率",
    "スライド攻撃のクリティカル率 +155.1% クリティカル率",
    "コンボ持続時間 +11.7 状態異常確率",
  ])("gives a value with two possible owners to neither: %s", (text) => {
    const parsed = parseRivenCardJa(text);

    expect(parsed.unclaimedValues).toBe(1);
    expect(parsed.stats.filter((stat) => stat.name !== "Initial Combo")).toEqual([
      expect.objectContaining({ value: null }),
      expect.objectContaining({ value: null }),
    ]);
  });

  it("lets the seconds unit settle who owns a combo duration", () => {
    expect(describeStats("コンボ持続時間 +11.7秒 状態異常確率")).toEqual([
      "Combo Duration|+11.7",
      "Status Chance|?",
    ]);
  });

  it("knows a Japanese card whose names all failed to read", () => {
    const parsed = parseRivenCardJa("+128.6% ンノティ -79.8% リコイノレ");

    expect(parsed.stats).toEqual([]);
    expect(parsed.unclaimedValues).toBe(2);
    expect(parsed.japaneseText).toBe(true);
    expect(parseRivenCardJa("+72.7% Fire Rate +85.7% Multishot").japaneseText).toBe(false);
  });

  it("reports whether the card name was visible above the stats", () => {
    expect(parseRivenCardJa("Torid Sati-gelinak +10% ズーム").titleSeen).toBe(true);
    expect(parseRivenCardJa("+10% ズーム MR9").titleSeen).toBe(false);
  });

  it("does not read a longer critical chance stat as the plain one", () => {
    for (const text of ["+110% 弱点クリティカル率", "+110% ド攻撃のクリティカル率"]) {
      const parsed = parseRivenCardJa(text);

      expect(parsed.stats).toEqual([]);
      expect(parsed.unclaimedValues).toBe(1);
    }
  });

  it("returns nothing for text without a stat", () => {
    expect(parseRivenStatsJa("Ceramic Dagger Paratis MR12 28")).toEqual([]);
  });

  it("names stats the way the rest of the app does", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../config/shared/rivenStatDisplayNames.ts"),
      "utf8",
    );
    const known = new Set(
      [...source.matchAll(/^\s+(\w+): "/gm)].map(([, tag]) => statTagToDisplayName(tag)),
    );
    known.add(statTagToDisplayName("WeaponFireRateMod", true));

    expect(JA_RIVEN_STATS.filter((stat) => !known.has(stat.name))).toEqual([]);
  });

  it("spells every stat the way the game's Japanese dictionary does", () => {
    // The package blocks deep imports through "exports", so read the file beside its entry.
    const packageDir = path.dirname(require.resolve("warframe-public-export-plus"));
    const dictionary = fs
      .readFileSync(path.join(packageDir, "dict.ja.json"), "utf8")
      .replace(/<[^>]+>|\s/g, "");

    expect(JA_RIVEN_STATS.filter((stat) => !dictionary.includes(stat.ja))).toEqual([]);
  });
});

describe("a critical line whose second half moved", () => {
  // Real read of a card showing Critical Damage +109.5%: the wrapped word came out last.
  const moved =
    "OcucorAcri- visidra + 82.3 発 射 速 度 6 + 109.5 % ク リ テ ィ カ ル + 76.5 リ コ イ ル + 261.1 ダ メ ー ジ ダ メ ー ジ";

  it("is left unread, never named Critical Chance", () => {
    const read = parseRivenCardJa(moved);
    expect(read.stats.map((stat) => stat.name)).not.toContain("Critical Chance");
    expect(read.unclaimedValues).toBe(1);
  });
});
