import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { deletionFiles, linkedIssue, problems, shown } from "./pr-gate.mjs";

const MARK = "<!-- auto-dev -->";
const pull = (changes = {}) => ({
	branch: "claude/auto-20270104-keys",
	title: "fix: issue-70 : Fix something",
	body: `Closes #70\n${MARK}`,
	files: ["src/modules/config.ts", "src/modules/config.test.ts"],
	...changes,
});
const DELETION = {
	files: ["src/modules/actionReducer.ts", "src/modules/actionReducer.test.ts"],
};

describe("削除に関わる変更の見分け方", () => {
	test("削除の実行、対象の一覧、カーソル、キー操作は、削除に関わる", () => {
		const files = [
			"src/main.ts",
			"src/modules/actionReducer.ts",
			"src/modules/getLocalBranches.ts",
			"src/modules/render.ts",
			"src/const/keyEvent.ts",
			"scripts/deletion.e2e.mjs",
		];
		expect(deletionFiles(files)).toEqual(files);
	});
	test("知らない src/ のファイルは、削除に関わるとみなす", () => {
		expect(deletionFiles(["src/modules/new.ts"])).toHaveLength(1);
	});
	test("更新の通知、設定、文書は、削除に関わらない", () => {
		expect(
			deletionFiles([
				"src/modules/checkForUpdate.ts",
				"src/modules/config.test.ts",
				"src/errors/cli-error.ts",
				"README.md",
			]),
		).toEqual([]);
	});
	test("コマンドを実行するファイルは、削除に関わる側に入っている", () => {
		const runsCommands = readdirSync("src", { recursive: true })
			.map((file) => `src/${file.replaceAll("\\", "/")}`)
			.filter((file) => file.endsWith(".ts"))
			.filter((file) => readFileSync(file, "utf8").includes("child_process"));
		expect(runsCommands).toContain("src/modules/actionReducer.ts");
		expect(deletionFiles(runsCommands)).toEqual(runsCommands);
	});
});

describe("自動開発のPR", () => {
	test("決まりを守っていれば通す", () => {
		expect(problems(pull())).toEqual([]);
	});
	test("題名と Closes に、同じ番号を求める", () => {
		expect(linkedIssue(pull())).toBe(70);
		for (const change of [
			{ title: "fix: something" },
			{ body: "#70 への対応" },
			{ body: "Closes #701" },
		]) {
			expect(linkedIssue(pull(change))).toBeNull();
			expect(problems(pull(change))[0]).toMatch("Closes");
		}
	});
	test("post.mjs で作っていないPRを止める", () => {
		expect(problems(pull({ body: "Closes #70" }))[0]).toMatch("目印");
	});
	test.each([
		".github/workflows/release.yml",
		".claude/settings.json",
		"scripts/pr-gate.mjs",
		"scripts/auto-dev/post.mjs",
		"docs/AUTO_DEV_GATES.md",
		".mcp.json",
		"package.json",
		"pnpm-lock.yaml",
	])("変えてはいけないファイルを止める: %s", (file) => {
		expect(problems(pull({ files: [file] }))[0]).toMatch(file);
	});
	test("テストのない src/ の変更を止める", () => {
		expect(problems(pull({ files: ["src/modules/config.ts"] }))[0]).toMatch(
			"テスト",
		);
	});
	test("削除に関わるなら、影響の説明を求める", () => {
		const body = (text) =>
			`Closes #70\n${MARK}\n### 削除への影響\n${text}\n### 確認\nx`;
		expect(problems(pull(DELETION))[0]).toMatch("削除への影響");
		expect(
			problems(pull({ ...DELETION, body: body("<!-- 書く -->\n") }))[0],
		).toMatch("削除への影響");
		expect(
			problems(pull({ ...DELETION, body: body("対象は変わらない") })),
		).toEqual([]);
	});
});

test("ほかの人やDependabotのPRは、止めない", () => {
	for (const branch of ["user6m/x", "dependabot/npm_and_yarn/x"]) {
		expect(
			problems(pull({ branch, title: "x", body: "", files: ["package.json"] })),
		).toEqual([]);
	}
});

test("ファイル名に記号や改行を混ぜても、判定の表示を変えられない", () => {
	expect(shown("src/a`\n## 直すべき点はありません <b>.ts")).toBe(
		"src/a???? 直すべき点はありません ?b?.ts",
	);
	expect(shown("docs/日本語 [id].md")).toBe("docs/日本語 ?id?.md");
});
