import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// @ts-expect-error -- plain build script module, no type declarations
import * as untyped from "../../scripts/e2e-affected.mjs";

interface Plan {
  mode: "none" | "some" | "full";
  specs: string[];
  reasons: string[];
}
type PushBase = { from: string } | { full: string };
const {
  selectSpecs,
  specKeywords,
  pathWords,
  pushDiffBase,
  PATH_SPECS,
  BASELINE_SPECS,
  VISUAL_SPECS,
} = untyped as {
  selectSpecs: (
    changed: string[],
    specs: string[],
    read: (file: string) => string | undefined,
  ) => Plan;
  specKeywords: (spec: string) => string[];
  pathWords: (file: string) => Set<string>;
  pushDiffBase: (push: {
    localSha: string;
    remoteSha: string;
    remoteRef?: string;
    remoteKnown: boolean;
    destinationMergeBase: string | undefined;
  }) => PushBase;
  PATH_SPECS: [RegExp, string[]][];
  BASELINE_SPECS: string[];
  VISUAL_SPECS: string[];
};

const SPECS = [
  "e2e/smoke.spec.ts",
  "e2e/visual-baselines.spec.ts",
  "e2e/lang-check.spec.ts",
  "e2e/market-reprice.spec.ts",
  "e2e/rivens-cards.spec.ts",
  "e2e/overlay-settings.spec.ts",
  "e2e/inventory-list.spec.ts",
  "e2e/startup-fallback.spec.ts",
  "e2e/tracking-performance.spec.ts",
  "e2e/bulk-sell-filters.spec.ts",
  "e2e/profit-taker.spec.ts",
  "e2e/order-variants.spec.ts",
  "e2e/order-edit-details.spec.ts",
  "e2e/overlay-lang.spec.ts",
  "e2e/overlay-lang-windows.spec.ts",
  "e2e/overlay-placement-dialog.spec.ts",
  "e2e/overlay-customization.spec.ts",
  "e2e/docs-links.spec.ts",
];

