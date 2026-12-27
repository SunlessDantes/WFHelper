/**
 * DIM / Destiny Report–style structured search query parser and autocomplete catalog.
 * Pure TypeScript with zero framework dependencies so any view or store can reuse it.
 */

export type SearchQueryScope =
  | "inventory"
  | "mastery"
  | "foundry"
  | "rivens"
  | "market"
  | "relics"
  | "generic";

type NumericOp = "=" | "!=" | ">" | ">=" | "<" | "<=" | "range";

export type NumericComparison =
  | { op: Exclude<NumericOp, "range">; value: number }
  | { op: "range"; min: number; max: number };

type SearchQueryAst =
  | { kind: "and"; nodes: SearchQueryAst[] }
  | { kind: "or"; left: SearchQueryAst; right: SearchQueryAst }
  | { kind: "not"; node: SearchQueryAst }
  | { kind: "text"; value: string; quoted: boolean }
  | { kind: "predicate"; key: string; rawValue: string; numeric: NumericComparison | null };

export interface SearchQueryAdapter<T> {
  /** Recognized predicate keys and aliases; unknown `foo:bar` falls back to literal text. */
  knownKeys: ReadonlySet<string>;
  matchText(item: T, text: string, quoted: boolean): boolean;
  matchPredicate(
    item: T,
    key: string,
    rawValue: string,
    numeric: NumericComparison | null,
  ): boolean;
}

export interface SearchSuggestion {
  insert: string;
  label: string;
  description: string;
  kind: "flag" | "field" | "operator";
}

type Token =
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "and" }
  | { type: "or" }
  | { type: "not" }
  | { type: "minus" }
  | { type: "word"; value: string; quoted: boolean }
  | { type: "predicate"; key: string; value: string; quoted: boolean };

const RELATIONAL_SHORTHAND_RE = /^([a-z][a-z0-9_]*)(>=|<=|!=|>|<|=)(.*)$/i;
const RANGE_RE = /^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/;
const OP_NUMBER_RE = /^(>=|<=|!=|>|<|=)(-?\d+(?:\.\d+)?)$/;
const PLAIN_NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

/** Parses `>=10`, `<5`, `=3`, `!=0`, `2..8`, or plain `10` into a numeric comparison. */
export function parseNumericComparison(rawValue: string): NumericComparison | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const rangeMatch = RANGE_RE.exec(trimmed);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return { op: "range", min: Math.min(a, b), max: Math.max(a, b) };
  }

  const opMatch = OP_NUMBER_RE.exec(trimmed);
  if (opMatch) {
    const value = Number(opMatch[2]);
    if (!Number.isFinite(value)) return null;
    return { op: opMatch[1] as Exclude<NumericOp, "range">, value };
  }

  if (PLAIN_NUMBER_RE.test(trimmed)) {
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return null;
    return { op: "=", value };
  }

  return null;
}

/** Evaluates a numeric comparison; missing or non-finite values always return false. */
export function matchesNumeric(actual: number | null | undefined, cmp: NumericComparison): boolean {
  if (typeof actual !== "number" || !Number.isFinite(actual)) return false;
  switch (cmp.op) {
    case "=":
      return actual === cmp.value;
    case "!=":
      return actual !== cmp.value;
    case ">":
      return actual > cmp.value;
    case ">=":
      return actual >= cmp.value;
    case "<":
      return actual < cmp.value;
    case "<=":
      return actual <= cmp.value;
    case "range":
      return actual >= cmp.min && actual <= cmp.max;
  }
}

function readQuoted(input: string, start: number): { value: string; next: number } {
  const quote = input[start];
  let out = "";
  let i = start + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "\\" && i + 1 < input.length) {
      out += input[i + 1];
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { value: out, next: i + 1 };
    }
    out += ch;
    i += 1;
  }
  // Unclosed quote while typing: keep whatever has been typed so far.
  return { value: out, next: i };
}

