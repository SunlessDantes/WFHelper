import { describe, expect, it } from "vitest";

import { bestJapaneseRead } from "../../ipc/overlay/rivenScanOcrJa";
import { parseRivenCardJa } from "../../ipc/overlay/rivenScanTextJa";

const read = (text: string) => ({ text, ...parseRivenCardJa(text) });

describe("choosing between Japanese OCR scales", () => {
  it("takes the scale that read more values", () => {
    const empty = read("");
    const full = read("+3.1 貫通距離 +54.4% リロード速度");

    expect(bestJapaneseRead([empty, full])).toBe(full);
    expect(bestJapaneseRead([full, empty])).toBe(full);
  });

  it("prefers a value over a stat that only has its name", () => {
    const unread = read("+54.3% ズーム 対コーパスダメージ:x0.");
    const valued = read("+54.3% ズーム 対コーパスダメージ:x1.37");

    expect(bestJapaneseRead([unread, valued])).toBe(valued);
  });

  it("counts the value of a line whose name the reveal flash garbled", () => {
    // Windows OCR on a roll captured mid-reveal: the first line reads "ンノティカル率".
    const flashed = read("+128.6%ンノティカル率ー79.8%リコイル+44.3%リロード速度");

    expect(flashed.stats).toHaveLength(2);
    expect(flashed.unclaimedValues).toBe(1);
    expect(read("+128.6%クリティカル率-79.8%リコイル").unclaimedValues).toBe(0);
  });

  it("gives a multiplier the OCR emitted out of order to its faction stat", () => {
    // Both are Windows OCR output for one card, at 3x and 2x.
    for (const text of [
      "+54.3ズーム+84.9マルチショット:xl.37対コーバスダメージ",
      "+54.3ズーム対コーバスダメージ+84.9マルチショット:xl.37",
    ]) {
      const { stats, unclaimedValues } = read(text);

      expect(unclaimedValues).toBe(0);
      expect(stats.map((stat) => [stat.name, stat.value]).sort()).toEqual([
        ["Damage to Corpus", 1.37],
        ["Multishot", 84.9],
        ["Zoom", 54.3],
      ]);
    }
  });

  it("keeps the first scale on a tie and has nothing to pick from no reads", () => {
    const first = read("+10% ズーム");

    expect(bestJapaneseRead([first, read("+12% ズーム")])).toBe(first);
    expect(bestJapaneseRead([])).toBeNull();
  });
});
