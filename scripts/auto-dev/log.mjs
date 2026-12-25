/**
 * 運用ログの Issue に、1回につき1コメントで記録する。
 *
 * log.mjs start                                 始めた記録を残し、回のIDを示す。終了コード 2 は停止中、1 は失敗か実行中
 * log.mjs end <回のID> <本文のファイル> [retro]   同じコメントを結果に書き換える。何度実行しても増えない
 */
import { randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmdirSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	findLog,
	MARK,
	machineAccount,
	readAll,
	run,
	stateDir,
	trusted,
	write,
} from "./github.mjs";
import { format } from "./post.mjs";

export const RUNNING = "<!-- auto-dev-run:running -->";
export const DONE = "<!-- auto-dev-run:done -->";
/** 次の回が始まるまでに終わらなかった回。見張りが知らせるまで、この目印で残す */
export const INTERRUPTED = "<!-- auto-dev-run:interrupted -->";
export const RETRO = "<!-- auto-dev-retro -->";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** 1回の上限は3時間。これを過ぎても終わりの記録がなければ、途中で止まったとみなす */
const LIMIT = 4 * HOUR;

const has = (comment, mark) =>
	trusted(comment) &&
	comment.body.includes(MARK) &&
	comment.body.includes(mark);
export const isUnfinished = (comment) =>
	has(comment, RUNNING) || has(comment, INTERRUPTED);

export function recentComments(log, now) {
	const since = new Date(now - 14 * 24 * HOUR).toISOString();
	return readAll(`issues/${log.number}/comments?since=${since}&per_page=100`);
}

const file = () => join(stateDir(), "run.json");
/** このPCで最後に始めた回: id、startedAt、commentId、ended */
export const currentRun = () =>
	existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : null;
const save = (state) => writeFileSync(file(), JSON.stringify(state));

/** 手動と定期の開始が重なっても、片方だけを通す */
function exclusively(work) {
	const lock = join(stateDir(), "lock");
	if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 10 * MINUTE) {
		rmdirSync(lock);
	}
	mkdirSync(lock);
	try {
		return work();
	} finally {
		rmdirSync(lock);
	}
}

function start(log, now) {
	const young = (time) => now - Date.parse(time) < LIMIT;
	let state = currentRun();
	const active = state && !state.ended && young(state.startedAt);
	if (active && state.commentId) throw new Error("ほかの回が動いている");
	if (!active) {
		state = {
			id: randomBytes(4).toString("hex"),
			startedAt: new Date(now).toISOString(),
		};
	}
	// 投稿の途中で落ちても、同じIDで探し直せるように、先に書く
	save(state);
	const mark = `<!-- auto-dev-run-id:${state.id} -->`;
	const comments = recentComments(log, now);
	let comment = comments.find((item) => has(item, mark));
	if (!comment) {
		for (const old of comments.filter((item) => has(item, RUNNING))) {
			if (young(old.created_at)) throw new Error("ほかの回が動いている");
			write("PATCH", `issues/comments/${old.id}`, {
				body: old.body.replace(RUNNING, INTERRUPTED),
			});
		}
		comment = write("POST", `issues/${log.number}/comments`, {
			body: format(
				"chair",
				`自動開発を始めました (${state.startedAt})\n\n${RUNNING}\n${mark}`,
			),
		});
	}
	save({ ...state, commentId: comment.id });
	return state.id;
}

function end(id, textFile, retro) {
	const state = currentRun();
	if (!state?.commentId || state.id !== id) {
		throw new Error(`今の回のIDではない: ${id}`);
	}
	const text = readFileSync(textFile, "utf8").trim();
	const marks = [DONE, `<!-- auto-dev-run-id:${id} -->`];
	if (retro === "retro") marks.push(RETRO);
	const saved = write("PATCH", `issues/comments/${state.commentId}`, {
		body: format("chair", `${text}\n\n${marks.join("\n")}`),
	});
	save({ ...state, ended: true });
	return saved.html_url;
}

export function main(action, ...args) {
	if (action === "end" && args.length >= 2) {
		return console.log(end(...args));
	}
	if (action !== "start") {
		throw new Error("使い方は scripts/auto-dev/log.mjs の先頭のコメントにある");
	}
	machineAccount();
	const log = findLog(readAll("issues?state=open&per_page=100"));
	if (!log) {
		console.error("運用ログのIssueが開いていない (停止中)");
		process.exitCode = 2;
		return;
	}
	console.log(exclusively(() => start(log, Date.now())));
}

run(import.meta.url, main);
