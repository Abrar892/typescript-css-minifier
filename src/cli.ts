#!/usr/bin/env node
// cssmin — zero-dependency CSS minifier CLI.
//
// Usage:
//   cssmin [options] [file ...]
//   cat style.css | cssmin > style.min.css
//
// With no files, reads stdin. With one file and -o, writes the output file.
// --check exits 1 when an input is not already minified (CI gate).
// --json prints byte stats; it goes to stderr when the CSS itself is on
// stdout, so the two streams never mix.

import * as fs from "node:fs";
import { minify, type MinifyStats } from "./minifier";

const VERSION = "1.0.0";

interface Options {
  output: string | null;
  check: boolean;
  keepImportantComments: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): { options: Options; files: string[] } {
  const options: Options = {
    output: null,
    check: false,
    keepImportantComments: false,
    json: false,
    help: false,
    version: false,
  };
  const files: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      files.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-o" || arg === "--output") {
      const value = argv[++i];
      if (value === undefined) fail("missing value for --output");
      options.output = value;
    } else if (arg.startsWith("--output=")) {
      options.output = arg.slice("--output=".length);
    } else if (arg === "--check") {
      options.check = true;
    } else if (arg === "--keep-important-comments") {
      options.keepImportantComments = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "-v" || arg === "--version") {
      options.version = true;
    } else if (arg.startsWith("-") && arg !== "-") {
      fail(`unknown option: ${arg}`);
    } else {
      files.push(arg);
    }
  }
  return { options, files };
}

function fail(message: string): never {
  process.stderr.write(`cssmin: ${message}\n`);
  process.stderr.write("Run `cssmin --help` for usage.\n");
  process.exit(2);
}

function printHelp(): void {
  process.stdout.write(`cssmin ${VERSION} — zero-dependency CSS minifier

Usage:
  cssmin [options] [file ...]
  cssmin [options] < style.css > style.min.css

Options:
  -o, --output <file>        write minified CSS to <file> instead of stdout
      --check                exit 1 if any input is not already minified
      --keep-important-comments
                             keep /*! ... */ comments (licence banners)
      --json                 print byte stats as JSON (stderr when the CSS
                             itself goes to stdout)
  -h, --help                 show this help
  -v, --version              show the version

Exit codes:
  0  success (or --check passed)
  1  --check found input that is not minified
  2  usage error or unreadable input
`);
}

interface FileResult {
  name: string;
  minified: boolean;
  stats: MinifyStats;
}

function readInput(name: string): string {
  if (name === "-") return fs.readFileSync(0, "utf8");
  return fs.readFileSync(name, "utf8");
}

function main(): void {
  const { options, files } = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }
  if (options.version) {
    process.stdout.write(`cssmin ${VERSION}\n`);
    return;
  }
  if (options.output !== null && files.length > 1) {
    fail("--output accepts only one input file (or stdin)");
  }
  if (options.check && options.output !== null) {
    fail("--check cannot be combined with --output");
  }

  const inputs = files.length === 0 ? ["-"] : files;
  const results: FileResult[] = [];

  for (const name of inputs) {
    let source: string;
    try {
      source = readInput(name);
    } catch {
      fail(`cannot read ${name === "-" ? "stdin" : name}`);
    }
    const { css, stats } = minify(source!, {
      keepImportantComments: options.keepImportantComments,
    });
    results.push({ name, minified: css === source, stats });

    if (options.check) continue;
    if (options.output !== null) {
      try {
        fs.writeFileSync(options.output, css, "utf8");
      } catch {
        fail(`cannot write ${options.output}`);
      }
    } else {
      process.stdout.write(css);
      if (inputs.length > 1) process.stdout.write("\n");
    }
  }

  if (options.check) {
    const unminified = results.filter((r) => !r.minified);
    if (options.json) {
      process.stdout.write(
        JSON.stringify(
          {
            ok: unminified.length === 0,
            files: results.map((r) => ({
              file: r.name === "-" ? "stdin" : r.name,
              minified: r.minified,
              ...r.stats,
            })),
          },
          null,
          2,
        ) + "\n",
      );
    } else {
      for (const r of results) {
        process.stderr.write(
          `${r.minified ? "OK  " : "FAIL"} ${r.name === "-" ? "stdin" : r.name}` +
            ` (${r.stats.inputBytes} -> ${r.stats.outputBytes} bytes)\n`,
        );
      }
    }
    process.exit(unminified.length === 0 ? 0 : 1);
  }

  if (options.json) {
    const payload = JSON.stringify(
      {
        files: results.map((r) => ({
          file: r.name === "-" ? "stdin" : r.name,
          ...r.stats,
        })),
        total: results.reduce(
          (acc, r) => ({
            inputBytes: acc.inputBytes + r.stats.inputBytes,
            outputBytes: acc.outputBytes + r.stats.outputBytes,
            savedBytes: acc.savedBytes + r.stats.savedBytes,
          }),
          { inputBytes: 0, outputBytes: 0, savedBytes: 0 },
        ),
      },
      null,
      2,
    ) + "\n";
    // When the CSS went to stdout, stats go to stderr so piping still works.
    if (options.output !== null) process.stdout.write(payload);
    else process.stderr.write(payload);
  }
}

main();
