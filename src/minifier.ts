// CSS minifier built on the tokenizer in tokenizer.ts.
//
// Design decisions (the interesting part of this project):
//
// 1. Whitespace is collapsed by asking, for every pair of adjacent tokens,
//    whether a space is *semantically* required — `div span` needs one,
//    `color: red` does not, and `a :hover` must keep one while `a:hover`
//    must not. That question is answered from token types plus a small
//    amount of context (selector vs declaration, inside calc() or not),
//    never from regexes over raw text.
//
// 2. Optimisations are applied only where they are provably safe:
//    hex shortening and zero-unit stripping run inside declaration values
//    only (never in selectors, where `#aabbcc` is an id, and never in
//    custom-property values, which are substituted verbatim elsewhere).
//    Zero-unit stripping is limited to *length* units: unitless zero is
//    invalid for <time> and <angle> in older parsers, so `0s` and `0deg`
//    are left alone, as are `0%` and `0fr`, whose meaning changes.
//
// 3. Empty rules are pruned: a ruleset whose declaration block ends up
//    empty is dropped, and the drop propagates outward, so an @media block
//    left with no rules disappears too.

import { tokenize, isWordLike, type Token } from "./tokenizer";

export interface MinifyOptions {
  /** Keep /*! ... *\/ comments (typically licence banners). Default false. */
  keepImportantComments?: boolean;
}

export interface MinifyStats {
  inputBytes: number;
  outputBytes: number;
  savedBytes: number;
  savedPercent: number;
}

/** Units whose zero value may safely drop the unit (lengths only). */
const ZERO_STRIPPABLE_UNITS = new Set([
  "px", "em", "rem", "vh", "vw", "vmin", "vmax", "vb", "vi",
  "cqw", "cqh", "cqi", "cqb", "cqmin", "cqmax",
  "ch", "ex", "cap", "ic", "lh", "rlh",
  "cm", "mm", "q", "in", "pt", "pc",
]);

/** At-rules whose blocks contain rulesets (as opposed to declarations). */
const RULES_BLOCK_AT_RULES = new Set([
  "@media", "@supports", "@layer", "@container", "@scope", "@keyframes",
  "@font-feature-values",
]);

/** Properties whose 1-4 space-separated values follow the box shorthand rules. */
const SHORTHAND_PROPERTIES = new Set([
  "margin", "padding", "inset",
  "border-width", "border-color", "border-style", "gap",
]);

type BlockKind = "declarations" | "rules";

interface BlockFrame {
  kind: BlockKind;
  /** Output length just after the `{` was emitted. */
  outLenAfterBrace: number;
  /** Output length where this block's prelude started (for empty-rule pruning). */
  preludeStart: number;
}

