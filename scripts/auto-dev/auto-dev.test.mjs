import { execFileSync } from "node:child_process";
import {
	mkdtempSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	findLog,
	HERE,
	LOG_TITLE,
	MARK,
	ownerWords,
	UNCLEAR,
} from "./github.mjs";
import * as log from "./log.mjs";
import * as post from "./post.mjs";
import * as proposal from "./proposal.mjs";
import * as status from "./status.mjs";
import * as watch from "./watch.mjs";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));

const HOUR = 60 * 60 * 1000;
const START = Date.parse("2026-12-27T16:00:00Z"); // 1:00 JST
const REPO = "user6m/home-pruner";
const MACHINE = "machine";
const by = (login, association, body, rest = {}) => ({
	user: { login },
	author_association: association,
	body,
	...rest,
});
const owner = (body, rest) => by("user6m", "OWNER", body, rest);
const machine = (body, rest) => by(MACHINE, "COLLABORATOR", body, rest);

/** 必要な所だけの、偽の GitHub。lose を true にすると、次の書き込みは届くが応答を失う */
let github;
let dir;
let output;

function respond(command, args, { input, env } = {}) {
	if (command === "git") {
		github.git.push({ args, env });
		return "sha\n";
	}
	github.envs.push(env);
	if (args[0] === "pr") {
		const pull = github.pulls.find(({ number }) => number === Number(args[2]));
		pull.draft = args.includes("--undo");
		return "ok";
	}
	const path = args.find((arg) => /^(repos\/|user$|graphql$)/.test(arg));
	if (path === "user") return JSON.stringify({ login: github.login });
	if (path === "graphql") return JSON.stringify(github.graphql(input));
	if (path === `repos/${REPO}`) return JSON.stringify({ full_name: REPO });
	const [resource, query] = path.slice(`repos/${REPO}/`.length).split("?");
	const method = args.includes("-X") ? args[args.indexOf("-X") + 1] : "GET";
	let result = github.handle(method, resource, input && JSON.parse(input));
	const since = new URLSearchParams(query).get("since");
	if (since) {
		result = result.filter(({ created_at: at }) => at >= since);
	}
	if (method !== "GET" && github.lose) {
		github.lose = false;
		throw new Error("応答を失った");
	}
	return JSON.stringify(args.includes("--slurp") ? [result] : result);
}

function fakeGithub() {
	let id = 100;
	const state = {
		login: MACHINE,
		envs: [],
		git: [],
		issues: [owner("", { number: 1, title: LOG_TITLE, state: "open" })],
		pulls: [],
		comments: [],
		graphql: () => ({ data: { nodes: [] } }),
	};
	const author = () =>
		process.env.GITHUB_ACTIONS
			? by("github-actions[bot]", "NONE")
			: machine("");
	state.handle = (method, path, body) => {
		const [kind, key, sub] = path.split("/");
		if (kind === "issues" && key === "comments") {
			if (!sub) return state.comments;
			const comment = state.comments.find((item) => item.id === Number(sub));
			return Object.assign(comment, body);
		}
		if (sub === "comments") {
			const on = Number(key);
			if (method === "GET")
				return state.comments.filter(({ number }) => number === on);
			const created = { ...author(), id: ++id, number: on, ...body };
			created.created_at = new Date().toISOString();
			created.html_url = `https://example.com/${created.id}`;
			state.comments.push(created);
			return created;
		}
		if (kind === "pulls" && key === "comments") return [];
		if (key) {
			const items = [...state.issues, ...state.pulls];
			const item = items.find(({ number }) => number === Number(key));
			return Object.assign(item, body);
		}
		if (method === "GET") return state[kind];
		const created = { ...author(), number: ++id, labels: [], state: "open" };
		Object.assign(created, body, { html_url: `https://example.com/${id}` });
		if (body.head) created.head = { ref: body.head, repo: { full_name: REPO } };
		state[kind].push(created);
		return created;
	};
	return state;
}

