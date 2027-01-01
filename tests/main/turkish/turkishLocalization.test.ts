import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { normalizeForSearch } from "../../../config/shared/textNormalize";
import { setGameLocale } from "../../../services/gameLocale";
import * as itemDb from "../../../services/itemDatabase";
import * as relicService from "../../../services/relicService";
import { cleanOnnxRowText } from "../../../services/rewardOcrOnnx";
import {
  matchSingleRewardTextDetailed,
  rankRewardCandidatesDetailed,
  type SortedItem,
} from "../../../services/rewardScannerMatch";

const pipeline = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock("../../../services/rewardScannerPipeline", () => ({
  resetFrameDedup: () => {},
  runRewardScanPipeline: pipeline.run,
}));
vi.mock("../../../services/rewardScannerOcr", () => ({
  createRewardOcrRunner: () => ({}),
  createEraOcr: () => ({}),
}));
vi.mock("../../../services/rewardOcrOnnx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/rewardOcrOnnx")>();
  return {
    ...actual,
    recognizeRewardStripOnnx: () => null,
    rewardOcrOnnxAvailable: () => false,
  };
});
vi.mock("../../../services/screenCapture", () => ({ captureSourceMeta: () => null }));

// Real src/data/itemNames/tr.json strings for relic reward items.
const ITEMS = [
  {
    name: "Volt Prime Chassis Blueprint",
    uniqueName: "/volt/chassis",
    displayName: "Volt Prime Gövde",
  },
  {
    name: "Volt Prime Neuroptics Blueprint",
    uniqueName: "/volt/neuro",
    displayName: "Volt Prime Nöroptikleri",
  },
  {
    name: "Volt Prime Systems Blueprint",
    uniqueName: "/volt/sys",
    displayName: "Volt Prime Sistemleri",
  },
  { name: "Afentis Prime Blade", uniqueName: "/afentis/blade", displayName: "Afentis Prime Bıçak" },
  { name: "Forma Blueprint", uniqueName: "/forma/bp", displayName: "Forma Kalıp" },
  { name: "2X Forma Blueprint", uniqueName: "/forma/bp2", displayName: "Forma Kalıp" },
  {
    name: "Ayatan Amber Star",
    uniqueName: "/ayatan/amber",
    displayName: "Kehribar Ayatan Yıldızı",
  },
];

let pool: SortedItem[] = [];

async function scanPool(): Promise<SortedItem[]> {
  const rewardScanner = await import("../../../services/rewardScanner");
  rewardScanner.setRelicItems(ITEMS);
  let captured: SortedItem[] = [];
  pipeline.run.mockImplementationOnce(async ({ sortedItems }: { sortedItems: SortedItem[] }) => {
    captured = sortedItems;
    return null;
  });
  await rewardScanner.scanRewardsDetailed();
  return captured;
}

function canonical(item: SortedItem | undefined | null): string | undefined {
  if (!item) return undefined;
  return typeof item.englishName === "string" ? item.englishName : item.name;
}

function resolve(text: string): string | undefined {
  const ranked = rankRewardCandidatesDetailed(text, pool, 3);
  return canonical(ranked[0].item);
}

describe("Turkish text normalization", () => {
  it("folds the dotted and dotless i and all Turkish diacritics", () => {
    expect(normalizeForSearch("Bıçak")).toBe("bicak");
    expect(normalizeForSearch("BİÇAK")).toBe("bicak");
    expect(normalizeForSearch("Işık")).toBe("isik");
    expect(normalizeForSearch("Kritik Şans")).toBe("kritik sans");
    expect(normalizeForSearch("Gövde")).toBe("govde");
    expect(normalizeForSearch("Nöroptikleri")).toBe("noroptikleri");
  });

  it("keeps English text unchanged", () => {
    expect(normalizeForSearch("Critical Chance")).toBe("critical chance");
    expect(normalizeForSearch("Impact")).toBe("impact");
  });

  it("keeps Turkish letters when the ONNX reader cleans a reward row", () => {
    expect(cleanOnnxRowText("Volt Prime Gövde")).toBe("Volt Prime Gövde");
    expect(cleanOnnxRowText("Afentis Prime Bıçak")).toBe("Afentis Prime Bıçak");
  });
});

describe("Turkish reward matching", () => {
  beforeAll(async () => {
    pool = await scanPool();
  });

  it("resolves Turkish warframe part names to the English item", () => {
    expect(resolve("Volt Prime Gövde")).toBe("Volt Prime Chassis Blueprint");
    expect(resolve("Volt Prime Nöroptikleri")).toBe("Volt Prime Neuroptics Blueprint");
    expect(resolve("Volt Prime Sistemleri")).toBe("Volt Prime Systems Blueprint");
    expect(resolve("Afentis Prime Bıçak")).toBe("Afentis Prime Blade");
    expect(resolve("Kehribar Ayatan Yıldızı")).toBe("Ayatan Amber Star");
  });

  it("survives OCR dropping or mangling Turkish diacritics", () => {
    expect(resolve("Volt Prime Govde")).toBe("Volt Prime Chassis Blueprint");
    expect(resolve("Volt Prime Noroptikleri")).toBe("Volt Prime Neuroptics Blueprint");
    expect(resolve("Afentis Prime Bicak")).toBe("Afentis Prime Blade");
    expect(resolve("Afentis Prime Bıcak")).toBe("Afentis Prime Blade");
    expect(resolve("Kehribar Ayatan Yildizi")).toBe("Ayatan Amber Star");
  });

  it("keeps the doubled reward apart from the single one", () => {
    expect(resolve("2 X Forma Kalıp")).toBe("2X Forma Blueprint");
    expect(resolve("Forma Kalıp")).toBe("Forma Blueprint");
    expect(resolve("Forma Kalip")).toBe("Forma Blueprint");
  });

  it("matches Turkish names through the single-text matcher too", () => {
    const result = matchSingleRewardTextDetailed("Volt Prime Govde", pool);
    expect(canonical(result.item)).toBe("Volt Prime Chassis Blueprint");
  });

  it("keeps English reads working against the same pool", () => {
    expect(resolve("Volt Prime Chassis Blueprint")).toBe("Volt Prime Chassis Blueprint");
  });
});

describe("Turkish game language with the real item data", () => {
  afterEach(() => {
    setGameLocale("en");
  });

  afterAll(() => {
    setGameLocale("en");
  });

  it("localizes the relic reward pool to Turkish", () => {
    itemDb.buildDatabase();
    setGameLocale("tr");
    const items = relicService.getRelicRewardItems();
    const byName = new Map(items.map((item) => [item.name, item as { displayName?: string }]));
    const display = (name: string) => byName.get(name)?.displayName;

    expect(items.length).toBeGreaterThan(500);
    expect(display("Volt Prime Chassis Blueprint")).toBe("Volt Prime Gövde");
    expect(display("Volt Prime Neuroptics Blueprint")).toBe("Volt Prime Nöroptikleri");
    expect(display("Afentis Prime Blade")).toBe("Afentis Prime Bıçak");
    expect(display("2X Forma Blueprint")).toBe("Forma Kalıp");
    const localized = items.filter(
      (item) => typeof (item as { displayName?: string }).displayName === "string",
    );
    expect(localized.length / items.length).toBeGreaterThan(0.9);
  });
});
