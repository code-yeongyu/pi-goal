import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

function runBun(args: string[], input: string) {
	// A regular stdin descriptor gives both Node and Bun a reliable EOF.
	// The synthetic filename still selects the real project configuration.
	const dir = mkdtempSync(join(tmpdir(), "pi-goal-lint-"));
	const file = join(dir, "input");
	let fd: number | undefined;
	try {
		writeFileSync(file, input);
		fd = openSync(file, "r");
		const result = spawnSync("bun", args, { stdio: [fd, "pipe", "pipe"], encoding: "utf8", timeout: 5_000 });
		if (result.error) throw result.error;
		if (result.status !== 0 && result.status !== 1) throw new Error(result.stderr || "Bun did not finish");
		return result;
	} finally {
		if (fd !== undefined) closeSync(fd);
		rmSync(dir, { recursive: true, force: true });
	}
}

function lint(input: string, filename = "test/probe.ts") {
	const { status, stdout } = runBun(
		[
			"lint",
			"--no-script",
			"--type-aware",
			"--no-inline-config",
			"--deny-warnings",
			"--stdin",
			`--stdin-filename=${filename}`,
			"--format=json",
		],
		input,
	);
	const report: unknown = JSON.parse(stdout);
	return { status, report };
}

describe("Bun lint configuration", () => {
	it("reports the original no-excuse violations at their token positions", () => {
		const { status, report } = lint(
			[
				"// @ts-ignore reason",
				"/* also @ts-expect-error: reason */",
				"export const a = value as /*x*/ ((any));",
				"export const b = value as (unknown) as string;",
				"export const c = value as unknown[];",
				"export const enum E { X }",
			].join("\n"),
		);
		expect(status).toBe(1);
		function violation(rule: string, line: number, column: number) {
			return expect.objectContaining({
				code: `no-excuse(${rule})`,
				severity: "error",
				labels: [expect.objectContaining({ span: expect.objectContaining({ line, column }) })],
			});
		}
		expect(report).toMatchObject({
			diagnostics: expect.arrayContaining([
				violation("no-ts-ignore", 1, 1),
				violation("no-ts-expect-error", 2, 1),
				violation("no-any-assertion", 3, 35),
				violation("no-unknown-assertion", 4, 28),
				violation("no-unknown-assertion", 5, 27),
				violation("no-enum", 6, 14),
			]),
		});
	});

	it("fails on a custom rule alone even with an inline suppression", () => {
		const { status, report } = lint(
			"// eslint-disable-next-line no-excuse/no-unknown-assertion\nexport const b = 1 as unknown as string;",
		);
		expect(status).toBe(1);
		expect(report).toMatchObject({ diagnostics: [{ code: "no-excuse(no-unknown-assertion)", severity: "error" }] });
	});

	it.each(["d.ts", "d.mts", "d.cts"])("keeps %s files outside the no-excuse rules", (extension) => {
		const { status, report } = lint("export declare enum E { X }", `test/probe.${extension}`);
		expect(report).toMatchObject({ diagnostics: [] });
		expect(status).toBe(0);
	});

	it("rejects explicit any, non-null assertions, mutable constants, value imports of types and floating promises", () => {
		const { status, report } = lint(`
			import { Stats } from "node:fs";
			export type S = Stats;
			export let value: any = input!;
			Promise.resolve(1);
		`);
		expect(status).toBe(1);
		const codes = [
			"typescript(no-explicit-any)",
			"typescript(no-non-null-assertion)",
			"eslint(prefer-const)",
			"typescript(consistent-type-imports)",
			"typescript(no-floating-promises)",
		];
		expect(report).toMatchObject({
			diagnostics: expect.arrayContaining(codes.map((code) => expect.objectContaining({ code, severity: "error" }))),
		});
	});

	it("accepts ordinary type annotations and ignores directive-like text in strings", () => {
		const { status, report } = lint(`
			export const example = "// @ts-ignore /* @ts-expect-error */ enum as any as unknown" as const;
			export function identity(value: unknown) { return value; }
		`);
		expect(report).toMatchObject({ diagnostics: [] });
		expect(status).toBe(0);
	});

	it("retains all four exceptions to the original recommended preset", () => {
		const { status, report } = lint(`
			import { readFile } from "fs";
			export interface Empty {}
			export const control = /\\x1f/;
			export const reader = { readFile }["readFile"];
		`);
		expect(report).toMatchObject({ diagnostics: [] });
		expect(status).toBe(0);
	});

	it("checks directives in JavaScript as well as TypeScript", () => {
		const { status, report } = lint("/* @ts-ignore */\nexport const value = 1;", "scripts/probe.mjs");
		expect(status).toBe(1);
		expect(report).toMatchObject({ diagnostics: [{ code: "no-excuse(no-ts-ignore)", severity: "error" }] });
	});

	it("exempts generated subdirectories only from the custom scanner", () => {
		const { status, report } = lint("// @ts-ignore\nexport const a: any = 1;", "src/build/probe.ts");
		expect(status).toBe(1);
		expect(report).toMatchObject({ diagnostics: [{ code: "typescript(no-explicit-any)", severity: "error" }] });
	});

	it("accepts actual mappings, case-matched comparisons and instance receivers", () => {
		const { status, report } = lint(
			`
			export const mapped = [[1]].flatMap(items => items.slice(1));
			export const matches = (s: string) => "ABC" === s.toUpperCase();
			export class Example {
				instance() { return this; }
				static other() { return function nested(this: string) { return this; }; }
			}
			export const raw = String.raw\`text\`;
		`,
			"src/probe.ts",
		);
		expect(report).toMatchObject({ diagnostics: [] });
		expect(status).toBe(0);
	});

	it.each([
		{
			group: "preset rules without direct native equivalents",
			input: `
				export const flatten = [[1]].flatMap(items => items);
				export const mismatch = (s: string) => s.toLowerCase() === "ABC";
				export class Example { field = 1; static getValue() { return this; } }
				export const literal = \`text\`;
			`,
			codes: [
				"preset(no-flat-map-identity)",
				"preset(no-string-case-mismatch)",
				"preset(no-this-in-static)",
				"eslint(no-restricted-syntax)",
			],
		},
		{
			group: "unused imports, early references and unsafe control flow",
			input: `
				import { join } from "node:path";
				export const before = after;
				const after = 1;
				export const obj = { bad: 1, bad: 2 };
				export const flag = obj.hasOwnProperty("bad");
				export const sparse = [1,, 2];
				export function check(input: number) {
					switch (input) { case 1: input++; case 2: return 2; }
					return 0;
				}
			`,
			codes: [
				"eslint(no-unused-vars)",
				"eslint(no-use-before-define)",
				"eslint(no-dupe-keys)",
				"eslint(no-prototype-builtins)",
				"eslint(no-sparse-arrays)",
				"eslint(no-fallthrough)",
			],
		},
		{
			group: "type-aware promise and exhaustiveness checks",
			input: `
				export const value = Promise.resolve(2) ? 1 : 2;
				export function select(n: "a" | "b") { switch (n) { case "a": return 1; } }
			`,
			codes: ["typescript(no-misused-promises)", "typescript(switch-exhaustiveness-check)"],
		},
		{
			group: "correctness and suspicious expressions",
			input: `
				export function check(unused: number, input: number) {
					let result;
					if ((input = 2)) result = isFinite(input) ? isNaN(input) : false;
					return [input, result, input == 1];
				}
			`,
			codes: [
				"eslint(no-unused-vars)",
				"eslint(no-param-reassign)",
				"eslint(no-cond-assign)",
				"eslint(no-restricted-syntax)",
				"eslint(eqeqeq)",
				"unicorn(prefer-number-properties)",
			],
		},
		{
			group: "complexity, style and performance",
			input: `
				[1, 2].forEach(n => n + 1);
				export const items = [1, 2].reduce((acc, n) => [...acc, n], []);
				export const time = new Date().getTime();
				export const array = items instanceof Array;
				export const digits = (42).toFixed();
				export const flat = [1, 2].map(x => [x]).flat();
				export const pi = 3.14159;
			`,
			codes: [
				"unicorn(no-array-for-each)",
				"oxc(no-accumulating-spread)",
				"unicorn(prefer-date-now)",
				"unicorn(no-instanceof-array)",
				"unicorn(require-number-to-fixed-digits-argument)",
				"unicorn(prefer-array-flat-map)",
				"oxc(approx-constant)",
			],
		},
		{
			group: "type, import and error checks",
			input: `
				import { writeFile, readFile } from "node:fs";
				export const files = [readFile, writeFile];
				export type TooBroad = {};
				export function fail() { throw Error("message"); }
				export function other() { throw "message"; }
			`,
			codes: [
				"eslint(sort-imports)",
				"typescript(no-empty-object-type)",
				"unicorn(throw-new-error)",
				"typescript(only-throw-error)",
			],
		},
		{
			group: "focused and skipped tests",
			input: `
				import { it } from "vitest";
				it.only("focused", () => {});
				it.skip("disabled", () => {});
			`,
			codes: ["vitest(no-focused-tests)", "vitest(no-disabled-tests)"],
		},
	])("rejects $group with the specific rule IDs", ({ input, codes }) => {
		const { status, report } = lint(input, "test/probe.test.ts");
		expect(status).toBe(1);
		expect(report).toMatchObject({
			diagnostics: expect.arrayContaining(codes.map((code) => expect.objectContaining({ code, severity: "error" }))),
		});
	});

	it("groups imports and formats with tabs", () => {
		const text = 'import {z} from "./z.js";\nimport {a} from "node:path";\nexport function example(){return [a,z]}';
		const { status, stdout } = runBun(["fmt", "--no-script", "--stdin-filepath=test/probe.ts"], text);
		expect(status).toBe(0);
		expect(stdout).toBe(
			'import { a } from "node:path";\n\nimport { z } from "./z.js";\nexport function example() {\n\treturn [a, z];\n}\n',
		);
	});

	it("wraps a list above, but not at, the original 120-column limit", () => {
		const item = "x".repeat(84);
		const fits = `export const value120 = ["${item}", "end"];`;
		const wraps = `export const value121 = ["${item}x", "end"];`;
		expect(fits).toHaveLength(120);
		const { status, stdout } = runBun(["fmt", "--no-script", "--stdin-filepath=src/probe.ts"], `${fits}\n${wraps}`);
		expect(status).toBe(0);
		expect(stdout).toBe(`${fits}\nexport const value121 = [\n\t"${item}x",\n\t"end",\n];\n`);
	});
});