function tokenize(input: string, knownKeys?: ReadonlySet<string>): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i += 1;
      continue;
    }
    if (ch === "|") {
      tokens.push({ type: "or" });
      i += 1;
      continue;
    }
    if (ch === "&") {
      if (input[i + 1] === "&") i += 1;
      tokens.push({ type: "and" });
      i += 1;
      continue;
    }
    if (ch === "-") {
      if (i + 1 < len && !/\s/.test(input[i + 1])) {
        tokens.push({ type: "minus" });
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = readQuoted(input, i);
      i = q.next;
      if (q.value.length > 0) {
        tokens.push({ type: "word", value: q.value, quoted: true });
      }
      continue;
    }

    // Read an unquoted run up to whitespace, parens, `|`, or `&`.
    let raw = "";
    let quotedValue = false;
    while (i < len && !/[\s()|&]/.test(input[i])) {
      const cur = input[i];
      if (cur === '"' || cur === "'") {
        // Support key:"quoted value" and key:"quoted value":>=150 directly inside the run.
        const colonIdx = raw.indexOf(":");
        if (colonIdx > 0 && raw.length === colonIdx + 1) {
          const key = raw.slice(0, colonIdx).toLowerCase();
          const q = readQuoted(input, i);
          i = q.next;
          let value = q.value;
          quotedValue = true;
          if (i < len && input[i] === ":") {
            let suffix = "";
            while (i < len && !/[\s()|&]/.test(input[i])) {
              suffix += input[i];
              i += 1;
            }
            value += suffix;
          }
          if (!knownKeys || knownKeys.has(key)) {
            tokens.push({ type: "predicate", key, value, quoted: true });
          } else {
            tokens.push({ type: "word", value: `${key}:${value}`, quoted: true });
          }
          raw = "";
          break;
        }
        const q = readQuoted(input, i);
        raw += q.value;
        i = q.next;
        quotedValue = true;
      } else {
        raw += cur;
        i += 1;
      }
    }

    if (!raw) continue;

    const lower = raw.toLowerCase();
    if (!quotedValue && lower === "or") {
      tokens.push({ type: "or" });
      continue;
    }
    if (!quotedValue && lower === "and") {
      tokens.push({ type: "and" });
      continue;
    }
    if (!quotedValue && lower === "not") {
      tokens.push({ type: "not" });
      continue;
    }

    // key:value predicate
    const colonIdx = raw.indexOf(":");
    if (colonIdx > 0) {
      const key = raw.slice(0, colonIdx).toLowerCase();
      const val = raw.slice(colonIdx + 1);
      if (/^[a-z][a-z0-9_]*$/.test(key) && (!knownKeys || knownKeys.has(key))) {
        tokens.push({ type: "predicate", key, value: val, quoted: quotedValue });
        continue;
      }
    }

    // shorthand key>=10 / key>10 / key<10 / key<=10 / key!=10
    if (!quotedValue) {
      const rel = RELATIONAL_SHORTHAND_RE.exec(raw);
      if (rel) {
        const key = rel[1].toLowerCase();
        const op = rel[2];
        const rest = rel[3];
        if (!knownKeys || knownKeys.has(key)) {
          tokens.push({ type: "predicate", key, value: `${op}${rest}`, quoted: false });
          continue;
        }
      }
    }

    tokens.push({ type: "word", value: raw, quoted: quotedValue });
  }

  return tokens;
}

function isIncompleteValue(val: string): boolean {
  const t = val.trim();
  return t === "" || t === ">=" || t === "<=" || t === "!=" || t === ">" || t === "<" || t === "=";
}

function parseSearchQuery(raw: string, knownKeys?: ReadonlySet<string>): SearchQueryAst | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tokens = tokenize(trimmed, knownKeys);
  if (tokens.length === 0) return null;

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const take = (): Token | undefined => tokens[pos++];

  function parseOr(): SearchQueryAst | null {
    let left = parseAnd();
    while (peek()?.type === "or") {
      take();
      const right = parseAnd();
      if (!left) {
        // Leading `or` without left operand: treat safely as right operand or literal "or".
        left = right ?? { kind: "text", value: "or", quoted: false };
      } else if (right) {
        left = { kind: "or", left, right };
      }
    }
    return left;
  }

  function parseAnd(): SearchQueryAst | null {
    const nodes: SearchQueryAst[] = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (!tok || tok.type === "rparen" || tok.type === "or") break;
      if (tok.type === "and") {
        take();
        continue;
      }
      const node = parseUnary();
      if (node) nodes.push(node);
    }
    if (nodes.length === 0) return null;
    if (nodes.length === 1) return nodes[0];
    return { kind: "and", nodes };
  }

  function parseUnary(): SearchQueryAst | null {
    const tok = peek();
    if (!tok) return null;

    if (tok.type === "minus") {
      take();
      const next = peek();
      if (!next || next.type === "rparen" || next.type === "or" || next.type === "and") return null;
      const inner = parseUnary();
      return inner ? { kind: "not", node: inner } : null;
    }

    if (tok.type === "not") {
      take();
      const next = peek();
      // Bare "not" at end of input stays literal text (e.g. typing "nothing" / "note").
      if (!next || next.type === "rparen" || next.type === "or" || next.type === "and") {
        return { kind: "text", value: "not", quoted: false };
      }
      const inner = parseUnary();
      return inner ? { kind: "not", node: inner } : null;
    }

    return parsePrimary();
  }

  function parsePrimary(): SearchQueryAst | null {
    const tok = take();
    if (!tok) return null;

    if (tok.type === "lparen") {
      const inner = parseOr();
      if (peek()?.type === "rparen") take();
      return inner;
    }
    if (tok.type === "rparen") {
      return null;
    }
    if (tok.type === "or") {
      return { kind: "text", value: "or", quoted: false };
    }
    if (tok.type === "and") {
      return { kind: "text", value: "and", quoted: false };
    }
    if (tok.type === "predicate") {
      if (isIncompleteValue(tok.value)) return null;
      return {
        kind: "predicate",
        key: tok.key,
        rawValue: tok.value,
        numeric: tok.quoted ? null : parseNumericComparison(tok.value),
      };
    }
    if (tok.type === "word") {
      return { kind: "text", value: tok.value, quoted: tok.quoted };
    }
    return null;
  }

  // Special case: user typed literally "or" / "and" alone (e.g. starting "orokin" or "vandal").
  if (tokens.length === 1 && (tokens[0].type === "or" || tokens[0].type === "and")) {
    return { kind: "text", value: tokens[0].type, quoted: false };
  }

  const parts: SearchQueryAst[] = [];
  while (pos < tokens.length) {
    const expr = parseOr();
    if (expr) parts.push(expr);
    if (peek()?.type === "rparen") take();
  }
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  return { kind: "and", nodes: parts };
}

