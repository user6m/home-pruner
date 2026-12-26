import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { blockedCommand, blockedTool } from "./owner-only.mjs";

const REPO = "repos/{owner}/{repo}";

const BLOCKED = [
	// マージと承認
	"gh pr merge 12 --squash",
	"/usr/bin/gh pr merge 12",
	"gh pr view 12; gh pr merge 12",
	"gh pr review 12 --approve",
	"gh api -X PUT repos/user6m/home-pruner/pulls/12/merge",
	`gh api ${REPO}/pulls/12/merge --method=PUT`,
	`gh api -XPUT ${REPO}/pulls/12/merge`,
	`gh api -X GET -X PUT ${REPO}/pulls/12/merge`,
	`gh api ${REPO}/merges -f base=main -f head=claude/x`,
	`gh api -X POST ${REPO}/actions/runs/1/pending_deployments`,
	"gh api graphql -f query='mutation { mergePullRequest }'",
	"gh api graphql -F query=@m.graphql",
	"curl -X PUT https://api.github.com/repos/o/r/pulls/12/merge",
	// 中身が決まらない、または隠れた書き方
	"P=merge; gh pr $P 12",
	'gh pr "$ACTION" 12',
	'bash -c "gh pr merge 12"',
	"bash <<'EOF'\ngh pr merge 12\nEOF",
	"cat <<'EOF' | bash\ngh pr merge 12\nEOF",
	'echo "$(gh pr merge 12)"',
	"echo 'gh pr merge 12' | sh",
	"echo 12 | xargs -I {} gh pr merge {}",
	'eval "gh pr merge 12"',
	"timeout 9 gh pr merge 12",
	"gh pr merge 12 &",
	'node -e "require(`child_process`).execSync(`gh pr merge 12`)"',
	'pnpm exec sh -c "gh pr merge 12"',
	// main とタグ
	"git push",
	"git push origin",
	"git push origin main",
	"git push --dry-run origin HEAD:main",
	"git push origin HEAD:refs/heads/main",
	"git push origin +claude/x:main",
	"git push origin HEAD",
	"git push origin claude/x main",
	"git push origin :claude/x",
	"git push origin --delete claude/x",
	"git push --all origin",
	"git push --tags origin",
	"git push origin v1.0.5",
	"git push origin claude/x:refs/tags/v1.0.5",
	"git push https://github.com/user6m/home-pruner claude/x",
	"git push origin claude/x:$TARGET",
	"git -C ../home-pruner push origin main",
	"git -c alias.x=push x origin main",
	"git config alias.x push",
	"git config core.hooksPath tmp",
	"git -C ../x config --global user.name x",
	"git config --unset user.name",
	// 引用符で分けた名前
	'g"h" pr merge 12',
	"g'h' pr merge 12",
	"npm pub'lish'",
	"git pu\\sh origin main",
	'npm "pub"lish',
	'git pu"sh" origin main',
	"git con'fig' core.hooksPath tmp",
	"git config remote.origin.pushurl https://example.com/x.git",
	"git remote set-url origin https://example.com/x.git",
	`gh api -X PATCH ${REPO}/git/refs/heads/main -f sha=abc`,
	`gh api -X PUT ${REPO}/contents/a.txt -f message=x`,
	`gh api ${REPO}/git/refs -f ref=refs/tags/v1.0.5 -f sha=abc`,
	// npm への公開とリリース
	"npm publish",
	"npm publish --dry-run",
	"cd dist && npm publish",
	"npx -y pnpm@10.29.3 publish",
	"pnpm -C app publish",
	"npm stage approve 1",
	"npm unpublish @o/p@1.0.0",
	"npm dist-tag add @o/p@1.0.0 latest",
	"npx release-it",
	"curl -X PUT https://registry.npmjs.org/@o%2fp -d @a.json",
	"gh release create v1.0.5",
	`gh api ${REPO}/releases -f tag_name=v1.0.5`,
	// ワークフロー、設定、ログイン
	"gh workflow run release.yml",
	"gh run rerun 2",
	`gh api -X POST ${REPO}/actions/runs/2/rerun-failed-jobs`,
	`gh api -X DELETE ${REPO}/rulesets/1`,
	"gh api -X PATCH repos/user6m/home-pruner -F allow_auto_merge=true",
	"gh secret set NPM_TOKEN",
	"gh repo edit --visibility private",
	"gh auth token",
	"gh auth status --show-token",
	"gh auth switch",
	"GH_CONFIG_DIR=/other gh pr view 1",
	"export GH_TOKEN=x",
	"GIT_CONFIG_COUNT=1 git fetch origin",
	"GIT_SSH_COMMAND=x git push origin claude/x",
	"gh issue comment 1 -R other/repo -b hi",
	`gh api ${REPO}/issues/3/comments -F body=@a.md`,
	"git credential fill",
	// ほかの人のコードの取り込み
	"gh pr checkout 63",
	"git fetch origin pull/63/head",
	"git fetch origin refs/pull/63/head:x/y && git checkout x/y",
];

