import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  logPath: "",
  show: vi.fn(),
  orders: [] as unknown[],
  dbwin: null as ((line: string) => void) | null,
  dbwinActive: false,
}));

vi.mock("chokidar", () => ({
  default: { watch: () => ({ on: () => undefined, close: () => undefined }) },
}));
vi.mock("../../services/eeLogPath", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/eeLogPath")>()),
  resolveEeLogPath: () => hoisted.logPath,
}));
vi.mock("../../services/dbwinMonitor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/dbwinMonitor")>()),
  isDbwinActive: () => hoisted.dbwinActive,
  startDbwinWorker: (onLine: (line: string) => void) => {
    hoisted.dbwin = onLine;
  },
  stopDbwinWorker: () => undefined,
}));
vi.mock("../../ipc/tradeNotificationIpc", () => ({ showTradeNotification: hoisted.show }));
vi.mock("../../ipc/worldStateIpc", () => ({ sendDesktopNotificationRaw: vi.fn() }));
vi.mock("../../services/wfmSession", () => ({ getToken: () => "token" }));
vi.mock("../../services/wfmOrders", () => ({
  getMyOrders: async () => ({ sell: hoisted.orders, buy: [] }),
}));
vi.mock("../../services/wfmContracts", () => ({ getMyContracts: async () => ({ contracts: [] }) }));
vi.mock("../../services/wfmCatalog", () => ({
  lookupByName: () => null,
  lookupItemDetails: async () => null,
  resolveSetMembership: async () => null,
}));

import ctx from "../../ipc/context";
import { forceEeLogPoll, startWatching, stopWatching } from "../../services/eeLogMonitor";
import { onTradeDialogOpen } from "../../services/tradeDialogWatch";
import { registerTradePriceCheck } from "../../services/tradePriceCheck";

const TAIL = ", title= leftItem=/Menu/Confirm_Item_Ok, rightItem=/Menu/Confirm_Item_Cancel)";

function saleDialog(stamp: string, item: string, partner: string, platinum: number): string[] {
  return [
    `${stamp} Script [Info]: Dialog.lua: Dialog::CreateOkCancel(description=` +
      "Are you sure you want to accept this trade? You are offering:",
    `\r${item}`,
    "",
    `and will receive from ${partner} the following:`,
    `\rPlatinum x ${platinum}${TAIL}`,
  ];
}

function order(itemName: string, itemUrlName: string, modRank: number | null) {
  return {
    id: `o-${itemUrlName}`,
    itemId: `id-${itemUrlName}`,
    itemName,
    itemUrlName,
    itemThumb: null,
    platinum: 150,
    quantity: 1,
    perTrade: 1,
    modRank,
    type: "sell",
    visible: true,
  };
}

describe("price warning from the log", () => {
  let tmpDir = "";
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wfhelper-price-"));
    hoisted.logPath = path.join(tmpDir, "EE.log");
    fs.writeFileSync(hoisted.logPath, "");
    hoisted.show.mockReset();
    ctx.overlaySettings = { ...ctx.overlaySettings, tradeNotificationOverlayEnabled: true };
    registerTradePriceCheck();
    startWatching({});
  });
  afterEach(() => {
    onTradeDialogOpen(null);
    stopWatching();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const append = (lines: string[]) => {
    fs.appendFileSync(hoisted.logPath, lines.join("\n") + "\n");
    forceEeLogPoll();
  };

  it("warns for a ranked mod sold far below its listing", async () => {
    hoisted.orders = [order("Ammo Drum", "ammo_drum", 0)];
    append(saleDialog("785.651", "Ammo Drum (UNCOMMON RANK 0)", "Buyer", 1));
    await vi.waitFor(() => expect(hoisted.show).toHaveBeenCalled(), { timeout: 2000 });
  });

  it("warns for a veiled riven sold far below its listing", async () => {
    hoisted.orders = [order("Rifle Riven Mod (Veiled)", "rifle_riven_mod_(veiled)", null)];
    append(saleDialog("885.651", "Rifle Riven Mod (RIVEN RANK 0)", "Buyer", 1));
    await vi.waitFor(() => expect(hoisted.show).toHaveBeenCalled(), { timeout: 2000 });
  });

  // DBWIN hands over the whole dialog entry as one message, line breaks inside.
  it("warns from the live dialog message", async () => {
    hoisted.dbwinActive = true;
    try {
      hoisted.orders = [order("Ammo Drum", "ammo_drum", 0)];
      hoisted.dbwin?.(saleDialog("985.651", "Ammo Drum (UNCOMMON RANK 0)", "Buyer", 1).join("\n"));
      await vi.waitFor(() => expect(hoisted.show).toHaveBeenCalled(), { timeout: 2000 });
    } finally {
      hoisted.dbwinActive = false;
    }
  });
});
