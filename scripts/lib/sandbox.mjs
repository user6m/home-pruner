/** ビルドした home-pruner を、使い捨てのリポジトリの中だけで動かす。手元のリポジトリには触れない */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanEnv } from "./clean-env.mjs";

const DIST = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
const EXIT_SCREEN = "\x1b[?1049l";
const BRANCHES = [
	{ name: "a-merged", merged: true },
	{ name: "b-unmerged", merged: false },
	{ name: "c-merged", merged: true },
];

export class Sandbox {
	/** @param options.current 起動するときにいるブランチ */
	constructor({ branches = BRANCHES, current = "main" } = {}) {
		this.home = realpathSync.native(
			mkdtempSync(join(tmpdir(), "home-pruner-e2e-")),
		);
		this.repo = join(this.home, "repo");
		// GIT_DIR などが残っていると、一時リポジトリではなく手元のリポジトリを操作してしまう
		this.env = cleanEnv();
		Object.assign(this.env, {
			HOME: this.home,
			USERPROFILE: this.home,
			APPDATA: this.home,
			LOCALAPPDATA: this.home,
			GH_CONFIG_DIR: this.home,
			GIT_CONFIG_GLOBAL: join(this.home, "gitconfig"),
			GIT_CONFIG_NOSYSTEM: "1",
			NODE_ENV: "e2e",
		});
		writeFileSync(join(this.home, "gitconfig"), "");
		writeFileSync(
			join(this.home, ".home-pruner.json"),
			'{"checkForUpdates":false}',
		);
		try {
			execFileSync("git", ["init", "-q", "--initial-branch=main", this.repo], {
				env: this.env,
			});
			assert.equal(
				realpathSync.native(this.git("rev-parse", "--show-toplevel")),
				this.repo,
			);
			this.git("config", "user.email", "e2e@example.invalid");
			this.git("config", "user.name", "e2e");
			this.git("commit", "-q", "--allow-empty", "-m", "initial");
			for (const { name, merged } of branches) {
				this.git("branch", "--", name);
				if (merged) continue;
				this.git("checkout", "-q", name, "--");
				this.git("commit", "-q", "--allow-empty", "-m", `only on ${name}`);
				this.git("checkout", "-q", "main", "--");
			}
			this.git("checkout", "-q", current, "--");
		} catch (error) {
			this.remove();
			throw error;
		}
	}

	git(...args) {
		return execFileSync("git", args, {
			cwd: this.repo,
			env: this.env,
			encoding: "utf8",
			stdio: "pipe",
		}).trim();
	}

	/** ブランチ名と指しているコミットの一覧。名前だけでなく、指す先が動いていないことも確かめる */
	branches() {
		return Object.fromEntries(
			this.git(
				"for-each-ref",
				"--format=%(refname:short) %(objectname)",
				"refs/heads",
			)
				.split("\n")
				.map((line) => line.split(" ")),
		);
	}

	/**
	 * キーを1つずつ送り、画面が描き直されてから次を送る。最初の画面と、キーごとの画面を返す。
	 * @param options.quiet この時間 (ミリ秒) 待っても描き直されないキーは、画面を null とする。なければ失敗にする
	 */
	async press(keys, { rows = 50, quiet = 0 } = {}) {
		// 端末がなくても動くように、生の入力モードと画面の行数だけを補う
		const terminal = `data:text/javascript,${encodeURIComponent(
			`process.stdin.setRawMode = () => process.stdin; process.stdout.rows = ${rows};`,
		)}`;
		const child = spawn(process.execPath, ["--import", terminal, DIST], {
			cwd: this.repo,
			env: this.env,
			timeout: 30_000 + quiet * keys.length,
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
		const drawn = () => output.split("\x1b[2J").slice(1);
		const left = () => output.includes(EXIT_SCREEN);
		/** @returns done を満たせば true。limit ミリ秒を過ぎたら false */
		const until = async (done, limit) => {
			let late = false;
			const timer =
				limit > 0 &&
				setTimeout(() => {
					late = true;
					wake();
				}, limit);
			while (!done() && !late) {
				assert.ok(!ended, `途中で終了した: ${errors}`);
				await new Promise((resolve) => {
					wake = resolve;
				});
			}
			clearTimeout(timer);
			return done();
		};
		// キーの案内は画面の最後に出るので、これがあれば描き終わっている
		const reached = (count) =>
			(drawn().length >= count && drawn().at(-1).includes("Toggle Banner")) ||
			left();
		await until(() => reached(1));
		const screens = [drawn().at(-1)];
		for (const key of keys) {
			if (left()) break;
			const count = drawn().length;
			child.stdin.write(key);
			const changed = await until(() => reached(count + 1), quiet);
			screens.push(changed && !left() ? drawn().at(-1) : null);
		}
		if (!left()) child.stdin.write("q");
		await until(left);
		// 端末ではなくパイプをつないでいるので、終わった後も入力待ちでプロセスが残る
		child.kill();
		await closed;
		assert.equal(errors, "");
		return screens;
	}

	remove() {
		rmSync(this.home, { recursive: true, force: true, maxRetries: 5 });
	}
}
