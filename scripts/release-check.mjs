/**
 * main の package.json のバージョンを、公開してよいかを判定する (release.yml から呼ぶ)。
 *
 * 直前のコミットとの差ではなく、タグの有無で決める。履歴の取得に左右されず、
 * 公開に失敗したバージョンも、次の実行でもう一度対象になるため。
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;

export function compareVersions(a, b) {
	const [left, right] = [a, b].map((v) => v.match(SEMVER).slice(1).map(Number));
	const index = left.findIndex((n, i) => n !== right[i]);
	return index === -1 ? 0 : left[index] - right[index];
}

/** @returns 公開するなら true、すでに公開済みなら false。おかしなバージョンは例外にして止める */
export function shouldRelease(version, tags) {
	if (!SEMVER.test(version) || version.startsWith("v")) {
		throw new Error(`バージョンが X.Y.Z の形ではない: ${version}`);
	}
	if (tags.includes(`v${version}`)) return false;
	const newer = tags.find(
		(tag) => SEMVER.test(tag) && compareVersions(tag, version) > 0,
	);
	if (newer) throw new Error(`公開済みの ${newer} より古い: ${version}`);
	return true;
}

function main() {
	const { version } = JSON.parse(readFileSync("package.json", "utf8"));
	const tags = execFileSync("git", ["ls-remote", "--tags", "origin"], {
		encoding: "utf8",
	})
		.split("\n")
		.map((line) => line.split("refs/tags/")[1])
		.filter((tag) => tag && !tag.endsWith("^{}"));
	const release = shouldRelease(version, tags);
	console.log(
		`v${version}: ${release ? "未公開" : "公開済みなので何もしない"}`,
	);
	if (process.env.GITHUB_OUTPUT) {
		appendFileSync(
			process.env.GITHUB_OUTPUT,
			`release=${release}\nversion=${version}\n`,
		);
	}
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
