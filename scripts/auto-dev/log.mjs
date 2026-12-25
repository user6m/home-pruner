/**
 * 運用ログの Issue に、1回につき1コメントで記録する。
 *
 * log.mjs precheck                  定期実行の直前に呼ぶ。終了コード 1 なら、その回は動かさない
 * log.mjs start                     手動で動かしたときに呼ぶ。始めた記録がなければ書く
 * log.mjs end <本文のファイル> [retro]  同じコメントを、結果に書き換える。振り返りをした回は retro を付ける
 */
import { readFileSync } from "node:fs";
import {
	findLog,
	isOurs,
	machineAccount,
	readAll,
	run,
	write,
} from "./github.mjs";
import { format } from "./post.mjs";

export const RUNNING = "<!-- auto-dev-run:running -->";
export const DONE = "<!-- auto-dev-run:done -->";
export const RETRO = "<!-- auto-dev-retro -->";
const HOUR = 60 * 60 * 1000;
/** 1回の上限は3時間。これを過ぎても終わりの記録がなければ、途中で止まったとみなす */
const LIMIT = 4 * HOUR;

export const isRunning = (comment) =>
	isOurs(comment) && comment.body.includes(RUNNING);
const age = (comment, now) => now - Date.parse(comment.created_at);

/** 始めたのに終わっていない記録を、今も動いているものと、途中で止まったものに分ける */
export function unfinished(comments, now) {
	const running = comments.filter(isRunning);
	return {
		active: running.find((comment) => age(comment, now) < LIMIT) ?? null,
		stopped: running.filter((comment) => age(comment, now) >= LIMIT),
	};
}

export function recentComments(log, now) {
	const since = new Date(now - 14 * 24 * HOUR).toISOString();
	return readAll(`issues/${log.number}/comments?since=${since}&per_page=100`);
}

function start(log, now) {
	const { active, stopped } = unfinished(recentComments(log, now), now);
	if (active) return false;
	for (const comment of stopped) {
		write("PATCH", `issues/comments/${comment.id}`, {
			body: format(
				"chair",
				`${comment.created_at} に始めた回は、途中で止まりました。\n\n${DONE}`,
			),
		});
	}
	const startedAt = new Date(now).toISOString();
	write("POST", `issues/${log.number}/comments`, {
		body: format("chair", `自動開発を実行中です (${startedAt})\n\n${RUNNING}`),
	});
	return true;
}

function end(log, now, file, retro) {
	const { active } = unfinished(recentComments(log, now), now);
	const marks = [DONE, ...(retro === "retro" ? [RETRO] : [])].join("\n");
	const body = format(
		"chair",
		`${readFileSync(file, "utf8").trim()}\n\n${marks}`,
	);
	const saved = active
		? write("PATCH", `issues/comments/${active.id}`, { body })
		: write("POST", `issues/${log.number}/comments`, { body });
	console.log(saved.html_url);
}

function main(action, file, retro) {
	const now = Date.now();
	const open = () => {
		machineAccount();
		return findLog(readAll("issues?state=open&per_page=100"));
	};
	if (action === "precheck") {
		try {
			const log = open();
			// 運用ログを閉じている間は、オーナーが止めている
			if (!log || !start(log, now)) process.exitCode = 1;
		} catch (error) {
			// ログイン切れなどは、動かして初めてオーナーに知らせられるので、止めない
			console.error(error.message);
		}
		return;
	}
	const log = open();
	if (!log) throw new Error("運用ログのIssueが開いていない (停止中)");
	if (action === "start") {
		console.log(start(log, now) ? "記録しました" : "記録済み");
	} else if (action === "end" && file) end(log, now, file, retro);
	else
		throw new Error("使い方は scripts/auto-dev/log.mjs の先頭のコメントにある");
}

run(import.meta.url, main);
