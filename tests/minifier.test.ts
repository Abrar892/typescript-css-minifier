import test from "node:test";
import assert from "node:assert/strict";
import { minify } from "../src/minifier";

const css = (input: string, options?: { keepImportantComments?: boolean }): string =>
  minify(input, options).css;

test("collapses whitespace and strips the trailing semicolon", () => {
  assert.equal(css("a  {  color :  red ;  margin :  0  auto ; }"), "a{color:red;margin:0 auto}");
});

test("removes comments but keeps strings verbatim", () => {
  assert.equal(
    css('/* header */ a { content: "  /* not a comment */  "; } /* tail */'),
    'a{content:"  /* not a comment */  "}',
  );
});

test("keeps /*! important */ comments only with the flag", () => {
  const input = "/*! MIT */ a { color: red; } /* plain */";
  assert.equal(css(input), "a{color:red}");
  assert.equal(css(input, { keepImportantComments: true }), "/*! MIT */a{color:red}");
});

test("preserves the space that makes `a :hover` a descendant selector", () => {
  assert.equal(css("a :hover { color: red; }"), "a :hover{color:red}");
  assert.equal(css("a:hover { color: red; }"), "a:hover{color:red}");
  assert.equal(css("div span, div > p + a ~ b { color: red; }"), "div span,div>p+a~b{color:red}");
});

test("keeps spaces between class, id and attribute selectors only when needed", () => {
  assert.equal(css("a .b { color: red; }"), "a .b{color:red}");
  assert.equal(css("a.b { color: red; }"), "a.b{color:red}");
  assert.equal(css('a[href="x"] { color: red; }'), 'a[href="x"]{color:red}');
  assert.equal(css("a [href] { color: red; }"), "a [href]{color:red}");
});

test("shortens hex colours only in declaration values, never in selectors", () => {
  assert.equal(css("a { color: #aabbcc; border-color: #FF0000; }"), "a{color:#abc;border-color:#f00}");
  assert.equal(css("#aabbcc { color: red; }"), "#aabbcc{color:red}");
  assert.equal(css("a { color: #abcd12; }"), "a{color:#abcd12}");
  assert.equal(css("a { color: #aabbccdd; }"), "a{color:#abcd}");
});

test("strips units from zero lengths, but not from 0%, 0fr, 0s or 0deg", () => {
  assert.equal(
    css("a { margin: 0px 0em 0rem 0vh; padding: -0.0px; }"),
    "a{margin:0;padding:0}",
  );
  assert.equal(css("a { width: 0%; flex: 0 0 0fr; }"), "a{width:0%;flex:0 0 0fr}");
  assert.equal(css("a { transition-duration: 0s; transform: rotate(0deg); }"),
    "a{transition-duration:0s;transform:rotate(0deg)}");
});

test("does not strip zero units inside custom properties", () => {
  assert.equal(css("a { --gap: 0px; --c: #aabbcc; }"), "a{--gap:0px;--c:#abc}");
});

test("collapses box shorthands (margin, padding, inset, gap)", () => {
  assert.equal(css("a { margin: 1px 1px 1px 1px; }"), "a{margin:1px}");
  assert.equal(css("a { margin: 1px 2px 1px 2px; }"), "a{margin:1px 2px}");
  assert.equal(css("a { margin: 1px 2px 3px 2px; }"), "a{margin:1px 2px 3px}");
  assert.equal(css("a { margin: 1px 2px 1px 3px; }"), "a{margin:1px 2px 1px 3px}"); // left != right: no fold
  assert.equal(css("a { padding: 0 0; }"), "a{padding:0}");
  assert.equal(css("a { margin: 1px 2px 3px; }"), "a{margin:1px 2px 3px}");
  assert.equal(css("a { margin: 1px 2px 1px; }"), "a{margin:1px 2px}");
  assert.equal(css("a { gap: 8px 8px; }"), "a{gap:8px}");
});

test("maps font-weight keywords to numbers", () => {
  assert.equal(css("a { font-weight: bold; }"), "a{font-weight:700}");
  assert.equal(css("a { font-weight: normal; }"), "a{font-weight:400}");
  assert.equal(css("a { font-weight: 600; }"), "a{font-weight:600}");
});