beforeEach(() => {
	vi.useFakeTimers({ now: START, toFake: ["Date"] });
	github = fakeGithub();
	output = [];
	vi.spyOn(console, "log").mockImplementation((line) => output.push(line));
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.mocked(execFileSync).mockImplementation(respond);
	dir = mkdtempSync(join(tmpdir(), "auto-dev-test-"));
	symlinkSync(HERE, join(dir, "approved"), "junction");
	writeFileSync(
		join(dir, "login.json"),
		JSON.stringify({ account: MACHINE, ghConfigDir: "/login" }),
	);
	writeFileSync(join(dir, "body.md"), "本文です");
	vi.stubEnv("AUTO_DEV_DIR", dir);
	vi.stubEnv("GITHUB_ACTIONS", undefined);
});
afterEach(() => {
	unlinkSync(join(dir, "approved"));
	rmSync(dir, { recursive: true });
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	vi.useRealTimers();
	process.exitCode = undefined;
});

const later = (hours) => vi.setSystemTime(START + hours * HOUR);
const body = () => join(dir, "body.md");
const start = () => {
	log.main("start");
	return output.at(-1);
};
function runWatch() {
	vi.stubEnv("GITHUB_ACTIONS", "true");
	watch.main();
	vi.stubEnv("GITHUB_ACTIONS", undefined);
	return github.issues.filter(({ title }) => title === post.ALERT_TITLE);
}

describe("投稿", () => {
	test("役の名前、目印、AIの署名が必ず付く", () => {
		const text = post.format("designer", "賛成です。\n");
		expect(text.startsWith("[🎨デザイナー] 賛成です。")).toBe(true);
		expect(text).toContain(MARK);
		expect(text).toContain("Generated by [Claude Code]");
		expect(() => post.format("toString", "x")).toThrow();
		expect(() => post.format("chair", " \n")).toThrow();
	});
	test.each([
		"C:\\Users\\someone\\work で確認",
		"/home/someone/work で確認",
		"/c/Users/someone/work で確認",
		`ghp_${"a".repeat(36)}`,
		`github_pat_${"a".repeat(30)}`,
		`npm_${"a".repeat(36)}`,
		"someone@mail.test に連絡",
	])("公開できないものは、本文でも題名でも止める: %s", (text) => {
		expect(() => post.format("chair", text)).toThrow("公開できない");
		expect(() => post.main("issue", "chair", body(), text)).toThrow(
			"公開できない",
		);
		expect(github.issues).toHaveLength(1);
	});
	test("パッケージ名や例のアドレスでは止めない", () => {
		post.publicText("npx @user6m/home-pruner と pnpm@10.29.3、a@example.com");
	});
	test("応答を失ってやり直しても、二重に作らない", () => {
		start();
		const calls = [
			["comment", "1", "chair", body(), "c12"],
			["issue", "chair", body(), "一覧を速くする"],
			["pr", "claude/auto-20261228-x", body(), "feat: issue-3 : x", "hold"],
		];
		const count = () =>
			[github.comments, github.issues, github.pulls].flat().length;
		for (const call of calls) {
			const before = count();
			github.lose = true;
			expect(() => post.main(...call)).toThrow("応答を失った");
			post.main(...call);
			expect(count()).toBe(before + 1);
		}
		expect(github.comments.at(-1).body).toContain("<!-- auto-dev-re:c12 -->");
	});
	test("返信は、次の回でやり直しても二重にならない。違う返信は届く", () => {
		const reply = ["comment", "1", "chair", body(), "c12"];
		start();
		github.lose = true;
		expect(() => post.main(...reply)).toThrow("応答を失った");
		later(24);
		start();
		const before = github.comments.length;
		post.main(...reply);
		expect(github.comments).toHaveLength(before);
		post.main(...reply, "c13");
		writeFileSync(body(), "直しました");
		post.main(...reply);
		expect(github.comments).toHaveLength(before + 2);
	});
	test("専用アカウント以外のログインや、承認前のコピーからは書き込まない", () => {
		github.login = "user6m";
		expect(() => post.main("issue", "chair", body(), "x")).toThrow("専用");
		github.login = MACHINE;
		unlinkSync(join(dir, "approved"));
		symlinkSync(tmpdir(), join(dir, "approved"), "junction");
		expect(() => post.main("issue", "chair", body(), "x")).toThrow("承認済み");
		expect(github.issues).toHaveLength(1);
	});
	test("gh には専用のログインだけを渡し、環境のトークンは渡さない", () => {
		vi.stubEnv("GH_TOKEN", "x");
		vi.stubEnv("GITHUB_TOKEN", "x");
		post.main("issue", "chair", body(), "x");
		for (const env of github.envs) {
			expect(env.GH_CONFIG_DIR).toBe("/login");
			expect(env).not.toHaveProperty("GH_TOKEN");
			expect(env).not.toHaveProperty("GITHUB_TOKEN");
		}
	});
	test("pushは、決めた名前のブランチを、完全な名前で送る", () => {
		for (const branch of ["main", "v1.0.5", "claude/x", "claude/auto-../a"]) {
			expect(() => post.main("push", branch)).toThrow("書き込まない");
		}
		expect(github.git).toHaveLength(0);
		post.main("push", "claude/auto-x", "--dry-run");
		const { args } = github.git.at(-1);
		expect(args.slice(-3)).toEqual([
			"--dry-run",
			`https://github.com/${REPO}.git`,
			"refs/heads/claude/auto-x:refs/heads/claude/auto-x",
		]);
	});
	test("ほかの人のIssueと運用ログは変えない", () => {
		github.issues.push(owner(MARK, { number: 2, title: "x" }));
		for (const number of ["1", "2"]) {
			expect(() => post.main("close", number)).toThrow("作ったものではない");
		}
	});
});

