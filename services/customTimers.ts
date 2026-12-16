import fs from "node:fs";
import { withScope } from "./logger";
import { userDataPath } from "./userDataPath";
import { writeFileAtomicSync } from "./atomicFile";
import { normalizeErrorMessage } from "../config/shared/errors";
import {
  combinedTimerNotification,
  customTimerBody,
  dueCustomTimers,
  MAX_CUSTOM_TIMERS,
  normaliseCustomTimers,
  parseTimerDraft,
  type CustomTimer,
  type TestCustomTimerResult,
} from "../config/shared/customTimers";
import type { DispatchReach } from "../config/shared/notifications";

const log = withScope("customTimers");

/** Rings land within this of their time; cheap, since a sweep is pure arithmetic. */
const CHECK_MS = 15_000;
const STORE_SCHEMA_VERSION = 1;

interface CustomTimerDeps {
  notify: (title: string, body: string) => void;
  /** Every window that lists timers gets the saved list after a change. */
  broadcast: (timers: CustomTimer[]) => void;
  /** Whether a notification sent now would reach the player at all. */
  reach: () => DispatchReach;
}

let _timers: CustomTimer[] = [];
let _deps: CustomTimerDeps | null = null;
let _checkTimer: ReturnType<typeof setInterval> | null = null;
/** Rings after this moment are still owed; set to "now" at start so launch never rings. */
let _checkedUpTo = 0;
/** When each timer was last saved or switched on: a ring at or before that
 *  moment is one the player just scheduled over, not one they missed. */
const _armedAt = new Map<string, number>();
/** The latest ring delivered for each timer. A clock stepped backwards makes the
 *  same ring come round again; one at or before this is not rung twice. */
const _lastRung = new Map<string, number>();
/** Set when the store file could not be read and could not be copied aside: the
 *  file is then the only copy of the player's timers, so nothing may replace it. */
let _storeLocked = false;

function _storePath(): string {
  return userDataPath("custom-timers.json");
}

/** An unreadable store is kept, not overwritten: it may be the player's only copy.
 *  If it cannot be copied aside, the store locks for the session instead. */
function _quarantineStore(): void {
  const file = _storePath();
  const backup = `${file}.corrupt-${Date.now()}`;
  try {
    fs.copyFileSync(file, backup);
    log.warn(`unreadable custom timers file copied to ${backup}; starting with no timers`);
  } catch (err) {
    _storeLocked = true;
    log.warn(
      `could not keep the unreadable custom timers file; leaving it untouched: ${normalizeErrorMessage(err)}`,
    );
  }
}

function _load(): void {
  _storeLocked = false;
  let raw: string;
  try {
    raw = fs.readFileSync(_storePath(), "utf8");
  } catch (err) {
    // No file yet is a fresh start; any other failure may hide a real file.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    log.warn("failed to read custom timers:", normalizeErrorMessage(err));
    _quarantineStore();
    return;
  }
  if (!raw.trim()) return;
  try {
    const parsed = JSON.parse(raw) as { timers?: unknown } | null;
    if (!parsed || !Array.isArray(parsed.timers)) throw new Error("no timers list");
    _timers = normaliseCustomTimers(parsed.timers);
    log.info(`loaded ${_timers.length} custom timers`);
  } catch (err) {
    log.warn("failed to load custom timers:", normalizeErrorMessage(err));
    _quarantineStore();
  }
}

/** Writes `next` and, only if that worked, makes it the list, starts counting
 *  `armId` from now, and tells every window. Null leaves everything as it was. */
function _commit(next: CustomTimer[], armId: string | null): CustomTimer[] | null {
  try {
    writeFileAtomicSync(
      _storePath(),
      JSON.stringify({ schemaVersion: STORE_SCHEMA_VERSION, timers: next }, null, 2),
    );
  } catch (err) {
    log.warn("failed to save custom timers:", normalizeErrorMessage(err));
    return null;
  }
  _timers = next;
  if (armId) _armedAt.set(armId, Date.now());
  const copy = getCustomTimers();
  _deps?.broadcast(copy);
  return copy;
}

function _newId(): string {
  let id = "";
  do {
    id = (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 12);
  } while (id.length < 4 || _timers.some((timer) => timer.id === id));
  return id;
}

export function getCustomTimers(): CustomTimer[] {
  return _timers.map((timer) => ({ ...timer, schedule: { ...timer.schedule } }));
}

/** Creates a timer, or replaces the one with the draft's id. Null when the
 *  draft is invalid, names an unknown timer, the list is full, or it could not
 *  be written. A saved timer keeps its on/off state: the editor has no switch
 *  for it, and its copy may be older than a toggle made while it was open. */
