import { afterEach, describe, expect, it } from "vitest";

import { overlayMessages } from "../../ipc/overlayI18n";
import { setGameLocale } from "../../services/gameLocale";

describe("riven stat names sent to the overlays", () => {
  afterEach(() => {
    setGameLocale("en");
  });

  it("sends none while the game runs in English", () => {
    setGameLocale("en");

    expect(overlayMessages().statNames).toEqual({});
  });

  it("sends Japanese names keyed by the English name the overlay holds", () => {
    setGameLocale("ja");
    const { statNames } = overlayMessages();

    expect(statNames["critical damage"]).toBe("クリティカルダメージ");
    expect(statNames["weapon recoil"]).toBe("リコイル");
    expect(statNames.recoil).toBe("リコイル");
    expect(statNames["damage vs corpus"]).toBe("対コーパスダメージ");
  });
});
