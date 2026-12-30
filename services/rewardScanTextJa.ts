/**
 * Matches a Japanese reward-card title to a relic reward.
 *
 * A card reads "Yareli Prime シャーシの設計図": a Latin head, then a Japanese part.
 * The English ONNX reader gets the head right and the Japanese part wrong; Windows' Japanese
 * OCR gets most of both but garbles Latin glyphs and often loses the second wrapped line.
 * So the head and the tail are scored on their own, each against its best read, and a card
 * only resolves when exactly one reward fits both.
 */

export interface JaRewardEntry<T> {
  item: T;
  /** The reward name as the Japanese game shows it. */
  jaName: string;
  head: string;
  tail: string;
  /** How many the reward drops: "2X Forma Blueprint" is 2, anything else 1. */
  quantity: number;
}

interface JaRewardReads {
  /** Text from the English ONNX reader. */
  onnx: string;
  /** Windows Japanese OCR text, one entry per pass (whole strip, upscale factors, joined bands). */
  reads: readonly string[];
}

export interface JaRewardMatch<T> {
  item: T;
  score: number;
}

const HEAD_MIN = 0.85;
const TAIL_MIN = 0.6;
const TOTAL_MIN = 0.85;
const MARGIN = 0.08;

const JAPANESE_CHAR = /[ぁ-ゖァ-ヺー一-鿿々]/g;

// Glyphs Windows OCR swaps for each other on these cards.
const TAIL_FOLD: Record<string, string> = { 言: "計", 一: "ー" };

const headLetters = (text: string): string =>
  text
    .replace(/^\s*\d+\s*[x×]\s*/i, "")
    .replace(/[^A-Za-z]/g, "")
    .toLowerCase();

// OCR often reads 設 as its two halves (言殳), so put them back before folding single glyphs.
const tailChars = (text: string): string =>
  (text.replace(/言[殳又歹]/g, "設").match(JAPANESE_CHAR) ?? [])
    .map((ch) => TAIL_FOLD[ch] ?? ch)
    .join("");

const QUANTITY = /(?:^|\s)(\d+)\s*[x×]/i;

function observedQuantity(reads: readonly string[]): number {
  for (const text of reads) {
    const found = QUANTITY.exec(text);
    if (found) return Number(found[1]);
  }
  return 1;
}

/** Splits at the first Japanese character: "Daikyu Primeの設計図" is head "daikyuprime". */
export function toJaRewardEntry<T>(item: T, jaName: string, english = ""): JaRewardEntry<T> {
  const firstJapanese = jaName.search(/[^ -~]/);
  const headText = firstJapanese < 0 ? jaName : jaName.slice(0, firstJapanese);
  return {
    item,
    jaName,
    head: headLetters(headText),
    tail: firstJapanese < 0 ? "" : tailChars(jaName.slice(firstJapanese)),
    quantity: Number(/^(\d+)X /i.exec(english)?.[1] ?? 1),
  };
}

function distance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** How well `head` opens `observed`; trailing text (the part name, a stray "Ly") is ignored. */
function headScore(head: string, observed: string): number {
  if (!head) return 1;
  if (observed.length < head.length - 2) return 0;
  let best = head.length;
  for (let len = head.length - 1; len <= head.length + 2; len++) {
    if (len < 1) continue;
    best = Math.min(best, distance(head, observed.slice(0, len)));
  }
  return 1 - best / head.length;
}

/**
 * How well the observed Japanese opens the reward's Japanese part. A clipped read is a prefix
 * of the full part, so it is compared against the same stretch; a short one is worth less.
 */
function tailScore(tail: string, observed: string): number {
  if (!tail) return observed ? 0.5 : 1;
  if (!observed) return 0;
  const len = observed.length;
  let best = Number.POSITIVE_INFINITY;
  for (const take of [len - 1, len, len + 1]) {
    if (take < 1) continue;
    best = Math.min(best, distance(observed, tail.slice(0, take)));
  }
  const fit = Math.max(0, 1 - best / Math.max(len, 2));
  // A read that dropped glyphs ("の図" for "の設計図") still runs in order through the part.
  const dropped = isSubsequence(observed, tail) ? 0.6 + 0.4 * Math.min(1, len / tail.length) : 0;
  return Math.max(fit, dropped) * Math.min(1, (len + 1) / 3);
}

