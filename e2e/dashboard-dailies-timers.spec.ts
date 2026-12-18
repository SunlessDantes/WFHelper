import { test, expect, type Page } from "@playwright/test";

import { BUILTIN_TASKS } from "../src/lib/world/dailies";
import {
  closeElectronTestHarness,
  launchElectronTestHarness,
  openView,
  setLayoutViewport,
  type ElectronTestHarness,
} from "./electronTestHarness";

const HOUR = 3_600_000;

function intervalTimer(id: string, name: string, enabled: boolean, anchorMs: number) {
  return {
    id,
    name,
    notes: "",
    enabled,
    schedule: { kind: "interval", hours: 24, anchorMs },
  };
}

async function openDashboard(page: Page): Promise<void> {
  await openView(page, "dashboard");
  await expect(page.locator('[data-layout-grid="dashboard"]')).toBeVisible({ timeout: 30_000 });
}

async function shoot(page: Page, name: string): Promise<void> {
  for (const id of ["dailies", "customTimers"]) {
    await page.locator(`[data-widget="widget.${id}"]`).screenshot({
      path: test.info().outputPath(`${name}-${id}.png`),
      animations: "disabled",
    });
  }
}

test("the dashboard dailies and timer cards say when there is nothing to show", async () => {
  test.setTimeout(180_000);
  const harness = await launchElectronTestHarness("wfh-dash-dailies-empty-", {
    storage: {
      "world-dailies": JSON.stringify({
        progress: {},
        hidden: BUILTIN_TASKS.map((task) => task.id),
        periods: {},
        custom: [],
        seq: 0,
      }),
    },
  });
  try {
    const { page } = harness;
    await setLayoutViewport(page, 1440, 1000);
    await openDashboard(page);

    const dailies = page.locator('[data-widget="widget.dailies"]');
    await expect(dailies.locator('[data-dailies-group="daily"]')).toContainText("0/0");
    await expect(dailies.locator('[data-dailies-reset="daily"]')).toContainText("Resets in");
    await expect(dailies.locator('[data-dailies-reset="weekly"]')).toContainText("Resets in");
    await expect(dailies).toContainText("Everything you track is done until the next reset.");
    await expect(dailies.locator("[data-dailies-pending]")).toHaveCount(0);

    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator('[data-widget-empty="widget.customTimers"]')).toContainText(
      "No timers yet",
    );
    await shoot(page, "dashboard-empty");
  } finally {
    await closeElectronTestHarness(harness);
  }
});

test.describe("Dashboard dailies and timer cards", () => {
  test.setTimeout(180_000);

  let harness: ElectronTestHarness;
  let page: Page;
  const now = Date.now();

  test.beforeAll(async () => {
    harness = await launchElectronTestHarness("wfh-dash-dailies-", {
      userDataFiles: {
        "custom-timers.json": {
          schemaVersion: 1,
          timers: [
            intervalTimer("seedlate", "Loid Voca", true, now + 5 * HOUR),
            intervalTimer("seedoff", "Yonta plumes", false, now + HOUR),
            intervalTimer("seedsoon", "Forma", true, now + 2 * HOUR),
          ],
        },
      },
      // MR 15 caps every pool at 23,500.
      inventory: {
        PlayerLevel: 15,
        DailyAffiliation: 20_000,
        DailyAffiliationCetus: 500,
        Affiliations: [
          { Tag: "SteelMeridianSyndicate", Standing: 1000, Title: 1 },
          { Tag: "RedVeilSyndicate", Standing: 1000, Title: 1 },
          { Tag: "CetusSyndicate", Standing: 1000, Title: 1 },
        ],
        Suits: [],
      },
    });
    page = harness.page;
    await setLayoutViewport(page, 1440, 1000);
  });

  test.afterAll(async () => {
    await closeElectronTestHarness(harness);
  });

  test("lists switched-on timers soonest first and what is left to do", async () => {
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    const rows = timers.locator("[data-widget-timer]");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Forma");
    await expect(rows.nth(1)).toContainText("Loid Voca");
    await expect(rows.nth(0).locator("[data-widget-timer-countdown]")).not.toBeEmpty();
    await expect(timers.locator("[data-widget-status]")).toHaveText("1 switched off");

    const dailies = page.locator('[data-widget="widget.dailies"]');
    await expect(dailies.locator('[data-dailies-group="daily"]')).toContainText(/\d+\/\d+/);
    await expect(dailies.locator('[data-dailies-pending="syndicateStanding"]')).toBeVisible();
    await expect(dailies.locator("[data-dailies-pending]")).toHaveCount(5);
    await expect(dailies.locator("[data-widget-more]")).toBeVisible();
    await shoot(page, "dashboard-some");
    await page.screenshot({
      path: test.info().outputPath("dashboard-full.png"),
      animations: "disabled",
    });
  });

  test("opens the Dailies/Weeklies page, which shows today's standing per syndicate", async () => {
    await openDashboard(page);
    await page.locator('[data-widget-open="widget.customTimers"]').click();
    await expect(page.locator("#content")).toHaveAttribute("data-view", "world");
    await expect(page.locator("[data-custom-timers]")).toBeVisible();

    const standing = page.locator("[data-standing-today]");
    await expect(standing.locator('[data-standing-row="aligned"]')).toContainText(
      "3,500 / 23,500 today",
    );
    for (const name of ["Steel Meridian", "Red Veil"]) {
      await expect(standing.locator('[data-standing-row="aligned"]')).toContainText(name);
    }
    await expect(standing.locator('[data-standing-row="CetusSyndicate"]')).toContainText(
      "23,000 / 23,500 today",
    );
    const section = page
      .locator(".dailies-section")
      .filter({ has: page.locator("[data-standing-today]") });
    await section.screenshot({
      path: test.info().outputPath("dailies-standing-today.png"),
      animations: "disabled",
    });
  });

  test("caps a long timer list at the row limit with a footer", async () => {
    await page.evaluate(async (start) => {
      for (let index = 0; index < 9; index += 1) {
        await window.api.saveCustomTimer({
          name: `Extra timer ${index + 1}`,
          notes: "",
          enabled: true,
          schedule: { kind: "interval", hours: 24, anchorMs: start + (index + 3) * 3_600_000 },
        });
      }
    }, now);
    await openDashboard(page);
    const timers = page.locator('[data-widget="widget.customTimers"]');
    await expect(timers.locator("[data-widget-timer]")).toHaveCount(5);
    await expect(timers.locator("[data-widget-more]")).toHaveText("+6 more");
    await shoot(page, "dashboard-many");
  });
});