function evalAst<T>(node: SearchQueryAst, item: T, adapter: SearchQueryAdapter<T>): boolean {
  switch (node.kind) {
    case "and":
      return node.nodes.every((child) => evalAst(child, item, adapter));
    case "or":
      return evalAst(node.left, item, adapter) || evalAst(node.right, item, adapter);
    case "not":
      return !evalAst(node.node, item, adapter);
    case "text":
      return adapter.matchText(item, node.value, node.quoted);
    case "predicate":
      return adapter.matchPredicate(item, node.key, node.rawValue, node.numeric);
  }
}

/** True when `raw` uses any recognized predicate, negation, boolean AND/OR, grouping, or quotes. */
export function hasStructuredSearchSyntax(raw: string, knownKeys?: ReadonlySet<string>): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const tokens = tokenize(trimmed, knownKeys);
  if (
    tokens.length === 1 &&
    (tokens[0].type === "or" || tokens[0].type === "and" || tokens[0].type === "not")
  ) {
    return false;
  }
  return tokens.some(
    (tok) =>
      tok.type === "predicate" ||
      tok.type === "minus" ||
      tok.type === "not" ||
      tok.type === "and" ||
      tok.type === "or" ||
      tok.type === "lparen" ||
      tok.type === "rparen" ||
      (tok.type === "word" && tok.quoted),
  );
}

/** Extracts non-negated bare text terms plus `name:` / `reward:` values for plain-text consumers. */
export function extractPlainSearchText(raw: string, knownKeys?: ReadonlySet<string>): string {
  const ast = parseSearchQuery(raw, knownKeys);
  if (!ast) return "";
  const out: string[] = [];
  const visit = (node: SearchQueryAst, negated: boolean): void => {
    if (node.kind === "not") {
      visit(node.node, !negated);
      return;
    }
    if (node.kind === "and") {
      for (const child of node.nodes) visit(child, negated);
      return;
    }
    if (node.kind === "or") {
      visit(node.left, negated);
      visit(node.right, negated);
      return;
    }
    if (negated) return;
    if (node.kind === "text") {
      out.push(node.value);
    } else if (node.kind === "predicate" && (node.key === "name" || node.key === "reward")) {
      out.push(node.rawValue);
    }
  };
  visit(ast, false);
  return out.join(" ").trim();
}

/** Compiles a search query once into a fast per-item predicate function. */
export function compileSearchQuery<T>(
  raw: string,
  adapter: SearchQueryAdapter<T>,
): (item: T) => boolean {
  const ast = parseSearchQuery(raw, adapter.knownKeys);
  if (!ast) return () => true;
  return (item: T) => evalAst(ast, item, adapter);
}

// ---------------------------------------------------------------------------
// Scoped live autocomplete catalog
// ---------------------------------------------------------------------------

interface CatalogEntry {
  insert: string;
  label: string;
  description: string;
  kind: SearchSuggestion["kind"];
  scopes?: readonly SearchQueryScope[];
}

const ALL_SHARED: readonly SearchQueryScope[] = [
  "inventory",
  "mastery",
  "foundry",
  "rivens",
  "market",
];

