import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
	blockedOperation,
	blockedPowerShell,
	blockedTool,
} from "./owner-only.mjs";

const BLOCKED = [
	// マージと承認
	"gh pr merge 12 --squash",
	"gh pr -R o/r merge 12",
	'bash -c "gh pr merge 12"',
	"bash <<'EOF'\ngh pr merge 12\nEOF",
	"cat <<'EOF' | bash\ngh pr merge 12\nEOF",
	'echo "$(gh pr merge 12)"',
	"echo 12 | xargs -I {} gh pr merge {}",
	"gh api -X PUT repos/o/r/pulls/12/merge",
	"gh api repos/o/r/pulls/12/merge --method=PUT",
	"curl -X PUT https://api.github.com/repos/o/r/pulls/12/merge",
	"gh api -X POST repos/o/r/actions/runs/1/pending_deployments",
	"gh api graphql -f query='mutation { mergePullRequest }'",
	"gh api graphql -F query=@m.graphql",
	// npm への公開とリリース
	"npm publish",
	"npm publish --access public",
	"pnpm publish --no-git-checks",
	"cd dist && npm publish",
	"npx -y pnpm@10.29.3 publish",
	"pnpm -C app publish",
	"pnpm exec npm publish",
	"npm.cmd publish",
	"npm unpublish @o/p@1.0.0",
	"npm dist-tag add @o/p@1.0.0 latest",
	"npm publish --dry-run; npm publish",
	"npx release-it",
	"curl -X PUT https://registry.npmjs.org/@o%2fp -d @a.json",
	"gh release create v1.0.5",
	"gh api repos/o/r/releases -f tag_name=v1.0.5",
	"git push origin v1.0.5",
	"git push origin refs/tags/v1.0.5",
	"git push origin tag v1.0.5",
	"git push --tags origin",
	"git push --follow-tags origin claude/x",
	"gh api repos/o/r/git/refs -f ref=refs/tags/v1.0.5 -f sha=abc",
	// ワークフローと設定
	"gh workflow run release.yml",
	"gh run rerun 2",
	"gh api -X POST repos/o/r/actions/runs/2/rerun-failed-jobs",
	"gh api -X DELETE repos/o/r/rulesets/1",
	"gh api -X PATCH repos/o/r -F allow_auto_merge=true",
	"gh secret set NPM_TOKEN",
	"gh repo edit --visibility private",
	// 着手の許可はラベルで行うので、自分では付けない
	"gh label create auto-dev",
	"gh issue edit 3 --add-label auto-dev",
	"gh issue create -t x -b y --label auto-dev",
	"gh api repos/o/r/issues/3/labels -f 'labels[]=auto-dev'",
	"gh api repos/o/r/issues -f title=x -f 'labels[]=auto-dev'",
	// main への push と、送り先の分からない push
	"git push origin main",
	"git push origin HEAD:main",
	"git push \\\n  origin main",
	"git -C /repo push origin +topic:refs/heads/main && echo ok",
	"git push",
	"git push 2>&1 | tail -1",
	"git checkout main && git push origin HEAD",
	'git push origin "$BRANCH"',
	"git push --all origin",
	"git push origin '*:*'",
	"(cd app; git push origin main)",
	'git commit -m "$(cat <<\'EOF\'\n:) say "x\nEOF\n)" && git push origin main',
	"gh api -X PUT repos/o/r/contents/a.md -f message=x",
	// 外部のコード
	"git fetch origin pull/12/head:x",
	"gh pr checkout 12",
	"git remote add other https://github.com/other/repo",
	"git fetch https://github.com/other/repo",
];
const ALLOWED = [
	"git push -u origin claude/auto-main-menu",
	"git push origin claude/release-v1.0.5",
	"git push origin HEAD:claude/x",
	"git push --dry-run origin HEAD:refs/heads/claude/auto-check",
	"git fetch origin main && git merge origin/main",
	"git commit -m 'npm publish を止める' # don't",
	"cat > a.md <<'EOF'\nnpm publish\ngit push origin main\nEOF\necho done",
	"grep -rn 'npm publish' docs",
	"npm publish --dry-run",
	"npm view @o/p version",
	"pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint:ci && pnpm test",
	"npx pnpm@10.29.3 test:e2e",
	"gh pr create --draft --title 'fix: issue-1 : x' --body-file b.md",
	"gh pr view 12 --json body",
	"gh run view 1 --log-failed",
	"gh release list",
	"gh api repos/o/r/pulls/12",
	"gh api repos/o/r/issues/12/comments -f body='labels=x gh pr merge'",
	"gh api repos/o/r/issues -f title=x -f body=y",
	"gh api -X POST repos/o/r/pulls/12/ccr/ready_for_review",
	"git remote -v && git fetch -q origin main claude/x",
	"for i in $(seq 3); do echo $((i + 1)); done",
];

describe("Bash", () => {
	test.each(BLOCKED)("止める: %s", (command) => {
		expect(blockedOperation(command)).toBeTruthy();
	});
	test.each(ALLOWED)("通す: %s", (command) => {
		expect(blockedOperation(command)).toBeNull();
	});
	test.each(['echo "a', "echo $(ls", "cat <<EOF\nx", "echo 'a"])(
		"読みきれなければ例外にして、hook に止めさせる: %s",
		(command) => {
			expect(() => blockedOperation(command)).toThrow();
		},
	);
});

describe("PowerShell", () => {
	test.each([
		"gh pr merge 12",
		"npm publish",
		"git -C x pu`sh origin main",
		"& gh.exe pr view 1",
		"Invoke-RestMethod https://api.github.com/repos/o/r/merges -Method Post",
	])("止める: %s", (command) => {
		expect(blockedPowerShell(command)).toBeTruthy();
	});
	test.each(["git status", "pnpm test", "Get-ChildItem src"])(
		"通す: %s",
		(command) => {
			expect(blockedPowerShell(command)).toBeNull();
		},
	);
});

test("GitHub の MCP ツールは、マージ、main への書き込み、ラベルの変更を止める", () => {
	expect(blockedTool("mcp__github__merge_pull_request", {})).toBeTruthy();
	expect(blockedTool("mcp__github__create_or_update_file", {})).toBeTruthy();
	expect(
		blockedTool("mcp__github__push_files", { branch: "main" }),
	).toBeTruthy();
	expect(
		blockedTool("mcp__github__issue_write", { labels: ["auto-dev"] }),
	).toBeTruthy();
	expect(
		blockedTool("mcp__github__push_files", { branch: "claude/x" }),
	).toBeNull();
});

test("hook として呼ぶと、止める操作と壊れた入力は終了コード 2 になる", () => {
	const run = (input) =>
		spawnSync(
			process.execPath,
			[fileURLToPath(new URL("block-owner-only.mjs", import.meta.url))],
			{ input },
		).status;
	const call = (tool, command) =>
		JSON.stringify({ tool_name: tool, tool_input: { command } });
	expect(run(call("Bash", "npm publish"))).toBe(2);
	expect(run(call("PowerShell", "npm publish"))).toBe(2);
	expect(run(call("Bash", "git status"))).toBe(0);
	expect(run("{")).toBe(2);
});