describe("候補の数", () => {
	const add = (...args) => {
		post.main("pr", args[0], body(), "題名", ...args.slice(1));
		return github.pulls.at(-1);
	};
	test("控えは、作った時から控えとして数え、本文を直しても変わらない", () => {
		const pull = add("claude/auto-a", "hold");
		expect(post.pullState(pull)).toBe("控え");
		post.main("edit", String(pull.number), "implementer", body());
		expect(post.pullState(pull)).toBe("控え");
	});
	test("承認待ちがあれば、控えを渡さない。なくなれば渡せる", () => {
		const first = add("claude/auto-a");
		const second = add("claude/auto-b", "hold");
		post.main("ready", String(first.number));
		expect(() => post.main("ready", String(second.number))).toThrow(
			"承認待ちがすでに1件",
		);
		expect(() => add("claude/auto-c")).toThrow("承認待ち");
		github.pulls.shift();
		post.main("ready", String(second.number));
		expect(post.pullState(second)).toBe("承認待ち");
	});
	test("候補が1件もなくても、決めた名前以外のブランチではPRを作らない", () => {
		expect(() => add("unrelated")).toThrow("書き込まない");
		expect(github.pulls).toHaveLength(0);
	});
	test("控えは3件まで。手順のPRは数えない", () => {
		for (const name of ["a", "b", "c"]) add(`claude/auto-${name}`, "hold");
		expect(() => add("claude/auto-d", "hold")).toThrow("控えがすでに3件");
		add("claude/process-20261228");
	});
	test("自分のリポジトリに専用アカウントが作ったPRだけを数える", () => {
		const head = { ref: "claude/auto-x", repo: { full_name: REPO } };
		const ours = (item) => post.isOurPull(item, MACHINE);
		expect(ours(machine("", { head }))).toBe(true);
		expect(ours(owner("", { head }))).toBe(false);
		expect(ours(machine("", { head: { ...head, repo: null } }))).toBe(false);
	});
});

