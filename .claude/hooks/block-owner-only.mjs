// オーナーだけが行う操作を、Claude が実行する前に止める PreToolUse hook。判定は owner-only.mjs。
// 自動開発の作業フォルダでは、main の承認済みのコピーから、引数 auto を付けて呼ぶ。
import { spawnSync } from "node:child_process";
import { blockedCommand, blockedTool } from "./owner-only.mjs";

const SHELLS = { Bash: "bash", Monitor: "bash", PowerShell: "powershell" };

try {
	let raw = "";
	for await (const chunk of process.stdin) raw += chunk;
	const { tool_name: tool, tool_input: input, cwd } = JSON.parse(raw);
	const isTag = (name) =>
		spawnSync("git", ["show-ref", "--verify", "-q", `refs/tags/${name}`], {
			cwd,
		}).status === 0;
	const operation = SHELLS[tool]
		? blockedCommand(
				input.command ?? "",
				SHELLS[tool],
				process.argv[2] === "auto",
				isTag,
			)
		: blockedTool(tool);
	if (operation) {
		console.error(
			[
				`止めました: ${operation}。`,
				"マージ、公開、mainやタグへのpush、設定の変更はオーナーだけが行います。別の方法を探さず、オーナーに頼んでください (docs/AUTO_DEV.md)。",
				"それ以外の操作なら、変数、$( )、ヒアドキュメントを使わず、1つずつ単純な形で実行してください。長い文章はファイルに書き、git commit -F や post.mjs で渡してください。",
			].join("\n"),
		);
		process.exitCode = 2;
	}
} catch (error) {
	// 終了コード 2 以外の失敗は「止めない」と解釈されるので、判定できないときも止める
	console.error(`操作を判定できないので止めました: ${error.message}`);
	process.exitCode = 2;
}
