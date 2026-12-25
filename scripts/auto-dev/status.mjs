/**
 * 今の状況を JSON で示す: 自動開発のPR、まだ返事をしていないオーナーの発言、振り返りの時期。読むだけで、何も書かない。
 * 数え間違いや、他人の書き込みの取り違えを防ぐため、判定はここで行う。
 */
import {
	findLog,
	isOurs,
	machineAccount,
	ownerWords,
	REPO,
	readAll,
	run,
	trusted,
} from "./github.mjs";
import { RETRO, recentComments, unfinished } from "./log.mjs";

const DAY = 24 * 60 * 60 * 1000;

/** 自動開発の候補か控えか。名前が同じでも、フォークや書き込み権限のない人のPRは数えない */
export const isOurPull = (pull) =>
	trusted(pull) &&
	pull.head.repo?.full_name === REPO &&
	/^claude\/auto-/.test(pull.head.ref);

export function pullState(pull) {
	if (!pull.draft) return "承認待ち";
	return pull.labels.some(({ name }) => name === "holding")
		? "控え"
		: "仕上げ中";
}

/**
 * オーナーの発言のうち、返事をしていないもの。
 * @param threads 自動開発が立てたIssueとPR、運用ログの番号。それ以外の会話には割り込まない
 */
export function unanswered(comments, threads) {
	const answered = new Set(
		comments
			.filter(isOurs)
			.flatMap(({ body }) =>
				[...body.matchAll(/<!-- auto-dev-re:(\w+) -->/g)].map(([, id]) => id),
			),
	);
	return comments.flatMap((comment) => {
		const text = ownerWords(comment);
		if (!text || answered.has(comment.key) || !threads.has(comment.number)) {
			return [];
		}
		const { key, number, html_url: url } = comment;
		return [{ id: key, number, url, text }];
	});
}

const numberOf = (url) => Number(url.split("/").pop());

function main() {
	const now = Date.now();
	const account = machineAccount();
	const since = new Date(now - 30 * DAY).toISOString();
	const threads = readAll(`issues?state=all&since=${since}&per_page=100`);
	const pulls = readAll("pulls?state=open&per_page=100").filter(isOurPull);
	const log = findLog(readAll("issues?state=open&per_page=100"));
	const comments = [
		...readAll(`issues/comments?since=${since}&per_page=100`).map((item) => ({
			...item,
			key: `c${item.id}`,
			number: numberOf(item.issue_url),
		})),
		...readAll(`pulls/comments?since=${since}&per_page=100`).map((item) => ({
			...item,
			key: `r${item.id}`,
			number: numberOf(item.pull_request_url),
		})),
		...pulls.flatMap((pull) =>
			readAll(`pulls/${pull.number}/reviews?per_page=100`).map((item) => ({
				...item,
				key: `v${item.id}`,
				number: pull.number,
			})),
		),
	];
	const runs = log ? recentComments(log, now) : [];
	const lastRetro = runs.findLast(
		(comment) => isOurs(comment) && comment.body.includes(RETRO),
	);
	const ours = new Set(threads.filter(isOurs).map(({ number }) => number));
	if (log) ours.add(log.number);
	const summary = ({ number, title, html_url: url }) => ({
		number,
		title,
		url,
	});
	console.log(
		JSON.stringify(
			{
				account,
				log: log && {
					number: log.number,
					running: !!unfinished(runs, now).active,
				},
				pulls: pulls.map((pull) => ({
					...summary(pull),
					state: pullState(pull),
					branch: pull.head.ref,
				})),
				ownerComments: unanswered(comments, ours),
				rejectedPulls: threads
					.filter(
						(item) =>
							item.pull_request &&
							isOurs(item) &&
							item.state === "closed" &&
							!item.pull_request.merged_at,
					)
					.map(summary),
				openProposals: threads
					.filter(
						(item) =>
							!item.pull_request &&
							isOurs(item) &&
							item.state === "open" &&
							item.number !== log?.number,
					)
					.map((item) => ({
						...summary(item),
						labels: item.labels.map(({ name }) => name),
					})),
				retroDue:
					!lastRetro || now - Date.parse(lastRetro.created_at) > 6.5 * DAY,
			},
			null,
			2,
		),
	);
}

run(import.meta.url, main);
