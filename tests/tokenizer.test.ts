import test from "node:test";
import assert from "node:assert/strict";
import { tokenize } from "../src/tokenizer";

test("tokenizes the basic kinds", () => {
  const types = tokenize("a{color:#aabbcc;margin:0.5em 10%}")
    .filter((t) => t.type !== "whitespace")
    .map((t) => `${t.type}:${t.value}`);
  assert.deepEqual(types, [
    "ident:a", "punct:{", "ident:color", "punct::", "hash:#aabbcc",
    "punct:;", "ident:margin", "punct::", "dimension:0.5em",
    "percentage:10%", "punct:}",
  ]);
});

test("keeps strings and comments whole, including escapes", () => {
  const tokens = tokenize('a{content:"x\\"y";} /* c */ b{}').filter((t) => t.type !== "whitespace");
  assert.equal(tokens.find((t) => t.type === "string")?.value, '"x\\"y"');
  assert.equal(tokens.find((t) => t.type === "comment")?.value, "/* c */");
});

test("scans url() as one token, quoted or unquoted", () => {
  const tokens = tokenize("a{background:url( x/y.png );}b{background:url(\"z w.png\");}").filter(
    (t) => t.type === "url",
  );
  assert.deepEqual(tokens.map((t) => t.value), ["url( x/y.png )", 'url("z w.png")']);
});

test("recognises functions and at-keywords", () => {
  const tokens = tokenize("@media screen and (min-width: 1px) { a { width: calc(100% - 1px); } }")
    .filter((t) => t.type !== "whitespace");
  assert.equal(tokens[0].type, "at-keyword");
  assert.equal(tokens[0].value, "@media");
  assert.equal(tokens.find((t) => t.value === "calc(")?.type, "function");
});

test("marks tokens that follow whitespace", () => {
  const tokens = tokenize("a b").filter((t) => t.type !== "whitespace");
  assert.equal(tokens[0].precededBySpace, false);
  assert.equal(tokens[1].precededBySpace, true);
});

test("recovers from unterminated strings and comments", () => {
  assert.equal(tokenize('a{content:"oops').at(-1)?.type, "string");
  assert.equal(tokenize("a{} /* never ends").at(-1)?.type, "comment");
});
