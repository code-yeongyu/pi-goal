import { relative, sep } from "node:path";

// Keep the original scanner's exclusions local to this plugin. Bun's native
// checks still apply to source files in these directories.
const ignoredDirectories = new Set([
	".git",
	".hg",
	".svn",
	".next",
	".nuxt",
	".turbo",
	".yarn",
	"coverage",
	"dist",
	"build",
	"node_modules",
]);

// Bun supplies the parsed tokens (without trivia) and comments separately.
type Token = { value: string };
type RuleContext = {
	filename: string;
	sourceCode: {
		getTokens(node: unknown): Token[];
		getAllComments(): Token[];
	};
	report(diagnostic: { node: Token; message: string }): void;
};

function rule(check: (context: RuleContext, program: unknown) => void) {
	return {
		create(context: RuleContext) {
			if (/\.d\.[cm]?ts$/.test(context.filename)) return {};
			const parts = relative(process.cwd(), context.filename).split(sep);
			if (parts.some((part) => ignoredDirectories.has(part))) return {};
			return { Program: (program: unknown) => check(context, program) };
		},
	};
}

function forbidDirective(directive: string) {
	return rule((context) => {
		for (const node of context.sourceCode.getAllComments()) {
			if (node.value.includes(directive)) {
				context.report({ node, message: `Remove \`${directive}\` and fix the underlying type error.` });
			}
		}
	});
}

function forbidAssertion(target: string, message: string) {
	return rule((context, program) => {
		// Match the first token, not just a bare type: `as ((unknown)[])` also counts.
		let afterAs = false;
		for (const node of context.sourceCode.getTokens(program)) {
			if (afterAs && node.value === "(") continue;
			if (afterAs && node.value === target) context.report({ node, message });
			afterAs = node.value === "as";
		}
	});
}

export default {
	meta: { name: "no-excuse" },
	rules: {
		"no-any-assertion": forbidAssertion("any", "Replace this assertion with real narrowing or validation."),
		"no-unknown-assertion": forbidAssertion(
			"unknown",
			"Do not use `unknown` as an assertion target. Narrow the value instead.",
		),
		"no-ts-ignore": forbidDirective("@ts-ignore"),
		"no-ts-expect-error": forbidDirective("@ts-expect-error"),
		"no-enum": rule((context, program) => {
			for (const node of context.sourceCode.getTokens(program)) {
				if (node.value === "enum")
					context.report({ node, message: "Replace enum with a literal union or discriminated union." });
			}
		}),
	},
};
