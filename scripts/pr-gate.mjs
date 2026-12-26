/**
 * PR が「ブランチの削除に関わる変更」かを判定し、自動開発の候補が決まりを守っているかを確かめる (pr-gate.yml から呼ぶ)。
 *
 * マージするのはいつもオーナーなので、これは承認の代わりではなく、見落としを防ぐためのもの。
 */
import { appendFileSync, readFileSync } from "node:fs";
import { MARK, REPO, read, readAll, run } from "./auto-dev/github.mjs";
import { refusal } from "./auto-dev/proposal.mjs";

const AUTO_BRANCH = /^claude\/auto-/;

/** 削除の対象や操作に影響しないと分かっているもの。ここにない src/ のファイルは、削除に関わるとみなす */
const UNRELATED_TO_DELETION = [
	/^src\/modules\/(checkForUpdate|config|getPackageInfo|printErrorAndSetExitCode)(\.test)?\.ts$/,
	/^src\/errors\//,
	/^src\/const\/colors\.ts$/,
];
const DELETION_CHECK = /^scripts\/(deletion\.e2e|lib\/sandbox)\.mjs$/;

/** 自動開発の候補では変えないもの。手順の改善は claude/process- のPRで、ほかはオーナーの依頼で行う */
const PROTECTED = [
	/^\.(github|claude)\//,
	/^\.(mcp|release-it)\.json$/,
	/^(CLAUDE\.md|LICENSE|\.npmrc|\.gitattributes)$/,
	/^docs\/(AUTO_DEV\w*|release)\.md$/,
	/^scripts\/(auto-dev\/|pr-gate|terminal-mcp)/,
	/^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
];
const TEST = /\.(test\.ts|e2e\.mjs)$/;

export function deletionFiles(files) {
	return files.filter(
		(file) =>
			DELETION_CHECK.test(file) ||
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
	const end = rest.findIndex((line) => /^(#{1,4}\s|---$)/.test(line));
	return rest
		.slice(0, end === -1 ? undefined : end)
		.join("\n")
		.trim();
}

/** 題名と本文の両方に書かれた、実装した提案Issueの番号。決まりどおりでなければ null */
export function linkedIssue({ title, body }) {
	const issue = title.match(
		/^(?:feat|fix|refactor|docs|test|chore): issue-(\d+) : \S/,
	)?.[1];
	const closes = new RegExp(
		`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?) #${issue}\\b`,
		"i",
	);
	return issue && closes.test(body) ? Number(issue) : null;
}

/** @returns 直すべき点の一覧。自動開発の候補でなければ、いつも空 */
export function problems({ branch, title, body, files }) {
	if (!AUTO_BRANCH.test(branch)) return [];
	const found = [];
	if (!linkedIssue({ title, body })) {
		found.push(
			"題名「<type>: issue-<番号> : <内容>」と、本文の「Closes #<番号>」がそろっていない",
		);
	}
	if (!body.includes(MARK)) {
		found.push("自動開発の目印がない (post.mjs で作っていない)");
	}
	const forbidden = files.filter((file) =>
		PROTECTED.some((pattern) => pattern.test(file)),
	);
	if (forbidden.length > 0) {
		found.push(
			`自動開発では変えないファイルがある: ${forbidden.map(shown).join(", ")}`,
		);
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

/** 実行結果の表示に使う。名前に記号や改行を混ぜて、判定の表示を変えられないようにする */
export const shown = (file) => file.replace(/[^\p{L}\p{N}_./@+ -]/gu, "?");

export function main() {
	const { GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY } = process.env;
	const { pull_request: pull } = JSON.parse(
		readFileSync(GITHUB_EVENT_PATH, "utf8"),
	);
	// PR側のコードは取り出さず、変わったファイルの名前だけを読む。名前を変えたものは、元と先の両方を見る
	const files = readAll(`pulls/${pull.number}/files?per_page=100`).flatMap(
		({ filename, previous_filename: before }) =>
			before ? [filename, before] : [filename],
	);
	// フォークが同じ名前のブランチを使っても、自動開発のPRとはみなさない
	const branch = pull.head.repo?.full_name === REPO ? pull.head.ref : "";
	const change = { title: pull.title, body: pull.body ?? "" };
	const found = problems({ ...change, branch, files });
	const issue = AUTO_BRANCH.test(branch) && linkedIssue(change);
	if (issue) {
		const reason = refusal(read(`issues/${issue}`), pull.user.login);
		if (reason) found.push(`#${issue} は実装してよい提案ではない: ${reason}`);
	}
	const deletion = deletionFiles(files);
	const list = (items) => items.map((text) => `- ${text}`).join("\n");
	const report = [
		deletion.length > 0
			? `## ⚠️ 削除に関わる変更\n\n${list(deletion.map((file) => `\`${shown(file)}\``))}`
			: "## 削除に関わる変更はありません",
		found.length > 0
			? `## 直すべき点\n\n${list(found)}`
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

run(import.meta.url, main);
