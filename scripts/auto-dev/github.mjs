/**
 * 自動開発のスクリプトが共有する、GitHub の読み書きと「誰の発言か」の見分け方。
 *
 * 専用アカウントのログインは、ここから呼ぶ gh だけに渡す。自動開発の Claude、ビルド、テスト、別のAIには渡さない。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const OWNER = "user6m";
export const REPO = "user6m/home-pruner";
export const MARK = "<!-- auto-dev -->";
export const LOG_TITLE = "自動開発 運用ログ";
/** このファイルがあるリポジトリの場所 */
export const HERE = fileURLToPath(new URL("../..", import.meta.url));

export const ROLES = {
	organizer: "🧹整理するPO",
	careful: "🛟慎重なPO",
	newcomer: "🌱初めてのPO",
	maintainer: "🔧保守するPO",
	designer: "🎨デザイナー",
	chair: "⚖️議長",
	implementer: "🛠️実装者",
	reviewer: "📝レビュー役",
	second: "🔎別のAIのレビュー役",
	tester: "🧪操作テスター",
	security: "🔒セキュリティ審査役",
	legal: "📜法務レビュー役",
};

/** このリポジトリに書き込める人の投稿か */
export const trusted = (item) =>
	["OWNER", "COLLABORATOR"].includes(item.author_association);

/** 専用アカウントが、post.mjs か log.mjs で書いたもの */
export const isOurs = (item, account) =>
	item.user?.login === account && (item.body ?? "").includes(MARK);

/** 囲みを読み分けられず、どこまでがオーナーの言葉か決められない発言。指示には数えない */
export const UNCLEAR = Symbol("unclear");

/**
 * 引用とコードブロックを除いた文章。引用は、記号のない続きの行も、空行まで含めて除く。
 * 囲みは行の先頭から始まるものだけを読む。リストの中、閉じ忘れ、HTMLの囲みは UNCLEAR
 */
export function withoutQuotes(body) {
	const kept = [];
	let fence = null;
	let quoted = false;
	for (const line of body.split(/\r?\n/)) {
		const mark = line.match(/^(`{3,}(?!.*`)|~{3,})/)?.[1];
		if (fence) {
			const end = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/)?.[1];
			if (end?.startsWith(fence)) fence = null;
		} else if (/^\s*([-*+]\s+|\d+[.)]\s+)*>/.test(line)) quoted = true;
		else if (line.trim() === "") {
			quoted = false;
			kept.push("");
		} else if (mark) {
			fence = mark;
			quoted = false;
		} else if (/`{3}|~{3}|<(blockquote|pre|code)\b/i.test(line)) return UNCLEAR;
		else if (!quoted && !/^( {4}|\t)/.test(line)) kept.push(line);
	}
	return fence ? UNCLEAR : kept.join("\n").trim();
}

/** オーナーの指示として扱う文章。目印、役の名前、Claude の署名があるものや、引用だけのものは null。読み分けられなければ UNCLEAR */
export function ownerWords(comment) {
	const body = comment.body ?? "";
	if (comment.user?.login !== OWNER || body.includes(MARK)) return null;
	if (comment.performed_via_github_app?.slug === "claude") return null;
	const isRole = (role) => body.trimStart().startsWith(`[${role}]`);
	if (Object.values(ROLES).some(isRole)) return null;
	const text = withoutQuotes(body);
	if (text === UNCLEAR) return UNCLEAR;
	if (/Generated (by|with) \[Claude Code\]/.test(text)) return null;
	return text || null;
}

const inActions = () => process.env.GITHUB_ACTIONS === "true";

/** 自動開発のPCにだけあるフォルダ。承認済みのコピー (approved)、ログインの場所、今の回の記録が入る */
export function stateDir() {
	// 普段は、承認済みのコピーの隣。ビルドやテストに場所を教えないよう、環境変数では渡さない (変数はテスト用)
	return process.env.AUTO_DEV_DIR ?? join(HERE, "..");
}

const settings = () =>
	JSON.parse(readFileSync(join(stateDir(), "login.json"), "utf8"));

/** 専用アカウントのログインだけを使う環境。main の承認済みのコピーから動かしたときにだけ作れる */
export function loginEnv() {
	if (inActions()) return process.env;
	const approved = join(stateDir(), "approved");
	if (
		!existsSync(approved) ||
		realpathSync.native(HERE) !== realpathSync.native(approved)
	) {
		throw new Error("承認済みのコピー (../approved) のスクリプトを使う");
	}
	const env = Object.entries(process.env).filter(
		([key]) => !/^(GH|GITHUB|GIT)_/i.test(key),
	);
	return {
		...Object.fromEntries(env),
		GH_CONFIG_DIR: settings().ghConfigDir,
		GH_PROMPT_DISABLED: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_TERMINAL_PROMPT: "0",
	};
}

export const ghText = (args, input) =>
	execFileSync("gh", args, {
		input,
		env: loginEnv(),
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		timeout: 30_000,
	});
const api = (args, input) =>
	JSON.parse(ghText(["api", "--hostname", "github.com", ...args], input));

export const read = (path) => api([`repos/${REPO}/${path}`]);
export const readAll = (path) =>
	api(["--paginate", "--slurp", `repos/${REPO}/${path}`]).flat();
/** 読むためだけに使う。REST では分からない、最後に編集した人などを調べる */
export const graphql = (query, variables) =>
	api(["graphql", "--input", "-"], JSON.stringify({ query, variables })).data;

/** 専用アカウントの名前。違うログインや、違うリポジトリなら止める。書き込む直前に毎回呼ぶ */
export function machineAccount() {
	const { account } = settings();
	const { login } = api(["user"]);
	if (account === OWNER || login !== account) {
		throw new Error(`専用アカウントではなく ${login} でログインしている`);
	}
	const { full_name: name } = api([`repos/${REPO}`]);
	if (name !== REPO) throw new Error(`書き込む先が違う: ${name}`);
	return login;
}

export function write(method, path, body) {
	if (!inActions()) machineAccount();
	return api(
		["-X", method, `repos/${REPO}/${path}`, "--input", "-"],
		JSON.stringify(body),
	);
}

export const findLog = (issues) =>
	issues.find(
		(issue) =>
			!issue.pull_request && issue.title === LOG_TITLE && trusted(issue),
	) ?? null;

/** コマンドとして呼ばれたときだけ動かす */
export function run(url, main) {
	if (url !== pathToFileURL(process.argv[1] ?? "").href) return;
	try {
		main(...process.argv.slice(2));
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
