/** 自動開発のスクリプトが共有する、GitHub の読み書きと「誰の発言か」の見分け方 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const OWNER = "user6m";
export const REPO = "user6m/home-pruner";
export const MARK = "<!-- auto-dev -->";
export const LOG_TITLE = "自動開発 運用ログ";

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

/** このリポジトリに書き込める人の投稿か。書き込めるのは、オーナーと自動開発の専用アカウントだけ */
export const trusted = (item) =>
	["OWNER", "COLLABORATOR"].includes(item.author_association);

/** 自動開発が書いたもの */
export const isOurs = (item) =>
	trusted(item) && (item.body ?? "").includes(MARK);

/**
 * オーナーの指示として扱う文章。指示でなければ null。
 * 目印、役の名前、Claude の署名のどれかがあれば、オーナーの発言ではない。引用された文章も指示に含めない。
 */
export function ownerWords(comment) {
	const body = comment.body ?? "";
	if (comment.user?.login !== OWNER || body.includes(MARK)) return null;
	if (comment.performed_via_github_app?.slug === "claude") return null;
	const text = body
		.split(/\r?\n/)
		.filter((line) => !/^\s*>/.test(line))
		.join("\n")
		.trim();
	if (Object.values(ROLES).some((role) => text.startsWith(`[${role}]`))) {
		return null;
	}
	if (/Generated (by|with) \[Claude Code\]/.test(text)) return null;
	return text || null;
}

function gh(args, input) {
	return JSON.parse(
		execFileSync("gh", ["api", ...args], {
			input,
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
		}),
	);
}

export const read = (path) => gh([`repos/${REPO}/${path}`]);
export const readAll = (path) =>
	gh(["--paginate", "--slurp", `repos/${REPO}/${path}`]).flat();
export const write = (method, path, body) =>
	gh(
		["-X", method, `repos/${REPO}/${path}`, "--input", "-"],
		JSON.stringify(body),
	);

/** 専用アカウントの名前。オーナーのログインで書き込むと、指示と見分けられなくなるので止める */
export function machineAccount() {
	const { login } = gh(["user"]);
	if (login === OWNER) {
		throw new Error(
			`${OWNER} のログインになっている。専用アカウントの設定 (GH_CONFIG_DIR) を確かめる`,
		);
	}
	return login;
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
