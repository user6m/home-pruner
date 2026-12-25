/**
 * 自動開発が、始めた記録だけを残して止まっていないかを確かめる (auto-dev-watch.yml から呼ぶ)。
 * 自動開発が動くのはオーナーのPCが起動している日だけなので、記録がないだけの日は知らせない。
 */
import { findLog, OWNER, readAll, run, write } from "./github.mjs";
import { isUnfinished, recentComments } from "./log.mjs";
import { ALERT_TITLE } from "./post.mjs";

const BOT = "github-actions[bot]";
const DAY = 24 * 60 * 60 * 1000;

/** 始めてから24時間たっても、終わりの記録がないもの。次の回が始まった後も残る */
export const overdue = (comments, now) =>
	comments.filter(
		(comment) =>
			isUnfinished(comment) && now - Date.parse(comment.created_at) > DAY,
	);

/** 同じ回について、二度は知らせない。題名が同じだけの他人のIssueは数えない */
export const notified = (comment, issues) =>
	issues.some(
		(issue) =>
			issue.user.login === BOT &&
			issue.title === ALERT_TITLE &&
			issue.body?.includes(comment.html_url),
	);

export function main() {
	const now = Date.now();
	const log = findLog(readAll("issues?state=open&per_page=100"));
	if (!log) return console.log("運用ログのIssueがないので、停止中とみなす");
	const late = overdue(recentComments(log, now), now);
	if (late.length === 0) return console.log("問題なし");
	const alerts = readAll(
		`issues?state=all&creator=${encodeURIComponent(BOT)}&per_page=100`,
	);
	for (const comment of late) {
		if (notified(comment, alerts)) continue;
		const issue = write("POST", "issues", {
			title: ALERT_TITLE,
			body: `${comment.html_url} に始めた記録がありますが、24時間たっても終わりの記録がありません。\n\nPCを途中で閉じたままなら、問題ありません。次の回が自動で続きから進めます。そうでなければ、利用枠切れ、ログイン切れ、エラーの可能性があります。Orca の実行履歴を確かめてください。\n\n確かめたら、このIssueを閉じてください。`,
			assignees: [OWNER],
		});
		console.log(`知らせました: ${issue.html_url}`);
	}
}

run(import.meta.url, main);