function isSubsequence(needle: string, haystack: string): boolean {
  let at = 0;
  for (const ch of haystack) {
    if (ch === needle[at]) at++;
    if (at === needle.length) return true;
  }
  return false;
}

/** Every reward that fits both halves of the card, best first. */
function scoreRewardJa<T>(
  table: readonly JaRewardEntry<T>[],
  { onnx, reads }: JaRewardReads,
): Array<{ entry: JaRewardEntry<T>; score: number; head: number; tail: number }> {
  const heads = [onnx, ...reads].map(headLetters).filter(Boolean);
  const tails = reads.map(tailChars).filter(Boolean);
  if (heads.length === 0 && tails.length === 0) return [];

  const scored: Array<{ entry: JaRewardEntry<T>; score: number; head: number; tail: number }> = [];
  for (const entry of table) {
    const head = entry.head
      ? Math.max(0, ...heads.map((observed) => headScore(entry.head, observed)))
      : 1;
    const tail = tails.length
      ? Math.max(...tails.map((observed) => tailScore(entry.tail, observed)))
      : tailScore(entry.tail, "");
    scored.push({ entry, score: (head + tail) / 2, head, tail });
  }
  return scored.sort((a, b) => b.score - a.score);
}

export function matchRewardJa<T>(
  table: readonly JaRewardEntry<T>[],
  observed: JaRewardReads,
): JaRewardMatch<T> | null {
  const fitting = scoreRewardJa(table, observed).filter(
    (c) => c.head >= HEAD_MIN && c.tail >= TAIL_MIN,
  );
  const best = fitting[0];
  if (!best || best.score < TOTAL_MIN) return null;
  // Rewards worded the same ("Forma Blueprint" and "2X Forma Blueprint") are one reading, not
  // two rivals; the quantity on the card tells them apart.
  const rival = fitting.find((other) => other.entry.jaName !== best.entry.jaName);
  if (rival && best.score - rival.score < MARGIN) return null;

  const quantity = observedQuantity(observed.reads);
  const sameName = fitting.filter((c) => c.entry.jaName === best.entry.jaName);
  const chosen = sameName.find((c) => c.entry.quantity === quantity) ?? best;
  return { item: chosen.entry.item, score: chosen.score };
}

// How the Japanese client words the parts. A few are worded two ways, so each maps to a list.
const PART_NAMES_JA: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["Upper Limb", ["トップ リム"]],
  ["Lower Limb", ["ボトム リム"]],
  ["Neuroptics", ["ニューロティック", "ニューロテック"]],
  ["Chassis", ["シャーシ"]],
  ["Systems", ["システム"]],
  ["Barrel", ["バレル"]],
  ["Receiver", ["レシーバー"]],
  ["Stock", ["ストック"]],
  ["Blade", ["ブレード"]],
  ["Handle", ["ハンドル", "ヒルト"]],
  ["Grip", ["グリップ"]],
  ["String", ["ストリング"]],
  ["Link", ["リンク"]],
  ["Gauntlet", ["ガントレット"]],
];

// A Warframe's parts drop as blueprints, worded "<Warframe> <part>の設計図"; a weapon's own
// blueprint is "<weapon>の設計図" and its parts drop as the parts themselves.
const BLUEPRINT_PARTS = new Set(["Neuroptics", "Chassis", "Systems"]);

/**
 * Japanese names for a reward the Japanese name table does not carry (a Prime newer than the
 * table), built from its English part word. Empty when the name does not follow the pattern.
 */
export function fallbackJaRewardNames(english: string): string[] {
  if (english === "Forma Blueprint") return ["フォーマの設計図"];
  if (!/ Prime\b/.test(english)) return [];

  const isBlueprint = english.endsWith(" Blueprint");
  const base = isBlueprint ? english.slice(0, -" Blueprint".length) : english;
  for (const [part, variants] of PART_NAMES_JA) {
    if (!base.endsWith(` ${part}`)) continue;
    if (isBlueprint !== BLUEPRINT_PARTS.has(part)) return [];
    const owner = base.slice(0, -(part.length + 1));
    return variants.map((ja) => `${owner} ${ja}${isBlueprint ? "の設計図" : ""}`);
  }
  return isBlueprint ? [`${base}の設計図`] : [];
}
