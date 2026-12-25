/**
 * オーナーだけが行う操作 (マージ、npm への公開、main やタグへの push、設定の変更) を、うっかり実行しないように止める。
 *
 * 権限の境界は GitHub 側の設定 (main の保護、専用アカウントの権限) で、これは間違いを減らすためのもの。
 * GitHub や公開に触れるコマンドは、読み切れる単純な形だけを通す。gitの別名、package.json のスクリプト、
 * 別のファイルに書いた処理の中身は見ない (docs/AUTO_DEV.md の「残る危険」)。見抜ける書き方を増やそうとしない。
 */

/** これが1つもなければ、調べずに通す */
const SENSITIVE =
	/\bgh\b|\bpush\b|send-pack|\bremote\b|\b(un)?publish\b|\bdeprecate\b|dist-tag|release-it|\bstage\b|(api|uploads)\.github\.com|registry\.npmjs\.org|\b(GH|GITHUB|GIT)_(?!AUTHOR_|COMMITTER_)\w+|\bcredential\b|\bpull\/\d+\/(head|merge)\b|\bgit\s[^\n;&|]*\bconfig\s/i;
const UNREADABLE = "読み切れない書き方";
/** 名前の途中に挟むと、上の照合をすり抜ける記号 */
const QUOTES = /['"`\\]/g;

const list = (text) => new Set(text.split(" "));

/** 引数を実行しないもの */
const INERT = list(
	"echo printf cat ls cd pwd grep rg head tail wc sort uniq cut tr diff jq mkdir cp mv rm touch test true false date basename dirname which type sleep write-output write-host get-content select-string select-object get-childitem test-path set-location get-command out-string",
);
/** 引数や手前の出力を、別のコマンドとして実行するもの */
const LAUNCHERS = list(
	"bash sh zsh dash cmd powershell pwsh xargs eval exec source . sudo env iex invoke-expression python python3 perl ruby",
);
const GIT_SAFE = list(
	"add blame branch cat-file checkout cherry-pick commit describe diff fetch for-each-ref grep log ls-files ls-remote ls-tree merge merge-base mv pull reflog reset restore rev-list rev-parse revert rm show stash status switch worktree",
);
const GH_SAFE = {
	pr: list(
		"list view checks diff status create edit comment ready close reopen",
	),
	issue: list("list view status create edit comment close reopen"),
	run: list("list view watch"),
	workflow: list("list view"),
	release: list("list view"),
	label: list("list"),
	repo: list("view list"),
	ruleset: list("list view check"),
	auth: list("status"),
	search: list("issues prs commits code repos"),
};
const GH_WRITES = /^(create|edit|comment|ready|close|reopen)$/;
const BY_SCRIPT =
	"GitHubへの直接の書き込み (自動開発では post.mjs だけを使ってください)";
const NPM_OWNER_ONLY =
	/^(publish|unpublish|deprecate|stage|dist-tags?|owner|access|token|login|adduser|release-it|gh|git|(ba|z|da)?sh|cmd|powershell|pwsh)$/i;

class Unreadable extends Error {}

/**
 * 単純なコマンドの並びに分ける。dynamic は、変数を含む単語の位置。
 * ここで読めない構文は、すべて Unreadable にする。
 */
function split(source, shell) {
	const text = shell === "bash" ? source.replace(/\\\r?\n/g, " ") : source;
	const commands = [];
	let current = { words: [], dynamic: [] };
	let word = null;
	let variable = false;
	let redirect = false;
	const endWord = () => {
		if (word === null) return;
		if (redirect) redirect = false;
		else {
			if (variable) current.dynamic.push(current.words.length);
			current.words.push(word);
		}
		word = null;
		variable = false;
	};
	const endCommand = () => {
		endWord();
		if (redirect) throw new Unreadable();
		if (current.words.length > 0) commands.push(current);
		current = { words: [], dynamic: [] };
	};
	const add = (part) => {
		word = (word ?? "") + part;
	};
	for (let i = 0; i < text.length; i++) {
		const rest = text.slice(i);
		const char = text[i];
		let match;
		if (char === "'" || char === '"') {
			const end = text.indexOf(char, i + 1);
			if (end === -1) throw new Unreadable();
			const inner = text.slice(i + 1, end);
			if (char === '"') {
				if (/`|\$\(/.test(inner)) throw new Unreadable();
				if (shell === "bash" && inner.includes("\\")) throw new Unreadable();
				if (inner.includes("$")) variable = true;
			}
			add(inner);
			i = end;
			continue;
		}
		if (word === null || /^[>&|]/.test(rest)) {
			match = rest.match(/^\d?>&\d/);
			if (match) {
				endWord();
				i += match[0].length - 1;
				continue;
			}
			match = rest.match(/^(\d?>>?|<)(?![<>(&])/);
			if (match) {
				endWord();
				redirect = true;
				i += match[0].length - 1;
				continue;
			}
		}
		if (/^(&&|\|\|)/.test(rest)) {
			endCommand();
			i++;
		} else if (/[;|\n]/.test(char)) endCommand();
		else if (/\s/.test(char)) endWord();
		else if (char === "#" && word === null) {
			const end = rest.indexOf("\n");
			i = end === -1 ? text.length : i + end - 1;
		} else if (char === "$" && !/^\$[('"]/.test(rest)) {
			variable = true;
			add(char);
		} else if (/^\{\w+\}/.test(rest)) {
			// gh api の {owner} と {repo}
			const [name] = rest.match(/^\{\w+\}/);
			add(name);
			i += name.length - 1;
		} else if (
			/[`$&<>(){}]/.test(char) ||
			(char === "\\" && shell === "bash") ||
			(shell === "powershell" && /[‘’“”–—―@]/.test(char))
		) {
			throw new Unreadable();
		} else add(char);
	}
	endCommand();
	return commands;
}

function git(args, { auto, isTag }) {
	let i = 0;
	while (args[i]?.startsWith("-")) {
		if (args[i] === "-C") i += 2;
		else if (args[i] === "--no-pager") i++;
		else return "gitの設定を変えながらの操作";
	}
	const [command, ...rest] = args.slice(i);
	if (command === "remote") {
		return rest.every((arg) => /^(-v|show|get-url|origin)$/.test(arg))
			? null
			: "リモートの変更";
	}
	// ほかの人のPRを取り込むと、このhookごと入れ替わる
	if (
		/^(fetch|pull)$/.test(command) &&
		rest.some((arg) => /\bpull\//.test(arg))
	) {
		return "ほかの人のPRの取り込み";
	}
	if (command === "config") {
		const [first = "", ...others] = rest.filter(
			(arg) => !/^--(global|local|system|worktree|show-origin)$/.test(arg),
		);
		const reads =
			/^(--get(-all|-regexp)?|--list|-l|get|list)$/.test(first) ||
			(/^\w.*\./.test(first) && others.length === 0);
		return reads ? null : "gitの設定の変更";
	}
	if (command !== "push") {
		return GIT_SAFE.has(command) ? null : `gitの${command}`;
	}
	if (auto) return BY_SCRIPT;
	const known = /^(-u|--set-upstream|-n|--dry-run|--force-with-lease)$/;
	const [remote, refspec, ...more] = rest.filter((arg) => !known.test(arg));
	const target = (refspec ?? "")
		.split(":")
		.pop()
		.replace(/^refs\/heads\//, "");
	// 送り先には必ず / を含める。含まない名前は、main やタグ (v1.0.5) と見分けられない
	const branch =
		remote === "origin" &&
		more.length === 0 &&
		/^\w[\w./-]*(:\w[\w./-]*)?$/.test(refspec ?? "") &&
		/^\w[\w.-]*(\/\w[\w.-]*)+$/.test(target) &&
		!/^(refs|tags|heads|remotes)\//.test(target) &&
		!refspec.split(":").some(isTag);
	return branch
		? null
		: "mainやタグ、または送り先が決まらないpush (git push origin <名前>/<内容> の形なら実行できます)";
}

function ghApi(args) {
	if (args.some((arg) => /graphql/.test(arg))) {
		return "GraphQL (読むだけなら REST か gh pr view を使ってください)";
	}
	const methods = args.filter((arg) => /^(-X|--method)/.test(arg));
	const reads =
		methods.length === 1 && args[args.indexOf(methods[0]) + 1] === "GET";
	// -f や --input があると、既定で書き込みになる
	const sends = args.some((arg) =>
		/^(-[XfFH]|--(method|field|raw-field|input|header))/.test(arg),
	);
	return sends && !reads ? "gh api での書き込み" : null;
}

function gh(args, auto) {
	if (args.length === 0 || args[0] === "--version") return null;
	const [group, action, ...rest] = args;
	if (group === "api") return ghApi(args.slice(1));
	if (!GH_SAFE[group]?.has(action)) return `gh ${group} ${action ?? ""}`.trim();
	if (group === "auth" && rest.length > 0) return "ログイン情報の表示";
	const writes = GH_WRITES.test(action);
	if (writes && auto) return BY_SCRIPT;
	// 既定のリポジトリ以外は、-R=... や -Ro/r のような書き方も含めて止める
	const elsewhere = rest.some(
		(arg, i) =>
			/^(-R|--repo)/.test(arg) &&
			!(
				arg === "--repo=user6m/home-pruner" ||
				(/^(-R|--repo)$/.test(arg) && rest[i + 1] === "user6m/home-pruner")
			),
	);
	return writes && elsewhere ? "ほかのリポジトリへの書き込み" : null;
}

function check({ words, dynamic }, context) {
	const start = words.findIndex((word) => !/^\w+=/.test(word));
	const settings = start === -1 ? words : words.slice(0, start);
	if (settings.some((word) => SENSITIVE.test(word))) {
		return "GitHubやgitのログイン先を変える操作";
	}
	if (start === -1) return null;
	if (dynamic.includes(start)) return UNREADABLE;
	const program = words[start]
		.split(/[\\/]/)
		.pop()
		.toLowerCase()
		.replace(/\.(exe|cmd|bat|ps1)$/, "");
	const args = words.slice(start + 1);
	if (INERT.has(program)) return null;
	if (LAUNCHERS.has(program)) return "ほかのコマンドを挟んだ操作";
	if (program === "node") {
		return /^[^-].*\.m?js$/.test(args[0] ?? "")
			? null
			: "ほかのコマンドを挟んだ操作";
	}
	if (!SENSITIVE.test(words.join(" "))) return null;
	if (dynamic.length > 0) return UNREADABLE;
	if (program === "git") return git(args, context);
	if (program === "gh") return gh(args, context.auto);
	if (program === "orca" && args[0] === "orchestration") return null;
	if (/^(npm|pnpm|yarn|npx|bun|bunx|corepack)$/.test(program)) {
		const owner = args.some(
			(arg) =>
				NPM_OWNER_ONLY.test(arg) || (/\s/.test(arg) && SENSITIVE.test(arg)),
		);
		return owner ? "npmへの公開" : null;
	}
	return `${program}を通した、GitHubか公開に触れる操作`;
}

/**
 * @param auto 自動開発の作業フォルダか。GitHub への書き込みを、固定のスクリプト経由だけにする
 * @param isTag ローカルにある、その名前のタグか
 * @returns 止めるべき操作ならその名前、問題なければ null
 */
export function blockedCommand(
	command,
	shell = "bash",
	auto = false,
	isTag = () => false,
) {
	const plain = command.replace(QUOTES, "");
	if (!SENSITIVE.test(command) && !SENSITIVE.test(plain)) return null;
	try {
		for (const part of split(command, shell)) {
			const found = check(part, { auto, isTag });
			if (found) return found;
		}
		return null;
	} catch (error) {
		if (error instanceof Unreadable) return UNREADABLE;
		throw error;
	}
}

/** GitHub の MCP ツールは、読むものだけを通す */
export function blockedTool(tool) {
	const [, server, name] = tool.match(/^mcp__(.+?)__(.+)$/) ?? [];
	if (!name) return null;
	if (/merge_pull_request|auto_merge/.test(name)) return "PRのマージ";
	if (!/github/i.test(server)) return null;
	return /^(get|list|search)_|_read$/.test(name) ? null : "GitHubの書き込み";
}
