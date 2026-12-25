import { expect, test } from "vitest";
import { findIssue, isMissing, LOG_MARK, lastStart } from "./watch-gate.mjs";

const at = (time) => Date.parse(`${time}+09:00`);
const iso = (time) => new Date(at(time)).toISOString();
const owner = "owner";
const log = { created_at: iso("2027-01-01T12:00") };
const record = (time, changes = {}) => ({
	user: { login: owner },
	body: `結果 ${LOG_MARK}`,
	created_at: iso(time),
	...changes,
});
const missing = (now, comments = [], changes = {}) =>
	isMissing({ now: at(now), log, comments, owner, ...changes });

test("見張りがいつ動いても、終わっているはずの直近の回を指す", () => {
	const monday = at("2027-01-11T05:41");
	expect(lastStart(at("2027-01-11T09:30"))).toBe(monday);
	expect(lastStart(at("2027-01-11T14:00"))).toBe(monday);
	expect(lastStart(at("2027-01-17T23:59"))).toBe(monday);
	// 作業中の回は、まだ数えない
	expect(lastStart(at("2027-01-11T06:00"))).toBe(at("2027-01-04T05:41"));
});

test("その回の記録がなければ知らせる", () => {
	expect(missing("2027-01-11T09:30")).toBe(true);
	expect(missing("2027-01-11T09:30", [record("2027-01-04T07:00")])).toBe(true);
	expect(missing("2027-01-11T09:30", [record("2027-01-11T07:00")])).toBe(false);
	expect(missing("2027-01-11T14:00", [record("2027-01-11T05:45")])).toBe(false);
});

test("オーナーの感想や、他人が目印をまねたコメントは、記録に数えない", () => {
	const now = "2027-01-11T09:30";
	const time = "2027-01-11T07:00";
	expect(missing(now, [record(time, { body: "ありがとう" })])).toBe(true);
	expect(missing(now, [record(time, { user: { login: "other" } })])).toBe(true);
});

test("稼働前、停止中、始めたばかりなら知らせない", () => {
	const now = "2027-01-11T09:30";
	expect(missing(now, [], { log: null })).toBe(false);
	const started = { created_at: iso("2027-01-11T08:00") };
	expect(missing(now, [], { log: started })).toBe(false);
});

test("他人が同じ題名で作ったIssueやPRは、運用ログとして扱わない", () => {
	const issue = { title: "x", user: { login: owner } };
	const others = { ...issue, user: { login: "other" } };
	expect(findIssue([others], "x", owner)).toBe(null);
	expect(findIssue([{ ...issue, pull_request: {} }], "x", owner)).toBe(null);
	expect(findIssue([issue], "x", owner)).toBe(issue);
});
