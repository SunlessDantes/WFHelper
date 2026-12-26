import { describe, expect, it } from "vitest";

import { sharpBlockedHere, sharpConcurrencyTarget } from "../../services/sharpRuntime";

describe("sharp concurrency", () => {
  it("bounds libvips at four threads on a large machine", () => {
    expect(sharpConcurrencyTarget(32)).toBe(4);
    expect(sharpConcurrencyTarget(12)).toBe(4);
  });

  it("halves a small cpu count instead of using the ceiling", () => {
    expect(sharpConcurrencyTarget(6)).toBe(3);
    expect(sharpConcurrencyTarget(4)).toBe(2);
  });

  it("never asks for fewer than one thread", () => {
    expect(sharpConcurrencyTarget(2)).toBe(1);
    expect(sharpConcurrencyTarget(1)).toBe(1);
    expect(sharpConcurrencyTarget(0)).toBe(1);
  });

  it("falls back to one when the cpu count does not read as a number", () => {
    expect(sharpConcurrencyTarget(Number.NaN)).toBe(1);
  });
});

describe("sharp main-process guard", () => {
  it("blocks sharp only in the Linux main process, where its glib clashes with Electron's", () => {
    expect(sharpBlockedHere("linux", "browser")).toBe(true);
    expect(sharpBlockedHere("linux", "utility")).toBe(false);
    expect(sharpBlockedHere("win32", "browser")).toBe(false);
  });

  it("leaves plain node and test runs alone", () => {
    expect(sharpBlockedHere("linux", undefined)).toBe(false);
  });
});
