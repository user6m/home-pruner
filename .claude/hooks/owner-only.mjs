// オーナーだけが行う操作 (マージ、npm への公開、main やタグへの push、着手の許可など) かどうかを判定する。
// 意図的に隠した操作までは見つけられない (docs/AUTO_DEV.md の「残るリスク」)。
import { name, parse, SHELLS } from "./shell-parser.mjs";

/** 引数を実行しないコマンド。引数に git などの語が出てきても、操作とはみなさない */
const INERT = new Set(
	"echo printf cat ls cd grep rg sed awk head tail wc sort diff mkdir touch rm cp mv test [ which type".split(
		" ",
	),
);
const REGISTRY_WRITES = new Set(
	"publish unpublish deprecate dist-tag dist-tags token login adduser owner access stage trust".split(
		" ",
	),
);

/** 止めるべき操作ならその名前、問題なければ null */
export function blockedOperation(command) {
	for (const words of parse(command)) {
		const first = words.find((word) => !/^\w+=/.test(word));
		if (!first || INERT.has(name(first))) continue;
		// env や npx などを挟む書き方は多いので、先頭に限らず並びの中から探す
		for (const [i, word] of words.entries()) {
			const found = check(name(word), words.slice(i + 1));
			if (found) return found;
		}
	}
	return null;
}

/** PowerShell は文法が違い、同じ読み方では見落とす。関係する語があれば、読み取りでも Bash に回してもらう */
export function blockedPowerShell(command) {
	return /\bgh\b|\bgit\b[^\n]*\bpush\b|\bpublish\b|\brelease-it\b|api\.github\.com|registry\.npmjs/i.test(
		command.replaceAll("`", ""),
	)
		? "PowerShell での GitHub・push・公開の操作 (Bash ツールなら、許可された操作は実行できます)"
		: null;
}

/** GitHub の MCP サーバーのツール */
export function blockedTool(tool, input) {
	if (/merge_pull_request|auto_merge/.test(tool)) return "PRのマージ";
	if (/run_workflow|actions_run_trigger|rerun_/.test(tool)) {
		return "ワークフローの実行";
	}
	if (/push_files|create_or_update_file|delete_file/.test(tool)) {
		return !input?.branch || isMain(input.branch) ? "mainの書き換え" : null;
	}
	if (/issue_write|create_issue|update_issue/.test(tool) && input?.labels) {
		return "ラベルの変更";
	}
	return null;
}

function check(program, args) {
	if (program === "eval") return blockedOperation(args.join(" "));
	if (SHELLS.has(program)) {
		const flag = args.findIndex((arg) => /^-\w*c$/.test(arg));
		return flag === -1 ? null : blockedOperation(args[flag + 1] ?? "");
	}
	if (/^(powershell|pwsh)$/i.test(program)) {
		return blockedPowerShell(args.join(" "));
	}
	if (program === "git") return git(args);
	if (program === "gh") return gh(args);
	if (program === "curl") return curl(args);
	if (program === "release-it") return "リリース";
	if (["npm", "pnpm", "yarn", "bun"].includes(program)) return registry(args);
	return null;
}

function registry(args) {
	// --dry-run も false を付ければ公開されるので、例外にしない (中身の確認は npm pack --dry-run でできる)。
	// オプションの値と区別できないので、どの位置にあっても止める。-m "publish" のような文は別の単語にならない
	const found = args.find((arg) => REGISTRY_WRITES.has(arg));
	return found ? `npm レジストリの操作 (${found})` : null;
}

function git(args) {
	const start = args.findIndex(
		(arg, i) => !arg.startsWith("-") && !["-C", "-c"].includes(args[i - 1]),
	);
	const [command, ...rest] = start === -1 ? [] : args.slice(start);
	const [first, second, third] = positionals(rest, []);
	// 外部の人のコードを取り込むと、hook やテストを通じて実行されうる
	const outside =
		(["fetch", "pull"].includes(command) &&
			(/:|^\.{0,2}\//.test(first ?? "") ||
				rest.some((arg) => /\bpull\/\S+\/(head|merge)\b/.test(arg)))) ||
		(command === "remote" &&
			["add", "set-url"].includes(first) &&
			second &&
			third);
	if (outside) return "外部のコードの取り込み";
	if (command !== "push") return null;
	if (rest.some((arg) => ["--all", "--mirror", "--branches"].includes(arg))) {
		return "全ブランチのpush";
	}
	if (rest.some((arg) => ["--tags", "--follow-tags"].includes(arg))) {
		return "タグのpush";
	}
	const [, ...refspecs] = positionals(rest, ["-o", "--push-option"]);
	const targets = refspecs.map((ref) =>
		branchName(ref.replace(/^\+/, "").split(":").pop()),
	);
	if (targets.includes("main")) return "mainへのpush";
	if (
		refspecs.includes("tag") ||
		targets.some((t) => /^(refs\/)?tags\/|^v?\d+\.\d+/.test(t))
	) {
		return "タグのpush";
	}
	// 省略や変数の送り先は、実行するまで分からない。名前だと分かるものだけを通す
	const clear = targets.every((t) => t !== "HEAD" && /^\w[\w./-]*$/.test(t));
	return targets.length > 0 && clear
		? null
		: "送り先のブランチ名を書かないpush (git push origin <ブランチ名> なら実行できます)";
}