function isCalcLike(name: string): boolean {
  const lower = name.toLowerCase().replace(/\($/, "");
  return (
    lower === "calc" || lower === "min" || lower === "max" || lower === "clamp" ||
    lower.endsWith("-calc") || lower.endsWith("-min") ||
    lower.endsWith("-max") || lower.endsWith("-clamp")
  );
}

/** 0.50 -> .5, 1.50 -> 1.5, 10.0 -> 10. Exponents are left alone. */
function normalizeNumber(raw: string): string {
  const m = /^([+-]?)(?:(\d*)\.(\d+)|(\d+))$/.exec(raw);
  if (!m || m[4] !== undefined) return raw;
  const sign = m[1];
  const frac = m[3].replace(/0+$/, "");
  if (frac === "") {
    const intPart = m[2] === "" ? "0" : String(Number(m[2]));
    return sign + intPart;
  }
  const intPart = m[2] === "" || Number(m[2]) === 0 ? "" : m[2];
  return sign + intPart + "." + frac;
}
function shortenHex(raw: string): string {
  const m = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(raw);
  if (!m) return raw;
  const hex = m[1];
  for (let k = 0; k < hex.length; k += 2) {
    if (hex[k].toLowerCase() !== hex[k + 1].toLowerCase()) return raw;
  }
  let out = "#";
  for (let k = 0; k < hex.length; k += 2) out += hex[k].toLowerCase();
  return out;
}

/** 0px -> 0, -0.0em -> 0. Returns null when the token is not a zero length. */
function stripZeroUnit(t: Token): string | null {
  if (t.type === "dimension") {
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([A-Za-z%]+)$/.exec(t.value);
    if (!m) return null;
    if (Number(m[1]) !== 0) return null;
    if (!ZERO_STRIPPABLE_UNITS.has(m[2].toLowerCase())) return null;
    return "0";
  }
  if (t.type === "number") {
    const num = Number(t.value);
    if (num === 0 && (t.value.includes(".") || t.value.startsWith("-") || t.value.startsWith("+"))) {
      return "0";
    }
  }
  return null;
}

/**
 * Apply declaration-value optimisations to a buffered declaration value.
 * `tokens` are the raw value tokens (whitespace flags intact); the returned
 * tokens are ready to emit. `property` is the lowercased property name.
 */
function optimiseValue(tokens: Token[], property: string): Token[] {
  const isCustomProperty = property.startsWith("--");

  // Split off a trailing `!important` so it never interferes with the
  // shorthand comparison, then re-attach it at the end.
  let important = false;
  let body = tokens;
  if (tokens.length >= 2) {
    const last = tokens[tokens.length - 1];
    const prev = tokens[tokens.length - 2];
    if (last.type === "ident" && last.value.toLowerCase() === "important" &&
        prev.type === "punct" && prev.value === "!") {
      important = true;
      body = tokens.slice(0, -2);
    }
  }

  // Hex shortening, zero-unit stripping and number normalisation, token by token.
  const mapped: Token[] = body.map((t) => {
    if (t.type === "hash") {
      const short = shortenHex(t.value);
      return short === t.value ? t : { ...t, value: short };
    }
    if (!isCustomProperty) {
      if (t.type === "dimension") {
        const zero = stripZeroUnit(t);
        if (zero !== null) return { ...t, value: zero, type: "number" as const };
        const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([A-Za-z%]+)$/.exec(t.value);
        if (m) {
          const norm = normalizeNumber(m[1]);
          if (norm !== m[1]) return { ...t, value: norm + m[2] };
        }
        return t;
      }
      if (t.type === "number") {
        const zero = stripZeroUnit(t);
        if (zero !== null) return { ...t, value: zero };
        const norm = normalizeNumber(t.value);
        return norm === t.value ? t : { ...t, value: norm };
      }
      if (t.type === "percentage") {
        const num = t.value.slice(0, -1);
        const norm = normalizeNumber(num);
        return norm === num ? t : { ...t, value: norm + "%" };
      }
    }
    return t;
  });

  // font-weight: bold -> 700, normal -> 400.
  let result = mapped;
  if (property === "font-weight" && mapped.length === 1 && mapped[0].type === "ident") {
    const v = mapped[0].value.toLowerCase();
    if (v === "bold") result = [{ ...mapped[0], value: "700" }];
    else if (v === "normal") result = [{ ...mapped[0], value: "400" }];
  }

  // Box-shorthand collapsing: split the value into space-separated
  // components, compare their serialised text, apply the 4/3/2/1 rules.
  if (SHORTHAND_PROPERTIES.has(property) && !isCustomProperty) {
    const components: Token[][] = [];
    for (const t of result) {
      if (t.precededBySpace && components.length > 0) components.push([]);
      if (components.length === 0) components.push([]);
      components[components.length - 1].push(t);
    }
    // A component containing `/` (border-radius style) or a bare `!` is
    // not a plain box value; leave it alone.
    const plain = components.every(
      (c) => c.length > 0 && c.every((t) => !(t.type === "punct" && (t.value === "/" || t.value === "!"))),
    );
    if (plain && components.length >= 2 && components.length <= 4) {
      const text = components.map((c) => c.map((t) => t.value).join(""));
      let keep: number[] | null = null;
      if (components.length === 4) {
        if (text[0] === text[1] && text[1] === text[2] && text[2] === text[3]) keep = [0];
        else if (text[0] === text[2] && text[1] === text[3]) keep = [0, 1];
        else if (text[1] === text[3]) keep = [0, 1, 2];
      } else if (components.length === 3) {
        if (text[0] === text[2]) keep = [0, 1];
      } else if (components.length === 2) {
        if (text[0] === text[1]) keep = [0];
      }
      if (keep) {
        result = keep.flatMap((idx, pos) => {
          const comp = components[idx].map((t, j) => ({
            ...t,
            precededBySpace: pos > 0 && j === 0,
          }));
          return comp;
        });
      }
    }
  }

  if (important) {
    const bang: Token = { type: "punct", value: "!", precededBySpace: false };
    const word: Token = { type: "ident", value: "important", precededBySpace: false };
    result = [...result, bang, word];
  }
  return result;
}

export function minify(input: string, options: MinifyOptions = {}): { css: string; stats: MinifyStats } {
  const tokens = tokenize(input);
  const out: string[] = [];
  const blockStack: BlockFrame[] = [];
  const parenStack: string[] = [];

  let stmtStart = 0; // output length where the current statement's prelude began
  let prev: Token | null = null; // last emitted significant token
  let preludeFirst: Token | null = null; // first token of the current statement
  let inDeclValue = false; // after `:` inside a declarations block
  let declBuffer: Token[] | null = null; // buffered declaration value tokens
  let currentProperty = "";

  const inDeclarations = (): boolean =>
    blockStack.length > 0 && blockStack[blockStack.length - 1].kind === "declarations";

  const inCalc = (): boolean => parenStack.some(isCalcLike);

  /** Decide whether a space is needed before `cur`, given `prev`. */
  const needsSpace = (p: Token, cur: Token): boolean => {
    if (!cur.precededBySpace) return false;
    // Inside calc()/min()/max()/clamp(), spaces around + and - are required
    // by the grammar; spaces around * and / are not.
    if (inCalc()) {
      if (p.value === "+" || p.value === "-" || cur.value === "+" || cur.value === "-") return true;
      if (p.value === "*" || p.value === "/" || cur.value === "*" || cur.value === "/") return false;
    }
    if (p.type === "punct" && (p.value === "," || p.value === ";" || p.value === "{" ||
        p.value === "}" || p.value === "(" || p.value === "[" || p.value === "=" ||
        p.value === ">" || p.value === "+" || p.value === "~" || p.value === "!")) return false;
    if (cur.type === "punct" && [",", ";", "{", "}", ")", "]", "=", ">", "+", "~", "!", "/"].includes(cur.value)) {
      // `a :hover` keeps its space, but `a: hover` never needs one.
      return false;
    }
    if (cur.type === "punct" && cur.value === ":") {
      // A space before `:` is significant in selectors (`a :hover`) but
      // removable in declarations (`color : red`).
      return !inDeclarations() && !inDeclValue;
    }
    if (p.type === "punct" && p.value === ":") return false;
    if (p.type === "punct" && p.value === ".") return false;
    if (p.type === "punct" && p.value === "*") return isWordLike(cur) && !inCalc();
    // ident/at-keyword followed by `(` needs a space: `@media screen and (…)` and
    // `@supports (display: grid)` would otherwise merge into a function.
    if (cur.type === "punct" && cur.value === "(" &&
        (p.type === "ident" || p.type === "at-keyword")) return true;
    // `a .b`, `a [href]`, `a #id`: a space before a class/attribute/id
    // selector after a word is a descendant combinator.
    if ((cur.type === "punct" && (cur.value === "." || cur.value === "[")) ||
        cur.type === "hash") {
      return isWordLike(p) || p.type === "punct" && p.value === ")";
    }
    if (isWordLike(p) && isWordLike(cur)) return true;
    if (p.type === "punct" && p.value === ")" && isWordLike(cur)) return true;
    return false;
  };

  const emit = (t: Token): void => {
    if (prev !== null && needsSpace(prev, t)) out.push(" ");
    out.push(t.value);
    if (preludeFirst === null) preludeFirst = t;
    prev = t;
    // Paren tracking lives here, not in the callers, so the stack always
    // reflects emission order — including tokens flushed from a buffered
    // declaration value, where calc() spacing depends on it.
    if (t.type === "function") parenStack.push(t.value);
    else if (t.type === "punct" && t.value === "(") parenStack.push("");
    else if (t.type === "punct" && t.value === ")") parenStack.pop();
  };

  const emitTokens = (ts: Token[]): void => {
    for (const t of ts) emit(t);
  };

  /** Flush a buffered declaration value through the optimiser. */
  const flushDecl = (): void => {
    if (declBuffer !== null) {
      emitTokens(optimiseValue(declBuffer, currentProperty));
      declBuffer = null;
    }
    inDeclValue = false;
  };

  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];

    if (t.type === "comment") {
      if (options.keepImportantComments && t.value.startsWith("/*!")) {
        if (declBuffer !== null) declBuffer.push(t);
        else emit(t);
      }
      // A dropped comment still counts as whitespace between its neighbours.
      if (i + 1 < tokens.length) tokens[i + 1].precededBySpace = true;
      i++;
      continue;
    }

    if (t.type === "whitespace") {
      i++;
      continue; // whitespace is only a flag on the next token
    }

    // Inside a declaration value, buffer until `;` or `}` so the whole
    // value can be optimised as one unit (shorthand collapsing needs it).
    if (declBuffer !== null) {
      if (t.type === "punct" && (t.value === ";" || t.value === "}")) {
        flushDecl();
        // Fall through to handle the terminator below.
      } else {
        declBuffer.push(t);
        i++;
        continue;
      }
    }

    if (t.type === "function") {
      emit(t);
      i++;
      continue;
    }

    if (t.type === "punct") {
      switch (t.value) {
        case "(": {
          emit(t);
          i++;
          continue;
        }
        case ")": {
          emit(t);
          i++;
          continue;
        }
        case "{": {
          // `as` defeats CFA narrowing: preludeFirst is only ever assigned
          // inside the emit() closure, so TS otherwise narrows it to null.
          const first = preludeFirst as Token | null;
          const kind: BlockKind =
            first !== null && first.type === "at-keyword" &&
            RULES_BLOCK_AT_RULES.has(first.value.toLowerCase())
              ? "rules"
              : "declarations";
          const frame: BlockFrame = {
            kind,
            outLenAfterBrace: out.length + 1, // +1 for the `{` about to be emitted
            preludeStart: stmtStart,
          };
          blockStack.push(frame);
          emit(t);
          stmtStart = out.length;
          preludeFirst = null;
          prev = t;
          i++;
          continue;
        }
        case "}": {
          const frame = blockStack.pop();
          flushDecl();
          if (frame !== undefined && out.length === frame.outLenAfterBrace) {
            // Nothing was emitted inside this block: drop the whole rule.
            out.length = frame.preludeStart;
            stmtStart = frame.preludeStart;
            preludeFirst = null;
            prev = null;
          } else {
            emit(t);
            stmtStart = out.length;
            preludeFirst = null;
          }
          i++;
          continue;
        }
        case ";": {
          flushDecl();
          // Drop a trailing `;` before `}` in a declarations block; keep it
          // everywhere else (@import, @charset, ... need it).
          const next = nextSignificant(tokens, i + 1);
          if (!(inDeclarations() && next !== null && next.type === "punct" && next.value === "}")) {
            emit(t);
            stmtStart = out.length;
            preludeFirst = null;
          }
          i++;
          continue;
        }
        case ":": {
          if (inDeclarations() && !inDeclValue && prev !== null && prev.type === "ident") {
            currentProperty = prev.value.toLowerCase();
            emit(t);
            inDeclValue = true;
            declBuffer = [];
            i++;
            continue;
          }
          emit(t);
          i++;
          continue;
        }
        default: {
          emit(t);
          i++;
          continue;
        }
      }
    }

    emit(t);
    i++;
  }
  flushDecl();

  const css = out.join("");
  const inputBytes = Buffer.byteLength(input, "utf8");
  const outputBytes = Buffer.byteLength(css, "utf8");
  const savedBytes = inputBytes - outputBytes;
  return {
    css,
    stats: {
      inputBytes,
      outputBytes,
      savedBytes,
      savedPercent: inputBytes === 0 ? 0 : +(100 * savedBytes / inputBytes).toFixed(1),
    },
  };
}

function nextSignificant(tokens: Token[], from: number): Token | null {
  for (let j = from; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.type !== "whitespace" && t.type !== "comment") return t;
  }
  return null;
}
