// Hand-rolled CSS tokenizer.
//
// The minifier works on tokens rather than raw text so that string literals,
// url(...) values and comments are never mangled by regex-style replacements.
// The scanner is deliberately forgiving: unterminated strings and comments
// run to the end of the input instead of throwing, matching how browsers
// recover from malformed stylesheets.

export type TokenType =
  | "ident"
  | "at-keyword"
  | "hash"
  | "string"
  | "number"
  | "dimension"
  | "percentage"
  | "url"
  | "function"
  | "comment"
  | "whitespace"
  | "punct";

export interface Token {
  type: TokenType;
  /** Raw source text of the token (verbatim for strings, urls and comments). */
  value: string;
  /** True when whitespace (or a comment, when comments are dropped) preceded it. */
  precededBySpace: boolean;
}

const IDENT_START = /[A-Za-z_\u0080-\uFFFF-]/;
const IDENT_CHAR = /[A-Za-z0-9_\u0080-\uFFFF-]/;
const DIGIT = /[0-9]/;
const HEX = /[0-9A-Fa-f]/;

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && DIGIT.test(ch);
}

function isHex(ch: string | undefined): boolean {
  return ch !== undefined && HEX.test(ch);
}

function isIdentStart(ch: string | undefined): boolean {
  return ch !== undefined && IDENT_START.test(ch);
}

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && IDENT_CHAR.test(ch);
}

/** A `.` starts a number only when followed by a digit (`0.5`, never `.foo`). */
function startsNumber(src: string, i: number): boolean {
  const ch = src[i];
  if (isDigit(ch)) return true;
  if ((ch === "+" || ch === "-") && isDigit(src[i + 1])) return true;
  if (ch === "." && isDigit(src[i + 1])) return true;
  return false;
}

export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;
  let pendingSpace = false;

  const push = (type: TokenType, value: string): void => {
    tokens.push({ type, value, precededBySpace: pendingSpace });
    pendingSpace = false;
  };

  while (i < n) {
    const ch = input[i];

    // Whitespace run.
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      pendingSpace = true;
      i++;
      continue;
    }

    // Comment: /* ... */ (unterminated runs to EOF).
    if (ch === "/" && input[i + 1] === "*") {
      const end = input.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      push("comment", input.slice(i, stop));
      i = stop;
      continue;
    }

    // String literal, honouring backslash escapes. A raw newline ends it,
    // like a browser would; an unterminated string runs to EOF.
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        const c = input[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === quote || c === "\n" || c === "\r" || c === "\f") break;
        j++;
      }
      const stop = j < n && input[j] === quote ? j + 1 : j;
      push("string", input.slice(i, stop));
      i = stop;
      continue;
    }

    // Hash: # followed by an ident-ish run (#aabbcc colour, #main id).
    if (ch === "#" && (isIdentChar(input[i + 1]) || input[i + 1] === "\\")) {
      let j = i + 1;
      while (j < n && (isIdentChar(input[j]) || input[j] === "\\")) {
        if (input[j] === "\\") j++;
        j++;
      }
      push("hash", input.slice(i, j));
      i = j;
      continue;
    }

    // At-keyword: @media, @import, ...
    if (ch === "@" && (isIdentStart(input[i + 1]) || input[i + 1] === "\\")) {
      let j = i + 1;
      while (j < n && (isIdentChar(input[j]) || input[j] === "\\")) {
        if (input[j] === "\\") j++;
        j++;
      }
      push("at-keyword", input.slice(i, j));
      i = j;
      continue;
    }

    // url(...) is scanned as one token: its unquoted contents may contain
    // characters (;, /, :) that must never be treated as CSS punctuation.
    if (
      (ch === "u" || ch === "U") &&
      input.slice(i, i + 4).toLowerCase() === "url("
    ) {
      let j = i + 4;
      // Skip whitespace between `url(` and the value.
      while (j < n && /\s/.test(input[j])) j++;
      if (j < n && (input[j] === '"' || input[j] === "'")) {
        // Quoted url: consume the string, then up to the closing paren.
        const quote = input[j];
        j++;
        while (j < n) {
          if (input[j] === "\\") {
            j += 2;
            continue;
          }
          if (input[j] === quote) break;
          j++;
        }
        if (j < n) j++; // closing quote
        while (j < n && /\s/.test(input[j])) j++;
        if (j < n && input[j] === ")") j++;
      } else {
        // Unquoted url: consume until `)` honouring escapes.
        while (j < n && input[j] !== ")") {
          if (input[j] === "\\") {
            j += 2;
            continue;
          }
          j++;
        }
        if (j < n) j++; // closing paren
      }
      push("url", input.slice(i, j));
      i = j;
      continue;
    }

    // Number, dimension (12px), percentage (50%).
    if (startsNumber(input, i)) {
      let j = i;
      if (input[j] === "+" || input[j] === "-") j++;
      while (j < n && isDigit(input[j])) j++;
      if (input[j] === "." && isDigit(input[j + 1])) {
        j++;
        while (j < n && isDigit(input[j])) j++;
      }
      if (input[j] === "e" || input[j] === "E") {
        const k = j + 1 + (input[j + 1] === "+" || input[j + 1] === "-" ? 1 : 0);
        if (isDigit(input[k])) {
          j = k;
          while (j < n && isDigit(input[j])) j++;
        }
      }
      if (input[j] === "%") {
        push("percentage", input.slice(i, j + 1));
        i = j + 1;
        continue;
      }
      if (isIdentStart(input[j])) {
        let k = j;
        while (k < n && (isIdentChar(input[k]) || input[k] === "\\")) {
          if (input[k] === "\\") k++;
          k++;
        }
        push("dimension", input.slice(i, k));
        i = k;
        continue;
      }
      push("number", input.slice(i, j));
      i = j;
      continue;
    }

    // Ident, or a function call (ident immediately followed by `(`).
    if (isIdentStart(ch) || ch === "\\") {
      let j = i;
      while (j < n && (isIdentChar(input[j]) || input[j] === "\\")) {
        if (input[j] === "\\") j++;
        j++;
      }
      if (input[j] === "(") {
        push("function", input.slice(i, j + 1));
        i = j + 1;
      } else {
        push("ident", input.slice(i, j));
        i = j;
      }
      continue;
    }

    // Anything else is a single punctuation character.
    push("punct", ch);
    i++;
  }

  return tokens;
}

/** True when the token behaves like a word for spacing purposes. */
export function isWordLike(t: Token): boolean {
  return (
    t.type === "ident" ||
    t.type === "at-keyword" ||
    t.type === "hash" ||
    t.type === "string" ||
    t.type === "number" ||
    t.type === "dimension" ||
    t.type === "percentage" ||
    t.type === "url" ||
    t.type === "function"
  );
}
