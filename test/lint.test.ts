import { spawn } from "node:child_process";
import { once } from "node:events";
import { json } from "node:stream/consumers";

import { describe, expect, it } from "vitest";

async function lint(input: string, filename = "test/probe.ts") {
	const child = spawn(
		"bun",
		["lint", "--no-script", "--no-inline-config", "--stdin", `--stdin-filename=${filename}`, "--format=json"],
		{ stdio: ["pipe", "pipe", "inherit"], timeout: 5_000 },
	);
	child.stdin.end(input);
	const [report] = await Promise.all([json(child.stdout), once(child, "close")]);
	return { status: child.exitCode, report };
}

describe("Bun lint configuration", () => {
	it("reports the original no-excuse violations at their token positions", async () => {
		const { status, report } = await lint(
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

	it("fails on a custom rule alone even with an inline suppression", async () => {
		const { status, report } = await lint(
			"// eslint-disable-next-line no-excuse/no-unknown-assertion\nexport const b = 1 as unknown as string;",
		);
		expect(status).toBe(1);
		expect(report).toMatchObject({ diagnostics: [{ code: "no-excuse(no-unknown-assertion)", severity: "error" }] });
	});

	it("keeps declaration files outside the no-excuse rules", async () => {
		const { status, report } = await lint("export declare enum E { X }", "test/probe.d.ts");
		expect(report).toMatchObject({ diagnostics: [] });
		expect(status).toBe(0);
	});

	it("rejects explicit any, non-null assertions, mutable constants, value imports of types and floating promises", async () => {
		const { status, report } = await lint(`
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

	it("accepts ordinary type annotations and ignores directive-like text in strings", async () => {
		const { status, report } = await lint(`
			export const example = "// @ts-ignore /* @ts-expect-error */ enum as any as unknown" as const;
			export function identity(value: unknown) { return value; }
		`);
		expect(report).toMatchObject({ diagnostics: [] });
		expect(status).toBe(0);
	});
});