const IS_FLAGS: readonly CatalogEntry[] = [
  { insert: "is:mod", label: "is:mod", description: "Mods", kind: "flag", scopes: ["inventory"] },
  {
    insert: "is:arcane",
    label: "is:arcane",
    description: "Arcanes",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:relic",
    label: "is:relic",
    description: "Relics",
    kind: "flag",
    scopes: ["inventory", "relics"],
  },
  {
    insert: "is:warframe",
    label: "is:warframe",
    description: "Warframes",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:weapon",
    label: "is:weapon",
    description: "Weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:primary",
    label: "is:primary",
    description: "Primary weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:secondary",
    label: "is:secondary",
    description: "Secondary weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:melee",
    label: "is:melee",
    description: "Melee weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:rifle",
    label: "is:rifle",
    description: "Rifles",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:shotgun",
    label: "is:shotgun",
    description: "Shotguns",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:bow",
    label: "is:bow",
    description: "Bows",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:sniper",
    label: "is:sniper",
    description: "Sniper rifles",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:launcher",
    label: "is:launcher",
    description: "Launchers",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:speargun",
    label: "is:speargun",
    description: "Spearguns",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:beam",
    label: "is:beam",
    description: "Beam / continuous weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:glaive",
    label: "is:glaive",
    description: "Glaives",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:pistol",
    label: "is:pistol",
    description: "Pistols & dual pistols",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:dualpistols",
    label: "is:dualpistols",
    description: "Dual pistols",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:throwing",
    label: "is:throwing",
    description: "Thrown secondaries",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:kitgun",
    label: "is:kitgun",
    description: "Kitguns",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:zaw",
    label: "is:zaw",
    description: "Zaws",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:archwing",
    label: "is:archwing",
    description: "Archwings & Arch-weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:archgun",
    label: "is:archgun",
    description: "Arch-Guns",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:archmelee",
    label: "is:archmelee",
    description: "Arch-Melees",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:necramech",
    label: "is:necramech",
    description: "Necramechs",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:amp",
    label: "is:amp",
    description: "Operator Amps",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:sentinel",
    label: "is:sentinel",
    description: "Sentinels",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:pet",
    label: "is:pet",
    description: "Pets (Kubrows, Kavats, etc.)",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:kdrive",
    label: "is:kdrive",
    description: "K-Drives",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:companionweapon",
    label: "is:companionweapon",
    description: "Sentinel, Moa & Hound weapons",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "is:companion",
    label: "is:companion",
    description: "Companions & sentinels",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:prime",
    label: "is:prime",
    description: "Prime items",
    kind: "flag",
    scopes: ALL_SHARED,
  },
  {
    insert: "is:nonprime",
    label: "is:nonprime",
    description: "Non-Prime items",
    kind: "flag",
    scopes: ALL_SHARED,
  },
  {
    insert: "is:vaulted",
    label: "is:vaulted",
    description: "Vaulted items / relics",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "relics"],
  },
  {
    insert: "is:unvaulted",
    label: "is:unvaulted",
    description: "Not vaulted",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry", "relics"],
  },
  {
    insert: "is:owned",
    label: "is:owned",
    description: "Owned items / relics",
    kind: "flag",
    scopes: ["inventory", "mastery", "relics"],
  },
  {
    insert: "is:unowned",
    label: "is:unowned",
    description: "Missing / unowned",
    kind: "flag",
    scopes: ["inventory", "mastery", "relics"],
  },
  {
    insert: "is:equipped",
    label: "is:equipped",
    description: "Equipped in any build",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:mastered",
    label: "is:mastered",
    description: "Mastered items",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:unmastered",
    label: "is:unmastered",
    description: "Not yet mastered",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:subsumed",
    label: "is:subsumed",
    description: "Helminth subsumed",
    kind: "flag",
    scopes: ["inventory", "mastery", "foundry"],
  },
  {
    insert: "is:maxrank",
    label: "is:maxrank",
    description: "At max rank",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "is:unranked",
    label: "is:unranked",
    description: "Rank 0",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "is:leveled",
    label: "is:leveled",
    description: "Rank above 0",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "is:duplicate",
    label: "is:duplicate",
    description: "More than 1 copy",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:spare",
    label: "is:spare",
    description: "Spare copies",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:safe",
    label: "is:safe",
    description: "Safe copies available to sell",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:reserved",
    label: "is:reserved",
    description: "Reserved by safety rules",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:locked",
    label: "is:locked",
    description: "Locked never-list item",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:listed",
    label: "is:listed",
    description: "Has an active WFM listing",
    kind: "flag",
    scopes: ["inventory", "rivens"],
  },
  {
    insert: "is:tradable",
    label: "is:tradable",
    description: "Tradable items",
    kind: "flag",
    scopes: ["inventory", "market"],
  },
  {
    insert: "is:favorite",
    label: "is:favorite",
    description: "Favorited in game",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:augment",
    label: "is:augment",
    description: "Augment mods",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:incarnon",
    label: "is:incarnon",
    description: "Incarnon / genesis adapter",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "is:gilded",
    label: "is:gilded",
    description: "Gilded modular item",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:ungilded",
    label: "is:ungilded",
    description: "Needs gilding",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "is:sharded",
    label: "is:sharded",
    description: "Has Archon Shards",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:tauforged",
    label: "is:tauforged",
    description: "Has Tauforged shard",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:buildable",
    label: "is:buildable",
    description: "All parts ready to craft",
    kind: "flag",
    scopes: ["foundry"],
  },
  {
    insert: "is:claimable",
    label: "is:claimable",
    description: "Finished crafting",
    kind: "flag",
    scopes: ["foundry"],
  },
  {
    insert: "is:component",
    label: "is:component",
    description: "Loose craftable component",
    kind: "flag",
    scopes: ["foundry"],
  },
  {
    insert: "is:set",
    label: "is:set",
    description: "Complete sets",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "is:sell",
    label: "is:sell",
    description: "Sell orders",
    kind: "flag",
    scopes: ["market"],
  },
  {
    insert: "is:buy",
    label: "is:buy",
    description: "Buy orders",
    kind: "flag",
    scopes: ["market"],
  },
  {
    insert: "is:visible",
    label: "is:visible",
    description: "Visible WFM orders",
    kind: "flag",
    scopes: ["market"],
  },
  {
    insert: "is:hidden",
    label: "is:hidden",
    description: "Hidden WFM orders",
    kind: "flag",
    scopes: ["market"],
  },
  {
    insert: "is:auction",
    label: "is:auction",
    description: "Auction contracts",
    kind: "flag",
    scopes: ["market"],
  },
  {
    insert: "is:direct",
    label: "is:direct",
    description: "Direct-sell contracts",
    kind: "flag",
    scopes: ["market"],
  },
  {
    insert: "is:needed",
    label: "is:needed",
    description: "Contains a needed reward",
    kind: "flag",
    scopes: ["relics"],
  },
  {
    insert: "is:intact",
    label: "is:intact",
    description: "Intact relic",
    kind: "flag",
    scopes: ["relics", "inventory"],
  },
  {
    insert: "is:exceptional",
    label: "is:exceptional",
    description: "Exceptional relic",
    kind: "flag",
    scopes: ["relics", "inventory"],
  },
  {
    insert: "is:flawless",
    label: "is:flawless",
    description: "Flawless relic",
    kind: "flag",
    scopes: ["relics", "inventory"],
  },
  {
    insert: "is:radiant",
    label: "is:radiant",
    description: "Radiant relic",
    kind: "flag",
    scopes: ["relics", "inventory"],
  },
];

