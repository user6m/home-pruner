/**
 * 週1回の自動開発が、記録を残さずに止まっていないかを判定する (auto-dev-watch.yml から呼ぶ)。
 * Claude 自身が止まると通知も届かないので、別の仕組みで気づけるようにする。
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LOG_TITLE = "自動開発 運用ログ";
export const ALERT_TITLE = "自動開発の記録がありません";
export const LOG_MARK = "<!-- auto-dev-log -->";

const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;
/** 定期実行の開始は、毎週月曜 5:41 JST (docs/AUTO_DEV.md)。日曜 20:41 UTC に当たる */
const A_START = Date.UTC(2026, 11, 20, 20, 41);
/** 開始からこの時間までは、作業中とみなす */
const RUNNING = 3 * HOUR;

/** 終わっているはずの、直近の回の開始時刻。GitHub Actions の開始が数時間遅れても同じ回を指す */
export function lastStart(now) {
	return A_START + Math.floor((now - RUNNING - A_START) / WEEK) * WEEK;
}

/**
 * @param log 運用ログのIssue。開いていなければ null (稼働前か、停止中)
 * @returns オーナーに知らせるべきなら true
 */
export function isMissing({ now, log, comments, owner }) {
	if (!log) return false;
	const start = lastStart(now);
	if (Date.parse(log.created_at) > start) return false;
	return !comments.some(
		({ user, body, created_at }) =>
			user.login === owner &&
			body.includes(LOG_MARK) &&
			Date.parse(created_at) >= start,
	);
}

/** 題名が同じだけの他人のIssueは数えない */
export function findIssue(issues, title, author) {
	return (
		issues.find(
			(issue) =>
				!issue.pull_request &&
				issue.title === title &&
				issue.user.login === author,
		) ?? null
	);
}

function api(path, ...args) {
	return JSON.parse(
		execFileSync("gh", ["api", path, ...args], { encoding: "utf8" }),
	);
}

function main() {
	const { GITHUB_REPOSITORY: repo, DRY_RUN } = process.env;
	const owner = repo.split("/")[0];
	const now = Date.now();
	const openIssuesOf = (login) =>
		api(
			`repos/${repo}/issues?state=open&creator=${encodeURIComponent(login)}&per_page=100`,
		);
	const log = findIssue(openIssuesOf(owner), LOG_TITLE, owner);
	const since = new Date(lastStart(now)).toISOString();
	const comments = log
		? api(
				`repos/${repo}/issues/${log.number}/comments?since=${since}&per_page=100`,
			)
		: [];
	if (!isMissing({ now, log, comments, owner })) {
		console.log(log ? "問題なし" : "運用ログのIssueがないので、停止中とみなす");
		return;
	}
	const bot = "github-actions[bot]";
	if (findIssue(openIssuesOf(bot), ALERT_TITLE, bot)) {
		console.log("通知済み");
		return;
	}
	const body = `${since} に始まるはずだった自動開発の記録が、運用ログ (#${log.number}) にありません。権限の確認待ち、利用枠切れ、エラーで止まった可能性があります。Claude の定期タスクの実行記録を確認してください。`;
	if (DRY_RUN) {
		console.log(`(試し) Issueを作る: ${ALERT_TITLE}\n${body}`);
		return;
	}
	const issue = api(
		`repos/${repo}/issues`,
		"-f",
		`title=${ALERT_TITLE}`,
		"-f",
		`body=${body}`,
		"-f",
		`assignees[]=${owner}`,
	);
	console.log(`知らせました: ${issue.html_url}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
