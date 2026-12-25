/**
 * コードを見せずに home-pruner を操作してもらうための、小さなMCPサーバー (.mcp.json から起動する)。
 * 企画の役と操作テスターは、この道具だけを使う。動かすのは、毎回作り直す一時リポジトリの中だけ。
 */
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import { Sandbox } from "./lib/sandbox.mjs";

const KEYS = { up: "\x1b[A", down: "\x1b[B", enter: "\r", "ctrl+c": "\x03" };
const TOOL = {
	name: "try_home_pruner",
	description:
		"使い捨てのGitリポジトリで home-pruner を起動し、キーを順に押した画面と、実行の前後のブランチを返す。毎回、新しいリポジトリから始まる。▶ は今選んでいる行。色は省く。",
	inputSchema: {
		type: "object",
		properties: {
			keys: {
				type: "array",
				items: { type: "string" },
				description:
					"押すキー。up, down, enter, ctrl+c か、1文字のキー (例: f)。最後に自動で終了する",
			},
			branches: {
				type: "array",
				items: {
					type: "object",
					properties: {
						name: { type: "string" },
						merged: { type: "boolean", description: "mainに取り込み済みか" },
					},
					required: ["name", "merged"],
				},
				description: "mainのほかに用意するブランチ。省くと3つ用意する",
			},
			current: {
				type: "string",
				description: "起動するときにいるブランチ。省くとmain",
			},
			rows: { type: "integer", description: "画面の行数。省くと24" },
		},
		required: ["keys"],
	},
};

const REVERSE = "\x1b[7m";

function plain(screen, repo) {
	const text = screen
		.replaceAll(repo.replaceAll("\\", "/"), "(一時リポジトリ)")
		.split("\n")
		// 反転した行は今選んでいる行。最後のキーの案内も反転から始まるので除く
		.map((line) =>
			line.startsWith(REVERSE) && !line.startsWith(`${REVERSE}^C`)
				? `▶ ${line}`
				: line,
		)
		.join("\n");
	return stripVTControlCharacters(text).trim();
}

async function tryKeys({ keys, branches, current, rows = 24 }) {
	const codes = keys.map((key) => {
		const code = KEYS[key.toLowerCase()] ?? key;
		if (!(key.toLowerCase() in KEYS) && [...key].length !== 1) {
			throw new Error(`知らないキー: ${key}`);
		}
		return code;
	});
	const sandbox = new Sandbox({ branches, current });
	try {
		const names = () => Object.keys(sandbox.branches()).join(", ");
		const before = names();
		const screens = await sandbox.press(codes, { rows, quiet: 500 });
		const steps = screens.map((screen, i) =>
			[
				i === 0 ? "## 起動した画面" : `## ${i}. ${keys[i - 1]} を押した画面`,
				screen === null
					? "(画面は変わらないか、終了した)"
					: plain(screen, sandbox.repo),
			].join("\n"),
		);
		return [
			...steps,
			`## 実行前のブランチ\n${before}`,
			`## 実行後のブランチ\n${names()}`,
		].join("\n\n");
	} finally {
		sandbox.remove();
	}
}

async function respond({ method, params }) {
	if (method === "initialize") {
		return {
			protocolVersion: params.protocolVersion,
			capabilities: { tools: {} },
			serverInfo: { name: "terminal", version: "1.0.0" },
		};
	}
	if (method === "ping") return {};
	if (method === "tools/list") return { tools: [TOOL] };
	if (method === "tools/call" && params.name === TOOL.name) {
		try {
			const text = await tryKeys(params.arguments);
			return { content: [{ type: "text", text }] };
		} catch (error) {
			const text = `動かせませんでした: ${error.message}`;
			return { content: [{ type: "text", text }], isError: true };
		}
	}
	return null;
}

for await (const line of createInterface({ input: process.stdin })) {
	if (!line.trim()) continue;
	const request = JSON.parse(line);
	if (request.id === undefined) continue;
	const result = await respond(request);
	const body = result
		? { result }
		: { error: { code: -32601, message: "Method not found" } };
	console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...body }));
}
