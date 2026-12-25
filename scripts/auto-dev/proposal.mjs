/**
 * 実装してよい提案Issueかを確かめ、内容の控え (ハッシュ) を示す。
 *
 * proposal.mjs <番号>          着手するとき。示された控えを .auto-dev/state.json に書く
 * proposal.mjs <番号> <控え>   PRを作る前。着手した後に内容が変わっていたら失敗する
 */
import { createHash } from "node:crypto";
import { isOurs, machineAccount, OWNER, read, run } from "./github.mjs";

/**
 * @param account 専用アカウントの名前
 * @returns 実装してはいけない理由。問題なければ null
 */
export function refusal(issue, account) {
	if (issue.pull_request) return "IssueではなくPR";
	if (issue.state !== "open") return "閉じている";
	// ほかの人のIssueは、会議で提案Issueに書き直してから扱う
	if (account === OWNER || !isOurs(issue, account)) {
		return "専用アカウントが作った提案ではない";
	}
	if (!issue.labels.some(({ name }) => name === "accepted")) {
		return "会議の結論が「作る」(accepted) ではない";
	}
	return null;
}

export const fingerprint = ({ title, body }) =>
	createHash("sha256")
		.update(JSON.stringify([title, (body ?? "").replace(/\r\n/g, "\n")]))
		.digest("hex")
		.slice(0, 16);

function main(number, expected) {
	if (!/^\d+$/.test(number ?? "")) throw new Error("Issueの番号が要る");
	const issue = read(`issues/${number}`);
	const reason = refusal(issue, machineAccount());
	if (reason) throw new Error(`#${number} は実装しない: ${reason}`);
	const actual = fingerprint(issue);
	if (expected && expected !== actual) {
		throw new Error(
			`#${number} は着手した後に内容が変わった。読み直し、G2から判定し直す`,
		);
	}
	console.log(actual);
}

run(import.meta.url, main);