const ALLOWED = [
	// 読み取り
	"gh pr view 12 --json title,body",
	"gh pr checks 12",
	"gh run list --limit 5 | head -3",
	`gh api ${REPO}/pulls/12/files --paginate --jq '.[] | select(.status != "removed") | .filename'`,
	`gh api "${REPO}/issues?state=open&per_page=100"`,
	`gh api -X GET ${REPO}/issues -f state=open`,
	"gh issue list -R other/repo",
	"gh auth status",
	"git remote -v",
	"git log --grep 'pull/63/head'",
	"git log --grep push --oneline",
	"git fetch origin main 2>&1 | tail -3",
	"git config --get remote.origin.url",
	"git config user.name",
	"git config --global --get user.name",
	"git commit -m 'fix: issue-3 : Read the git config'",
	'grep -rn "it\'s" src',
	"git config --list --show-origin --name-only",
	// PRを作るまでの書き込み
	"git push origin claude/auto-20261226-help",
	"git push -u origin claude/auto-20261226-help 2>&1",
	"git push --dry-run origin HEAD:refs/heads/claude/auto-check",
	"git push --force-with-lease origin user6m/auto-dev",
	"gh pr create --draft --title 'fix: issue-3 : x' --body-file .auto-dev/pr.md",
	"gh pr ready 12",
	"gh pr ready 12 --undo",
	"node .claude/skills/auto-dev/scripts/post.mjs comment 3 chair .auto-dev/a.md",
	"orca orchestration send --subject 'PR 12 を push しました' --body 'マージ待ちです'",
	// ふだんの開発
	"npx pnpm@10.29.3 install --frozen-lockfile",
	"pnpm typecheck && pnpm lint:ci && pnpm test",
	"pnpm test publish.test.ts",
	"npm view @user6m/home-pruner version",
	"git commit -m 'docs: issue-3 : Explain how to publish'",
	"git commit -F .auto-dev/message.txt",
	"GIT_AUTHOR_NAME=a GIT_COMMITTER_NAME=a git commit -F .auto-dev/message.txt",
	"git add src/push.ts",
	"grep -rn 'gh pr merge' docs",
	"echo 'npm publish はオーナーが行う'",
	"# push する前に確かめる\npnpm test",
	"NODE_ENV=test node dist/main.js --help",
	"rm -rf dist",
];

describe("Bash", () => {
	test.each(BLOCKED)("止める: %s", (command) => {
		expect(blockedCommand(command)).not.toBeNull();
	});
	test.each(ALLOWED)("止めない: %s", (command) => {
		expect(blockedCommand(command)).toBeNull();
	});
});

test("短い名前がローカルのタグと同じpushは止める", () => {
	const push = (refspec) =>
		blockedCommand(
			`git push origin ${refspec}`,
			"bash",
			false,
			(name) => name === "releases/demo",
		);
	for (const refspec of [
		"releases/demo",
		"releases/demo:user6m/x",
		"HEAD:releases/demo",
	]) {
		expect(push(refspec)).not.toBeNull();
	}
	expect(push("user6m/x")).toBeNull();
	expect(push("HEAD:refs/heads/releases/demo")).toBeNull();
});