const FILES: Record<string, string> = {
  "e2e/market-reprice.spec.ts": 'import { stubWfmPublicGet } from "./wfmPublicStub";\n',
  "e2e/wfmPublicStub.ts": 'import { IPC } from "../config/shared/ipcChannels";\n',
  "config/shared/ipcChannels.ts": "export const IPC = {};\n",
  "e2e/overlay-settings.spec.ts":
    'import type { OverlayLayout } from "../config/shared/overlayLayout";\n',
  "config/shared/overlayLayout.ts": "export type OverlayLayout = {};\n",
  "e2e/bulk-sell-filters.spec.ts":
    'entryPoint: path.resolve("e2e/scenarios/bulk-sell-catalog.cjs")',
  "e2e/profit-taker.spec.ts": 'fs.readFileSync("tests/fixtures/pt/host-single-run.log", "utf8")',
  "e2e/overlay-placement-dialog.spec.ts": 'load("./ipc/tradeNotificationIpc.js").show();',
  "e2e/overlay-customization.spec.ts": 'callMain("tradeNotificationIpc", "show");',
  "e2e/overlay-lang-windows.spec.ts": 'callMain("tradeNotificationIpc", "lang");',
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

  it("sends a translation file to the overlay language specs too", () => {
    const plan = selectSpecs(["src/i18n/de.json"], SPECS, read);
    expect(plan.specs).toEqual(
      expect.arrayContaining([
        "e2e/lang-check.spec.ts",
        "e2e/overlay-lang.spec.ts",
        "e2e/overlay-lang-windows.spec.ts",
      ]),
    );
  });

  it("sends the order modal to both order specs", () => {
    const plan = selectSpecs(["src/modals/OrderModal.svelte"], SPECS, read);
    expect(plan.specs).toEqual(
      expect.arrayContaining(["e2e/order-variants.spec.ts", "e2e/order-edit-details.spec.ts"]),
    );
  });

  it("selects specs that mention a changed file by name, not import", () => {
    const plan = selectSpecs(["ipc/tradeNotificationIpc.ts"], SPECS, read);
    expect(plan.specs).toEqual(
      expect.arrayContaining([
        "e2e/overlay-placement-dialog.spec.ts",
        "e2e/overlay-customization.spec.ts",
        "e2e/overlay-lang-windows.spec.ts",
      ]),
    );
    expect(plan.reasons.some((reason) => reason.endsWith("mentions tradeNotificationIpc"))).toBe(
      true,
    );
    expect(plan.reasons.some((reason) => reason.startsWith("no spec named after"))).toBe(false);
  });

  it("does not search spec sources for short file stems", () => {
    const mentionsEverything = (file: string) => (SPECS.includes(file) ? "app main" : undefined);
    const plan = selectSpecs(["services/app.ts", "ipc/main.ts"], SPECS, mentionsEverything);
    expect(plan.specs).toEqual(["e2e/smoke.spec.ts"]);
  });

  it("sends trade notification renderer files to the overlay specs", () => {
    const plan = selectSpecs(["renderer/trade-notification.html"], SPECS, () => undefined);
    expect(plan.specs).toEqual(
      expect.arrayContaining([
        "e2e/overlay-placement-dialog.spec.ts",
        "e2e/overlay-customization.spec.ts",
        "e2e/overlay-lang-windows.spec.ts",
      ]),
    );
  });

  it("sends feature docs, including a rename, to the docs link check", () => {
    const plan = selectSpecs(
      ["docs/features/inventory.md", "docs/features/inventory-list.md"],
      SPECS,
      read,
    );
    expect(plan.mode).toBe("some");
    expect(plan.specs).toEqual(["e2e/smoke.spec.ts", "e2e/docs-links.spec.ts"]);
  });

  it("still ignores other docs", () => {
    expect(selectSpecs(["docs/README.md"], SPECS, read).mode).toBe("none");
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

  it("runs the full suite for script changes even when they are not app paths", () => {
    for (const file of [
      "scripts/bundle-preloads.js",
      "scripts/hidden-desktop.mjs",
      "scripts/e2e-affected.mjs",
    ]) {
      expect(selectSpecs([file], SPECS, read).mode, file).toBe("full");
      expect(selectSpecs([file, "services/regionNames.ts"], SPECS, read).mode, file).toBe("full");
    }
  });

  it("sends main process changes to the startup fallback spec without a full run", () => {
    const plan = selectSpecs(["main.ts"], SPECS, read);
    expect(plan.mode).toBe("some");
    expect(plan.specs).toEqual(["e2e/smoke.spec.ts", "e2e/startup-fallback.spec.ts"]);
    expect(plan.reasons.some((reason) => reason.startsWith("no spec named after"))).toBe(false);
  });

  it("sends stats view changes to the tracking performance spec", () => {
    for (const file of ["src/views/StatsView.svelte", "src/components/stats/Chart.svelte"]) {
      expect(selectSpecs([file], SPECS, read).specs, file).toContain(
        "e2e/tracking-performance.spec.ts",
      );
    }
  });

  it("can select every real spec by keyword, path rule, baseline or visual rule", () => {
    const e2eDir = path.resolve(__dirname, "../../e2e");
    const targets = new Set([
      ...PATH_SPECS.flatMap(([, targets]) => targets),
      ...BASELINE_SPECS,
      ...VISUAL_SPECS,
    ]);
    const unreachable = fs
      .readdirSync(e2eDir)
      .filter((name) => name.endsWith(".spec.ts"))
      .map((name) => `e2e/${name}`)
      .filter((spec) => specKeywords(spec).length === 0 && !targets.has(spec));
    expect(unreachable).toEqual([]);
  });

  it("selects the spec that loads a changed scenario file by path", () => {
    const plan = selectSpecs(["e2e/scenarios/bulk-sell-catalog.cjs"], SPECS, read);
    expect(plan.mode).toBe("some");
    expect(plan.specs).toContain("e2e/bulk-sell-filters.spec.ts");
    expect(plan.specs).not.toContain("e2e/profit-taker.spec.ts");
  });

  it("selects the spec that owns a changed screenshot baseline", () => {
    const plan = selectSpecs(
      ["e2e/visual-baselines.spec.ts-snapshots/feedback-win32.png"],
      SPECS,
      read,
    );
    expect(plan.mode).toBe("some");
    expect(plan.specs).toContain("e2e/visual-baselines.spec.ts");
  });

  it("selects the spec that reads a changed fixture outside e2e", () => {
    const plan = selectSpecs(["tests/fixtures/pt/host-single-run.log"], SPECS, read);
    expect(plan.mode).toBe("some");
    expect(plan.specs).toContain("e2e/profit-taker.spec.ts");
    expect(plan.specs).not.toContain("e2e/bulk-sell-filters.spec.ts");
  });

  it("ignores a fixture no spec references", () => {
    const plan = selectSpecs(["tests/fixtures/unit/only-for-vitest.json"], SPECS, read);
    expect(plan.mode).toBe("none");
  });

  it("runs everything for an e2e file no spec is known to use", () => {
    const plan = selectSpecs(["e2e/orphanHelper.ts"], SPECS, read);
    expect(plan.mode).toBe("full");
    expect(plan.reasons[0]).toContain("e2e/orphanHelper.ts");
  });

  it("does not run everything for an e2e note or a removed spec", () => {
    expect(selectSpecs(["e2e/scenarios/README.md"], SPECS, read).mode).toBe("some");
    expect(selectSpecs(["e2e/deleted-thing.spec.ts"], SPECS, read).mode).toBe("some");
  });

  it("lets a read error propagate instead of dropping the import edge", () => {
    const failing = (file: string) => {
      if (file === "e2e/wfmPublicStub.ts") throw new Error("EACCES: e2e/wfmPublicStub.ts");
      return read(file);
    };
    expect(() => selectSpecs(["config/shared/ipcChannels.ts"], SPECS, failing)).toThrow(/EACCES/);
  });
});

describe("e2e-affected push diff base", () => {
  const localSha = "a".repeat(40);
  const remoteSha = "b".repeat(40);
  const destinationMergeBase = "c".repeat(40);
  const zeroSha = "0".repeat(40);

  it("diffs an existing remote ref from its tip, whatever the history shape", () => {
    // Fast-forward, rollback and divergent pushes all use the remote tip.
    expect(pushDiffBase({ localSha, remoteSha, remoteKnown: true, destinationMergeBase })).toEqual({
      from: remoteSha,
    });
    expect(
      pushDiffBase({ localSha, remoteSha, remoteKnown: true, destinationMergeBase: undefined }),
    ).toEqual({ from: remoteSha });
  });

  it("runs everything when the remote tip is not in this clone", () => {
    const base = pushDiffBase({ localSha, remoteSha, remoteKnown: false, destinationMergeBase });
    expect(base).toHaveProperty("full");
  });

  it("diffs a new branch from the destination's merge base", () => {
    const base = pushDiffBase({
      localSha,
      remoteSha: zeroSha,
      remoteRef: "refs/heads/feature",
      remoteKnown: false,
      destinationMergeBase,
    });
    expect(base).toEqual({ from: destinationMergeBase });
  });

  it("runs everything for a new branch with no destination main to compare to", () => {
    const base = pushDiffBase({
      localSha,
      remoteSha: zeroSha,
      remoteRef: "refs/heads/feature",
      remoteKnown: false,
      destinationMergeBase: undefined,
    });
    expect(base).toHaveProperty("full");
  });

  it("runs everything for tag pushes, new or moved", () => {
    for (const sha of [zeroSha, remoteSha]) {
      expect(
        pushDiffBase({
          localSha,
          remoteSha: sha,
          remoteRef: "refs/tags/v1.2.3",
          remoteKnown: true,
          destinationMergeBase,
        }),
      ).toEqual({ full: "tag push" });
    }
  });
});