const HAS_FLAGS: readonly CatalogEntry[] = [
  {
    insert: "has:forma",
    label: "has:forma",
    description: "Has Forma applied",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "has:shard",
    label: "has:shard",
    description: "Has Archon Shard socketed",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "has:tauforged",
    label: "has:tauforged",
    description: "Has Tauforged shard",
    kind: "flag",
    scopes: ["inventory"],
  },
  {
    insert: "has:incarnon",
    label: "has:incarnon",
    description: "Has Incarnon adapter",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "has:order",
    label: "has:order",
    description: "Has WFM listing",
    kind: "flag",
    scopes: ["inventory", "rivens"],
  },
  {
    insert: "has:drops",
    label: "has:drops",
    description: "Has known drop sources",
    kind: "flag",
    scopes: ["inventory", "mastery"],
  },
  {
    insert: "has:negative",
    label: "has:negative",
    description: "Riven has a curse stat",
    kind: "flag",
    scopes: ["rivens", "market"],
  },
];

const NUMERIC_FIELDS = new Set([
  "rank",
  "r",
  "maxrank",
  "mr",
  "mastery",
  "masteryreq",
  "plat",
  "platinum",
  "p",
  "ducats",
  "ducat",
  "d",
  "ducatonator",
  "dp",
  "amount",
  "qty",
  "count",
  "combined",
  "sets",
  "missing",
  "safe",
  "reserved",
  "equippedcount",
  "forma",
  "shards",
  "rerolls",
  "rolls",
  "dispo",
  "disposition",
  "time",
  "credits",
  "owned",
  "ev",
  "gold",
  "needed",
]);

const COMPARISON_OPS: ReadonlyArray<{ op: string; desc: string }> = [
  { op: ">=", desc: "Greater than or equal" },
  { op: "<=", desc: "Less than or equal" },
  { op: ">", desc: "Greater than" },
  { op: "<", desc: "Less than" },
  { op: "=", desc: "Equal to" },
];

