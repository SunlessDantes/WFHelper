import fs from "node:fs";
import { withScope } from "./logger";
import { userDataPath } from "./userDataPath";
import { writeFileAtomicSync } from "./atomicFile";
import { normalizeErrorMessage } from "../config/shared/errors";
import {
  customTimerBody,
  dueCustomTimers,
  MAX_CUSTOM_TIMERS,
  normaliseCustomTimers,
  parseTimerDraft,
  type CustomTimer,
} from "../config/shared/customTimers";

const log = withScope("customTimers");

/** Rings land within this of their time; cheap, since a sweep is pure arithmetic. */
const CHECK_MS = 15_000;
const STORE_SCHEMA_VERSION = 1;

interface CustomTimerDeps {
  notify: (title: string, body: string) => void;
  /** Every window that lists timers gets the saved list after a change. */
  broadcast: (timers: CustomTimer[]) => void;
}

let _timers: CustomTimer[] = [];
let _deps: CustomTimerDeps | null = null;
let _checkTimer: ReturnType<typeof setInterval> | null = null;
/** Rings after this moment are still owed; set to "now" at start so launch never rings. */
let _checkedUpTo = 0;
/** When each timer was last saved or switched on: a ring at or before that
 *  moment is one the player just scheduled over, not one they missed. */
const _armedAt = new Map<string, number>();

function _storePath(): string {
  return userDataPath("custom-timers.json");
}

function _load(): void {
  try {
    if (!fs.existsSync(_storePath())) return;
    const raw = JSON.parse(fs.readFileSync(_storePath(), "utf8")) as { timers?: unknown };
    _timers = normaliseCustomTimers(raw?.timers);
    log.info(`loaded ${_timers.length} custom timers`);
  } catch (err) {
    log.warn("failed to load custom timers:", normalizeErrorMessage(err));
  }
}

function _save(): void {
  try {
    writeFileAtomicSync(
      _storePath(),
      JSON.stringify({ schemaVersion: STORE_SCHEMA_VERSION, timers: _timers }, null, 2),
    );
  } catch (err) {
    log.warn("failed to save custom timers:", normalizeErrorMessage(err));
  }
}

function _arm(id: string): void {
  _armedAt.set(id, Date.now());
}

function _changed(): CustomTimer[] {
  _save();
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
 *  draft is invalid, names an unknown timer, or the list is full. */
export function saveCustomTimer(value: unknown): CustomTimer[] | null {
  const draft = parseTimerDraft(value);
  if (!draft) return null;
  if (draft.id) {
    const at = _timers.findIndex((timer) => timer.id === draft.id);
    if (at < 0) return null;
    _timers = _timers.map((timer, index) => (index === at ? { ...draft, id: timer.id } : timer));
    _arm(draft.id);
    return _changed();
  }
  if (_timers.length >= MAX_CUSTOM_TIMERS) return null;
  const id = _newId();
  _timers = [..._timers, { ...draft, id }];
  _arm(id);
  return _changed();
}

export function setCustomTimerEnabled(id: unknown, enabled: unknown): CustomTimer[] | null {
  if (typeof id !== "string" || typeof enabled !== "boolean") return null;
  if (!_timers.some((timer) => timer.id === id)) return null;
  _timers = _timers.map((timer) => (timer.id === id ? { ...timer, enabled } : timer));
  if (enabled) _arm(id);
  return _changed();
}

export function deleteCustomTimer(id: unknown): CustomTimer[] | null {
  if (typeof id !== "string" || !_timers.some((timer) => timer.id === id)) return null;
  _timers = _timers.filter((timer) => timer.id !== id);
  _armedAt.delete(id);
  return _changed();
}

/** Sends a timer's notification now, so the player can see where it lands. */
export function testCustomTimer(id: unknown): boolean {
  const timer = _timers.find((entry) => entry.id === id);
  if (!timer || !_deps) return false;
  _deps.notify(timer.name, customTimerBody(timer));
  return true;
}

function _check(nowMs: number): void {
  if (!_deps) return;
  const since = _checkedUpTo;
  _checkedUpTo = nowMs;
  // A clock set backwards would otherwise re-ring everything since; just move on.
  if (nowMs <= since) return;
  for (const { timer, firedAtMs } of dueCustomTimers(_timers, since, nowMs)) {
    if (firedAtMs <= (_armedAt.get(timer.id) ?? Number.NEGATIVE_INFINITY)) continue;
    log.info(`timer due: ${timer.id}`);
    _deps.notify(timer.name, customTimerBody(timer));
  }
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
}

/** Test-only: run one sweep at a chosen time. */
export function _checkForTest(nowMs: number): void {
  _check(nowMs);
}
