// オーナーの承認の代わりになる操作を、Claude が実行する前に止める PreToolUse hook。判定は owner-only.mjs。
import {
	blockedOperation,
	blockedPowerShell,
	blockedTool,
} from "./owner-only.mjs";

try {
	let raw = "";
	for await (const chunk of process.stdin) raw += chunk;
	const { tool_name: tool, tool_input: input } = JSON.parse(raw);
	const judge = {
		Bash: () => blockedOperation(input.command),
		PowerShell: () => blockedPowerShell(input.command),
	}[tool];
	const operation = judge ? judge() : blockedTool(tool, input);
	if (operation) {
		console.error(
			`止めました: ${operation}。オーナーだけが行う操作です。別の方法で実行しようとせず、必要ならオーナーに依頼してください (docs/AUTO_DEV.md)。`,
		);
		process.exitCode = 2;
	}
} catch (error) {
	// 終了コード 2 以外の失敗は「止めない」と解釈されるので、判定できないときも止める
	console.error(`操作を判定できないので止めました: ${error.message}`);
	process.exitCode = 2;
}