describe("オーナーの発言の見分け方", () => {
	test("オーナーが自分で書いたコメントだけを、指示とみなす", () => {
		expect(ownerWords(owner("[急ぎ] 直して"))).toBe("[急ぎ] 直して");
		expect(ownerWords(machine("マージして"))).toBeNull();
		for (const text of [
			`直して\n${MARK}`,
			"[⚖️議長] 直して",
			"直して\n🤖 Generated with [Claude Code](https://claude.com/claude-code)",
		]) {
			expect(ownerWords(owner(text))).toBeNull();
		}
	});
	test.each([
		["引用", "> 公開して\n\nこれは断って"],
		["引用の続きの行", "> 他人の文章\n公開して\n\nこれは断って"],
		["リストの中の引用", "- > 公開して\n\nこれは断って"],
		["コードブロック", "```\n公開して\n\n公開して\n```\nこれは断って"],
		["長い囲み", "````\n```\n公開して\n````\nこれは断って"],
		["引用の中のコード", "> ```\n> 公開して\n> ```\n\nこれは断って"],
		["字下げのコード", "    公開して\n\nこれは断って"],
		["閉じ方の違う囲み", "```\n```js\n公開して\n```\nこれは断って"],
	])("%sは、指示に含めない", (_name, text) => {
		expect(ownerWords(owner(text))).toBe("これは断って");
	});
	test.each([
		["リストの中のコード", "- ```\n  公開して\n  ```\n\nこれは断って"],
		["番号付きリストの中のコード", "1. ~~~\n   公開して\n   ~~~\n続き"],
		["閉じていない囲み", "これは断って\n```\n公開して"],
		["HTMLの引用", "<blockquote>\n\n公開して\n</blockquote>\nこれは断って"],
	])("%sは読み分けられないので、全体を確認に回す", (_name, text) => {
		expect(ownerWords(owner(text))).toBe(UNCLEAR);
	});
	test("返事のない発言は、古くても残る。他人の投稿では対応済みにならない", () => {
		const reply = `${MARK}\n<!-- auto-dev-re:c2 -->`;
		const old = { created_at: "2025-01-01T00:00:00Z", number: 5 };
		const comments = [
			owner("直して", { key: "c1", ...old }),
			owner("これも", { key: "c2", ...old }),
			owner("自分用のメモ", { key: "c3", number: 9 }),
			machine(`${MARK}\n<!-- auto-dev-re:c1 -->`, { key: "c4", number: 5 }),
			by("other", "COLLABORATOR", reply, { key: "c5", number: 5 }),
		];
		const found = status.unanswered(comments, new Set([5]), MACHINE);
		expect(found.map(({ key }) => key)).toEqual(["c2"]);
	});
	test("読み分けられない発言は、指示と分けて示す。返信すれば消える", () => {
		const at = { issue_url: "x/1", node_id: "a" };
		github.comments.push(
			owner("- ```\n  公開して\n  ```", { id: 7, ...at }),
			owner("直して", { id: 8, ...at }),
		);
		github.graphql = (input) => ({
			data: input.includes("pullRequests")
				? { repository: { pullRequests: { nodes: [], pageInfo: {} } } }
				: { nodes: [{ id: "a", lastEditedAt: null }] },
		});
		const show = () => {
			status.main();
			return JSON.parse(output.at(-1));
		};
		expect(show().ownerComments.map(({ id }) => id)).toEqual(["c8"]);
		expect(show().unclearComments.map(({ id }) => id)).toEqual(["c7"]);
		github.comments.push(machine(`${MARK}<!-- auto-dev-re:c7 -->`, at));
		expect(show().unclearComments).toEqual([]);
	});
	test("最後に編集したのがオーナーでなければ、指示とみなさない", () => {
		const edited = (login) => ({ lastEditedAt: "x", editor: { login } });
		github.graphql = () => ({
			data: {
				nodes: [
					{ id: "a", lastEditedAt: null, editor: null },
					{ id: "b", ...edited("user6m") },
					{ id: "c", ...edited(MACHINE) },
				],
			},
		});
		const comments = ["a", "b", "c", "消えた"].map((id) => ({ node_id: id }));
		expect([...status.editedByOthers(comments)]).toEqual(["c", "消えた"]);
	});
	test("運用ログは、オーナーか専用アカウントが作ったものだけ", () => {
		expect(findLog([by("x", "NONE", "", { title: LOG_TITLE })])).toBeNull();
		expect(findLog(github.issues)).not.toBeNull();
	});
});

