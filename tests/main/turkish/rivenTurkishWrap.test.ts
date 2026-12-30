import { describe, expect, it, beforeEach } from "vitest";

import { readPepDict, readPepExport } from "../../../services/bundledGameData";
import { parseRivenStats } from "../../../ipc/overlay/rivenScanText";
import { setGameLocale } from "../../../services/gameLocale";

type RivenModExport = {
  upgradeEntries?: Array<{ tag?: unknown; upgradeValues?: Array<{ locTag?: unknown }> }>;
};

// One printed line per riven template, the way a card shows it with a value.
// Percent stats print "+%45,6 ..." and faction or flat stats print "+x1,45" or "+45,6".
function templateLines(): Array<{ tag: string; line: string }> {
  const dict = readPepDict("tr") ?? {};
  const mods = (readPepExport("ExportUpgrades") ?? {}) as Record<string, RivenModExport>;
  const seen = new Map<string, string>();
  for (const [key, mod] of Object.entries(mods)) {
    if (!key.includes("/Randomized/") || !Array.isArray(mod.upgradeEntries)) continue;
    for (const entry of mod.upgradeEntries) {
      const tag = typeof entry.tag === "string" ? entry.tag : "";
      const locTag = entry.upgradeValues?.[0]?.locTag;
      if (!tag || typeof locTag !== "string" || seen.has(tag)) continue;
      const template = (dict as Record<string, string>)[locTag];
      if (!template) continue;
      const bare = template.replace(/<[^>]+>/g, "").replace(/\s*\(.*?\)/g, "");
      const faction = /(Grineer|Corpus|nfested|Orokin|Techrot|Scaldra)'/i.test(bare);
      const percent = /%\s*\|(?:val|STAT1)\|/.test(bare);
      const value = faction ? "x1,45" : percent ? "+%45,6" : "+45,6";
      const line = bare
        .replace(/%?\s*\|(?:val|STAT1)\|\s*(?:sn|s)?/g, ` ${value} `)
        .replace(/\s+/g, " ")
        .trim();
      seen.set(tag, line);
    }
  }
  return [...seen].map(([tag, line]) => ({ tag, line }));
}

function summary(text: string): string[] {
  return parseRivenStats(text).map(
    (stat) =>
      `${stat.positive ? "+" : "-"}${stat.value} ${stat.name}${stat.multiplier ? " x" : ""}`,
  );
}

describe("Turkish riven templates, one line and wrapped", () => {
  beforeEach(() => {
    setGameLocale("tr");
  });

  const templates = templateLines();

  it("covers every riven template in the game's Turkish dictionary", () => {
    expect(templates.length).toBeGreaterThanOrEqual(50);
  });

  for (const { tag, line } of templates) {
    it(`reads ${tag} from one line: ${line}`, () => {
      expect(summary(line)).toHaveLength(1);
    });

    it(`reads ${tag} the same when wrapped at every word: ${line}`, () => {
      const whole = summary(line);
      const words = line.split(" ");
      const failures: string[] = [];
      for (let i = 1; i < words.length; i += 1) {
        const wrapped = `${words.slice(0, i).join(" ")}\n${words.slice(i).join(" ")}`;
        const got = summary(wrapped);
        if (JSON.stringify(got) !== JSON.stringify(whole)) {
          failures.push(`${JSON.stringify(wrapped)} -> ${JSON.stringify(got)}`);
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it("keeps two stats apart when both lines are wrapped", () => {
    expect(summary("%+95,4 Kritik\nŞans\n%-44,3 Ağır\nSaldırı Verimliliği")).toEqual([
      "+95.4 Critical Chance",
      "-44.3 Heavy Attack Efficiency",
    ]);
  });
});
