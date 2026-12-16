import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tmpDir: string;

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name !== "userData") throw new Error(`unexpected getPath(${name})`);
      return tmpDir;
    },
  },
}));

import {
  customTimerBody,
  dueCustomTimers,
  MAX_CUSTOM_TIMERS,
  nextTimerFireMs,
  normaliseCustomTimers,
  normaliseSchedule,
  parseTimerDraft,
  type CustomTimer,
} from "../../config/shared/customTimers";
import {
  _checkForTest,
  _resetCustomTimersForTest,
  deleteCustomTimer,
  getCustomTimers,
  initCustomTimers,
  saveCustomTimer,
  setCustomTimerEnabled,
  testCustomTimer,
} from "../../services/customTimers";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
// Monday 2026-12-14 10:30 UTC.
const MON_1030_UTC = Date.UTC(2026, 11, 14, 10, 30);

function timer(overrides: Partial<CustomTimer> = {}): CustomTimer {
  return {
    id: "abcd1234",
    name: "Loid Voca",
    notes: "",
    enabled: true,
    schedule: { kind: "interval", hours: 8, anchorMs: Date.UTC(2026, 11, 14, 0, 0) },
    ...overrides,
  };
}

describe("nextTimerFireMs", () => {
  it("steps an interval from its anchor, strictly after the given moment", () => {
    const schedule = { kind: "interval" as const, hours: 8, anchorMs: Date.UTC(2026, 11, 14) };
    expect(nextTimerFireMs(schedule, MON_1030_UTC)).toBe(Date.UTC(2026, 11, 14, 16));
    // Exactly on a ring: the next one, never the same one again.
    expect(nextTimerFireMs(schedule, Date.UTC(2026, 11, 14, 16))).toBe(Date.UTC(2026, 11, 15, 0));
  });

  it("rings a future anchor first", () => {
    const anchorMs = MON_1030_UTC + 3 * DAY;
    expect(nextTimerFireMs({ kind: "interval", hours: 24, anchorMs }, MON_1030_UTC)).toBe(anchorMs);
  });

  it("rings a UTC daily timer later today, or tomorrow once passed", () => {
    expect(nextTimerFireMs({ kind: "daily", minutes: 18 * 60, utc: true }, MON_1030_UTC)).toBe(
      Date.UTC(2026, 11, 14, 18),
    );
    expect(nextTimerFireMs({ kind: "daily", minutes: 0, utc: true }, MON_1030_UTC)).toBe(
      Date.UTC(2026, 11, 15, 0),
    );
  });

  it("rings a local daily timer on the local wall clock", () => {
    const now = new Date(2026, 5, 10, 9, 0).getTime();
    expect(nextTimerFireMs({ kind: "daily", minutes: 8 * 60 + 15, utc: false }, now)).toBe(
      new Date(2026, 5, 11, 8, 15).getTime(),
    );
  });

  it("rings a UTC weekly timer on its weekday", () => {
    // Weekly reset: Monday 00:00 UTC. It is Monday 10:30, so next Monday.
    expect(
      nextTimerFireMs({ kind: "weekly", weekday: 1, minutes: 0, utc: true }, MON_1030_UTC),
    ).toBe(Date.UTC(2026, 11, 21, 0));
    // Later the same Monday still counts as this week.
    expect(
      nextTimerFireMs({ kind: "weekly", weekday: 1, minutes: 11 * 60, utc: true }, MON_1030_UTC),
    ).toBe(Date.UTC(2026, 11, 14, 11));
    // Sunday is six days on.
    expect(
      nextTimerFireMs({ kind: "weekly", weekday: 0, minutes: 60, utc: true }, MON_1030_UTC),
    ).toBe(Date.UTC(2026, 11, 20, 1));
  });
});