export function saveCustomTimer(value: unknown): CustomTimer[] | null {
  if (_storeLocked) return null;
  const draft = parseTimerDraft(value);
  if (!draft) return null;
  if (draft.id) {
    const current = _timers.find((timer) => timer.id === draft.id);
    if (!current) return null;
    const replaced: CustomTimer = { ...draft, id: current.id, enabled: current.enabled };
    // Only a new schedule starts a fresh count; a rename must not drop a ring
    // that fell since the last sweep.
    const rescheduled = JSON.stringify(current.schedule) !== JSON.stringify(replaced.schedule);
    return _commit(
      _timers.map((timer) => (timer.id === current.id ? replaced : timer)),
      rescheduled ? current.id : null,
    );
  }
  if (_timers.length >= MAX_CUSTOM_TIMERS) return null;
  const id = _newId();
  return _commit([..._timers, { ...draft, id }], id);
}

export function setCustomTimerEnabled(id: unknown, enabled: unknown): CustomTimer[] | null {
  if (_storeLocked) return null;
  if (typeof id !== "string" || typeof enabled !== "boolean") return null;
  const current = _timers.find((timer) => timer.id === id);
  if (!current) return null;
  return _commit(
    _timers.map((timer) => (timer.id === id ? { ...timer, enabled } : timer)),
    enabled && !current.enabled ? id : null,
  );
}

export function deleteCustomTimer(id: unknown): CustomTimer[] | null {
  if (_storeLocked) return null;
  if (typeof id !== "string" || !_timers.some((timer) => timer.id === id)) return null;
  const next = _commit(
    _timers.filter((timer) => timer.id !== id),
    null,
  );
  if (next) {
    _armedAt.delete(id);
    _lastRung.delete(id);
  }
  return next;
}

/** Sends a timer's notification now, so the player can see where it lands.
 *  Nothing is sent when the player's routing would drop it. */
export function testCustomTimer(id: unknown): TestCustomTimerResult {
  const timer = _timers.find((entry) => entry.id === id);
  if (!timer || !_deps) return "missing";
  const reach = _deps.reach();
  if (reach !== "delivers") return reach;
  _deps.notify(timer.name, customTimerBody(timer));
  return "sent";
}

function _check(nowMs: number): void {
  if (!_deps) return;
  const since = _checkedUpTo;
  _checkedUpTo = nowMs;
  // A clock set backwards would otherwise re-ring everything since; just move on.
  if (nowMs <= since) return;
  const ringing: Array<{ timer: CustomTimer; firedAtMs: number }> = [];
  for (const entry of dueCustomTimers(_timers, since, nowMs)) {
    const { timer, firedAtMs } = entry;
    if (firedAtMs <= (_armedAt.get(timer.id) ?? Number.NEGATIVE_INFINITY)) continue;
    // Crossing a ring a second time after the clock went back is not a new ring.
    if (firedAtMs <= (_lastRung.get(timer.id) ?? Number.NEGATIVE_INFINITY)) continue;
    ringing.push(entry);
  }
  if (ringing.length === 0) return;
  for (const { timer, firedAtMs } of ringing) _lastRung.set(timer.id, firedAtMs);
  // Logs carry ids only: names and notes are the player's own words.
  log.info(`timers due: ${ringing.map(({ timer }) => timer.id).join(", ")}`);
  // One notification per sweep, so a burst cannot overflow the webhook queue.
  if (ringing.length === 1) {
    const { timer } = ringing[0];
    _deps.notify(timer.name, customTimerBody(timer));
    return;
  }
  const { title, body } = combinedTimerNotification(ringing.map(({ timer }) => timer));
  _deps.notify(title, body);
}

export function initCustomTimers(deps: CustomTimerDeps, nowMs = Date.now()): void {
  _deps = deps;
  _load();
  _checkedUpTo = nowMs;
  _checkTimer = setInterval(() => {
    try {
      _check(Date.now());
    } catch (err) {
      log.warn("timer check failed:", normalizeErrorMessage(err));
    }
  }, CHECK_MS);
  _checkTimer.unref?.();
}

export function shutdownCustomTimers(): void {
  if (_checkTimer) clearInterval(_checkTimer);
  _checkTimer = null;
  _deps = null;
}

/** Test-only: forget every timer and the check cursor. */
export function _resetCustomTimersForTest(): void {
  shutdownCustomTimers();
  _timers = [];
  _checkedUpTo = 0;
  _armedAt.clear();
  _lastRung.clear();
  _storeLocked = false;
}

/** Test-only: run one sweep at a chosen time. */
export function _checkForTest(nowMs: number): void {
  _check(nowMs);
}