const ENUM_SUGGESTIONS: Readonly<Record<string, readonly CatalogEntry[]>> = {
  rarity: [
    { insert: "rarity:common", label: "common", description: "Common mod", kind: "field" },
    { insert: "rarity:uncommon", label: "uncommon", description: "Uncommon mod", kind: "field" },
    { insert: "rarity:rare", label: "rare", description: "Rare mod", kind: "field" },
    {
      insert: "rarity:legendary",
      label: "legendary",
      description: "Primed / Legendary mod",
      kind: "field",
    },
  ],
  polarity: [
    {
      insert: "polarity:madurai",
      label: "madurai / v",
      description: "Madurai polarity",
      kind: "field",
    },
    {
      insert: "polarity:vazarin",
      label: "vazarin / d",
      description: "Vazarin polarity",
      kind: "field",
    },
    {
      insert: "polarity:naramon",
      label: "naramon / -",
      description: "Naramon polarity",
      kind: "field",
    },
    {
      insert: "polarity:zenurik",
      label: "zenurik / =",
      description: "Zenurik polarity",
      kind: "field",
    },
    {
      insert: "polarity:unairu",
      label: "unairu / r",
      description: "Unairu polarity",
      kind: "field",
    },
  ],
  pol: [
    { insert: "pol:madurai", label: "madurai / v", description: "Madurai polarity", kind: "field" },
    { insert: "pol:vazarin", label: "vazarin / d", description: "Vazarin polarity", kind: "field" },
    { insert: "pol:naramon", label: "naramon / -", description: "Naramon polarity", kind: "field" },
    { insert: "pol:zenurik", label: "zenurik / =", description: "Zenurik polarity", kind: "field" },
    { insert: "pol:unairu", label: "unairu / r", description: "Unairu polarity", kind: "field" },
  ],
  slot: [
    { insert: "slot:warframe", label: "warframe", description: "Warframe mods", kind: "field" },
    { insert: "slot:aura", label: "aura", description: "Aura mods", kind: "field" },
    { insert: "slot:primary", label: "primary", description: "Primary mods", kind: "field" },
    { insert: "slot:shotgun", label: "shotgun", description: "Shotgun mods", kind: "field" },
    { insert: "slot:secondary", label: "secondary", description: "Secondary mods", kind: "field" },
    { insert: "slot:melee", label: "melee", description: "Melee mods", kind: "field" },
    { insert: "slot:stance", label: "stance", description: "Stance / Posture mods", kind: "field" },
    { insert: "slot:companion", label: "companion", description: "Companion mods", kind: "field" },
    { insert: "slot:archwing", label: "archwing", description: "Archwing mods", kind: "field" },
    { insert: "slot:necramech", label: "necramech", description: "Necramech mods", kind: "field" },
    { insert: "slot:parazon", label: "parazon", description: "Parazon mods", kind: "field" },
    { insert: "slot:railjack", label: "railjack", description: "Railjack mods", kind: "field" },
  ],
  source: [
    { insert: "source:enemy", label: "enemy", description: "Enemy drop", kind: "field" },
    { insert: "source:mission", label: "mission", description: "Mission reward", kind: "field" },
    { insert: "source:bounty", label: "bounty", description: "Bounty reward", kind: "field" },
    {
      insert: "source:syndicate",
      label: "syndicate",
      description: "Syndicate offering",
      kind: "field",
    },
    { insert: "source:relic", label: "relic", description: "Relic drop", kind: "field" },
  ],
  shard: [
    {
      insert: "shard:crimson",
      label: "crimson / red",
      description: "Crimson Archon Shard",
      kind: "field",
    },
    {
      insert: "shard:amber",
      label: "amber / yellow",
      description: "Amber Archon Shard",
      kind: "field",
    },
    {
      insert: "shard:azure",
      label: "azure / blue",
      description: "Azure Archon Shard",
      kind: "field",
    },
    {
      insert: "shard:emerald",
      label: "emerald / green",
      description: "Emerald Archon Shard",
      kind: "field",
    },
    {
      insert: "shard:topaz",
      label: "topaz / orange",
      description: "Topaz Archon Shard",
      kind: "field",
    },
    {
      insert: "shard:violet",
      label: "violet / purple",
      description: "Violet Archon Shard",
      kind: "field",
    },
    {
      insert: "shard:tauforged",
      label: "tauforged",
      description: "Any Tauforged shard",
      kind: "field",
    },
  ],
  stat: [
    {
      insert: "stat:toxin",
      label: "toxin",
      description: "Toxin stat, e.g. stat:toxin:>=110",
      kind: "field",
    },
    { insert: "stat:multishot", label: "multishot", description: "Multishot stat", kind: "field" },
    {
      insert: 'stat:"critical chance"',
      label: '"critical chance"',
      description: "Critical Chance stat",
      kind: "field",
    },
    {
      insert: 'stat:"critical damage"',
      label: '"critical damage"',
      description: "Critical Damage stat",
      kind: "field",
    },
    { insert: "stat:damage", label: "damage", description: "Base / Melee Damage", kind: "field" },
    {
      insert: 'stat:"fire rate"',
      label: '"fire rate"',
      description: "Fire Rate stat",
      kind: "field",
    },
    {
      insert: 'stat:"attack speed"',
      label: '"attack speed"',
      description: "Attack Speed stat",
      kind: "field",
    },
    {
      insert: 'stat:"status chance"',
      label: '"status chance"',
      description: "Status Chance stat",
      kind: "field",
    },
    { insert: "stat:heat", label: "heat", description: "Heat stat", kind: "field" },
    { insert: "stat:cold", label: "cold", description: "Cold stat", kind: "field" },
    {
      insert: "stat:electricity",
      label: "electricity",
      description: "Electricity stat",
      kind: "field",
    },
    { insert: "stat:slash", label: "slash", description: "Slash stat", kind: "field" },
    { insert: "stat:range", label: "range", description: "Range stat", kind: "field" },
    { insert: "stat:recoil", label: "recoil", description: "Weapon Recoil stat", kind: "field" },
  ],
  tier: [
    { insert: "tier:lith", label: "lith", description: "Lith relics", kind: "field" },
    { insert: "tier:meso", label: "meso", description: "Meso relics", kind: "field" },
    { insert: "tier:neo", label: "neo", description: "Neo relics", kind: "field" },
    { insert: "tier:axi", label: "axi", description: "Axi relics", kind: "field" },
    { insert: "tier:requiem", label: "requiem", description: "Requiem relics", kind: "field" },
    { insert: "tier:omnia", label: "omnia", description: "Omnia relics", kind: "field" },
  ],
  era: [
    { insert: "era:lith", label: "lith", description: "Lith relics", kind: "field" },
    { insert: "era:meso", label: "meso", description: "Meso relics", kind: "field" },
    { insert: "era:neo", label: "neo", description: "Neo relics", kind: "field" },
    { insert: "era:axi", label: "axi", description: "Axi relics", kind: "field" },
    { insert: "era:requiem", label: "requiem", description: "Requiem relics", kind: "field" },
  ],
  quality: [
    { insert: "quality:intact", label: "intact", description: "Intact quality", kind: "field" },
    {
      insert: "quality:exceptional",
      label: "exceptional",
      description: "Exceptional quality",
      kind: "field",
    },
    {
      insert: "quality:flawless",
      label: "flawless",
      description: "Flawless quality",
      kind: "field",
    },
    { insert: "quality:radiant", label: "radiant", description: "Radiant quality", kind: "field" },
  ],
  grade: [
    { insert: "grade:S", label: "S", description: "S tier", kind: "field" },
    { insert: "grade:>=A", label: ">=A", description: "A- or better", kind: "field" },
    { insert: "grade:>=B", label: ">=B", description: "B- or better", kind: "field" },
    { insert: "grade:C", label: "C", description: "C family", kind: "field" },
  ],
};