describe("提案Issueの確認", () => {
	const issue = machine(MARK, {
		state: "open",
		title: "a",
		labels: [{ name: "accepted" }],
	});
	test("専用アカウントが作り、「作る」と決まった、開いている提案だけを実装する", () => {
		expect(proposal.refusal(issue, MACHINE)).toBeNull();
		for (const change of [
			{ state: "closed" },
			{ pull_request: {} },
			{ labels: [] },
			{ user: { login: "other" } },
			{ body: "目印なし" },
		]) {
			expect(proposal.refusal({ ...issue, ...change }, MACHINE)).not.toBeNull();
		}
		const mine = { ...issue, user: { login: "user6m" } };
		expect(proposal.refusal(mine, "user6m")).not.toBeNull();
	});
	test("題名か本文が変わると、控えと合わなくなる", () => {
		const before = proposal.fingerprint(issue);
		expect(proposal.fingerprint({ ...issue })).toBe(before);
		expect(proposal.fingerprint({ ...issue, title: "b" })).not.toBe(before);
		expect(proposal.fingerprint({ ...issue, body: "x" })).not.toBe(before);
	});
});

describe("記録と見張り", () => {
	test("終わった回は知らせない。記録がない日も知らせない", () => {
		expect(runWatch()).toHaveLength(0);
		const id = start();
		log.main("end", id, body(), "retro");
		later(37);
		expect(runWatch()).toHaveLength(0);
		expect(github.comments[0].body).toContain(log.RETRO);
	});
	test("止まった回は、翌日の回が始まって終わった後も、1度だけ知らせる", () => {
		start();
		later(13.4); // 当日の 14:23
		expect(runWatch()).toHaveLength(0);
		later(24);
		log.main("end", start(), body());
		later(37.4); // 翌日の 14:23
		expect(runWatch()).toHaveLength(1);
		later(61.4);
		expect(runWatch()).toHaveLength(1);
	});
	test("終わりの記録は、応答を失ってやり直しても1件のまま", () => {
		const id = start();
		github.lose = true;
		expect(() => log.main("end", id, body())).toThrow("応答を失った");
		log.main("end", id, body());
		log.main("end", id, body());
		expect(github.comments).toHaveLength(1);
		expect(github.comments[0].body).toContain(log.DONE);
	});
	test("始めた記録も、応答を失ってやり直しても1件のまま", () => {
		github.lose = true;
		expect(() => start()).toThrow("応答を失った");
		const id = start();
		expect(github.comments).toHaveLength(1);
		log.main("end", id, body());
	});
	test("動いている間は、別の回を始めない。前の回のIDでは終わりを書けない", () => {
		const first = start();
		expect(() => start()).toThrow("動いている");
		later(24);
		start();
		expect(() => log.main("end", first, body())).toThrow("今の回のID");
	});
	test("運用ログが閉じていれば、始めずに終了コード 2 を返す", () => {
		github.issues[0].state = "closed";
		github.issues = [];
		log.main("start");
		expect(process.exitCode).toBe(2);
		expect(github.comments).toHaveLength(0);
	});
	test("他人が目印をまねても知らせない", () => {
		const fake = `${MARK}${log.RUNNING}`;
		const old = { created_at: new Date(START - 30 * HOUR).toISOString() };
		expect(watch.overdue([by("x", "NONE", fake, old)], START)).toHaveLength(0);
	});
});
