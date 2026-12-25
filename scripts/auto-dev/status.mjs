/**
 * 今の状況を JSON で示す: 今の回、自動開発のPR、まだ返事をしていないオーナーの発言、振り返りの時期。何も書かない。
 * 数え間違いや、他人の書き込みの取り違えを防ぐため、判定はここで行う。
 *
 * status.mjs                    まとめ
 * status.mjs get <パス> [<jq>]   このリポジトリの REST API を読む。例: status.mjs get pulls/12/files .[].filename
 */
import {
	findLog,
	ghText,
	graphql,
	isOurs,
	machineAccount,
	OWNER,
	ownerWords,
	REPO,
	readAll,
	run,
	trusted,
	UNCLEAR,
	withoutQuotes,
} from "./github.mjs";
import { currentRun, RETRO, recentComments } from "./log.mjs";
import { isOurPull, pullState } from "./post.mjs";

const DAY = 24 * 60 * 60 * 1000;

/**
 * オーナーの発言のうち、返事をしていないもの。古さでは除かない。
 * @param threads 自動開発が立てたIssueとPR、運用ログの番号。それ以外の会話には割り込まない
 */
export function unanswered(comments, threads, account) {
	const answered = new Set(
		comments
			.filter((comment) => isOurs(comment, account))
			.flatMap(({ body }) =>
				[...body.matchAll(/<!-- auto-dev-re:(\w+) -->/g)].map(([, id]) => id),
			),
	);
	return comments.filter(
		(comment) =>
			ownerWords(comment) &&
			!answered.has(comment.key) &&
			threads.has(comment.number),
	);
}

/** 最後に編集したのがオーナー以外なら、オーナーの言葉とはみなさない。リポジトリに書き込める人は、他人の発言も編集できる */
export function editedByOthers(comments) {
	const found = new Set();
	for (let i = 0; i < comments.length; i += 100) {
		const ids = comments.slice(i, i + 100).map(({ node_id: id }) => id);
		const { nodes } = graphql(
			"query($ids: [ID!]!) { nodes(ids: $ids) { id ... on Comment { lastEditedAt editor { login } } } }",
			{ ids },
		);
		for (const id of ids) {
			const node = nodes.find((item) => item?.id === id);
			if (!node || (node.lastEditedAt && node.editor?.login !== OWNER)) {
				found.add(id);
			}
		}
	}
	return found;
}

/** オーナーがPRに付けたレビュー。REST ではPRごとに読む必要があるので、まとめて読む */
export function ownerReviews() {
	const reviews = [];
	let after = null;
	do {
		const [owner, name] = REPO.split("/");
		const { pullRequests: page } = graphql(
			"query($owner: String!, $name: String!, $after: String, $by: String!) { repository(owner: $owner, name: $name) { pullRequests(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { number reviews(last: 50, author: $by) { nodes { id fullDatabaseId body url } } } } } }",
			{ owner, name, after, by: OWNER },
		).repository;
		for (const { number, reviews: found } of page.nodes) {
			for (const { id, fullDatabaseId, body, url } of found.nodes) {
				reviews.push({
					key: `v${fullDatabaseId}`,
					node_id: id,
					number,
					body,
					html_url: url,
					user: { login: OWNER },
				});
			}
		}
		after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
	} while (after);
	return reviews;
}

const numberOf = (url) => Number(url.split("/").pop());
const keyed = (path, prefix, url) =>
	readAll(`${path}?per_page=100`).map((item) => ({
		...item,
		key: `${prefix}${item.id}`,
		number: numberOf(item[url]),
	}));

export function main(action, path, jq) {
	if (action === "get" && path) {
		const filter = jq ? ["--jq", jq] : [];
		return console.log(
			ghText(["api", "-X", "GET", `repos/${REPO}/${path}`, ...filter]),
		);
	}
	const now = Date.now();
	const account = machineAccount();
	const threads = readAll("issues?state=all&per_page=100");
	const pulls = readAll("pulls?state=open&per_page=100").filter((pull) =>
		isOurPull(pull, account),
	);
	const log = findLog(threads.filter(({ state }) => state === "open"));
	const ours = threads.filter((item) => isOurs(item, account));
	const numbers = new Set(ours.map(({ number }) => number));
	if (log) numbers.add(log.number);
	const waiting = unanswered(
		[
			...keyed("issues/comments", "c", "issue_url"),
			...keyed("pulls/comments", "r", "pull_request_url"),
			...ownerReviews(),
		],
		numbers,
		account,
	);
	const edited = editedByOthers(waiting);
	const byOwner = waiting.filter(({ node_id: id }) => !edited.has(id));
	const isUnclear = (comment) => ownerWords(comment) === UNCLEAR;
	const lastRetro = (log ? recentComments(log, now) : []).findLast(
		(comment) => trusted(comment) && comment.body.includes(RETRO),
	);
	const summary = ({ number, title, html_url: url }) => ({
		number,
		title,
		url,
	});
	console.log(
		JSON.stringify(
			{
				account,
				log: log?.number ?? null,
				run: currentRun(),
				pulls: pulls.map((pull) => ({
					...summary(pull),
					state: pullState(pull),
					branch: pull.head.ref,
				})),
				ownerComments: byOwner
					.filter((comment) => !isUnclear(comment))
					.map((comment) => ({
						id: comment.key,
						number: comment.number,
						url: comment.html_url,
						text: ownerWords(comment),
						// 引用やコードを除いた。文脈は url で見られるが、除いた部分は指示ではない
						omitted: withoutQuotes(comment.body) !== comment.body.trim(),
					})),
				// 囲みを読み分けられない発言。指示には数えず、オーナーに確かめる
				unclearComments: byOwner
					.filter(isUnclear)
					.map(({ key: id, number, html_url: url }) => ({ id, number, url })),
				editedByOthers: waiting
					.filter(({ node_id: id }) => edited.has(id))
					.map(({ html_url: url }) => url),
				rejectedPulls: ours
					.filter(
						(item) =>
							item.pull_request &&
							item.state === "closed" &&
							!item.pull_request.merged_at &&
							now - Date.parse(item.closed_at) < 30 * DAY,
					)
					.map(summary),
				openProposals: ours
					.filter((item) => !item.pull_request && item.state === "open")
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
