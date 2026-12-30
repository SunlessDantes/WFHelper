import { beforeEach, describe, expect, it } from "vitest";

import { parseRivenStats } from "../../../ipc/overlay/rivenScanText";
import { setGameLocale } from "../../../services/gameLocale";

// Raw OCR lines copied from the live Turkish client (main.log, 30 Dec 2026).
// Each expectation is the card as printed on screen.
function summary(text: string): string[] {
  return parseRivenStats(text).map(
    (stat) =>
      `${stat.positive ? "+" : "-"}${stat.value} ${stat.name}${stat.multiplier ? " x" : ""}`,
  );
}

describe("Turkish riven OCR misreads from the live test", () => {
  beforeEach(() => {
    setGameLocale("tr");
  });

  it("Gaze Argicron: duplicate faction box does not add a third stat", () => {
    expect(summary("x1,58 Hasar\nGrineer'a x1,58 Hasar\nverir\n%+186,9 Kritik Sans")).toEqual([
      "+1.58 Damage to Grineer x",
      "+186.9 Critical Chance",
    ]);
  });

  it("Nami Skyla Critaus: qualifier lines and Turkish dotless-i slips", () => {
    expect(
      summary(
        "%+99,3 Agir Saldiri\nVerimliligi\n%+244,1 Kritik Sans (Agir\nSaldirilar icin x2)\n%-65,7 Bitirici Vurus\nHasarl",
      ),
    ).toEqual(["+99.3 Heavy Attack Efficiency", "+244.1 Critical Chance", "-65.7 Finisher Damage"]);
  });

  it("Venato Acridra: dotless-i slip on Saldiri Hizi and Kritik Hasar", () => {
    expect(summary("%+75,2 Saldiri Hiz1\n%+138,5 Kritik Hasar\n-5,3sn Kombo Suresi")).toEqual([
      "+75.2 Attack Speed",
      "+138.5 Critical Damage",
      "-5.3 Combo Duration",
    ]);
  });

  it("Venato Insi-cronius: wrapped Agir Saldirl with a lost sign on Delme", () => {
    expect(
      summary("%+45,7 Saldiri Hizi\n%+59,5 Agir Saldirl\nVerimliligi\n%+167,4 Delme1"),
    ).toEqual(["+45.7 Attack Speed", "+59.5 Heavy Attack Efficiency", "+167.4 Puncture"]);
  });

  it("Nami Skyla Visigelides: melee damage, combo count and the wrapped Sansla line", () => {
    expect(
      summary(
        "%+197 Yakin Dovus\nHasar\n%+106 Statu Suresi\n%+104,8 *Buz\n%-101,5 Sansla Kombo\nSayisi Kazanma",
      ),
    ).toEqual([
      "+197 Melee Damage",
      "+106 Status Duration",
      "+104.8 Cold",
      "-101.5 Chance to Gain Combo Count",
    ]);
  });

  it("Sepulcrum Insitin: a value that lost its percent still reads", () => {
    expect(summary("%+288,6 Delme\n75,6 Sarjor Kapasitesi\n%-127,9 Hasar")).toEqual([
      "+288.6 Puncture",
      "+75.6 Magazine Capacity",
      "-127.9 Damage",
    ]);
  });

  it("Nami Skyla Para-critator: qualifier split across lines and the faction value", () => {
    expect(
      summary(
        "+2,3 Menzil\n+219,3 Kritik Sans (Agir\nSaldirilar icin x2)\n+29,8 Birinci Kombo\nGrineer'a x0,58 Hasar\nverir",
      ),
    ).toEqual([
      "+2.3 Range",
      "+219.3 Critical Chance",
      "+29.8 Initial Combo",
      "-0.58 Damage to Grineer x",
    ]);
  });
});

describe("Kesme icon read as a parenthesis", () => {
  beforeEach(() => {
    setGameLocale("tr");
  });

  it("keeps the Slash stat when the icon is read as '('", () => {
    expect(summary("%+197,7 ( Kesme\nInfested'e x1,58 Hasar\nverir\n%-44,6 Doldurma Hızı")).toEqual(
      ["+197.7 Slash", "+1.58 Damage to Infested x", "-44.6 Reload Speed"],
    );
  });
});

describe("second live-test round", () => {
  beforeEach(() => {
    setGameLocale("tr");
  });

  it("Venato: icon read as a digit does not add decimals to an element value", () => {
    expect(summary("%+81,64 Elektrik\n%+112,44Buz")).toEqual(["+81.6 Electricity", "+112.4 Cold"]);
  });

  it("Mewan Scicron: a lost percent sign keeps the decimal before Kesme", () => {
    expect(summary("+283,5 Kesme")).toEqual(["+283.5 Slash"]);
  });

  it("Mewan Scicron: a lost percent sign keeps the decimal when the icon reads as (", () => {
    expect(summary("+283,5 ( Kesme")).toEqual(["+283.5 Slash"]);
    expect(summary("%+283,5 (Kesme")).toEqual(["+283.5 Slash"]);
  });

  it("Quassus: a stray colon before a faction value is not a Damage stat", () => {
    expect(summary("infested'e x1,5 Hasar\n: x1,5 Hasar\nverir")).toEqual([
      "+1.5 Damage to Infested x",
    ]);
  });

  it("Mewan Lacitron: a faction line with a misread Hasar and a trailing dot", () => {
    expect(summary("Corpus'a x1,53 Hasal\nverir.")).toEqual(["+1.53 Damage to Corpus x"]);
  });

  it("Mewan Vexi: stray leading letter and trailing dot do not break a wrapped stat", () => {
    expect(summary("%+63,4 Maksimum\nW Cephane.")).toEqual(["+63.4 Ammo Maximum"]);
  });

  it("Mewan Visidex: a signed Agir Saldirl alone is Heavy Attack Efficiency", () => {
    expect(summary("-44,5 Agir Saldirl")).toEqual(["-44.5 Heavy Attack Efficiency"]);
  });
});

describe("qualifier misread as igin", () => {
  beforeEach(() => {
    setGameLocale("tr");
  });

  it("strips a qualifier whose icin is read as igin", () => {
    expect(summary("%+210,0 Kritik Sans (Agir\nSaldirilar igin x2)\n%+56,2 Kesme")).toEqual([
      "+210 Critical Chance",
      "+56.2 Slash",
    ]);
  });
});

describe("title line that spells a stat", () => {
  beforeEach(() => {
    setGameLocale("tr");
  });

  it("does not add a valueless stat from the weapon name", () => {
    expect(
      summary("Dual Heat Swords\n%+285,6 Kesme\n%+226,1 Yakın Dövüş Hasarı\n-4,4sn Kombo Süresi"),
    ).toEqual(["+285.6 Slash", "+226.1 Melee Damage", "-4.4 Combo Duration"]);
  });
});
