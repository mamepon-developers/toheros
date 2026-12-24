# リリース手順・遡及手順

本リポジトリ（`mamepon-developers/toheros`）のリリースと、既存タグへの GitHub Release 遡及作成の手順です。ブランチ運用を含む全体の流れは [README.md の「このリポジトリの開発」](../README.md#9-このリポジトリの開発) を参照してください。

コマンドはすべてリポジトリのルートで実行します（スクリプトはカレントディレクトリの `CHANGELOG.md` と `package.json` を参照します）。例の `X.Y.Z` はリリースする版数に置き換えてください。

> [!NOTE]
> タグ `v*.*.*` の push を契機に、`.github/workflows/release.yml` が `scripts/release/cli.ts check` で版数整合と `CHANGELOG.md` の節を検証したうえで、`scripts/release/cli.ts notes` の出力を本文として GitHub Release を自動作成します。

## 1. AI が実行してはならない操作

次の操作は外部への公開にあたるため、**人間だけが実行します**。AI には実行させないでください。

- リリースタグの作成・push（`git tag` / `git push origin vX.Y.Z`）
- 遡及スクリプトの `--execute` 指定
- `gh release create` などによる GitHub Release の作成・編集・削除

AI に任せてよいのは、`CHANGELOG.md` の下書き、`cli.ts` による確認、遡及スクリプトの dry-run までです。

## 2. 通常のリリース手順

`feature/tag-X.Y.Z` ブランチ上で行います。手順 1〜3 の変更は、タグを付けるコミット（`C1`）に含めてください。

### 2-1. CHANGELOG を更新する

`CHANGELOG.md` の `## [Unreleased]` の内容を新しい版数の節へ移します。`## [Unreleased]` の見出しは先頭に残します。

```markdown
## [Unreleased]

## [X.Y.Z] - YYYY-MM-DD

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 変更内容 (#123)
```

- 版の節には `破壊的変更: あり` か `破壊的変更: なし` を必ず書きます。
- 各項目には PR・Issue 番号（`#123`）か、7 桁以上のコミット SHA を付けます。
- ファイル末尾に比較リンクを追加します。

  ```markdown
  [X.Y.Z]: https://github.com/mamepon-developers/toheros/compare/v<前版>...vX.Y.Z
  ```

#### 呼び出し側の更新の欄

版の節には、`破壊的変更:` の行（箇条書きがある場合はその後）に `呼び出し側の更新: 必要` か `呼び出し側の更新: 不要` をちょうど 1 つ書きます。この欄が示すのはワークフローファイルの差し替えの要否だけです。設定キーやラベルの変更は `破壊的変更` で示します。

```markdown
呼び出し側の更新: 必要
- 親用: なし
- 子用: `deploy-and-loop.yml` の起動条件を変更 (#123)
```

- **判定基準**: `templates/caller-repo/` 配下の `.github/workflows/*.yml` を前の版のタグと比べ、追加・削除・改名・内容の変更（コメント行を含む）があれば `必要` です。`uses:` の `@<40桁SHA> # vX.Y.Z` だけの違いは無視します。差分がなくても、利用者に差し替えを求める場合は `必要` にできます。最初の版は `不要` です。
- **親用／子用の分け方**: `必要` の場合は、`templates/caller-repo/parent/` の変更を `親用`、`templates/caller-repo/child/` の変更を `子用` に書きます。差し替えがない側は `なし` と書きます（v3.0.0 より前の版は `共通` にまとめます）。`なし` 以外の項目には、差し替えるファイル名と変更点の要約、PR・Issue 番号か SHA を付けます。
- **確認コマンド**: タグを付ける前は作業ツリーと比べます。

  ```bash
  git fetch origin --tags
  git diff v<前版> -- templates/caller-repo       # タグを付ける前
  git diff v<前版> vX.Y.Z -- templates/caller-repo # タグを付けた後
  git status --short templates/caller-repo        # 未追跡の追加ファイルを確認する
  ```

- **差し替え時の注意**: 版のタグに含まれるテンプレートの `uses:` は前の版の SHA を指しています。導入先へコピーするときは、`uses:` をその版の SHA（`git rev-parse "vX.Y.Z^{commit}"`）にしてください。

構造と判定は次のテストで確認できます。

```bash
node --import tsx --test tests/changelog-structure.test.ts tests/changelog-caller-update.test.ts
```

`changelog-caller-update.test.ts` は git のタグを使います。タグのないクローンでは `git fetch --tags`（shallow クローンは `git fetch --unshallow --tags`）を先に実行してください。

### 2-2. package.json の version を更新する

`package.json` の `version` を `X.Y.Z`（`v` なし）に書き換えます。`package.json` は保護パスのため、人間が編集します。

### 2-3. 事前確認する

```bash
# タグ名と package.json の version の一致、CHANGELOG の節の有無を確認する
node --import tsx scripts/release/cli.ts check vX.Y.Z

# Release の本文になる内容を確認する
node --import tsx scripts/release/cli.ts notes vX.Y.Z
```

`check` は成功すると `OK: vX.Y.Z` を表示します。

### 2-4. タグを push する（人間）

変更をコミット・push し、必須チェックがすべて成功したコミット（`C1`）にタグを付けます。

リリース PR では、`Check Release Version`（`check-release-version.yml`）が版数の整合を検査します。このチェックは必須チェックに登録されていないため、必須チェックとは別に結果を確認し、**このチェックが成功したコミット（`C1`）にだけタグを付けてください**。

> [!NOTE]
> リリース PR では、`package.json`（手順 2-2）と `CHANGELOG.md`（手順 2-1）を更新するまで、このチェックは失敗します。

```bash
git switch feature/tag-X.Y.Z
git pull --ff-only
git status                # 未コミットの変更がないことを確認する
git rev-parse HEAD        # C1 の SHA であることを確認する
node --import tsx scripts/release/cli.ts check vX.Y.Z
git tag vX.Y.Z
git push origin vX.Y.Z
```

### 2-5. ワークフローの結果を確認する

```bash
gh run list --workflow=release.yml --limit 5
gh release view vX.Y.Z
```

ワークフローが成功し、Release のタイトルと本文が正しいことを確認します。その後は README.md のリリース手順（`node scripts/build-caller-templates.mjs --pin-engine <C1の40桁SHA> vX.Y.Z` で元ファイルと生成物のエンジン参照を一括更新する `C2`、Approve、Merge commit）を続けます。

## 3. 整合チェックに失敗した場合

| エラーメッセージ | 原因 | 対処 |
| :--- | :--- | :--- |
| `タグと package.json の版数が一致しません` | タグ名の版数と `package.json` の `version` が違う | 正しい版数を決め、`package.json` かタグ名を直して `check` を再実行します。 |
| `CHANGELOG に版数 X.Y.Z の節（## [X.Y.Z]）がありません` | 版の節がない、または見出しの版数が違う | `CHANGELOG.md` に `## [X.Y.Z] - YYYY-MM-DD` の節を追加して `check` を再実行します。 |
| `不正なタグ形式です` | タグ名が `vX.Y.Z` / `vX.Y.Z-<プレリリース>` の形式でない | タグ名を直します。 |

- **タグの push 前**: 修正をコミットし、必須チェックが成功した新しい `C1` でやり直します。ローカルにだけ作ったタグは `git tag -d vX.Y.Z` で削除できます。
- **タグの push 後**: push 済みのタグはタグ保護（`protect-engine-tags`）の対象で、エンジン参照として使われている可能性もあります。付け直さず、修正したうえで次のパッチ版をリリースすることを推奨します。

## 4. 既存タグへの遡及手順

Release がない既存タグに、`CHANGELOG.md` の節を本文にした Release を作成します。順序は **dry-run → 人間が出力を確認 → 人間が `--execute` を実行** です。

遡及スクリプトはタグと `package.json` の version の一致を確認しません。確認するのは、タグ形式と `CHANGELOG.md` の節の有無です。

### 4-1. CHANGELOG とタグを突き合わせる

`CHANGELOG.md` が最新のブランチで実行します。

```bash
git fetch origin --tags
git tag --list 'v*' --sort=v:refname
grep '^## \[' CHANGELOG.md
gh release list --limit 100
```

すべてのタグに対応する版の節があることを確認します。

### 4-2. dry-run する

```bash
# 全タグ
node --import tsx scripts/release/backfill-cli.ts

# タグを指定する（--tag は繰り返し指定できる）
node --import tsx scripts/release/backfill-cli.ts --tag vX.Y.Z --tag vA.B.C
```

dry-run（`--execute` なし）は Release を作成しません。既存 Release の有無も確認しないため、Release があるタグも出力されます。

### 4-3. 出力を確認する（人間）

- 対象のタグに過不足がない
- 各タグの本文が、その版の変更内容と一致している
- 末尾に「失敗したタグ」が出ていない（出た場合は原因を直して dry-run をやり直します）

### 4-4. `--execute` を実行する（人間のみ）

GitHub CLI（`gh`）と、Release を作成できる権限を持つトークンを環境変数 `GH_TOKEN` に設定して実行します。トークンはファイルやコマンド履歴に残さないでください。

```bash
read -rs GH_TOKEN && export GH_TOKEN
node --import tsx scripts/release/backfill-cli.ts --execute
# 一部のタグだけ作成する場合
node --import tsx scripts/release/backfill-cli.ts --execute --tag vX.Y.Z
unset GH_TOKEN
```

Release が既にあるタグは `skip` されます。失敗したタグがあると終了コードは 1 になります。原因を直して再実行してください。

### 4-5. Release を事後確認する

```bash
gh release list --limit 100
gh release view vX.Y.Z
```

作成した Release の本文と、「Latest」が最新の版に付いていることを確認します。

## 5. スコープ外

caller 側（導入先リポジトリやスターターワークフロー）の `uses:` の SHA 更新は、本手順（`C1` タグ作成・GitHub Release 作成）のスコープ外です。タグ作成後の `C2` での一括更新コマンド（`node scripts/build-caller-templates.mjs --pin-engine <40桁SHA> vX.Y.Z`）を含む詳細は [README.md](../README.md) の導入手順とリリース手順を参照してください。
