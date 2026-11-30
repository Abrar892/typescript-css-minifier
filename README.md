# css-minifier

A zero-dependency CSS minifier CLI, written in TypeScript. It parses CSS with
a hand-rolled tokenizer and minifies by asking, for every pair of adjacent
tokens, whether a space between them is semantically required — instead of
regexing raw text, which is how minifiers usually corrupt stylesheets.

## Install

```bash
npm install -g css-minifier   # or: npx css-minifier
```

Requires Node 18+. No runtime dependencies.

## Usage

```bash
cssmin style.css > style.min.css        # file to stdout
cat style.css | cssmin > style.min.css  # stdin to stdout
cssmin -o style.min.css style.css       # write to a file
cssmin --check style.css                # CI gate: exit 1 if not minified
cssmin --json -o style.min.css a.css    # print byte stats as JSON
cssmin --keep-important-comments a.css  # keep /*! ... */ licence banners
```

Exit codes: `0` success (or `--check` passed), `1` `--check` failed,
`2` usage error or unreadable input.

## What it does

| Transform | Example |
| --- | --- |
| Strip comments (unless `/*!` + flag) | `/* note */ a{}` → `a{}` |
| Collapse whitespace, drop `;` before `}` | `a { color : red ; }` → `a{color:red}` |
| Shorten hex colours | `#aabbcc` → `#abc`, `#aabbccdd` → `#abcd` |
| Strip units from zero lengths | `margin: 0px` → `margin: 0` |
| Collapse box shorthands | `margin: 1px 1px 1px 1px` → `margin: 1px` |
| `font-weight` keywords → numbers | `bold` → `700`, `normal` → `400` |
| Trim number noise | `opacity: 0.50` → `opacity: .5` |
| Drop empty rules (and empty `@media` blocks left behind) | `b {} @media x { a {} }` → `` |

## What it deliberately does *not* do

Minifiers break CSS by treating every space as removable. This one tracks
context so it never changes meaning:

- **Selector spaces are significant.** `a :hover` (descendant) keeps its
  space; `a:hover` does not get one. Same for `a .b` vs `a.b` and `a [href]`
  vs `a[href]`. Whitespace is collapsed from the token stream with a
  selector-vs-declaration state machine, not from the text.
- **`calc()` keeps its mandatory spaces.** `calc(100% - 10px)` stays spaced
  around `+`/`-` (the grammar requires it); `calc(100%/3)` drops the rest.
- **Hex and zero-unit stripping run inside declaration values only.**
  `#aabbcc` as an id selector is left alone, and `0px` in a custom property
  (`--gap: 0px`) is untouched, because custom properties are substituted
  verbatim elsewhere.
- **Zero-unit stripping is limited to lengths.** `0s`, `0deg`, `0%` and
  `0fr` keep their units: unitless zero is invalid for `<time>` and
  `<angle>` in older parsers, and `0%`/`0fr` mean something different from
  `0` in several properties.
- **Strings and `url(...)` are never touched.** The tokenizer scans them as
  single tokens, so `content: "  /* not a comment */  "` and
  `url(data:image/png;base64,…)` survive byte-for-byte.

## How it works

```
src/tokenizer.ts   hand-rolled scanner: idents, strings, hashes, numbers /
                   dimensions / percentages, url(...), functions, comments
src/minifier.ts    token-stream minifier: spacing state machine, declaration
                   buffering for shorthand folding, empty-rule pruning
src/cli.ts         file/stdin handling, --check, --json, --output
```

Declarations are buffered between `:` and `;`/`}` so a whole value can be
optimised at once (shorthand folding needs all four values). The minifier is
forgiving by design: unterminated strings and comments run to end-of-input
instead of throwing, matching how browsers recover.

## Examples

```bash
$ echo 'body { margin: 0px; background-color: #ffffff; }' | cssmin
body{margin:0;background-color:#fff}

$ echo 'a { width: calc(100% - 10px); }' | cssmin
a{width:calc(100% - 10px)}

$ echo 'a :hover { color: red; }' | cssmin
a :hover{color:red}

$ cssmin --check --json src/*.css
{
  "ok": false,
  "files": [
    { "file": "src/main.css", "minified": false,
      "inputBytes": 4821, "outputBytes": 3104,
      "savedBytes": 1717, "savedPercent": 35.6 }
  ]
}
```

## Development

```bash
npm install
npm test        # tsc + node:test (30 tests)
npm run build   # tsc -> dist/
```

## License

MIT — see [LICENSE](LICENSE).
