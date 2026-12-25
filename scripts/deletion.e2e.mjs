/**
 * ビルドした home-pruner を一時リポジトリで実際に動かし、消えてよいブランチだけが消えることを確かめる。
 * 実行: pnpm test:e2e
 *
 * 単体テストは git の呼び出しを置き換えているので、本当に消えるもの・残るものはここでしか確かめられない。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Sandbox } from "./lib/sandbox.mjs";

const ENTER = "\r";
const DOWN = "\x1b[B";
const UP = "\x1b[A";

/**
 * 実行の前後で、expected のブランチだけが消え、ほかは1つも変わらないこと。最後の画面を返す。
 * 画面では a-merged, b-unmerged, c-merged, main の順に並ぶ
 */
async function deletesOnly(expected, keys, options) {
	const sandbox = new Sandbox(options);
	try {
		const remaining = sandbox.branches();
		const screens = await sandbox.press(keys);
		for (const name of expected) {
			assert.ok(name in remaining, `用意していないブランチ: ${name}`);
			delete remaining[name];
		}
		assert.deepEqual(sandbox.branches(), remaining);
		return screens.at(-1);
	} finally {
		sandbox.remove();
	}
}

describe("ブランチの削除", { concurrency: 4 }, () => {
	test("起動して終わるだけでは、何も消えない", () => deletesOnly([], []));

	test("Enter 1回では選ぶだけで、消えない", async () => {
		assert.match(await deletesOnly([], [ENTER]), /a-merged.*\[Pending\]/);
	});

	test("Enter 2回で、選んだマージ済みのブランチだけが消える", async () => {
		const screen = await deletesOnly(["a-merged"], [ENTER, ENTER]);
		assert.match(screen, /Deleted branch: a-merged/);
	});

	test("移動した先のブランチだけが消える", () =>
		deletesOnly(["c-merged"], [DOWN, DOWN, ENTER, ENTER]));

	test("上に戻ってから選ぶと、戻った先だけが消える", () =>
		deletesOnly(["a-merged"], [DOWN, DOWN, UP, UP, ENTER, ENTER]));

	test("マージしていないブランチは、Enter では消えない", async () => {
		const screen = await deletesOnly([], [DOWN, ENTER, ENTER]);
		assert.match(screen, /Failed to delete branch/);
	});

	test("マージしていないブランチは、選んでから f を押すと消える", () =>
		deletesOnly(["b-unmerged"], [DOWN, ENTER, "f"]));

	test("選ばずに f を押しても、消えない", () => deletesOnly([], ["f"]));

	test("選んだ後に移動すると、選択が外れて消えない", () =>
		deletesOnly([], [ENTER, DOWN, "f"]));

	test("選んだ後に離れて戻っても、選択は残らない", () =>
		Promise.all([
			deletesOnly([], [ENTER, DOWN, UP, ENTER]),
			deletesOnly([], [ENTER, DOWN, UP, "f"]),
		]));

	test("消した直後に Enter を1回押しても、次のブランチは消えない", () =>
		deletesOnly(["a-merged"], [ENTER, ENTER, ENTER]));

	// git も今いるブランチの削除を断るので、残ったことだけでは、このツールが守ったとは言えない。
	// 選べないこと (Pending も失敗の表示も出ないこと) まで確かめる
	for (const [index, current] of ["a-merged", "b-unmerged"].entries()) {
		test(`今いるブランチ (${current}) は、選べず、消えない`, async () => {
			const move = Array(index).fill(DOWN);
			const check = async (...keys) => {
				const screen = await deletesOnly([], [...move, ...keys], { current });
				assert.ok(screen.includes(`${current} (current)`));
				assert.doesNotMatch(screen, /Pending|Failed/);
			};
			await Promise.all([check(ENTER), check(ENTER, ENTER), check(ENTER, "f")]);
		});
	}

	test("ほかのブランチにいても、選んだブランチだけが消える", () =>
		deletesOnly(["c-merged"], [DOWN, DOWN, ENTER, ENTER], {
			current: "a-merged",
		}));
});
