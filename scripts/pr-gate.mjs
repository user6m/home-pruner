/**
 * PR が「ブランチの削除に関わる変更」かを判定し、自動開発のPRが決まりを守っているかを確かめる (pr-gate.yml から呼ぶ)。
 *
 * マージするのはいつもオーナーなので、これは承認の代わりではなく、見落としを防ぐためのもの。
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { compareVersions } from "./release-check.mjs";

const AUTO_BRANCH = /^claude\/auto-/;
const RELEASE_BRANCH = /^claude\/release-v(\d+\.\d+\.\d+)$/;

/** 削除の対象や操作に影響しないと分かっているもの。ここにない src/ のファイルは、削除に関わるとみなす */
const UNRELATED_TO_DELETION = [
	/^src\/modules\/(checkForUpdate|config|getPackageInfo|printErrorAndSetExitCode)(\.test)?\.ts$/,
	/^src\/errors\//,
	/^src\/const\/colors\.ts$/,
];
const DELETION_CHECK = "scripts/deletion.e2e.mjs";

/** 自動開発では変えないもの。変えるときは、オーナーの依頼で別のPRにする */
const PROTECTED = [
	/^\.(github|claude)\//,
	/^CLAUDE\.md$/,
	/^LICENSE$/,
	/^docs\/(AUTO_DEV|release)\.md$/,
	/^scripts\/(pr-gate|release-check|watch-gate)\b/,
	/^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.release-it\.json|\.npmrc)$/,
];
const TEST = /\.(test\.ts|e2e\.mjs)$/;

export function deletionFiles(files) {
	return files.filter(
		(file) =>
			file === DELETION_CHECK ||
			(file.startsWith("src/") &&
				!UNRELATED_TO_DELETION.some((pattern) => pattern.test(file))),
	);
}

/** 見出しの下に書かれた本文。コメントと空白を除いて何もなければ空文字 */
function section(body, heading) {
	const lines = body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
	const start = lines.findIndex((line) =>
		new RegExp(`^#{2,4}\\s+${heading}\\s*$`).test(line),
	);
	if (start === -1) return "";
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => /^#{1,4}\s/.test(line));
	return rest
		.slice(0, end === -1 ? undefined : end)
		.join("\n")
		.trim();
}

/** @returns 直すべき点の一覧。自動開発のPRでなければ、いつも空 */
export function problems({ branch, title, body, files, manifests }) {
	const release = branch.match(RELEASE_BRANCH);
	if (release) return releaseProblems(release[1], files, manifests);
	if (!AUTO_BRANCH.test(branch)) return [];

	const found = [];
	const issue = title.match(
		/^(?:feat|fix|refactor|docs|test|chore): issue-(\d+) : \S/,
	)?.[1];
	if (!issue) {
		found.push("題名が「<type>: issue-<番号> : <内容>」の形ではない");
	} else if (
		!new RegExp(
			`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?) #${issue}\\b`,
			"i",
		).test(body)
	) {
		found.push(`本文に「Closes #${issue}」がない`);
	}
	const forbidden = files.filter((file) =>
		PROTECTED.some((pattern) => pattern.test(file)),
	);
	if (forbidden.length > 0) {
		found.push(`自動開発では変えないファイルがある: ${forbidden.join(", ")}`);
	}
	if (
		files.some((file) => file.startsWith("src/") && !TEST.test(file)) &&
		!files.some((file) => TEST.test(file))
	) {
		found.push("src/ を変えたのに、テストの変更がない");
	}
	if (deletionFiles(files).length > 0 && !section(body, "削除への影響")) {
		found.push("削除に関わる変更なのに、本文の「削除への影響」が空");
	}
	return found;
}

function releaseProblems(version, files, { before, after }) {
	const found = [];
	if (files.join() !== "package.json") {
		found.push("リリースのPRで、package.json 以外を変えている");
	}
	if (
		JSON.stringify({ ...before, version: "" }) !==
		JSON.stringify({ ...after, version: "" })
	) {
		found.push("リリースのPRで、バージョン以外の項目を変えている");
	}
	if (after.version !== version) {
		found.push(`ブランチ名とバージョンが違う: ${after.version}`);
	}
	if (compareVersions(version, before.version) <= 0) {
		found.push(`バージョンが上がっていない: ${before.version} → ${version}`);
	}
	return found;
}

function git(...args) {
	return execFileSync("git", args, { encoding: "utf8" });
}

function main() {
	const { GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY } = process.env;
	const { pull_request: pull } = JSON.parse(
		readFileSync(GITHUB_EVENT_PATH, "utf8"),
	);
	const [base, head] = [pull.base.sha, pull.head.sha];
	const from = git("merge-base", base, head).trim();
	// 名前を変えただけのファイルも、元と先の両方を見る
	const files = git("diff", "--name-only", "--no-renames", "-z", from, head)
		.split("\0")
		.filter(Boolean);
	const manifest = (ref) => JSON.parse(git("show", `${ref}:package.json`));
	const found = problems({
		branch: pull.head.ref,
		title: pull.title,
		body: pull.body ?? "",
		files,
		manifests: { before: manifest(from), after: manifest(head) },
	});
	const deletion = deletionFiles(files);
	const report = [
		deletion.length > 0
			? `## ⚠️ 削除に関わる変更\n\n${deletion.map((file) => `- \`${file}\``).join("\n")}`
			: "## 削除に関わる変更はありません",
		found.length > 0
			? `## 直すべき点\n\n${found.map((text) => `- ${text}`).join("\n")}`
			: "## 直すべき点はありません",
	].join("\n\n");
	console.log(report);
	if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${report}\n`);
	if (deletion.length > 0) {
		console.log(
			"::warning title=削除に関わる変更::マージの前に、削除への影響と、一時リポジトリでの確認結果を見てください",
		);
	}
	if (found.length > 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
