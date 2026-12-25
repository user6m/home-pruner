/**
 * ビルドした home-pruner を一時リポジトリで実際に動かし、消えてよいブランチだけが消えることを確かめる。
 * 実行: pnpm test:e2e
 *
 * 単体テストは git の呼び出しを置き換えているので、本当に消えるもの・残るものはここでしか確かめられない。
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const DIST = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const ENTER = "\r";
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const EXIT_SCREEN = "\x1b[?1049l";
// 端末がなくても動くように、生の入力モードと画面の行数だけを補う
const FAKE_TERMINAL = `data:text/javascript,${encodeURIComponent(
	"process.stdin.setRawMode = () => process.stdin; process.stdout.rows = 50;",
)}`;

let home;
let repo;
let env;

function git(...args) {
	return execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
}

/** ブランチ名と指しているコミットの一覧。名前だけでなく、指す先が動いていないことも確かめる */
function branches() {
	return Object.fromEntries(
		git("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads")
			.split("\n")
			.map((line) => line.split(" ")),
	);
}

beforeEach(() => {
	home = realpathSync.native(mkdtempSync(join(tmpdir(), "home-pruner-e2e-")));
	repo = join(home, "repo");
	// GIT_DIR などが残っていると、一時リポジトリではなく手元のリポジトリを操作してしまう
	env = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
	);
	Object.assign(env, {
		HOME: home,
		USERPROFILE: home,
		GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
		GIT_CONFIG_NOSYSTEM: "1",
		NODE_ENV: "e2e",
	});
	writeFileSync(join(home, "gitconfig"), "");
	writeFileSync(join(home, ".home-pruner.json"), '{"checkForUpdates":false}');
	execFileSync("git", ["init", "-q", "--initial-branch=main", repo], { env });
	assert.equal(realpathSync.native(git("rev-parse", "--show-toplevel")), repo);
	git("config", "user.email", "e2e@example.invalid");
	git("config", "user.name", "e2e");
	git("commit", "-q", "--allow-empty", "-m", "initial");
	// 画面では名前の順に並ぶ: a-merged, b-unmerged, c-merged, main
	git("branch", "a-merged");
	git("branch", "c-merged");
	git("checkout", "-q", "-b", "b-unmerged");
	git("commit", "-q", "--allow-empty", "-m", "only on b-unmerged");
	git("checkout", "-q", "main");
});

afterEach(() => {
	rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

/** キーを1つずつ送り、画面が描き直されてから次を送る。最後の画面を返す */
async function press(...keys) {
	const child = spawn(process.execPath, ["--import", FAKE_TERMINAL, DIST], {
		cwd: repo,
		env,
		timeout: 15_000,
	});
	let output = "";
	let errors = "";
	let ended = false;
	let wake = () => {};
	child.stdout.on("data", (chunk) => {
		output += chunk;
		wake();
	});
	child.stderr.on("data", (chunk) => {
		errors += chunk;
	});
	const closed = new Promise((resolve) => {
		child.on("close", () => {
			ended = true;
			resolve();
			wake();
		});
	});
	const screens = () => output.split("\x1b[2J").slice(1);
	// キーの案内は画面の最後に出るので、これがあれば描き終わっている
	const until = async (done) => {
		while (!done()) {
			assert.ok(!ended, `途中で終了した: ${errors}`);
			await new Promise((resolve) => {
				wake = resolve;
			});
		}
	};
	const drawn = (count) =>
		until(
			() =>
				screens().length >= count && screens().at(-1).includes("Toggle Banner"),
		);
	await drawn(1);
	for (const key of keys) {
		const count = screens().length;
		child.stdin.write(key);
		await drawn(count + 1);
	}
	const last = screens().at(-1);
	child.stdin.write("q");
	await until(() => output.includes(EXIT_SCREEN));
	// 端末ではなくパイプをつないでいるので、終わった後も入力待ちでプロセスが残る
	child.kill();
	await closed;
	assert.equal(errors, "");
	return last;
}

/** 実行の前後で、expected のブランチだけが消え、ほかは1つも変わらないこと */
async function deletesOnly(expected, ...keys) {
	const remaining = branches();
	const screen = await press(...keys);
	for (const name of expected) {
		assert.ok(name in remaining, `用意していないブランチ: ${name}`);
		delete remaining[name];
	}
	assert.deepEqual(branches(), remaining);
	return screen;
}

test("起動して終わるだけでは、何も消えない", () => deletesOnly([]));

test("Enter 1回では選ぶだけで、消えない", async () => {
	assert.match(await deletesOnly([], ENTER), /a-merged.*\[Pending\]/);
});

test("Enter 2回で、選んだマージ済みのブランチだけが消える", async () => {
	const screen = await deletesOnly(["a-merged"], ENTER, ENTER);
	assert.match(screen, /Deleted branch: a-merged/);
});

test("移動した先のブランチだけが消える", () =>
	deletesOnly(["c-merged"], DOWN, DOWN, ENTER, ENTER));

test("上に戻ってから選ぶと、戻った先だけが消える", () =>
	deletesOnly(["a-merged"], DOWN, DOWN, UP, UP, ENTER, ENTER));

test("マージしていないブランチは、Enter では消えない", async () => {
	const screen = await deletesOnly([], DOWN, ENTER, ENTER);
	assert.match(screen, /Failed to delete branch/);
});

test("マージしていないブランチは、選んでから f を押すと消える", () =>
	deletesOnly(["b-unmerged"], DOWN, ENTER, "f"));

test("選ばずに f を押しても、消えない", () => deletesOnly([], "f"));

test("選んだ後に移動すると、選択が外れて消えない", () =>
	deletesOnly([], ENTER, DOWN, "f"));

test("消した直後に Enter を1回押しても、次のブランチは消えない", () =>
	deletesOnly(["a-merged"], ENTER, ENTER, ENTER));

test("今いるブランチは、Enter でも f でも消えない", () =>
	deletesOnly([], DOWN, DOWN, DOWN, ENTER, ENTER, "f"));
