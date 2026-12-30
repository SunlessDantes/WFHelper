import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock("node:child_process", () => ({ spawn: spawnMock }));

async function load() {
  vi.resetModules();
  const ocr = await import("../../../services/ocrServer");
  const locale = await import("../../../services/gameLocale");
  const tags = await import("../../../services/ocrLanguage");
  const ko = await import("../../../services/korean/koOcr");
  const koLocale = await import("../../../services/korean/koLocale");
  return { ocr, locale, tags, ko, koLocale };
}

const realPlatform = process.platform;

afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
  spawnMock.mockReset();
});

describe("ocrLanguageTag", () => {
  it("maps every supported game locale to a Windows OCR tag", async () => {
    const { tags } = await load();
    expect(tags.ocrLanguageTag("en")).toBe("en");
    expect(tags.ocrLanguageTag("es")).toBe("es");
    expect(tags.ocrLanguageTag("de")).toBe("de");
    expect(tags.ocrLanguageTag("zh")).toBe("zh-Hans-CN");
    expect(tags.ocrLanguageTag("tc")).toBe("zh-Hant-TW");
    expect(tags.ocrLanguageTag("pt")).toBe("pt-BR");
    expect(tags.ocrLanguageTag("tr")).toBe("tr");
  });

  it("falls back to English for an unknown locale", async () => {
    const { tags } = await load();
    expect(tags.ocrLanguageTag("xx")).toBe("en");
  });
});

describe("game language reaches the OCR engines", () => {
  it("uses the English default unless the scan language is tuned for its own pack", async () => {
    const { locale, koLocale } = await load();
    expect(koLocale.rewardOcrLanguages()).toBeNull();
    locale.setGameLocale("es");
    expect(koLocale.rewardOcrLanguages()).toBeNull();
    locale.setGameLocale("tr");
    expect(koLocale.rewardOcrLanguages()).toEqual(["tr"]);
    locale.setGameLocale("ko");
    expect(koLocale.rewardOcrLanguages()).toEqual(["ko"]);
  });

  it("passes the Turkish language to the native engine", async () => {
    const { ocr, locale } = await load();
    const seen: Array<string[] | null | undefined> = [];
    ocr.setNativeRecognizeForTest(async (_input, _accuracy, langs) => {
      seen.push(langs);
      return { text: "ok", confidence: 1 };
    });

    await ocr.nativeOcrFile("scan.png", 1000);
    locale.setGameLocale("tr");
    await ocr.nativeOcrFile("scan.png", 1000);

    expect(seen).toEqual([null, ["tr"]]);
  });

  it("reports a missing Turkish OCR pack once", async () => {
    const { ocr, locale, ko } = await load();
    locale.setGameLocale("tr");
    const engine = vi.fn(
      async (_file: string, _accuracy?: number | null, langs?: string[] | null) => {
        if (langs?.[0] === "tr") throw new Error("language not supported");
        return { text: "", confidence: 0 };
      },
    );
    ocr.setNativeRecognizeForTest(engine);
    expect(ko.nativeRewardOcrLanguages(engine)).toEqual(["tr"]);
    await ko.settleKoreanOcrProbeForTest();
    expect(ko.koreanOcrMissingReason()).toMatch(/Turkish OCR language is not installed/);
    expect(ocr.getWindowsOcrHealth().available).toBe(false);

    ko.nativeRewardOcrLanguages(engine);
    await ko.settleKoreanOcrProbeForTest();
    expect(engine).toHaveBeenCalledTimes(2);
  });

  it("sends the configured language with every PowerShell server request", async () => {
    const { ocr, locale } = await load();
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    const writes: string[] = [];
    spawnMock.mockImplementation(() => {
      const proc = new EventEmitter() as EventEmitter & Record<string, unknown>;
      const stdout = new EventEmitter() as EventEmitter & { setEncoding: () => void };
      stdout.setEncoding = () => {};
      proc.stdout = stdout;
      proc.stderr = new EventEmitter();
      proc.killed = false;
      proc.kill = () => {};
      proc.stdin = {
        write: (chunk: string) => {
          writes.push(chunk);
          const req = JSON.parse(chunk) as { id: string };
          queueMicrotask(() =>
            stdout.emit(
              "data",
              `${JSON.stringify({ id: req.id, ok: true, result: { text: "", lines: [] } })}\n`,
            ),
          );
        },
      };
      queueMicrotask(() => stdout.emit("data", "===OCR_SERVER_READY===\n"));
      return proc;
    });
    locale.setGameLocale("tr");

    await ocr.ocrServer.runOCRStructured({ imagePath: "scan.png" }, 1000);

    expect(JSON.parse(writes[0]).lang).toBe("tr");
  });
});
