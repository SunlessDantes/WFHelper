import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  fallbackJaRewardNames,
  matchRewardJa,
  toJaRewardEntry,
} from "../../services/rewardScanTextJa";

interface Row {
  bundle: string;
  slot: number;
  onnx: string;
  x2: string;
  x3: string;
  top: string;
  bot: string;
}

const root = path.resolve(__dirname, "../..");
const names: Record<string, string> = JSON.parse(
  fs.readFileSync(path.join(root, "src/data/itemNames/ja.json"), "utf8"),
);
// Texts read from real Japanese reward cards (ONNX plus three Windows Japanese OCR passes).
const rows: Row[] = JSON.parse(
  fs.readFileSync(path.join(root, "tests/fixtures/rewardJaReads.json"), "utf8"),
);

// Every Prime component the Japanese client names, plus the blueprints DE composes from them.
const components = Object.entries(names).filter(
  ([key, value]) => /CraftingComponent_.*Prime/.test(key) && / Prime/.test(value),
);
// A Warframe part drops as a blueprint; a weapon part drops as the part itself.
const isWarframePart = (key: string) => /(Chassis|Helmet|Systems)Name$/.test(key);
const heads = new Set(components.map(([, value]) => value.replace(/ Prime.*$/, " Prime")));
// [Japanese name, English reward name]
const newer = [
  "Citrine Prime Chassis Blueprint",
  "Citrine Prime Neuroptics Blueprint",
  "Citrine Prime Blueprint",
  "Corufell Prime Stock",
  "Corufell Prime Barrel",
];
// A newer name table may already carry some of them; the English-built entry then wins.
const newerJa = new Set(newer.flatMap((english) => fallbackJaRewardNames(english)));
const pool: Array<[string, string]> = [
  ...components
    .map(([key, value]): [string, string] => {
      const jaName = isWarframePart(key) ? `${value}の設計図` : value;
      return [jaName, jaName];
    })
    .filter(([jaName]) => !newerJa.has(jaName)),
  ...[...heads].map((head): [string, string] => [`${head}の設計図`, `${head}の設計図`]),
  // Primes the name table predates, as the scanner builds them from English.
  ...newer.flatMap((english) =>
    fallbackJaRewardNames(english).map((ja): [string, string] => [ja, english]),
  ),
  // One relic drops a Forma, another drops two; the Japanese client words both the same.
  ["フォーマの設計図", "Forma Blueprint"],
  ["フォーマの設計図", "2X Forma Blueprint"],
];
const table = [...new Map(pool.map((entry) => [entry.join("|"), entry])).values()].map(
  ([jaName, english]) => toJaRewardEntry(english, jaName, english),
);

const readsOf = (row: Row) => ({
  onnx: row.onnx,
  reads: [row.x2, row.x3, `${row.top} ${row.bot}`.trim()],
});
const id = (row: Row) => `${row.bundle} s${row.slot}`;
const resolve = (row: Row) => matchRewardJa(table, readsOf(row))?.item ?? null;

describe("Japanese reward card matching", () => {
  it("reads cards whose images were checked by eye", () => {
    // Expected names come from the saved strip images, not from the matcher's own output.
    const expected: Record<string, string> = {
      "12-44-52 s1": "Kompressa Primeの設計図",
      "12-44-52 s2": "Daikyu Primeの設計図",
      "12-44-52 s3": "Daikyu Prime トップ リム",
      "12-48-01 s2": "Vadarya Prime レシーバー",
      "12-48-01 s3": "Yareli Prime ニューロティックの設計図",
      "12-51-44 s1": "Forma Blueprint",
      "12-51-44 s2": "Cedo Prime バレル",
      "12-51-44 s3": "Lex Prime レシーバー",
      "12-55-16 s1": "Braton Prime ストック",
      "12-55-16 s3": "Gyre Primeの設計図",
      "12-59-00 s1": "Orthos Primeの設計図",
      "12-59-00 s3": "Caliban Prime シャーシの設計図",
      "13-04-46 s1": "Corufell Prime Stock",
      // Replayed from the newest saved strips: 設 read as its halves, and a "2X" card.
      "02-33-02 s1": "Venato Primeの設計図",
      "17-21-49 s1": "Venato Primeの設計図",
      "17-21-49 s4": "2X Forma Blueprint",
    };
    const seen = new Set<string>();
    for (const row of rows) {
      const want = expected[id(row)];
      if (!want) continue;
      seen.add(id(row));
      expect(resolve(row), id(row)).toBe(want);
    }
    expect([...seen].sort()).toEqual(Object.keys(expected).sort());
  });

  it("never reads one card two different ways across repeated scans", () => {
    const byCard = new Map<string, Set<string>>();
    for (const row of rows) {
      const hit = resolve(row);
      if (!hit) continue;
      const key = `${row.bundle.slice(0, 5)} s${row.slot}`;
      byCard.set(key, (byCard.get(key) ?? new Set()).add(hit));
    }
    for (const [card, hits] of byCard) expect([...hits], card).toHaveLength(1);
    // The scan must also resolve most of what was saved, not just stay silent.
    const resolved = rows.filter((row) => resolve(row)).length;
    expect(resolved / rows.length).toBeGreaterThan(0.75);
  });

  it("does not guess when the read cannot tell two parts apart", () => {
    // Only the last glyph of "シャーシ" / "システム" survived.
    expect(
      matchRewardJa(table, { onnx: "Styanax Prime", reads: ["シ", "Styanax Primeシ"] }),
    ).toBeNull();
  });

  it("does not guess from a head alone or from nothing", () => {
    expect(
      matchRewardJa(table, { onnx: "Dual Zoren Prime", reads: ["DualZorenPrime"] }),
    ).toBeNull();
    expect(matchRewardJa(table, { onnx: "", reads: ["", ""] })).toBeNull();
  });

  it("accepts a card whose wrapped second line lost its tail", () => {
    const hit = matchRewardJa(table, { onnx: "Astilla Prime", reads: ["AstillaPrimeレシー"] });
    expect(hit?.item).toBe("Astilla Prime レシーバー");
  });
});

describe("fallbackJaRewardNames", () => {
  it("builds a Warframe part blueprint and a weapon part from English", () => {
    expect(fallbackJaRewardNames("Citrine Prime Chassis Blueprint")).toEqual([
      "Citrine Prime シャーシの設計図",
    ]);
    expect(fallbackJaRewardNames("Corufell Prime Stock")).toEqual(["Corufell Prime ストック"]);
    expect(fallbackJaRewardNames("Daikyu Prime Blueprint")).toEqual(["Daikyu Primeの設計図"]);
    expect(fallbackJaRewardNames("Daikyu Prime Upper Limb")).toEqual(["Daikyu Prime トップ リム"]);
    expect(fallbackJaRewardNames("Forma Blueprint")).toEqual(["フォーマの設計図"]);
  });

  it("offers both spellings where the client uses two", () => {
    expect(fallbackJaRewardNames("Styanax Prime Neuroptics Blueprint")).toEqual([
      "Styanax Prime ニューロティックの設計図",
      "Styanax Prime ニューロテックの設計図",
    ]);
  });

  it("leaves names it does not know alone", () => {
    expect(fallbackJaRewardNames("Ayatan Anasa Sculpture")).toEqual([]);
    // A Warframe part never drops un-blueprinted, nor a weapon part as a blueprint.
    expect(fallbackJaRewardNames("Citrine Prime Chassis")).toEqual([]);
    expect(fallbackJaRewardNames("Corufell Prime Stock Blueprint")).toEqual([]);
  });
});
