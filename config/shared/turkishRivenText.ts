// Turkish riven cards print the stat names DE's templates carry, with the percent
// sign leading the value ("%+95,4 Kritik Şans") and a seconds unit glued to it
// ("+4,5sn Kombo Süresi"). The riven text parser, grading and warframe.market
// vocabulary all speak the English stat names, so Turkish OCR text is rewritten to
// them before the English-tuned parser runs.

import { foldDiacritics } from "./textNormalize";

// Folded (diacritic-free, lowercase) Turkish stat phrases mapped to the English
// names the parser knows. Longer phrases first, so "Kritik Şans" wins over "Şans".
const TURKISH_RIVEN_PHRASES: ReadonlyArray<readonly [string, string]> = Object.freeze([
  ["zayif nokta kritik sansi", "Weak Point Critical Chance"],
  ["zayif nokta hasari", "Weak Point Damage"],
  ["agir saldiri hazirlik hizi", "Heavy Attack Wind Up Speed"],
  ["yere carpma saldirisi hasari", "Slam Attack Damage"],
  ["fazladan kombo sayim sansi", "Additional Combo Count Chance"],
  ["sansla kombo sayisi kazanma", "Chance to Gain Combo Count"],
  ["agir saldiri verimliligi", "Heavy Attack Efficiency"],
  ["bitirici vurus hasari", "Finisher Damage"],
  ["maksimum cephane", "Ammo Maximum"],
  ["sarjor kapasitesi", "Magazine Capacity"],
  ["cephane verimliligi", "Ammo Efficiency"],
  ["yakin dovus hasari", "Melee Damage"],
  ["doldurma hizi", "Reload Speed"],
  ["statu suresi", "Status Duration"],
  ["statu sansi", "Status Chance"],
  ["statu hasari", "Status Damage"],
  ["delip gecme", "Punch Through"],
  ["geri tepme", "Weapon Recoil"],
  ["mermi hizi", "Projectile Speed"],
  ["kombo suresi", "Combo Duration"],
  ["birinci kombo", "Initial Combo"],
  ["saldiri hizi", "Attack Speed"],
  ["coklu atis", "Multishot"],
  ["atis hizi", "Fire Rate"],
  ["kritik sans", "Critical Chance"],
  ["kritik hasar", "Critical Damage"],
  ["yakinlastirma", "Zoom"],
  ["savusturma acisi", "Parry Angle"],
  ["sarjor doldurma", "magazine Reloaded/s When Holstered"],
  ["elektrik", "Electricity"],
  ["toksin", "Toxin"],
  ["paslanma", "Corrosive"],
  ["radyasyon", "Radiation"],
  ["manyetik", "Magnetic"],
  ["menzil", "Range"],
  ["patlama", "Blast"],
  ["hasar", "Damage"],
  ["zoom", "Zoom"],
  ["darbe", "Impact"],
  ["delme", "Puncture"],
  ["kesme", "Slash"],
  ["virus", "Viral"],
  ["buz", "Cold"],
  ["ates", "Heat"],
  ["gaz", "Gas"],
]);

