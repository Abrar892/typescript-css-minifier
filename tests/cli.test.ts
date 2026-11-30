import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const CLI = path.join(__dirname, "..", "src", "cli.js"); // tests run from dist/tests

function run(args: string[], stdin = "") {
  return spawnSync(process.execPath, [CLI, ...args], {
    input: stdin,
    encoding: "utf8",
  });
}

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cssmin-test-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("minifies stdin to stdout", () => {
  const r = run([], "a { color : red ; }");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "a{color:red}");
  assert.equal(r.stderr, "");
});

test("minifies a file, honours -o and --json", () => {
  withTempDir((dir) => {
    const input = path.join(dir, "in.css");
    const output = path.join(dir, "out.css");
    fs.writeFileSync(input, "a { margin : 0px ; color : #aabbcc ; }");
    const r = run(["--json", "-o", output, input]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(output, "utf8"), "a{margin:0;color:#abc}");
    const stats = JSON.parse(r.stdout);
    assert.equal(stats.files[0].inputBytes, 38);
    assert.equal(stats.files[0].outputBytes, 22);
    assert.equal(stats.total.savedBytes, 16);
  });
});

test("--check passes on minified input and fails otherwise", () => {
  withTempDir((dir) => {
    const good = path.join(dir, "good.css");
    const bad = path.join(dir, "bad.css");
    fs.writeFileSync(good, "a{color:red}");
    fs.writeFileSync(bad, "a { color: red; }");
    assert.equal(run(["--check", good]).status, 0);
    const r = run(["--check", bad]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /FAIL/);
  });
});

test("--check --json reports per-file status on stdout", () => {
  withTempDir((dir) => {
    const bad = path.join(dir, "bad.css");
    fs.writeFileSync(bad, "a { color: red; }");
    const r = run(["--check", "--json", bad]);
    assert.equal(r.status, 1);
    const report = JSON.parse(r.stdout);
    assert.equal(report.ok, false);
    assert.equal(report.files[0].minified, false);
  });
});

test("missing file exits 2 with a clear error", () => {
  const r = run(["does-not-exist.css"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read/);
});

test("unknown option and --output with two files exit 2", () => {
  assert.equal(run(["--nope"]).status, 2);
  withTempDir((dir) => {
    const a = path.join(dir, "a.css");
    const b = path.join(dir, "b.css");
    fs.writeFileSync(a, "a{}");
    fs.writeFileSync(b, "b{}");
    assert.equal(run(["-o", path.join(dir, "o.css"), a, b]).status, 2);
  });
});

test("--help and --version exit 0", () => {
  assert.equal(run(["--help"]).status, 0);
  assert.match(run(["--help"]).stdout, /Usage:/);
  assert.match(run(["--version"]).stdout, /cssmin \d+\.\d+\.\d+/);
});