const FIELD_SUGGESTIONS: readonly CatalogEntry[] = [
  { insert: "is:", label: "is:", description: "Boolean flag, e.g. is:equipped", kind: "field" },
  {
    insert: "has:",
    label: "has:",
    description: "Presence check, e.g. has:forma",
    kind: "field",
    scopes: ["inventory", "mastery", "rivens", "market"],
  },
  {
    insert: "rank:",
    label: "rank:",
    description: "Rank comparison, e.g. rank:>=8",
    kind: "operator",
    scopes: ["inventory", "mastery", "market"],
  },
  {
    insert: "plat:",
    label: "plat:",
    description: "Platinum value, e.g. plat:<=200",
    kind: "operator",
    scopes: ["inventory", "rivens", "market", "relics"],
  },
  {
    insert: "ducats:",
    label: "ducats:",
    description: "Ducat value, e.g. ducats:>=45",
    kind: "operator",
    scopes: ["inventory", "relics"],
  },
  {
    insert: "amount:",
    label: "amount:",
    description: "Stack count, e.g. amount:>1",
    kind: "operator",
    scopes: ["inventory", "market"],
  },
  {
    insert: "rarity:",
    label: "rarity:",
    description: "Mod rarity",
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "slot:",
    label: "slot:",
    description: "Mod slot, e.g. slot:aura",
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "set:",
    label: "set:",
    description: "Mod set, e.g. set:synth",
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "pol:",
    label: "pol:",
    description: "Polarity, e.g. pol:madurai",
    kind: "field",
    scopes: ["inventory", "rivens", "market"],
  },
  {
    insert: "source:",
    label: "source:",
    description: "Drop source kind",
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "place:",
    label: "place:",
    description: "Drop planet / hub",
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "on:",
    label: "on:",
    description: 'Equipped on gear, e.g. on:"rhino prime"',
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "forma:",
    label: "forma:",
    description: "Forma count, e.g. forma:>=3",
    kind: "operator",
    scopes: ["inventory"],
  },
  {
    insert: "shard:",
    label: "shard:",
    description: "Archon Shard color",
    kind: "field",
    scopes: ["inventory"],
  },
  {
    insert: "safe:",
    label: "safe:",
    description: "Safe copies to sell, e.g. safe:>0",
    kind: "operator",
    scopes: ["inventory"],
  },
  {
    insert: "mr:",
    label: "mr:",
    description: "Mastery Rank req, e.g. mr:<=12",
    kind: "operator",
    scopes: ["inventory", "mastery", "foundry", "rivens"],
  },
  {
    insert: "rerolls:",
    label: "rerolls:",
    description: "Riven reroll count, e.g. rerolls:>=10",
    kind: "operator",
    scopes: ["rivens", "market"],
  },
  {
    insert: "dispo:",
    label: "dispo:",
    description: "Riven disposition, e.g. dispo:>=1.2",
    kind: "operator",
    scopes: ["rivens"],
  },
  {
    insert: "grade:",
    label: "grade:",
    description: "Riven grade, e.g. grade:>=A",
    kind: "operator",
    scopes: ["rivens"],
  },
  {
    insert: "stat:",
    label: "stat:",
    description: "Riven stat, e.g. stat:toxin:>=110",
    kind: "field",
    scopes: ["rivens", "market"],
  },
  {
    insert: "time:",
    label: "time:",
    description: "Build time left, e.g. time:<2h",
    kind: "operator",
    scopes: ["foundry"],
  },
  {
    insert: "credits:",
    label: "credits:",
    description: "Build credit cost, e.g. credits:<=25000",
    kind: "operator",
    scopes: ["foundry"],
  },
  {
    insert: "tier:",
    label: "tier:",
    description: "Relic era, e.g. tier:axi",
    kind: "field",
    scopes: ["relics", "inventory"],
  },
  {
    insert: "owned:",
    label: "owned:",
    description: "Owned relic count, e.g. owned:>=2",
    kind: "operator",
    scopes: ["relics"],
  },
  {
    insert: "ev:",
    label: "ev:",
    description: "Relic average plat, e.g. ev:>=20",
    kind: "operator",
    scopes: ["relics"],
  },
  {
    insert: "gold:",
    label: "gold:",
    description: "Relic best gold plat, e.g. gold:>=40",
    kind: "operator",
    scopes: ["relics"],
  },
];

function matchesScope(entry: CatalogEntry, scope: SearchQueryScope): boolean {
  return !entry.scopes || entry.scopes.includes(scope);
}