test("keeps mandatory spaces inside calc(), drops the rest", () => {
  assert.equal(css("a { width: calc(100% - 10px); }"), "a{width:calc(100% - 10px)}");
  assert.equal(css("a { width: calc(100% / 3); }"), "a{width:calc(100%/3)}");
  assert.equal(css("a { width: calc((1 + 2) * 3px); }"), "a{width:calc((1 + 2)*3px)}");
  assert.equal(css("a { width: min(100px, 50%); }"), "a{width:min(100px,50%)}");
});

test("keeps !important tight and preserves url() verbatim", () => {
  assert.equal(css("a { color: red ! important; }"), "a{color:red!important}");
  assert.equal(
    css("a { background: url( img/a b.png ) no-repeat; }"),
    "a{background:url( img/a b.png ) no-repeat}",
  );
  assert.equal(css("a { background: url(data:image/png;base64,AAA=); }"),
    "a{background:url(data:image/png;base64,AAA=)}");
});

test("drops empty rules and propagates the drop through empty @media blocks", () => {
  assert.equal(css("a { color: red; } b {} c { margin: 0; }"), "a{color:red}c{margin:0}");
  assert.equal(css("@media screen { a {} } b { color: red; }"), "b{color:red}");
  assert.equal(css("a { /* only a comment */ }"), "");
  assert.equal(css("@media screen { a { color: red; } }"), "@media screen{a{color:red}}");
});

test("minifies at-rules, keyframes and font-face", () => {
  assert.equal(
    css('@import url("a.css"); @charset "utf-8";'),
    '@import url("a.css");@charset "utf-8";',
  );
  assert.equal(
    css("@font-face { font-family: X; src: url(x.woff2); }"),
    "@font-face{font-family:X;src:url(x.woff2)}",
  );
  assert.equal(
    css("@keyframes spin { from { transform: rotate(0deg); } 50% { opacity: 0.5; } to { transform: rotate(360deg); } }"),
    "@keyframes spin{from{transform:rotate(0deg)}50%{opacity:.5}to{transform:rotate(360deg)}}",
  );
  assert.equal(
    css("@media screen and (min-width: 600px) { a { display: none; } }"),
    "@media screen and (min-width:600px){a{display:none}}",
  );
});

test("handles numbers, strings and edge cases without throwing", () => {
  assert.equal(css(""), "");
  assert.equal(css("   /* only a comment */   "), "");
  assert.equal(css("a { opacity: 0.50; line-height: 1.5; }"), "a{opacity:.5;line-height:1.5}");
  assert.equal(css("a { content: 'it\\'s'; }"), "a{content:'it\\'s'}");
  assert.equal(css("a { color: red;"), "a{color:red;"); // unclosed block: `;` kept
  assert.equal(css('a { content: "unterminated; }'), 'a{content:"unterminated; }');
});

test("reports accurate byte stats", () => {
  const input = "a { color: red; }";
  const { css: out, stats } = minify(input);
  assert.equal(out, "a{color:red}");
  assert.equal(stats.inputBytes, 17);
  assert.equal(stats.outputBytes, 12);
  assert.equal(stats.savedBytes, 5);
  assert.equal(stats.savedPercent, 29.4);
});

test("a realistic stylesheet shrinks by a healthy margin", () => {
  const input = [
    "/* main stylesheet */",
    "body {",
    "  margin: 0px;",
    "  padding: 0px;",
    "  font-family: Helvetica, Arial, sans-serif;",
    "  background-color: #ffffff;",
    "}",
    "",
    ".card, .panel {",
    "  border: 1px solid #aabbcc;",
    "  border-radius: 8px;",
    "  box-shadow: 0px 2px 4px rgba(0, 0, 0, 0.2);",
    "}",
    "",
    "@media (max-width: 600px) {",
    "  .card { width: calc(100% - 16px); }",
    "}",
    "",
  ].join("\n");
  const { css: out, stats } = minify(input);
  assert.equal(
    out,
    "body{margin:0;padding:0;font-family:Helvetica,Arial,sans-serif;background-color:#fff}" +
      ".card,.panel{border:1px solid #abc;border-radius:8px;box-shadow:0 2px 4px rgba(0,0,0,.2)}" +
      "@media (max-width:600px){.card{width:calc(100% - 16px)}}",
  );
  assert.ok(stats.savedPercent > 25, `expected >25% saved, got ${stats.savedPercent}`);
});