const SLIDE_ATTACK_LEAD = /\bkayarak\b.*?\bsaldirilar\b/g;
// "Zayıf Nokta Kritik Şansı" is its own stat, not the slide attack one.
const SLIDE_ATTACK_NAME = /(?<!\bzayif\s+nokta\s+)\bkritik\s+sansi(?:\s+birikir)?\b/g;
// OCR drops or swaps letters in "Grineer'a" ("Glneer'a"); the faction word is long
// enough to keep a loose pattern unambiguous.
const FACTION_LEAD =
  /\b(g\w{0,4}neer|corpus|infested|orokin|techrot|scaldra)\s*['\u2019`]?\s*(?:[ae]|ya)\b/g;
const FACTION_TAIL = /\bhasar(?:\s+verir)?\s*$/;
// The card puts the value after the text on faction lines ("Corpus'a x0,72 Hasar");
// the parser splits a value away from the stat name unless the value leads.
const FACTION_VALUE_AFTER =
  /^(.*?)\b(Damage to (?:Grineer|Corpus|Infested|Orokin|Techrot|Scaldra))\b\s+((?:[+-]?\s*[\d.,]+%?)|(?:x\s*[\d.,]+))\s*$/i;

function factionName(raw: string): string {
  return raw.startsWith("g") ? "Grineer" : raw.charAt(0).toUpperCase() + raw.slice(1);
}

// Sentences whose stat name only closes at a later word, so the card line wraps
// inside them. A line that opens one is joined to the next until its closer shows.
const OPEN_SENTENCES: ReadonlyArray<readonly [RegExp, RegExp]> = Object.freeze([
  [/\bkayarak\b/, /\bbirikir\b/],
  [/\bagir\s+saldiri,/, /\bverir\b/],
  [/\bdurumdayken\b/, /\bdoldurma\b/],
]);

// Faction name plus its case suffix, as "corpusa" or "scaldraya" after wordsOf().
const FACTION_SUFFIX_WORD = /(?:corpus|infested|orokin|techrot|scaldra|g[a-z]{0,4}neer)(?:a|e|ya)$/;

interface Token {
  raw: string;
  /** Letters-only lowercase form; empty for values and already-translated tokens. */
  word: string;
}

/** "+%95,4", "%+95,4" and "%95,4" become the English "+95,4%" spelling. */
function normalizeTurkishValues(text: string): string {
  return (
    text
      .replace(/%\s*([+-])\s*(\d+(?:[.,]\d+)?)/g, "$1$2%")
      .replace(/([+-])\s*%\s*(\d+(?:[.,]\d+)?)/g, "$1$2%")
      .replace(/%\s*(\d+(?:[.,]\d+)?)/g, "$1%")
      // The element icon is sometimes read as an extra decimal digit ("81,64 Elektrik").
      .replace(/(\d+,\d)\d(?=%?\s*(?:elektrik|ates|buz|toksin)\b)/gi, "$1")
      // A signed percent whose "%" OCR dropped ("+283,5 Kesme") keeps its decimal.
      .replace(/([+-]\d+,\d+)(?!\d|%)(?=\s+(?:[(（]\s*)?(?:kesme|delme|darbe)\b)/gi, "$1%")
      .replace(/(\d+(?:[.,]\d+)?)\s*sn\b/gi, "$1")
      // A stray capital glyph the card draws before a wrapped stat ("W Cephane.").
      .replace(/^\s*[A-ZÇĞİÖŞÜ]\s+(?=[A-ZÇĞİÖŞÜa-zçğıöşü])/gm, "")
      .replace(/([a-zçğıöşü])\.\s*$/gm, "$1")
  );
}

function tokenize(line: string): Token[] {
  return (
    line
      // OCR glues the card's suffix apostrophe or writes it as a space; unit
      // suffixes like "Doldurma/sn" carry a slash.
      .replace(/['\u2019`]/g, " ")
      .replace(/\//g, " ")
      // A card line can glue the value to the name ("+95,4%Kritik Şans").
      .replace(/([0-9%])([a-z])/g, "$1 $2")
      .split(/\s+/)
      .filter(Boolean)
      .map((raw) => {
        // Trailing digits are lock/icon noise ("Coklu Atis1"); values like
        // "x1,53" and "+95,4%" reduce to empty or one-letter words below.
        const word = raw.replace(/^[^a-z]+/, "").replace(/[^a-z]+$/, "");
        const eligible = word.length >= 2 && !/[0-9%,]/.test(word);
        return { raw, word: eligible ? word : "" };
      })
  );
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur.push(
        Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

function matchesPhraseAt(
  tokens: Token[],
  start: number,
  phraseWords: string[],
  allowSlip: boolean,
): boolean {
  let slips = 0;
  for (let j = 0; j < phraseWords.length; j += 1) {
    const word = tokens[start + j]?.word;
    if (!word) return false;
    const target = phraseWords[j];
    if (word === target) continue;
    if (!allowSlip) return false;
    // OCR commonly reads the dotless ı as l or i ("Statu Sansl", "Mermi Hizl").
    if (editDistance(word, target) === 1 && Math.min(word.length, target.length) >= 4) {
      slips += 1;
      if (slips > 1) return false;
      continue;
    }
    return false;
  }
  return true;
}

function translatePhrases(text: string): string {
  let tokens = tokenize(text);
  // Phrases of several words first, so "Yakın Dövüş Hasarı" wins over the element
  // word "hasar"; within each group an exact pass, then one eased pass for slips.
  const passes: ReadonlyArray<readonly [boolean, boolean]> = [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ];
  for (const [singleWord, allowSlip] of passes) {
    for (const [turkish, english] of TURKISH_RIVEN_PHRASES) {
      const words = turkish.split(" ");
      if ((words.length === 1) !== singleWord) continue;
      let i = 0;
      while (i <= tokens.length - words.length) {
        if (matchesPhraseAt(tokens, i, words, allowSlip)) {
          tokens = [
            ...tokens.slice(0, i),
            { raw: english, word: "" },
            ...tokens.slice(i + words.length),
          ];
          i += 1;
        } else {
          i += 1;
        }
      }
    }
  }
  return tokens.map((token) => token.raw).join(" ");
}

function translateLine(line: string): string {
  let out = foldDiacritics(line)
    .toLowerCase()
    .replace(/[a-z0-9]+/g, repairWord)
    // Qualifiers such as "(Ağır Saldırılar için x2)" belong to the crit stat, not the name.
    .replace(/[(（][^)）]*\bi[cçg]in\b[^)）]*[)）]?/g, " ")
    // The Slash icon is often read as a lone "(", which must not eat the stat after it.
    .replace(/[(（]\s*(?=\S)/g, " ")
    // A signed "Ağır Saldırı" alone on a line is the Heavy Attack Efficiency name cut short.
    .replace(/^([+-][\d.,]+%?\s+)agir\s+saldiri\s*$/, "$1agir saldiri verimliligi");

  let factionSeen = false;
  out = out.replace(FACTION_LEAD, (_match, faction: string) => {
    factionSeen = true;
    return `Damage to ${factionName(faction)}`;
  });
  // "Grineer'a +55,2% Hasar verir" already named the faction; the tail would read as Damage.
  if (factionSeen) {
    out = out.replace(FACTION_TAIL, "").trim();
    // The English parser splits a value away from the stat unless the value leads.
    out = out.replace(FACTION_VALUE_AFTER, (_match, lead: string, stat: string, value: string) =>
      `${lead}${value} ${stat}`.trim(),
    );
  }
  out = out
    .replace(SLIDE_ATTACK_LEAD, " ")
    .replace(SLIDE_ATTACK_NAME, "Critical Chance for Slide Attack");
  // "Ağır Saldırı, %+x Yakın Dövüş Hasarı verir" is a sentence, not the
  // two stats "Heavy Attack" and "Melee Damage". "Ağır Saldırı Verimliliği" has
  // no comma and is its own stat.
  if (/\bagir\s+saldiri,/.test(out)) {
    out = out
      .replace(/\bagir\s+saldiri,?\s*/, " ")
      .replace(/\byakin\s+dovus\s+hasari(?:\s+verir)?\b/g, "Melee Damage on Heavy Attack");
  }
  return translatePhrases(out).replace(/\s+/g, " ").trim();
}

// Every word the riven stat and sentence phrases are built from, plus the sentence
// words the phrase list leaves out.
const RIVEN_VOCABULARY: ReadonlySet<string> = new Set([
  ...TURKISH_RIVEN_PHRASES.flatMap(([turkish]) => turkish.split(" ")),
  "birikir",
  "icin",
  "kayarak",
  "saldirilar",
  "verir",
  "yapilan",
]);

/** The OCR reads the dotless ı as l or 1 ("Saldirl", "Hiz1"); a word outside the
 *  vocabulary whose l/1 read as i is in it is that word. */
function repairWord(word: string): string {
  if (RIVEN_VOCABULARY.has(word)) return word;
  // One misread glyph at a time first: "saldirl" must not also turn its own l into i.
  for (let at = 0; at < word.length; at += 1) {
    if (word[at] !== "l" && word[at] !== "1") continue;
    const single = `${word.slice(0, at)}i${word.slice(at + 1)}`;
    if (RIVEN_VOCABULARY.has(single)) return single;
  }
  const repaired = word.replace(/[l1]/g, "i");
  if (RIVEN_VOCABULARY.has(repaired)) return repaired;
  // "Hasal" for "Hasar": the trailing r reads as l.
  const trailingR = word.replace(/l$/, "r");
  return RIVEN_VOCABULARY.has(trailingR) ? trailingR : word;
}

function wordsOf(line: string): string[] {
  return foldDiacritics(line)
    .toLowerCase()
    .split(/\s+/)
    .map((word) => repairWord(word.replace(/[^a-z0-9]/g, "")).replace(/[^a-z]/g, ""))
    .filter(Boolean);
}

// One dropped or misread letter still names the same word, for words long enough
// that one edit cannot make a different one ("hasar" / "hasari").
function wordsMatch(word: string, target: string): boolean {
  if (word === target) return true;
  return Math.min(word.length, target.length) >= 4 && editDistance(word, target) <= 1;
}

/** True when the phrase breaks between the end of `prev` and the start of `next`. */
function phraseSplitsAt(prevWords: string[], nextWords: string[]): boolean {
  return TURKISH_RIVEN_PHRASES.some(([turkish]) => {
    const words = turkish.split(" ");
    for (let k = 1; k < words.length; k += 1) {
      const need = words.length - k;
      if (prevWords.length < k || nextWords.length < need) continue;
      const tailOk = prevWords.slice(-k).every((word, j) => wordsMatch(word, words[j]));
      const headOk = nextWords.slice(0, need).every((word, j) => wordsMatch(word, words[k + j]));
      if (tailOk && headOk) return true;
    }
    return false;
  });
}

function continuesLine(prev: string, next: string): boolean {
  const prevWords = wordsOf(prev);
  const nextWords = wordsOf(next);
  if (prevWords.length === 0 || nextWords.length === 0) return false;
  if (nextWords[0] === "verir") return true;
  if (/\bx\d+[.,]\d+$/.test(prev.trim()) && nextWords[0] === "hasar") return true;
  if (FACTION_SUFFIX_WORD.test(prevWords[prevWords.length - 1])) return true;
  // "Ağır" / "Saldırı" is the start of a heavy-attack name or sentence in any wrap.
  if (prevWords[prevWords.length - 1] === "agir" && nextWords[0] === "saldiri") return true;
  const folded = foldDiacritics(prev).toLowerCase();
  if (OPEN_SENTENCES.some(([open, close]) => open.test(folded) && !close.test(folded))) {
    return true;
  }
  // "(Ağır Saldırılar için x2)" is wrapped by the card, and the close paren is on the next line.
  // Only a qualifier opening ("(Ağır Saldırılar ..."), not an icon read as "(" ("( Kesme").
  if (/[(（]\s*(?:agir|yaylar|kayarak)\b[^)）]*$/.test(folded)) return true;
  return phraseSplitsAt(prevWords, nextWords);
}

// A card line can wrap inside a stat name or a sentence, and the English parser
// only rejoins English names. Joining before the rewrite keeps each stat on one line.
function joinWrappedLines(lines: string[]): string[] {
  const joined: string[] = [];
  for (const line of lines) {
    const prev = joined[joined.length - 1];
    if (prev !== undefined && continuesLine(prev, line)) {
      joined[joined.length - 1] = `${prev} ${line}`;
    } else {
      joined.push(line);
    }
  }
  return joined;
}

// A bare "x1,58 Hasar" box printed next to its faction line ("Grineer'a x1,58 Hasar")
// is the same stat read twice; the faction line keeps the stat.
// The box can carry the wrapped "verir" that joinWrappedLines already attached to it.
const BARE_FACTION_DAMAGE = /^[^a-z0-9x]*(x\s*\d+[.,]\d+)\s+hasar(?:\s+verir)?\s*$/;
const FACTION_LINE = /\b(g\w{0,4}neer|corpus|infested|orokin|techrot|scaldra)\b/;

function dropDuplicateFactionBoxes(lines: string[]): string[] {
  const factionMultipliers = new Set<string>();
  for (const line of lines) {
    const folded = foldDiacritics(line).toLowerCase();
    if (!FACTION_LINE.test(folded)) continue;
    for (const match of folded.matchAll(/x\s*\d+[.,]\d+/g)) {
      factionMultipliers.add(match[0].replace(/\s/g, ""));
    }
  }
  return lines.filter((line) => {
    const bare = BARE_FACTION_DAMAGE.exec(foldDiacritics(line).toLowerCase());
    return !bare || !factionMultipliers.has(bare[1].replace(/\s/g, ""));
  });
}

// The card's "+" can fall off the OCR line ("75,6 Şarjör Kapasitesi"); a line that
// opens with a bare number is a positive stat.
const UNSIGNED_VALUE_LINE = /^(\s*)(\d+(?:[.,]\d+)?)(\s+[a-zA-Z])/;

/** Rewrites Turkish riven OCR text into the English stat vocabulary. */
export function translateTurkishRivenText(text: string): string {
  const lines = dropDuplicateFactionBoxes(
    joinWrappedLines(normalizeTurkishValues(text).split(/\r?\n/)),
  ).map((line) => line.replace(UNSIGNED_VALUE_LINE, "$1+$2$3"));
  return lines.map(translateLine).join("\n");
}
