# test

## テストの実行手順

### watch モードで実行する場合
1. `pnpm test:watch <path>`

### watch なしで実行する場合
1. `pnpm test <path>`

### 実際にブランチを消して確かめる場合
1. `pnpm test:e2e`

ビルドした home-pruner を OS の一時ディレクトリの使い捨てリポジトリで動かし、消えてよいブランチだけが消えることを確かめる。
自身の git リポジトリのブランチには影響しない。削除に関わる変更をしたら、`scripts/deletion.e2e.mjs` に場面を足す。
