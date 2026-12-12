import { describe, expect, it } from "vitest";

// @ts-expect-error -- plain build script module, no type declarations
import * as untyped from "../../scripts/e2e-affected.mjs";

interface Plan {
  mode: "none" | "some" | "full";
  specs: string[];
  reasons: string[];
}
const { selectSpecs, specKeywords, pathWords } = untyped as {
  selectSpecs: (
    changed: string[],
    specs: string[],
    read: (file: string) => string | undefined,
  ) => Plan;
  specKeywords: (spec: string) => string[];
  pathWords: (file: string) => Set<string>;
};

const SPECS = [
  "e2e/smoke.spec.ts",
  "e2e/visual-baselines.spec.ts",
  "e2e/lang-check.spec.ts",
  "e2e/market-reprice.spec.ts",
  "e2e/rivens-cards.spec.ts",
  "e2e/overlay-settings.spec.ts",
  "e2e/inventory-list.spec.ts",
];

const FILES: Record<string, string> = {
  "e2e/market-reprice.spec.ts": 'import { stubWfmPublicGet } from "./wfmPublicStub";\n',
  "e2e/wfmPublicStub.ts": 'import { IPC } from "../config/shared/ipcChannels";\n',
  "config/shared/ipcChannels.ts": "export const IPC = {};\n",
  "e2e/overlay-settings.spec.ts":
    'import type { OverlayLayout } from "../config/shared/overlayLayout";\n',
  "config/shared/overlayLayout.ts": "export type OverlayLayout = {};\n",
};
const read = (file: string) =>
  file in FILES ? FILES[file] : SPECS.includes(file) ? "" : undefined;

describe("e2e-affected spec selection", () => {
  it("runs nothing when no app file changed", () => {
    expect(
      selectSpecs(
        ["docs/README.md", "tests/main/foo.test.ts", "backend/worker/src/index.ts"],
        SPECS,
        read,
      ).mode,
    ).toBe("none");
  });

  it("runs the full suite for files every window loads", () => {
    for (const file of ["package.json", "preload.ts", "src/App.svelte", "playwright.config.ts"]) {
      expect(selectSpecs([file], SPECS, read).mode, file).toBe("full");
    }
  });

  it("matches source paths to specs by area name, plus the smoke baseline", () => {
    const plan = selectSpecs(["services/marketAlerts.ts"], SPECS, read);
    expect(plan.mode).toBe("some");
    expect(plan.specs).toEqual(["e2e/smoke.spec.ts", "e2e/market-reprice.spec.ts"]);
  });

  it("treats plural spec names like their singular source folders", () => {
    expect(selectSpecs(["src/components/riven/RivenCard.ts"], SPECS, read).specs).toContain(
      "e2e/rivens-cards.spec.ts",
    );
  });

  it("follows relative imports from specs through e2e helpers", () => {
    const plan = selectSpecs(["config/shared/ipcChannels.ts"], SPECS, read);
    expect(plan.specs).toContain("e2e/market-reprice.spec.ts");
    expect(plan.specs).not.toContain("e2e/overlay-settings.spec.ts");
  });

  it("runs a changed spec and the visual baselines for markup changes", () => {
    const plan = selectSpecs(
      ["e2e/inventory-list.spec.ts", "src/components/Foo.svelte"],
      SPECS,
      read,
    );
    expect(plan.specs).toEqual([
      "e2e/smoke.spec.ts",
      "e2e/visual-baselines.spec.ts",
      "e2e/inventory-list.spec.ts",
    ]);
  });

  it("sends every translation file to the language check", () => {
    const plan = selectSpecs(["src/i18n/en.json", "src/i18n/de.json"], SPECS, read);
    expect(plan.specs).toContain("e2e/lang-check.spec.ts");
    expect(plan.reasons.some((reason) => reason.startsWith("no spec named after"))).toBe(false);
  });

  it("names the changed files no spec covers", () => {
    const plan = selectSpecs(["services/regionNames.ts"], SPECS, read);
    expect(plan.specs).toEqual(["e2e/smoke.spec.ts"]);
    expect(plan.reasons.at(-1)).toContain("services/regionNames.ts");
  });

  it("splits camel case and drops generic spec words", () => {
    expect([...pathWords("src/components/market/OrderEditor.svelte")]).toEqual([
      "src",
      "component",
      "market",
      "order",
      "editor",
    ]);
    expect(specKeywords("e2e/market-alert-editor.spec.ts")).toEqual(["market", "alert"]);
  });
});
