# Release

## Summary
GitHub Actions (`.github/workflows/release.yml`) を使ってリリースする。
`package.json` を変更する push が `main` に入ると workflow が起動し、
まだ公開していない(`vX.Y.Z` のタグがない)バージョンのときだけ、typecheck / lint / test と、
一時リポジトリでの削除の確認を実行する。依存関係の更新のように、バージョンが同じままの変更では何もしない。
その後 `release` Environment の Required reviewer(`@user6m`)による承認を経て、
`npm publish`・タグ作成・GitHub Release の作成までを自動で行う。

`main` への push(通常は PR のマージ)は Write 権限を持つ人なら誰でも行えるが、
実際に npm へ publish されるのは `@user6m` が承認した場合のみ。

## Steps
1. `package.json` のバージョンを更新
  - ex: `v1.0.0` -> `v1.0.1`
2. リリースコミットを作成
  - ex: `chore: release v1.0.1`
3. PR を作成し `main` にマージする(直接 push でも可)
4. GitHub Actions の `Release` workflow が起動するので、`publish` ジョブの承認待ちを確認する
5. `@user6m` が承認すると、`npm publish`・タグ作成・GitHub Release の作成が自動で行われる

`npm publish` に失敗したときはタグが付かないので、原因を直してから `Release` の失敗したジョブを再実行する。
公開はできたのにタグや GitHub Release で失敗したときは、再実行せずに手動で作る(同じバージョンは二度公開できない)。

[自動開発](AUTO_DEV.md)では、手順 1〜3 の PR を Claude が作る。マージと承認は `@user6m` が行う。

## 事前準備(リポジトリ設定側で一度だけ必要)
- リポジトリ Settings → Environments で `release` という Environment を作成し、
  Required reviewers に `@user6m` を設定する
- リポジトリ Settings → Secrets and variables → Actions で `NPM_TOKEN` (npm の Automation トークン) を登録する