function gh(args) {
	const [group, action] = positionals(args, [
		"-R",
		"--repo",
		"--hostname",
		"-X",
		"--method",
		"-H",
		"--header",
		"-q",
		"--jq",
		"-t",
		"--template",
	]);
	const reads = ["list", "view", "download", "status", "diff", "checks"];
	if (group === "pr" && action === "merge") return "PRのマージ";
	if (group === "pr" && action === "checkout") return "外部のコードの取り込み";
	if (group === "run" && ["rerun", "cancel", "delete"].includes(action)) {
		return "ワークフローの再実行や取り消し";
	}
	if (group === "workflow" && !reads.includes(action)) {
		return "ワークフローの実行";
	}
	if (group === "release" && !reads.includes(action)) return "リリース";
	if (
		["secret", "variable", "ruleset", "repo"].includes(group) &&
		!["check", "clone", ...reads].includes(action)
	) {
		return "リポジトリの設定の変更";
	}
	if (
		(group === "label" && !reads.includes(action)) ||
		(["issue", "pr"].includes(group) &&
			["create", "edit"].includes(action) &&
			args.some((arg) => /^(-l|--(add-|remove-)?label)/.test(arg)))
	) {
		return "ラベルの変更";
	}
	if (group !== "api") return null;
	const path = args
		.map((arg) => arg.replace(/^https:\/\/api\.github\.com/, ""))
		.find((arg) => /^\/?(repos\/|graphql$)/.test(arg));
	if (!path) return null;
	const fields = args.join(" ");
	const sends = args.some((arg) =>
		/^(-f|-F|--field|--raw-field|--input)/.test(arg),
	);
	if (path.endsWith("graphql")) {
		// ファイルや標準入力から渡すと、中身を確かめられない
		return /\bmutation\b|=@|--input/.test(fields)
			? "GraphQLでの書き込み"
			: null;
	}
	const method = option(args, "-X", "--method") ?? (sends ? "POST" : "GET");
	return rest(path.split("?")[0], method.toUpperCase(), args);
}

function curl(args) {
	const url = args.find((arg) =>
		/^https:\/\/(api\.github\.com|registry\.npmjs\.org)\//.test(arg),
	);
	if (!url) return null;
	const sends = args.some((arg) => /^(-d|--data|--json|-T|--upload)/.test(arg));
	const method = (
		option(args, "-X", "--request") ?? (sends ? "POST" : "GET")
	).toUpperCase();
	if (url.includes("registry.npmjs.org")) {
		return method === "GET" ? null : "npm レジストリの操作";
	}
	const path = url.replace("https://api.github.com", "").split("?")[0];
	if (path === "/graphql") return "GraphQLでの書き込み";
	return rest(path, method, args);
}

/** GitHub の REST API への書き込み */
function rest(path, method, args) {
	if (method === "GET") return null;
	const fields = args.join(" ");
	if (/\/pulls\/[^/]+\/merge$|\/ccr\/auto_merge$/.test(path)) {
		return "PRのマージ";
	}
	if (/\/merges$/.test(path)) return "ブランチのマージ";
	if (/\/dispatches$/.test(path)) return "ワークフローの実行";
	if (/\/pending_deployments$|\/deployment_protection_rule$/.test(path)) {
		return "公開の承認";
	}
	if (/\/actions\/(runs|jobs)\//.test(path)) {
		return "ワークフローの再実行や取り消し";
	}
	if (/\/releases(\/|$)/.test(path)) return "リリース";
	if (/\/git\/refs\/heads\/main$/.test(path)) return "mainの書き換え";
	if (/\/git\/refs(\/tags\/|$)/.test(path) && /tags\//.test(path + fields)) {
		return "タグの作成や変更";
	}
	if (
		/\/(rulesets|environments|secrets|variables|protection|permissions|hooks|keys|collaborators)(\/|$)/.test(
			path,
		) ||
		/^\/?repos\/[^/]+\/[^/]+$/.test(path)
	) {
		return "リポジトリの設定の変更";
	}
	if (
		/\/labels(\/|$)/.test(path) ||
		args.some((arg) =>
			/^(-f|-F|--field=|--raw-field=)?labels(\[\])?=/.test(arg),
		)
	) {
		return "ラベルの変更";
	}
	if (/\/contents\//.test(path)) {
		const branch = fields.match(
			/\bbranch["']?\s*[=:]\s*["']?([^\s"',}]+)/,
		)?.[1];
		if (!branch || isMain(branch)) return "mainの書き換え";
	}
	return null;
}

/** 値を取るオプションとその値を除いた、位置で決まる引数 */
function positionals(args, valued) {
	const found = [];
	for (let i = 0; i < args.length; i++) {
		if (valued.includes(args[i])) i++;
		else if (!args[i].startsWith("-")) found.push(args[i]);
	}
	return found;
}

function option(args, ...names) {
	for (const [i, arg] of args.entries()) {
		if (names.includes(arg)) return args[i + 1] ?? "";
		const match = names.find((n) =>
			n.startsWith("--") ? arg.startsWith(`${n}=`) : arg.startsWith(n),
		);
		if (match) return arg.slice(match.length).replace(/^=/, "");
	}
	return undefined;
}

function branchName(ref) {
	return ref.replace(/^(refs\/)?heads\//, "");
}

function isMain(branch) {
	return branchName(branch) === "main";
}
