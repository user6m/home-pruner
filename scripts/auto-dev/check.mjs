/**
 * 今いるフォルダのビルドとテストを、必要な環境変数だけで動かす。
 *
 * check.mjs [install | build | typecheck | lint:ci | test | test:e2e ...]   省くと「4コマンド」
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cleanEnv } from "../lib/clean-env.mjs";
import { run } from "./github.mjs";

const FOUR = ["typecheck", "lint:ci", "test", "test:e2e"];

export function main(...names) {
	for (const name of names) {
		if (!["install", "build", ...FOUR].includes(name)) {
			throw new Error(`動かせるのは install, build, ${FOUR.join(", ")} だけ`);
		}
	}
	const { packageManager } = JSON.parse(readFileSync("package.json", "utf8"));
	const [pnpm] = packageManager.match(/^pnpm@\d+\.\d+\.\d+/) ?? [];
	if (!pnpm) throw new Error("package.json の packageManager が読めない");
	const failed = (names.length > 0 ? names : FOUR).filter((name) => {
		const args = name === "install" ? "install --frozen-lockfile" : name;
		// Windows の npx は .cmd なので、シェルを通す
		const { status } = spawnSync(`npx --yes ${pnpm} ${args}`, {
			env: cleanEnv(),
			shell: true,
			stdio: "inherit",
		});
		return status !== 0;
	});
	if (failed.length > 0) throw new Error(`失敗: ${failed.join(", ")}`);
}

run(import.meta.url, main);