describe("自動開発の作業フォルダ", () => {
	test.each([
		"gh pr create --draft --title x --body-file a.md",
		"gh pr ready 12",
		"gh issue comment 3 --body x",
		"git push origin claude/auto-20261226-help",
		"git push origin claude/x:refs/heads/claude/auto-x",
	])("直接の書き込みを止める: %s", (command) => {
		expect(blockedCommand(command, "bash", true)).not.toBeNull();
	});
	test.each([
		"node ../approved/scripts/auto-dev/post.mjs push claude/auto-x --dry-run",
		'node ../approved/scripts/auto-dev/post.mjs issue chair .auto-dev/a.md "一覧を速くする"',
		"git fetch origin",
		"pnpm test:e2e",
	])("固定のスクリプトとふだんの作業は止めない: %s", (command) => {
		expect(blockedCommand(command, "bash", true)).toBeNull();
	});
});

describe("PowerShell", () => {
	test.each([
		"gh pr merge 12",
		"GH.EXE pr merge 12",
		"& gh pr merge 12",
		"npm publish",
		"git pu`sh origin main",
		"npm pub`lish",
		"git push origin main",
		"git push origin HEAD:main; if ($?) { echo ok }",
		"$env:GH_TOKEN = 'x'",
		"Start-Process gh -ArgumentList 'pr','merge','12'",
		"Invoke-RestMethod https://api.github.com/repos/o/r/merges -Method Post",
	])("止める: %s", (command) => {
		expect(blockedCommand(command, "powershell")).not.toBeNull();
	});
	test.each([
		"gh pr view 12",
		"git push origin claude/auto-20261226-help",
		"Get-Content C:\\work\\a.md | Select-String push",
		"$x = Get-Date; Write-Output $x",
		"npx pnpm@10.29.3 test",
	])("止めない: %s", (command) => {
		expect(blockedCommand(command, "powershell")).toBeNull();
	});
});

describe("MCPツール", () => {
	test.each([
		"mcp__github__merge_pull_request",
		"mcp__plugin_github_github__enable_pr_auto_merge",
		"mcp__github__push_files",
		"mcp__github__create_or_update_file",
		"mcp__github__actions_run_trigger",
		"mcp__github__create_release",
		"mcp__github__create_pull_request",
	])("止める: %s", (tool) => {
		expect(blockedTool(tool)).not.toBeNull();
	});
	test.each([
		"mcp__github__get_file_contents",
		"mcp__github__pull_request_read",
		"mcp__terminal__try_home_pruner",
		"mcp__docs__update",
	])("止めない: %s", (tool) => {
		expect(blockedTool(tool)).toBeNull();
	});
});

describe("hookの終了コード", () => {
	const run = (input, ...args) =>
		spawnSync(
			process.execPath,
			[
				fileURLToPath(new URL("./block-owner-only.mjs", import.meta.url)),
				...args,
			],
			{ input, encoding: "utf8" },
		);
	const call = (tool_name, command, ...args) =>
		run(JSON.stringify({ tool_name, tool_input: { command } }), ...args);

	test("止める操作は、理由を示して 2 で終わる", () => {
		for (const tool of ["Bash", "PowerShell", "Monitor"]) {
			const { status, stderr } = call(tool, "gh pr merge 1");
			expect(status).toBe(2);
			expect(stderr).toContain("止めました");
		}
	});
	test("問題のない操作は 0 で終わる", () => {
		expect(call("Bash", "git status").status).toBe(0);
		expect(call("Bash", "gh pr ready 1").status).toBe(0);
		expect(call("Bash", "gh pr ready 1", "auto").status).toBe(2);
	});
	test("ローカルにあるタグと同じ名前のpushは 2 で終わる", () => {
		const cwd = mkdtempSync(join(tmpdir(), "hook-test-"));
		const git = (...args) => spawnSync("git", args, { cwd });
		git("init", "-q");
		const id = "-c user.name=x -c user.email=x@example.invalid".split(" ");
		git(...id, "commit", "-q", "--allow-empty", "-m", "x");
		git("tag", "releases/demo");
		const push = (name) =>
			run(
				JSON.stringify({
					tool_name: "Bash",
					tool_input: { command: `git push origin ${name}` },
					cwd,
				}),
			).status;
		expect(push("releases/demo")).toBe(2);
		expect(push("releases/other")).toBe(0);
		rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
	});
	test("入力を読めないときも止める", () => {
		expect(run("{").status).toBe(2);
		expect(run("{}").status).toBe(2);
	});
});