function tokenBoundsAtCursor(
  raw: string,
  cursor: number,
): { start: number; end: number; token: string } {
  const safeCursor = Math.max(0, Math.min(cursor, raw.length));
  let start = safeCursor;
  while (start > 0 && !/[\s(|&]/.test(raw[start - 1])) start -= 1;
  let end = safeCursor;
  while (end < raw.length && !/[\s)|&]/.test(raw[end])) end += 1;
  return { start, end, token: raw.slice(start, end) };
}

/** Replaces the single search token around `cursor` with `insert` and returns the new value + cursor. */
export function replaceTokenAtCursor(
  raw: string,
  cursor: number,
  insert: string,
): { value: string; cursor: number } {
  const { start, end, token } = tokenBoundsAtCursor(raw, cursor);
  const keepMinus =
    token.startsWith("-") && (insert.startsWith("is:") || insert.startsWith("has:"));
  const replacement = keepMinus ? `-${insert}` : insert;
  const keepTyping = /(?::|>=|<=|>|<|=)$/.test(replacement);
  const suffix = keepTyping ? "" : " ";
  const before = raw.slice(0, start);
  const after = raw.slice(end).replace(/^\s+/, "");
  const next = `${before}${replacement}${suffix}${after}`;
  const nextCursor = (before + replacement + suffix).length;
  return { value: next, cursor: nextCursor };
}

function comparisonSuggestions(prefix: string): SearchSuggestion[] {
  return COMPARISON_OPS.map(({ op, desc }) => ({
    insert: `${prefix}${op}`,
    label: `${prefix}${op}`,
    description: desc,
    kind: "operator",
  }));
}

/** Returns nearest scoped query suggestions while typing structured tokens or field/flag prefixes. */
export function getSearchQuerySuggestions(
  raw: string,
  cursor: number,
  scope: SearchQueryScope = "generic",
  limit = 10,
): SearchSuggestion[] {
  const { token } = tokenBoundsAtCursor(raw, cursor);
  if (!token) return [];
  const negated = token.startsWith("-");
  const body = (negated ? token.slice(1) : token).toLowerCase();

  const colonIdx = body.indexOf(":");
  if (colonIdx > 0) {
    const key = body.slice(0, colonIdx);
    const partialVal = body.slice(colonIdx + 1);
    const prefix = `${key}:${partialVal}`;

    if (key === "is" || key === "not") {
      return IS_FLAGS.filter(
        (entry) => matchesScope(entry, scope) && entry.insert.startsWith(`is:${partialVal}`),
      )
        .slice(0, limit)
        .map(({ insert, label, description, kind }) => ({
          insert: key === "not" ? insert.replace(/^is:/, "not:") : insert,
          label: key === "not" ? label.replace(/^is:/, "not:") : label,
          description,
          kind,
        }));
    }
    if (key === "has") {
      return HAS_FLAGS.filter(
        (entry) => matchesScope(entry, scope) && entry.insert.startsWith(prefix),
      )
        .slice(0, limit)
        .map(({ insert, label, description, kind }) => ({ insert, label, description, kind }));
    }
    if (key === "stat" && partialVal.endsWith(":")) {
      return comparisonSuggestions(`stat:${partialVal}`);
    }
    if (NUMERIC_FIELDS.has(key) && partialVal === "") {
      return comparisonSuggestions(`${key}:`);
    }
    const enumEntries = ENUM_SUGGESTIONS[key];
    if (enumEntries) {
      return enumEntries
        .filter(
          (entry) =>
            entry.insert.toLowerCase().startsWith(prefix) ||
            entry.label.toLowerCase().startsWith(partialVal),
        )
        .slice(0, limit)
        .map(({ insert, label, description, kind }) => ({ insert, label, description, kind }));
    }
    return [];
  }

  if (negated) {
    return [
      ...FIELD_SUGGESTIONS.filter((entry) => entry.insert === "is:" || entry.insert === "has:"),
      ...IS_FLAGS.filter((entry) => matchesScope(entry, scope)),
    ]
      .filter((entry) => !body || entry.insert.toLowerCase().startsWith(body))
      .slice(0, limit)
      .map(({ insert, label, description, kind }) => ({
        insert,
        label: `-${label}`,
        description,
        kind,
      }));
  }

  // Plain prefix autocomplete for the nearest matching command (returns [] for ordinary item names like "vectis").
  if (body.length < 1) return [];
  const prefixFields = FIELD_SUGGESTIONS.filter(
    (entry) => matchesScope(entry, scope) && entry.insert.toLowerCase().startsWith(body),
  );
  const flagNameMatches =
    body.length >= 2
      ? [...IS_FLAGS, ...HAS_FLAGS].filter((entry) => {
          if (!matchesScope(entry, scope)) return false;
          const flagPart = entry.insert.slice(entry.insert.indexOf(":") + 1).toLowerCase();
          return flagPart.startsWith(body);
        })
      : [];

  return [...prefixFields, ...flagNameMatches]
    .slice(0, limit)
    .map(({ insert, label, description, kind }) => ({ insert, label, description, kind }));
}
