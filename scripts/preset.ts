// Recommended checks without a direct Bun 1.5 rule. Use Bun's existing AST;
// never load a second parser or evaluate the source being linted.
type Node = {
	type: string;
	parent?: Node;
	name?: string;
	value?: unknown;
	static?: boolean;
	computed?: boolean;
	operator?: string;
	left?: Node;
	right?: Node;
	callee?: Node;
	property?: Node;
	arguments?: Node[];
	params?: Node[];
	body?: Node | Node[];
	argument?: Node;
	async?: boolean;
	generator?: boolean;
};

type Context = { report(problem: { node: Node; message: string }): void };

function method(node: Node | undefined) {
	if (node?.type !== "CallExpression" || node.callee?.type !== "MemberExpression") return;
	const property = node.callee.property;
	return node.callee.computed ? property?.value : property?.name;
}

function mismatchedCase(call: Node | undefined, literal: Node | undefined) {
	const text = literal?.value;
	if (typeof text !== "string") return false;
	switch (method(call)) {
		case "toLowerCase":
			return text.toLowerCase() !== text;
		case "toUpperCase":
			return text.toUpperCase() !== text;
		default:
			return false;
	}
}

function hasStaticReceiver(node: Node): boolean {
	for (let parent = node.parent; parent; parent = parent.parent) {
		// Arrows capture `this`; ordinary nested functions introduce a new receiver.
		switch (parent.type) {
			case "FunctionDeclaration":
				return false;
			case "FunctionExpression":
				return parent.parent?.type === "MethodDefinition" && parent.parent.static === true;
			case "PropertyDefinition":
				return parent.static === true;
			case "StaticBlock":
				return true;
		}
	}
	return false;
}

export default {
	meta: { name: "preset" },
	rules: {
		"no-flat-map-identity": {
			create(context: Context) {
				return {
					CallExpression(node: Node) {
						if (method(node) !== "flatMap") return;
						const fn = node.arguments?.[0];
						if (fn?.type !== "ArrowFunctionExpression" && fn?.type !== "FunctionExpression") return;
						const param = fn.params?.[0];
						if (fn.async || fn.generator || param?.type !== "Identifier") return;
						let result = fn.body;
						if (Array.isArray(result)) return;
						if (result?.type === "BlockStatement") {
							const statements = result.body;
							if (!Array.isArray(statements) || statements.length !== 1) return;
							if (statements[0]?.type !== "ReturnStatement") return;
							result = statements[0].argument;
						}
						if (result?.type === "Identifier" && result.name === param.name) {
							context.report({ node, message: "Use flat() instead of flatMap with an identity callback." });
						}
					},
				};
			},
		},
		"no-string-case-mismatch": {
			create(context: Context) {
				return {
					BinaryExpression(node: Node) {
						if (!["==", "===", "!=", "!=="].includes(node.operator ?? "")) return;
						if (mismatchedCase(node.left, node.right) || mismatchedCase(node.right, node.left)) {
							context.report({ node, message: "Match the literal to the case conversion." });
						}
					},
				};
			},
		},
		"no-this-in-static": {
			create(context: Context) {
				return {
					ThisExpression(node: Node) {
						if (hasStaticReceiver(node))
							context.report({ node, message: "Use the class name in static members." });
					},
				};
			},
		},
	},
};