describe("schedule and timer parsing", () => {
  it("rejects schedules that cannot be rung", () => {
    expect(normaliseSchedule({ kind: "interval", hours: 0, anchorMs: 1 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 169, anchorMs: 1 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 1.5, anchorMs: 1 })).toBeNull();
    expect(normaliseSchedule({ kind: "interval", hours: 2, anchorMs: Number.NaN })).toBeNull();
    expect(normaliseSchedule({ kind: "daily", minutes: 1440, utc: true })).toBeNull();
    expect(normaliseSchedule({ kind: "daily", minutes: 60 })).toBeNull();
    expect(normaliseSchedule({ kind: "weekly", weekday: 7, minutes: 0, utc: true })).toBeNull();
    expect(normaliseSchedule({ kind: "monthly" })).toBeNull();
    expect(normaliseSchedule(null)).toBeNull();
  });

  it("trims names and notes, and needs a name", () => {
    const draft = parseTimerDraft({
      name: `  ${"x".repeat(80)}  `,
      notes: "  go  ",
      schedule: { kind: "daily", minutes: 0, utc: true },
    });
    expect(draft?.name).toHaveLength(60);
    expect(draft?.notes).toBe("go");
    expect(draft?.enabled).toBe(true);
    expect(draft?.id).toBeNull();
    expect(
      parseTimerDraft({ name: "   ", schedule: { kind: "daily", minutes: 0, utc: true } }),
    ).toBeNull();
  });

  it("keeps well-formed saved timers once each, up to the cap", () => {
    const saved = [
      timer(),
      timer(), // duplicate id
      { ...timer({ id: "efgh5678" }), schedule: { kind: "daily" } }, // broken schedule
      { ...timer({ id: "BAD ID" }) },
      "junk",
      ...Array.from({ length: MAX_CUSTOM_TIMERS + 5 }, (_, i) => timer({ id: `zz${1000 + i}` })),
    ];
    const kept = normaliseCustomTimers(saved);
    expect(kept[0]).toEqual(timer());
    expect(kept).toHaveLength(MAX_CUSTOM_TIMERS);
    expect(kept.some((t) => t.id === "efgh5678" || t.id === "BAD ID")).toBe(false);
    expect(normaliseCustomTimers("nope")).toEqual([]);
  });
});

describe("dueCustomTimers", () => {
  it("lists a ring inside the window and skips disabled timers", () => {
    const ring = Date.UTC(2026, 11, 14, 16);
    const on = timer();
    const off = timer({ id: "off00000", enabled: false });
    expect(dueCustomTimers([on, off], ring - 1000, ring + 1000)).toEqual([
      { timer: on, firedAtMs: ring },
    ]);
    expect(dueCustomTimers([on], ring, ring + 1000)).toEqual([]);
  });

  it("rings once for a sleep that missed several rings, with the latest one", () => {
    const since = Date.UTC(2026, 11, 14, 1);
    const now = Date.UTC(2026, 11, 15, 10);
    // 08:00, 16:00, 00:00 and 08:00 were all missed; one entry, dated the last.
    expect(dueCustomTimers([timer()], since, now)).toEqual([
      { timer: timer(), firedAtMs: Date.UTC(2026, 11, 15, 8) },
    ]);
  });

  it("does nothing when time has not moved forward", () => {
    expect(dueCustomTimers([timer()], MON_1030_UTC, MON_1030_UTC)).toEqual([]);
    expect(dueCustomTimers([timer()], MON_1030_UTC, MON_1030_UTC - 1)).toEqual([]);
  });

  it("uses the notes as the notification body", () => {
    expect(customTimerBody({ notes: "Spend Voca" })).toBe("Spend Voca");
    expect(customTimerBody({ notes: "" })).toBe("Your timer is up.");
  });
});

describe("custom timer service", () => {
  let notify: ReturnType<typeof vi.fn<(title: string, body: string) => void>>;
  let broadcast: ReturnType<typeof vi.fn<(timers: CustomTimer[]) => void>>;
  const storeFile = (): string => path.join(tmpDir, "custom-timers.json");

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-custom-timers-"));
    _resetCustomTimersForTest();
    notify = vi.fn();
    broadcast = vi.fn();
  });

  afterEach(() => {
    _resetCustomTimersForTest();
    vi.useRealTimers();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const daily = (minutes: number) => ({ kind: "daily" as const, minutes, utc: true });

  it("saves, edits, toggles and deletes, persisting and broadcasting each change", () => {
    initCustomTimers({ notify, broadcast }, MON_1030_UTC);
    const created = saveCustomTimer({ name: "Yonta", notes: "", schedule: daily(0) });
    expect(created).toHaveLength(1);
    const id = created![0].id;
    expect(broadcast).toHaveBeenLastCalledWith(created);
    expect(JSON.parse(fs.readFileSync(storeFile(), "utf8")).timers).toEqual(created);

    const edited = saveCustomTimer({ id, name: "Yonta plumes", notes: "", schedule: daily(60) });
    expect(edited).toHaveLength(1);
    expect(edited![0]).toMatchObject({ id, name: "Yonta plumes" });

    expect(setCustomTimerEnabled(id, false)![0].enabled).toBe(false);
    expect(deleteCustomTimer(id)).toEqual([]);
    expect(JSON.parse(fs.readFileSync(storeFile(), "utf8")).timers).toEqual([]);
  });

  it("refuses bad input without touching the list", () => {
    initCustomTimers({ notify, broadcast }, MON_1030_UTC);
    expect(saveCustomTimer({ name: "", schedule: daily(0) })).toBeNull();
    expect(saveCustomTimer({ name: "x", schedule: { kind: "daily" } })).toBeNull();
    expect(saveCustomTimer({ id: "nosuch00", name: "x", schedule: daily(0) })).toBeNull();
    expect(setCustomTimerEnabled("nosuch00", true)).toBeNull();
    expect(setCustomTimerEnabled(42, true)).toBeNull();
    expect(deleteCustomTimer("nosuch00")).toBeNull();
    expect(testCustomTimer("nosuch00")).toBe(false);
    expect(getCustomTimers()).toEqual([]);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("stops at the timer cap", () => {
    initCustomTimers({ notify, broadcast }, MON_1030_UTC);
    for (let i = 0; i < MAX_CUSTOM_TIMERS; i += 1) {
      expect(saveCustomTimer({ name: `t${i}`, schedule: daily(i) })).not.toBeNull();
    }
    expect(saveCustomTimer({ name: "one more", schedule: daily(0) })).toBeNull();
    expect(getCustomTimers()).toHaveLength(MAX_CUSTOM_TIMERS);
  });

  it("loads saved timers and never rings for a ring that passed before launch", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ timers: [timer()] }));
    initCustomTimers({ notify, broadcast }, Date.UTC(2026, 11, 14, 16, 0, 5));
    expect(getCustomTimers()).toEqual([timer()]);
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 20));
    expect(notify).not.toHaveBeenCalled();
  });

  it("rings when a ring comes round, once", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ timers: [timer({ notes: "Spend Voca" })] }));
    initCustomTimers({ notify, broadcast }, Date.UTC(2026, 11, 14, 15, 59, 50));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 5));
    _checkForTest(Date.UTC(2026, 11, 14, 16, 0, 20));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("Loid Voca", "Spend Voca");
  });

  it("does not ring for a ring the player just scheduled over", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 14, 18, 0, 3));
    initCustomTimers({ notify, broadcast }, Date.UTC(2026, 11, 14, 17, 59, 55));
    // Saved three seconds after 18:00 for an 18:00 daily: the next ring is tomorrow.
    saveCustomTimer({ name: "Dinner", schedule: daily(18 * 60) });
    _checkForTest(Date.UTC(2026, 11, 14, 18, 0, 10));
    expect(notify).not.toHaveBeenCalled();
    _checkForTest(Date.UTC(2026, 11, 15, 18, 0, 5));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("ignores a clock set backwards", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ timers: [timer()] }));
    initCustomTimers({ notify, broadcast }, Date.UTC(2026, 11, 14, 17));
    _checkForTest(Date.UTC(2026, 11, 14, 12));
    _checkForTest(Date.UTC(2026, 11, 14, 12, 0, 15));
    expect(notify).not.toHaveBeenCalled();
  });

  it("sends a test notification on request", () => {
    fs.writeFileSync(storeFile(), JSON.stringify({ timers: [timer()] }));
    initCustomTimers({ notify, broadcast }, MON_1030_UTC);
    expect(testCustomTimer("abcd1234")).toBe(true);
    expect(notify).toHaveBeenCalledWith("Loid Voca", "Your timer is up.");
  });

  it("survives a corrupt store file", () => {
    fs.writeFileSync(storeFile(), "{not json");
    initCustomTimers({ notify, broadcast }, MON_1030_UTC);
    expect(getCustomTimers()).toEqual([]);
  });
});
