# Toheros

**徒労を減らしタスクを現れなくする魔法のワークフロー🪄**

**GitHub Projects v2 × GitHub Actions × GitHub App × Anthropic × TypeScriptのループエンジニアリング共通ワークフローモジュール群**

[![Toheros 解説](docs/slide-cover.svg)](https://mamepon-developers.github.io/toheros/)

## 概要

Issueにラベルを付けるだけでAIが、実装 → PR 作成 → 修正 → マージまで進めてくれる共通ワークフローです。スクリプトを実行するだけでカンバンやラベルを使える状態にし設定をしあとはGitHub APPを作成しリポジトリに入れ、 Claudeの認証を通して連携するだけでカンバン上でAIを使ったIssueの作成からPRの作成を実施し、レビュー対応までを一貫してAIに行わせリリースまでを実現することが出来ます。また大きめのIssueに対してはProjectラベルを振ることでそれを親Issueとした子Issueにタスクを自動で分解する事も出来ます。

## コンセプト

- **人がやるのは「判断」**: 
  - IssueをAIに任せそれの重要度や影響度が高いと判断したら、Project化し作成されたPRをレビュー
- **AIがやるのは「作業」**:
  - Projectの子Issueに分割、仕様の下書き、実装、検証、レビュー指摘の修正、完了クローズ、改善案の起票
- **迷ったときは「止まる」**:
  - 作業を中断してステータスをWaitに移しIssueコメントで人にエスカレーション

## アプローチ

- **進捗の可視化と設定分離**: 進み具合は GitHub Projects v2 のカンバンで8ステータスを確認
- **簡単に設定を作り込み**: カンバン、コマンド、保護ファイル、レビュアーなどプロダクト固有の設定は導入先リポジトリに集約
- **プロダクトへの非依存**: どの開発でも利用することができプロダクト側に置くのはGitHub Actionsの設定のみに限定

---

英語版 README.en.md は README.md から自動翻訳されています。

[English](README.en.md)

---

## 目次

1. [全体の構成](#1-全体の構成)
2. [機能要件](#2-機能要件)
3. [非機能要件](#3-非機能要件)
4. [ワークフローの分類と責務分担](#4-ワークフローの分類と責務分担)
5. [ディレクトリ構成](#5-ディレクトリ構成)
6. [アーキテクチャの図](#6-アーキテクチャの図)
7. [導入手順](#7-導入手順)
8. [設定リファレンス](#8-設定リファレンス)
9. [このリポジトリの開発](#9-このリポジトリの開発)
10. [ライセンス](#10-ライセンス)

---

## 1. 全体の構成

このリポジトリ（ワークフロー本体）と、実際に導入するプロダクトのリポジトリは分離して管理します。Organization が別でもそのまま利用できます。

```mermaid
flowchart LR
    Human["👤 Developer"]

    subgraph ProductOrg["ProductOrg"]
        Repo["📦 Product Repo"]
        Board["📋 Projects v2"]
        Bot["🤖 GitHub App"]
    end

    subgraph EngineOrg["WorkflowOrg"]
        Engine["⚙️ Toheros (Public)"]
    end

    subgraph Anthropic["Anthropic"]
        Claude["🧠 Claude OIDC"]
    end

    Human -->|"Issue/ Review / Close"| Repo
    Repo -->|"workflow_call"| Engine
    Repo <-->|"PR/ Labels"| Bot
    Bot -->|"GraphQL"| Board
    Bot -.->|"Review Request"| Human
    Repo -->|"OIDC JWT"| Claude
```

| 登場するもの | 置き場所 | 役割 |
| :--- | :--- | :--- |
| **このリポジトリ** | Public | ワークフロー本体・TypeScript コード・プロンプト・テンプレートを保持します。Public のため、別 Org の Private リポジトリからもトークンなしで呼び出せます。 |
| **プロダクトのリポジトリ** | Private / Public | 呼び出し用のワークフロー（9本）と設定ファイル `.github/toheros.config.json` を配置するだけです。 |
| **カンバン（GitHub Projects v2）** | Organization | プロダクト側の Org に作成します。Org 所有にすることで GitHub App の権限のみで更新でき、個人の PAT が不要になります。 |
| **GitHub App（Bot）** | プロダクト側の Org | AI 操作を行う Bot アカウントです。ジョブごとに1時間有効なトークンを発行し、PR やコミットが Bot 名義になるため**人が自分で PR を Approve できます**。 |
| **Anthropic（OIDC 認証）** | Anthropic Console | GitHub Actions の一時トークンを Anthropic 側で検証して認証情報を発行する仕組みです。固定 API キーの管理やローテーションが不要になります。 |

---

## 2. 機能要件

### ステータスごとの詳細

GitHub Projects v2 上のカンバンは、左から順に以下の 8 カラムで構成されます。

```mermaid
block-beta
  columns 8

  block:col_project
    columns 1
    h_project["Project"]
    m_project["親Issue傘Issue<br/>AI付与で子Issue分割"]
    space
    p1("OIDC認証基盤の導入<br/>#110 (1/4) · 🤖")
    p2("多言語テンプレ対応<br/>#120 (2/5) · 🤖")
    p3("DIコンテナ6層分離<br/>#130 (3/6) · 🤖")
    p4("キャッシュ機構整備<br/>#140 (0/3) · 👤")
    p5("PRテンプレ外部化<br/>#150 (1/3) · 🤖")
  end

  block:col_backlog
    columns 1
    h_backlog["Backlog"]
    m_backlog["仕様調査・バックログ<br/>空本文からAI仕様起草"]
    space
    b1("境界値テストの追加<br/>#201 · 🤖")
    b2("役割別モデル設定追加<br/>#202 · 🤖")
    b3("数値設定の正規化処理<br/>#203 · 🤖")
    b4("共通定数のVO切り出し<br/>#204 · 🤖")
    b5("導入手順の補足追記<br/>#205 · 👤")
  end

  block:col_ready
    columns 1
    h_ready["Ready"]
    m_ready["人間が仕様を承認済み<br/>AI実装の起動待ち"]
    space
    r1("APIリトライ間隔調整<br/>#191 · 👤")
    r2("空コマンドのスキップ<br/>#192 · 👤")
    r3("ロケール別名の追加<br/>#193 · 👤")
    r4("出力整形処理の統一<br/>#194 · 👤")
    r5("Gate1判定単体テスト<br/>#195 · 👤")
  end

  block:col_inprogress
    columns 1
    h_inprogress["InProgress"]
    m_inprogress["AIがコード実装・修正<br/>品質ゲートを実行中"]
    space
    ip1("ブランチ名検証の実装<br/>#181 · 🤖")
    ip2("CRLFチェック更新修正<br/>#182 · 🤖")
    ip3("未編集差分の巻き戻し<br/>#183 · 🤖")
    ip4("レビュー指摘の型修正<br/>#184 · 🤖")
    ip5("Sub-issues階層テスト<br/>#185 · 🤖")
  end

  block:col_inreview
    columns 1
    h_inreview["InReview"]
    m_inreview["PR作成済み・差分監査<br/>人間のレビュー待ち"]
    space
    ir1("カンバン自動同期実装<br/>#171 · 👤")
    ir2("統合PR本文の変数展開<br/>#172 · 👤")
    ir3("排他ラベルの競合防止<br/>#173 · 👤")
    ir4("Client層抽象化の分離<br/>#174 · 👤")
    ir5("修正サマリー自動返信<br/>#175 · 👤")
  end

  block:col_release
    columns 1
    h_release["Release"]
    m_release["自動マージ・疎通確認<br/>単体・子Issueの完了"]
    space
    rel1("ドメインVO群の実装<br/>#154 · 🤖")
    rel2("pnpmとCLIキャッシュ<br/>#155 · 🤖")
    rel3("Boardビュー自動作成<br/>#156 · 🤖")
    rel4("受け入れ条件自動反映<br/>#157 · 🤖")
    rel5("仕様起草時の競合防止<br/>#158 · 🤖")
  end

  block:col_wait
    columns 1
    h_wait["Wait"]
    m_wait["要判断・エラー発生<br/>人間の回答・解消待ち"]
    space
    w1("DBスキーマ変更の判断<br/>#161 · 👤")
    w2("認証権限変更のリスク<br/>#162 · 👤")
    w3("保護パス変更の検出<br/>#163 · 👤")
    w4("仕様分岐の人間判断<br/>#164 · 👤")
    w5("リベース競合の解消<br/>#165 · 👤")
  end

  block:col_done
    columns 1
    h_done["Done"]
    m_done["統合PRマージ完了<br/>親Issueの完了状態"]
    space
    d1("空本文仕様自動起草<br/>#41 (4/4 100%)")
    d2("ブランチ・PR設定化<br/>#60 (2/2 100%)")
    d3("統合ブランチ段階開発<br/>#64 (7/7 100%)")
    d4("6レイヤー構成DIP刷新<br/>#152 (14/14 100%)")
    d5("pnpm移行と並列CI整備<br/>#170 (5/5 100%)")
  end

  classDef card fill:#ffffff,stroke:#d0d7de,color:#1f2328,stroke-width:1px
  class p1,p2,p3,p4,p5,b1,b2,b3,b4,b5,r1,r2,r3,r4,r5,ip1,ip2,ip3,ip4,ip5,ir1,ir2,ir3,ir4,ir5,rel1,rel2,rel3,rel4,rel5,w1,w2,w3,w4,w5,d1,d2,d3,d4,d5 card

  style col_project fill:#fff4e6,stroke:#fb8500,stroke-width:2px
  style h_project fill:#fb8500,stroke:#d97200,color:#ffffff,font-weight:bold
  style m_project fill:#ffe8cc,stroke:#fb8500,color:#7c3a00

  style col_backlog fill:#f6f8fa,stroke:#8c959f,stroke-width:2px
  style h_backlog fill:#cfd3d7,stroke:#8c959f,color:#1f2328,font-weight:bold
  style m_backlog fill:#eaeef2,stroke:#8c959f,color:#24292f

  style col_ready fill:#ddf4ff,stroke:#0969da,stroke-width:2px
  style h_ready fill:#0969da,stroke:#0550ae,color:#ffffff,font-weight:bold
  style m_ready fill:#b6e3ff,stroke:#0969da,color:#0550ae

  style col_inprogress fill:#dafbe1,stroke:#1a7f37,stroke-width:2px
  style h_inprogress fill:#1a7f37,stroke:#116329,color:#ffffff,font-weight:bold
  style m_inprogress fill:#aceebb,stroke:#1a7f37,color:#116329

  style col_inreview fill:#fff8c5,stroke:#d4a72c,stroke-width:2px
  style h_inreview fill:#fbca04,stroke:#bf8700,color:#1f2328,font-weight:bold
  style m_inreview fill:#fae17d,stroke:#bf8700,color:#4d2d00

  style col_release fill:#fbefff,stroke:#8250df,stroke-width:2px
  style h_release fill:#8250df,stroke:#6639ba,color:#ffffff,font-weight:bold
  style m_release fill:#ecd8ff,stroke:#8250df,color:#512a97

  style col_wait fill:#ffebe9,stroke:#cf222e,stroke-width:2px
  style h_wait fill:#cf222e,stroke:#a40e26,color:#ffffff,font-weight:bold
  style m_wait fill:#ffcecb,stroke:#cf222e,color:#82071e

  style col_done fill:#ffeff7,stroke:#bf3989,stroke-width:2px
  style h_done fill:#f778ba,stroke:#bf3989,color:#1f2328,font-weight:bold
  style m_done fill:#ffd3eb,stroke:#bf3989,color:#772057
```

各ステータス（カラム）の役割と起動するワークフローは次のとおりです。

| ステータス | ラベル | 動かす人 | きっかけ | 役割と起動するワークフロー |
| :--- | :--- | :---: | :--- | :--- |
| **`TaskGroup` / `ProjectGroup`** | `status:taskgroup` / `status:projectgroup` | 👤🤖 | `status:taskgroup`（親 Repo では `status:projectgroup`）（＋ `AI`）を付与 | 複数の子Issue を束ねる親単位です（親リポジトリ: 親=`ProjectGroup`・子=`Project`、子／単一リポジトリ: 親=`TaskGroup`・子=`Task`）。子／単一リポジトリでは親統合ブランチ `ai/project-<N>`（`branches.projectBase`）を未作成なら自動作成し、`AI` 併用時はガードレール内の複数子Issue（Sub-issues）へ自動分解します（`issue-decompose-project.yml` / `board-sync.yml`）。親スターター導入リポジトリでは `status:projectgroup` + `AI`（`status:sync` 無し）で `issue-decompose-group.yml` のみが起動し、本文の `##` 見出し（無ければ未完了 `- [ ]`）ごとに同一リポジトリ内の `Backlog` 子Issue（`AI` ラベル無し）を作成します。 |
| **`Backlog`** | `status:backlog` | 👤🤖 | Issue 作成 / 空本文 Issue へ `AI` 付与 | Issue 作成時に Projects v2 標準 Workflows で自動配置されます。空本文（または HTML コメントのみ）の Issue に `AI` を付けると仕様・受け入れ条件・Impact / Severity を追記します（`issue-write-spec.yml`。記入済みなら上書きなし）。`spec-decider` または `spec-writer` で人間の判断が必要な場合は、`Backlog` のまま `human-decision-required` を付与して `AI` ラベルを自動で外し、統一フォーマット（`decision_items` によるカテゴリ別・質問リスト・選択肢・推奨案・推奨理由・再開手順）で Issue コメント欄に投稿します（本文バナーは使用しません）。 |
| **`Ready`** | `status:ready` | 👤 | `status:ready`（＋ `AI`）を付与 | `AI` ラベルの有無に関わらず対応する `feature/tag-<x.y.z>`（および子 Issue の場合は未作成の親統合ブランチ）を自動作成します。`AI` 付き Issue は実装を開始し（`issue-implement.yml`）、開始前に `human-decision-required` の残存とリスク表を検査して不適格なら `Wait` へ退避します。 |
| **`InProgress`** | `status:inprogress` | 🤖 | 実装開始 / PR で `Request changes` または CI 失敗 | コード実装またはレビュー指摘・CI 失敗の修正と、`lint` / `typecheck` / `build` の品質ゲートを実行します。全件回帰 `test` は CI に委ね、CI 失敗時は失敗した Check Run 要約（マスク・切り詰め済み）をもとに自動修正します（`issue-implement.yml` / `pr-revise.yml`）。 |
| **`InReview`** | `status:inreview` | 🤖👤 | PR 作成・更新 | PR 作成直後に自 Issue（および親 Issue）の `## Pull Request` セクションへ PR リンクを即時反映し、レビュアー指定・受け入れ条件更新・差分チェックを行います。結果は Issue に記録し、合格なら PR に `auto-release:eligible` を付けて人間のレビューを待ちます（`pr-review.yml`）。`gate3.enabled: true` で条件を満たす場合は、人間の Approve を待たず自動マージされます（`pr-auto-merge.yml`）。 |
| **`Release`** | `status:release` | 🤖👤 | PR マージ（Bot / 人間手動） / 子・単体 Issue の Close | **子Issue・単体 Issue・子Issue が別リポジトリにある親 Issue（`status:sync` 等）の完了状態**です。`AI` ラベルの有無や Bot／人間手動マージを問わず、子 Issue は統合ブランチマージ直後、単体 Issue は `tag` ブランチマージ直後に即 Close され、`tag` マージ時はリリース候補 PR の作成・更新と `release-deploy.yml` によるスモーク検証・Haiku 次 Issue 起票要否判定を行います。 |
| **`Wait`** | `status:wait` | 🤖👤 | 問題発生 / `status:wait` を付与 | **人間の判断待ち状態**です。AI は全ステージ共通で `human-decision-required` を付与して `AI` ラベルを外し、Issue コメント欄のみに統一フォーマット（選択肢・推奨案・再開手順付き）で投稿します（PR 側はコメントせずラベル・Check Run で管理）。人が回答して `human-decision-required` を外し、`AI` と再開ラベルを付け直すと再開します。 |
| **`Done`** | `status:done` | 🤖👤 | 統合 PR マージ（Bot / 人間手動） / Project の Close | **同一リポジトリ内に子Issue を持つ親 Issue（`TaskGroup` / `ProjectGroup`）の完了状態**です。全子Issue の `Release` 到達後に作られる統合 PR が `tag` ブランチへマージされた直後（`AI` 付き親の Approve による Bot マージ・人間手動マージ共通）、または親Issue を Close すると即 Close されて `Done` へ遷移します。 |

`Wait` に遷移する主なケース（`Backlog` の Issue は `Wait` へ移さず、`Ready` 以降でのみ遷移します）:

- `human-decision-required` ラベルが残ったまま `AI` + `status:ready` を付けたとき
- リスク表（`Impact × Severity`）で「人間が対応すべき」と判定されたとき
- `lint` / `typecheck` / `build` / `test` などの品質ゲートや必須受け入れ条件が失敗したとき
- 保護対象ファイルを変更した、または変更ファイル数・変更行数が上限を超えたとき
- `Request changes` による自動手直しが上限回数（`maxReviewIterations`）を超えたとき
- マージ時のリベース競合を自動で解消できなかったとき
- リリース後のスモークテストが失敗したとき

### 基本の流れ（8ステータスの状態遷移）

カンバンは 8 つのステータスで進行を管理し、タスクの単位によって完了ステータスが異なります。

- **単体 Issue / 子Issue の完了**: **`Release`** が終了（完了）状態です。
- **親 Issue の完了**: 同一リポジトリ内に子Issue を持つ親（`TaskGroup` / `ProjectGroup`）は **`Done`**、子Issue が別リポジトリにしかない親（`status:sync` 等）は **`Release`** が完了状態です。親リポジトリから同期された Issue を子リポジトリで `TaskGroup` に分割した場合は `Done` です。親の完了判定は、子Issue が `Release` と `Done` のどちらでも完了とみなします。このルールは今後の状態遷移にのみ適用し、すでに `Done` の Issue は書き換えません。
- **複数リポジトリにまたがる階層（Cross-Repo）**: 親リポジトリ（`repositories.children` 設定あり、または `repositories.role: "parent"`）では親アンブレラ Issue を **`ProjectGroup`**（`status:projectgroup`）、子リポジトリおよび単一リポジトリ（`repositories.parents` のみ、`repositories.role: "child"`、または `repositories` 未設定）では親アンブレラ Issue を **`TaskGroup`**（`status:taskgroup`）と呼びます。カンバン（Projects v2）は Organization 横断の共有ボードではなく**各リポジトリ自身にリンクされたカンバン（`repository.projectsV2`）**を個別に参照します。子／単一リポジトリでは `status:taskgroup`（または `status:projectgroup`）+ `AI` で `issue-decompose-project.yml` が起動し、**同一リポジトリ内の Task サブ Issue** と統合ブランチ `ai/project-<N>` を自動作成します。一方、親スターター（`templates/caller-repo/parent/`）を導入した親リポジトリでは次の 2 経路に分かれます。
  - **親 Repo 専用の分割（`issue-decompose-group.yml` / `split-parent-project`）**:
    - **起動条件**: 親 Issue に **`status:projectgroup` と `AI` が揃ったとき（付与順にかかわらず）**、この新ワークフローだけが起動します。`status:sync` を持つ Issue では起動せず、親スターターの既存 `issue-decompose-project.yml` は `status:projectgroup` では起動しません（`status:sync` と `status:taskgroup` + `AI` は従来どおり既存 `issue-decompose-project.yml` が起動します）。また、書き込み権限を持たない未信頼の操作者によるラベル付与では子 Issue を作成しません。
    - **分割ルール（Claude 不使用・構文解析による機械的分割）**: ①親 Issue 本文に `##` 見出しが 1 件以上あれば `##` 見出しごとに子 Issue を 1 件作成、②`##` 見出しが無い場合のみ未完了チェックリスト（`- [ ]`）の項目ごとに 1 件作成、③どちらも 0 件なら子 Issue を作成せず `Wait`（`human-decision-required`）コメントを投稿して停止します（コードブロック・HTML コメント・エンジンの管理ブロック内の `##` と `- [ ]` は除外）。作成した各子 Issue には `status:backlog` を付与し（`AI` ラベルは付与しない）、親 Issue の Sub-issue としてリンクしたうえでボードの Status を `Backlog` に同期します（統合ブランチや子リポジトリへの Issue は作成せず、再実行時は不足分のみ作成する冪等動作です）。
    - **運用上の注意（親 Issue の `##` 見出し）**: テンプレートの章（概要・テスト計画など）を除外する規則は含まないため、**親 Issue の `##` 見出しは「開発のまとまり」（分割したい機能・体験区分）だけに使う運用**としてください。
  - **子リポジトリへの 1Repo1Issue 同期（`status:sync`）**: 親 Issue に **`status:sync`** を付与すると（`AI` ラベル不要）、カンバンの青系統ステータス **`Sync`**（`board.statuses.sync` で名称変更可、省略時 `"Sync"`）に同期されたうえで、`repositories.children` のうち影響のある子リポジトリごとに 1 件だけ（**1Repo1Issue**、`status:backlog`・`AI` ラベル無し・相互参照マーカー＆Cross-Repo Sub-issue 紐付け付き）を冪等に発行し、起票された全ての子リポジトリ Issue がクローズされた時点で親 Issue も自動的に `Release`（`status:release`）へ同期されてクローズされます（なお、同一リポジトリ内に親を持つ子 Issue は現行 `status:sync` の対象外です）。
    - **登録が 1 件**: 影響先判定と要約を行わず、親 Issue のタイトルと本文をそのまま起票します。人間のコメントがなければ LLM を呼びません。
    - **登録が 2 件以上**: Haiku が影響先を判定します。1 つなら同じく本文をそのまま起票し、複数なら `projectDecomposer` モデルが親の記述をなるべく維持して関係する仕様だけに分割します。0 件または判断不能の場合は `status:wait` + `human-decision-required` で退避します。
    - **人間のコメントがある場合**: Haiku が仕様上の補足を整理し、子 Issue 本文の「補足」セクションに追記します。
    - **リスク評価の引き継ぎ**: 起票先が 1 つなら親の `impact:*` / `severity:*` / `version:*` をそのまま付与します（親に値がなければ付与しません）。複数なら子ごとの AI 判定値を付与します。
    - **子 Issue に表示するリスク評価**: 新規作成する子 Issue の本文には「初期 Impact / 初期 Severity / 次のアクション（人間）」の表と「**バージョン影響度 (SemVer)**: `version:*`」の行が表示されます（全子 Issue で同じ値です）。値は親 Issue から引き継ぎます。Impact / Severity は親本文の評価表を優先し、読み取れない項目は親の `impact:*` / `severity:*` ラベルで補います。バージョン影響度は sync が AI 判定値へ付け替える前の親の `version:*` ラベルです。値がない項目は `-` と表示されます。子 Issue のラベルは従来どおり子ごとの AI 判定値で付与されるため、本文の表示と異なる場合があります（発行済みの子 Issue の本文は再実行しても更新されません）。
- **親Issue（`TaskGroup` / `ProjectGroup`）の完了**: 統合ブランチ `ai/project-<親Issue番号>`（既定値。`branches.projectBase` で変更可）上に子Issue の PR を積み上げ、全子Issue が `Release` になると統合 PR（統合ブランチ → `feature/tag-<x.y.z>`）が作成されます。**人がこの統合 PR をレビューして Approve し、Bot がマージしてスモークテストを通過した時点**（または親Issue の手動クローズ時）で **`Done`** になり完了します（人が自分でマージ操作を行うのは `feature/tag-<x.y.z>` → `develop` のリリース PR のみです）。
- **図の見方**: 太線 `==>`（`👤`）は**人間操作**（ラベル付与・統合 PR マージ／クローズ）、細線 `-->`（`🤖`）は**ワークフロー**による通常遷移、点線 `-.->`（`🤖`）は**ワークフロー**による `Wait` への退避を表します（親リポジトリでは `TaskGroup` / `status:taskgroup` が `ProjectGroup` / `status:projectgroup` に置き換わります）。

<!-- toheros:state-diagram:start -->
```mermaid
flowchart LR
    PRJ["TaskGroup"]
    B["Backlog"]
    RD["Ready"]
    IP["InProgress"]
    IR["InReview"]
    REL["Release"]
    W["Wait"]
    DN["Done"]
    PRJ ~~~ B ~~~ RD ~~~ IP ~~~ IR ~~~ REL ~~~ W ~~~ DN
    PRJ ==>|"👤 Close → status:done"| DN
    B ==>|"👤 status:taskgroup"| PRJ
    B ==>|"👤 status:ready"| RD
    W ==>|"👤 status:taskgroup"| PRJ
    W ==>|"👤 status:ready"| RD
    PRJ -->|"🤖 1. project-decomposer<br/>🤖 6/7/9. advance-parent"| PRJ
    PRJ -->|"🤖 6/7/9. advance-parent"| IP
    PRJ -->|"🤖 6/7/9. advance-parent"| IR
    PRJ -->|"🤖 6/7/9. advance-parent"| W
    PRJ -->|"🤖 6. approve-release<br/>🤖 6/7/9. advance-parent"| DN
    B -->|"🤖 2. spec-writer"| B
    B -->|"🤖 6. approve-release"| REL
    RD -->|"🤖 3. implementer"| IP
    RD -->|"🤖 6. approve-release"| REL
    IP -->|"🤖 3. implementer<br/>🤖 5. revise-pr"| IR
    IP -->|"🤖 6. approve-release"| REL
    IR -->|"🤖 5. revise-pr"| IP
    IR -->|"🤖 4. review-gate"| IR
    IR -->|"🤖 6. approve-release<br/>🤖 7. auto-merge-gate3"| REL
    REL -->|"🤖 8. deploy-and-loop"| REL
    W -->|"🤖 5. revise-pr"| IP
    W -->|"🤖 4. review-gate"| IR
    W -->|"🤖 6. approve-release"| REL
    PRJ -.->|"🤖 1. project-decomposer"| W
    RD -.->|"🤖 3. implementer"| W
    IP -.->|"🤖 3. implementer<br/>🤖 5. revise-pr"| W
    IR -.->|"🤖 4. review-gate<br/>🤖 5. revise-pr<br/>🤖 6. approve-release<br/>🤖 7. auto-merge-gate3"| W
    REL -.->|"🤖 8. deploy-and-loop"| W
```
<!-- toheros:state-diagram:end -->

### 1つの Issue（または Project）が完了するまで

| # | タイトル | 誰が | やること | ステータス |
| :---: | :--- | :---: | :--- | :--- |
| 0 | **Project 分割** | 👤🤖 | （大きな開発の場合）`status:taskgroup`（親 Repo では `status:projectgroup`） 付きで親Issue を作り `AI` を付ける → AI が複数の子Issue（Sub-issues）に自動分割し、統合ブランチ `ai/project-<親Issue番号>` を作成（親Issue 本文先頭に `## Pull Request` 見出し配下の未作成プレースホルダーを追記） | `TaskGroup` / `ProjectGroup` → 子は `Backlog` |
| 1 | **Issue 起票** | 👤 | （単体タスクの場合）本文を空にして Issue を作り（補足内容はコメントに書き）、`AI` ラベルを付ける | `Backlog` |
| 2 | **仕様作成** | 🤖 | コードと Issue コメントを読んで、仕様・受け入れ条件を Issue 本文に追記し、`status:backlog` と Impact / Severity ラベルを付ける | `Backlog` |
| 3 | **仕様承認** | 👤 | 内容を確認し、`status:ready` ラベルを付ける（`AI` ラベルは付いたまま） | `Ready` |
| 4 | **実装** | 🤖 | ブランチ `ai/issue-<番号>`（`branches.issue` / `branches.childIssue` で変更可）で実装し、`lint` / `typecheck` / `build` / `test` を実行 | `InProgress` |
| 5 | **PR 作成** | 🤖 | PR を作って `AI` ラベルを付け、レビュアーを指定（子Issue の PR base は `ai/project-<N>`）。受け入れ条件のチェックと PR リンクを Issue に反映 | `InReview` |
| 6 | **差分監査 (Gate 2)** | 🤖 | 差分をチェック（[3. 非機能要件](#3-非機能要件)）。問題なければ PR に `auto-release:eligible` ラベルを付ける（`gate3.enabled: true` なら条件を満たす PR はそのまま Gate 3 で自動マージ） | `InReview` |
| 7 | **人間レビュー** | 👤 | PR をレビューする。<br/>・**Request changes** → AI が修正し、サマリー＆スレッド返信を投稿して再レビュー依頼（最大 `guardrails.maxReviewIterations` 回、既定3回）<br/>・**Approve** → 次へ | `InReview` |
| 8 | **マージ** | 🤖 | PR を Squash Merge する（子Issue の PR は統合ブランチへマージ） | `Release` |
| 9 | **スモークテストとクローズ** | 🤖 | マージ後にスモークテストを実行し、通過したら対象 Issue を完了クローズ（次の改善案も起票）。子Issue は自動クローズが働かないため明示的にクローズ | `Release` |
| 10 | **統合 PR 作成** | 🤖 | 親 `TaskGroup` / `ProjectGroup` の全子Issue が `Release` になったら統合 PR（`ai/project-<N>` → ベースブランチ）を作成してレビュアーを指定し、親Issue 本文のリンクを更新 | `TaskGroup` / `ProjectGroup` |
| 11 | **統合 PR マージ・完了** | 👤 | 統合 PR をレビューしてマージする → 親 `TaskGroup` / `ProjectGroup` が `Done` へ移動し完了クローズ | `Done` |

- **途中で問題が起きた場合の再開フロー**: AI は `Wait` に移して Issue に理由をコメントします。人が Issue コメントで回答して `status:ready` を付け直すと、そのコメントを読んだうえで再開します（レビュー手直し中の `Wait` 再開時は既存 PR ブランチを引き継ぎ、未対応指摘の反映とサマリー・インライン返信を行って再レビューを依頼します）。

> [!NOTE]
> **Issue の作り方は2通りあります**
> - **AI に仕様を書かせる場合**: 本文は空のまま（ステータスラベル不要）で Issue を作成し、背景や要件があれば **Issue コメント** に書いてから **`AI` ラベル**を付けます。AI が仕様・`status:backlog`・Impact / Severity を付けたのを確認してから `status:ready` を付けてください（最初から `status:ready` を付けると仕様追記の対象外になり Gate 1 で止まります）。
> - **最初から自分で仕様を書く場合**: Issue テンプレート `.github/ISSUE_TEMPLATE/task-spec.md` を使います。AI は仕様を上書きせず、書かれた内容をそのまま使います。

### 9本のワークフローの解説

導入先リポジトリに配置する 9 本のワークフロー（状態遷移図の `🤖 1`〜`8` と対応）の起動条件・状態遷移・役割は次のとおりです。

| # | ワークフロー | 起動トリガー | 状態遷移 | 役割・主な処理 |
| :---: | :--- | :--- | :--- | :--- |
| 1 | 🤖 **`issue-decompose-project.yml`** | `issues: [labeled]`<br/>（`status:taskgroup` / `status:projectgroup` + `AI`） | `TaskGroup` / `ProjectGroup`（同一ステータス維持）<br/>（要判断・失敗時は `Wait`） | 親 `TaskGroup` / `ProjectGroup` Issue を調査し、ガードレール上限内で完結する複数の子 Issue（Sub-issues、初期状態 `Backlog`）とクリティカルパス（参考表示であり、着手順・遷移は強制されません）、統合ブランチ（既定 `ai/project-<親番号>`）を自動作成します。 |
| 2 | 🤖 **`issue-write-spec.yml`** | `issues: [labeled]`<br/>（空本文の `Backlog` に `AI`） | `Backlog` → `Backlog`<br/>（`Wait` 退避なし） | Issue タイトル・人間コメント・関連コードから、仕様・受け入れ条件・テスト計画・初期 `Impact / Severity`・`version:*` を起草して本文に追記します（記入済みなら上書きしません）。 |
| 3 | 🤖 **`issue-implement.yml`** | `issues: [labeled]`<br/>（`status:ready` + `AI`） | `Ready` → `InProgress` → `InReview`<br/>（不適格・失敗時は `Wait`） | チェック①（Gate 1）とディシジョン判定を通過後、作業ブランチでコード実装・品質ゲート・受け入れ条件検収を行い、PR 作成・`AI` ラベル付与・レビュアー指定を行います（`Wait` 再開時は既存 PR ブランチを引き継ぎます）。 |
| 4 | 🤖 **`pr-review.yml`** | `pull_request: [opened, synchronize, labeled]` | `InReview` / `Wait` → `InReview`<br/>（違反・失敗時は `Wait`） | PR 差分に対して品質ゲートとチェック②（Gate 2: 保護パス・変更規模上限・テスト削除禁止・リスク再評価・仕様整合）を実行し、合格なら PR に `auto-release:eligible`、不合格なら `auto-release:blocked` を付与します。 |
| 5 | 🤖 **`pr-revise.yml`** | `pull_request_review: [submitted]`（`Request changes`）<br/>`workflow_run: [completed]`（CI 失敗） | `InReview` / `Wait` → `InProgress` → `InReview`<br/>（上限超過・失敗時は `Wait`） | 人間の `Request changes` 指摘または失敗した CI Check Run 要約をもとに自動修正して Push し、修正サマリーとインライン返信を投稿して再レビューを依頼します（最大 `guardrails.maxReviewIterations` 回、既定 3 回）。 |
| 6 | 🤖 **`release-promote.yml`** | `pull_request_review: [submitted]`（`AI` 付き PR の `Approve`）<br/>`pull_request: [closed]`（非デフォルトブランチ向け PR の人間手動マージ） | `Backlog` / `Ready` / `InProgress` / `InReview` / `Wait` → `Release`<br/>`TaskGroup` / `ProjectGroup` → `Done`<br/>（競合解消不可・失敗時は `Wait`） | 人間が Approve した `AI` ラベル付き PR（単体・子・`AI` 付き親統合 PR）を Squash Merge します（`AI` ラベル無し PR は人間 Approve で自動マージせず、人間が手動マージした際に Bot マージと同じ後処理を実行）。マージ直後に子 Issue・単体 Issue（`Release`）および親 Issue（`Done`）を即 Close し、子 Issue 完了時は `advance-parent` 起動、`tag` ブランチへのマージ時はリリース候補 PR を作成・更新します。 |
| 7 | 🤖 **`pr-auto-merge.yml`** | `pull_request: [labeled]`（`auto-release:eligible`）<br/>`workflow_run: [completed]` | `InReview` → `Release`<br/>（条件不一致は PR コメントなしで `InReview` 維持、マージ失敗時のみ `Wait`） | `guardrails.gate3.enabled: true`（オプトイン）のとき、リスク表・変更規模・保護パス・CI 成功・競合なし・未解決コメントなしをすべて満たす PR を人間の Approve なしで Squash Merge し、マージ直後に対象 Issue を即 Close して必要に応じて `advance-parent` を起動します。 |
| 8 | 🤖 **`release-deploy.yml`** | `pull_request: [closed]`（①子 PR→統合ブランチ、②単体 PR→`tag`、③親統合 PR→`tag` のマージ）<br/>`workflow_dispatch`（`discover_only` 可） | `Release` → `Release`<br/>（失敗時は `Wait`） | `tag` ブランチマージ時はスモークテスト（および任意の SSH デプロイ）を実行したうえで、3 種の PR マージをトリガーとして `loop.enabled: true` かつ起票枠内なら Haiku（`issue-discoverer`）で新規 Issue 起票の必要有無を判定し、必要な場合のみ 1 件（不要なら 0 件）の改善 Issue を `Backlog`（`AI` + `ai-discovered`）で自動起票します。`repositories.parents` を設定している場合の起票先は先頭の親リポジトリです（[改善 Issue の起票先](#改善-issue-の起票先親リポジトリ連携時)）。 |
| 9 | 🤖 **`board-sync.yml`** | `issues: [labeled, closed]`<br/>`pull_request: [opened, edited]`<br/>（人間操作のみ・Bot 除外） | ラベル正本（`status:*`）をカンバンへ一方向同期<br/>（Close 時は `TaskGroup` / `ProjectGroup` → `Done`、子が別リポジトリのみの親（`status:sync` 等）と他の Issue → `Release`） | 人間が付与した `status:*` / `impact:*` / `severity:*` の排他整理と GitHub Projects v2 カンバンへの一方向同期に加え、親グループ化時の統合ブランチ自動作成・`status:ready` 着手時の `tag`（および未作成の親統合）ブランチ自動作成・手動 PR 作成時の Issue 本文 `## Pull Request` 記載を行います。子 Issue Close 時は `advance-parent` も起動します。 |

- **補足（リリース候補 PR のタイトル）**: リリース候補 PR の既定タイトルは `release: v<VERSION>`（例: `release: v3.0.0`）です。これは `pullRequest.*.titleTemplate` を指定しない場合の既定値で、新たな設定項目はありません。
- **補足（`6/7/9. advance-parent`）**: 状態遷移図内の `🤖 6/7/9. advance-parent` は単独のワークフローファイルではなく、`6. release-promote.yml`・`7. pr-auto-merge.yml`・`9. board-sync.yml`（および Cross-Repo の子からの `workflow_dispatch`）の後続ジョブとして起動する共通ステージです。子 Issue 群の状態を集約して親 Issue のステータスを更新し（1 つでも `Wait` → `Wait`、全子がレビュー以降 → `InReview`、1 つでも着手済み → `InProgress`、全子完了時は統合ブランチがあれば統合 PR を作成し、統合ブランチがなければ親が同一リポジトリ内に子を持つ `TaskGroup` / `ProjectGroup` なら `Done`・子が別リポジトリのみの親や `Task` なら `Release`）、親統合を進行します。

### 自律ループの主な機能・挙動

| 機能 | 概要・挙動 |
| :--- | :--- |
| **`AI` ラベルによる実行対象の限定** | `AI` ラベル（名前は `aiLabel` で変更可）がない Issue には、どのステータスにしても AI は手を出しません（カンバン同期のみ行います）。 |
| **ラベル正本によるカンバンへの一方向自動同期** | ステータスは変更履歴が Issue に残る `status:*` ラベルを唯一の正本とし、ラベル変更・Issue Close 時に `board-sync.yml` がラベル → カンバンの一方向のみで反映します（カンバン側のカード移動は逆同期しません）。同種プレフィックス（`status:*` / `impact:*` / `severity:*`）が重複した場合は後から付けた1つだけを残し、Issue Close 時は単体・子Issue を `status:release`（`Release`）、同一リポジトリ内に子を持つ親 `Project` を `status:done`（`Done`）、子が別リポジトリのみの親（`status:sync` 等）を `status:release`（`Release`）へ移します。 |
| **Projects v2 標準 Workflows との競合防止** | Projects v2 標準の Workflows（`Item closed` / `Pull request merged` / `Pull request linked to issue` / `Auto-close issue` / `Code review approved` / `Code changes requested` / `Item reopened`）は **OFF** にしてください。ON のままだとカンバンを独自に書き換えたり Issue を自動 Close したりして、AI ループが設定した `Release`（単体・子Issue の完了）や `Wait`（エラー時の退避）が上書きされます（必須 ON は `Auto-add to project` と `Item added to project` の2つのみ、`Auto-add sub-issues to project` は ON 可。[Step 3](#step-3-ラベルとカンバンの作成) 参照）。 |
| **統合ブランチ上での Project 段階開発** | 親 `TaskGroup` / `ProjectGroup` を分割すると統合ブランチ `ai/project-<親Issue番号>` が作られ、子Issue の作業ブランチ・PR はすべてこの統合ブランチ向けに積み上がります（ブランチ名は [`branches.*`](#ブランチ命名と-pr-テンプレート) で変更可）。統合ブランチへのマージでは `Closes #<番号>` の自動クローズが働かないため AI が子Issue を明示的にクローズし、全子Issue の `Release` 到達後に統合 PR を作成します（統合ブランチがない親Issue は即完了し、子が別リポジトリのみなら `Release`、それ以外は `Done` に移ります）。 |
| **PR 間の競合の自動リベース・解消** | 複数 PR の並行進行で Approve 時にベースブランチが進んでいた場合、最新のベースブランチへ順番に自動リベースします。競合があれば保護対象ファイルを除き AI が解消し、テストとチェック②を再実行してからマージします（解消不可なら競合ファイルを記載して `Wait` へ移します）。 |
| **Issue コメントによる人間からの指示反映** | `Wait` への回答や追加指示を Issue コメントに書けば、AI は次の作業（仕様作成・実装・チェック・修正）でそれを参照するため Issue 本文を書き直す必要はありません（Bot の自動コメントは読み飛ばします）。 |
| **複数ランタイム対応（`commands.setup`）と不要ステップのスキップ** | Think ジョブ等でエンジンが事前セットアップするのはエンジン実行用の Node.js のみです。Node.js 以外（Python / Go / Rust / Java / Ruby 等）のリポジトリでは `packageManager: ""` で Corepack を無効化し、`commands.setup` で対象ランタイム・ツールチェーンを用意してから `commands.install` や品質ゲートを実行できます。Node.js リポジトリでは `packageManager` に `"pnpm@10.11.0"` や `"yarn@4.5.0"` を指定すると Corepack でバージョンを揃え、`"npm"`（または `"npm@..."`）指定時は Corepack を自動スキップして同梱の `npm` を使用します。不要なコマンドは `commands.setup: ""` / `commands.typecheck: ""` / `commands.build: ""` のように空文字にするとスキップされます。 |

---

## 3. 非機能要件

### 安全のための仕組み（3段階ガードレール）

AI が危険な変更をそのままマージしないよう、**実装開始前（チェック①）** と **PR 作成後（チェック②）** の2段階で検査し、さらに **オプトインのチェック③（自動マージ）** で、条件を満たす PR のみ人間の Approve を待たずにマージできます（既定は無効）。すべてのチェックは `.github/toheros.config.json` の `guardrails` で調整・無効化できます。

チェック①〜③の判定フローは次のとおりです。

```mermaid
flowchart LR
    RD["Ready<br/>(AI + status:ready)"] --> G1{"チェック① Gate 1<br/>実装前"}
    G1 -->|"⚠️ 人間判断 要<br/>(human-decision-required 残存 / リスクラベル未付与 / リスク表で人間)"| W["Wait"]
    G1 -->|"✅ OK"| IMPL["🤖 実装 → PR 作成<br/>(InReview)"]
    IMPL --> G2{"チェック② Gate 2<br/>PR 作成後"}
    G2 -->|"🛑 違反<br/>(protectedGlobs / maxChangedFiles / maxChangedLines / forbidTestDeletion / AI 監査: リスク再評価・仕様整合)"| BL["auto-release:blocked<br/>+ Wait"]
    G2 -->|"✅ 合格"| EL["auto-release:eligible"]
    EL --> G3{"チェック③ Gate 3<br/>(gate3.enabled: true のときのみ)"}
    G3 -->|"無効 / 条件不一致<br/>(リスク表 / 上限 / 保護パス / CI / 競合 など)"| HR["👤 人間レビュー → Approve でマージ"]
    G3 -->|"✅ 全条件を満たす"| AM["🤖 自動 Squash Merge"]
```

#### リスク表（`Impact × Severity`）

Issue には **Impact（システムへの影響の大きさ）** と **Severity（機能・ビジネス上の深刻さ）** をそれぞれ Low / Medium / High で付与し、その組み合わせで AI に任せるかを判定します（既定値。`gate1.riskMatrix` / `gate2.riskMatrix` で gate ごとに個別指定でき、省略時は既定値 `Low×Low` / `Low×Medium` / `Medium×Low` を使います。旧トップレベルの `guardrails.riskMatrix` は廃止され無視されます。カスタマイズしていた場合は `gate1.riskMatrix` / `gate2.riskMatrix` へ移してください）。

| Impact ＼ Severity | **Low** | **Medium** | **High** |
| :---: | :---: | :---: | :---: |
| **Low** | 🤖 **AI** | 🤖 **AI** | 👤 **人間** |
| **Medium** | 🤖 **AI** | 👤 **人間** | 👤 **人間** |
| **High** | 👤 **人間** | 👤 **人間** | 👤 **人間** |

#### Impact / Severity の定義

- **Impact**: 変更が及ぶシステム上の範囲と、壊れた場合の波及度（影響ファイル数、公開 API・外部契約・共有コア・保護パスへの接触の有無）を測る指標です。
- **Severity**: 誤動作した場合の機能・ビジネス上の深刻さを測る指標です。

| 指標 | 段階 | 判定基準 |
| :--- | :---: | :--- |
| **Impact** | **Low** | 単一モジュール内で完結し、外部契約に影響しない |
| **Impact** | **Medium** | 複数モジュールや層をまたぐが、後方互換を保てる |
| **Impact** | **High** | 保護パス、認証・認可、共有基盤、外部契約、または上限規模を超える変更 |
| **Severity** | **Low** | 軽微な不便で、代替手段がある |
| **Severity** | **Medium** | 主要機能の一部が劣化する。復旧は容易 |
| **Severity** | **High** | データ損失、セキュリティ、課金、全体停止につながる |

保護パス（`protectedGlobs`）に触れる場合、または変更規模が各ゲートの上限（`maxChangedFiles` / `maxChangedLines`）を超える見込みの場合は、Impact を `High` へ引き上げて判定します。特にチェック②（Gate 2）では、規模上限（`gate2.maxChangedFiles` / `gate2.maxChangedLines`）の超過またはガードレール違反が検出された場合、Logic が下限 Impact（`High`）を機械的に適用し、AI 判定の Impact と高い方を採用してリスク表を判定します（Severity は AI 判定のままです）。上のリスク表の許可セルは変わりません。

#### チェック①: 実装を始める前（`guardrails.gate1`）

- **リスク表と必須ラベルの検査**: Issue の `Impact × Severity` が上の表で「人間」の場合、または Impact / Severity ラベルが未付与の場合は、実装を開始せず `Wait` へ移します。
- **リスク表（`gate1.riskMatrix`）**: 省略時は既定値（`Low×Low` / `Low×Medium` / `Medium×Low`）を使います。トップレベルの `guardrails.riskMatrix` は廃止されたため、移行する場合は `gate1.riskMatrix` / `gate2.riskMatrix` に移してください。`gate2.riskMatrix` / `gate3.riskMatrix` も同じ形式です（gate3 の既定は `Low × Low` のみ）。
- **無効化オプション**: チェック①自体を止める場合は `gate1.enabled: false`、リスクラベル未付与でも進めたい場合は `gate1.requireRiskLabels: false` に設定します。
- **見積もりファイル数上限（`gate1.maxChangedFiles`）**: 仕様作成・Project 分割時の見積もり基準（既定 12 ファイル）として使用します。見込み変更ファイル数がこれを超える場合は Impact / Severity を引き上げ、Project の子Issue はこのファイル数以内に分割します。
- **見積もり行数上限（`gate1.maxChangedLines`）**: 仕様作成・Project 分割時の見積もり基準（既定 400 行）として使用します。見込み変更行数がこれを超える場合は Impact / Severity を引き上げ、Project の子Issue はこの行数以内に分割します。

> [!NOTE]
> 変更ファイル数・変更行数の上限は常に **`gate1.maxChangedFiles` <= `gate2.maxChangedFiles`** および **`gate1.maxChangedLines` <= `gate2.maxChangedLines`** となるよう正規化されます。`gate1` が `gate2` より大きい場合や、`gate2` に上限があるのに `gate1` が無制限（`null` / `0`）の場合は `gate1` を `gate2` の値に切り詰め、`gate1` 省略時は `gate2` の値を使います（例: ファイル数 `gate1: 12` / `gate2: 15`、行数 `gate1: 400` / `gate2: 500` で「見積もりは厳しめ、実差分は少し余裕を持たせる」という運用が可能）。

#### チェック②: PR を作った後（`guardrails.gate2`）

実際の差分を検査し、次のいずれかに該当する場合は PR に `auto-release:blocked` を付与して Issue を `Wait` へ移します（丸ごと無効化する場合は `gate2.enabled: false`）。

| チェック内容 | デフォルト | 無効にするには |
| :--- | :--- | :--- |
| **触ってはいけないファイルを変更した**（DB マイグレーション、認証、Dockerfile、`.github/**`、`CLAUDE.md`、`.claude/**`、`prompts/**`、`package.json`、ロックファイル等） | `protectedGlobs` に列挙 | `[]`（空配列） |
| **変更ファイル数が多すぎる** | 12 ファイルまで（`gate2.maxChangedFiles`。スターター設定は `40`） | `null` または `0` |
| **変更行数が多すぎる** | 400 行まで（`gate2.maxChangedLines`。スターター設定は `800`） | `null` または `0` |
| **既存のテストを消した**（テストファイル削除、`it()` / `test()` 数の減少） | 禁止（`forbidTestDeletion: true`） | `false` |
| **差分を見直すとリスクが高かった**（AI が実差分から `Impact × Severity` を再評価し、規模上限超過・ガードレール違反時の下限 Impact（`High`）との高い方を採用して `gate2.riskMatrix` で判定。省略時は既定値） | 有効（`checkRiskMatrix`） | `false` |
| **Issue の仕様からずれている** | 有効（`checkSpecAlignment`） | `false` |

#### チェック③: 自動マージ（`guardrails.gate3`）

チェック②に合格した PR（`auto-release:eligible`）を、人間の Approve を待たずに自動で Squash Merge する **オプトイン** の仕組みです。**デフォルトは無効（`enabled: false`）** です。

| 設定キー | デフォルト | 内容 |
| :--- | :--- | :--- |
| `gate3.enabled` | `false` | `true` にすると自動マージを有効化します |
| `gate3.riskMatrix` | `Low × Low` のみ許可 | 自動マージを許可する `Impact × Severity` のセル。`gate1` / `gate2` と同じ形式ですが、既定はより厳しい表です |
| `gate3.maxChangedFiles` | `12` | 変更ファイル数の上限（`null` または `0` で無制限） |
| `gate3.maxChangedLines` | `400` | 変更行数（追加 + 削除）の上限（`null` または `0` で無制限） |
| `gate3.excludeProjectChildPr` | `false` | `true` にすると、base が親 `TaskGroup` / `ProjectGroup` 統合ブランチ（既定 `ai/project-<親Issue番号>`）の PR（Project 子 PR）を自動マージ対象から除外し、人間レビューに回します |

**起動方式**: PR に `auto-release:eligible` ラベルが付与された（`pull_request: [labeled]`）とき、または CI ワークフローが完了した（`workflow_run: [completed]`）ときに、別ワークフロー `pr-auto-merge.yml`（`reusable-pr-auto-merge.yml`）が起動して Gate 3 を評価・再評価します（CI 実行中は見送りコメントを出さず完了を待ち、CI が失敗で完了した場合や他条件不成立時のみ PR に理由をコメントします）。

**自動マージの必須条件**（すべて満たす場合のみマージ）:

- `gate3.enabled: true` で、PR に `AI` と `auto-release:eligible` ラベルが付いており、`auto-release:blocked` が付いていない
- `status:wait`（`Wait`）が付いていない
- PR の `Impact` / `Severity` が `gate3.riskMatrix` で許可されている
- 変更ファイル数・変更行数が `gate3.maxChangedFiles` / `gate3.maxChangedLines` 以内
- `protectedGlobs`（保護パス）の変更がない
- CI が成功している
- 競合がない（マージ可能）
- 未解決のレビューコメントがない
- 親 `TaskGroup` / `ProjectGroup` 統合 PR ではない（親統合 PR は自動マージの対象外）
- `gate3.excludeProjectChildPr: true` の場合、Project 子 PR（base が親統合ブランチ）ではない

**注意事項**:

- **オプトイン**: 既定では無効のため、有効化するまで従来どおりの運用です。
- **保護パス除外**: `protectedGlobs` に該当するファイルを変更した PR は自動マージされません。
- **不許可時は人間 Approve 待ち**: 条件を満たさない場合はマージせず、これまでどおり人間の Approve を待ちます。
- **既存の Approve 経路は不変**: 人間が Approve したときの `release-promote.yml` によるマージ動作は変わりません。

#### テストディレクトリの規模判定除外（`guardrails.testDirs`）

テストを厚く書く PR が変更ファイル数・行数の上限（`maxChangedFiles` / `maxChangedLines`）だけで `Wait` にならないよう、`guardrails.testDirs`（文字列配列、既定値 `[]`）で指定したディレクトリ配下を規模判定のカウント対象から除外できます。

- **既定値**: `[]`（空配列。未設定または空配列のときは従来どおりテストファイルも含めて集計）
- **指定形式**: `"tests"`・`"tests/"` のようなルート相対ディレクトリプレフィックス、または `"src/**/__tests__"` のような glob パターン
- **対象ゲート**: チェック①（`gate1` の仕様作成・Project 分割見積もりと規模判定）、パッチ適用前検証（`PatchVerificationLogic`）、チェック②（`gate2` の PR 実差分規模判定）、チェック③（`gate3` の自動マージ規模判定）における変更ファイル数・変更行数の算出
- **安全検査は維持（除外対象外）**: `protectedGlobs`（保護パス変更の禁止）および `forbidTestDeletion`（既存テストファイル・`it()` / `test()` の削除禁止）は、`testDirs` 配下のファイルであっても **除外されず従来どおり検査** されます。

#### オススメの gate 設定（フェーズ別）

プロダクトの成長段階に応じた gate1 / gate2 / gate3 の推奨設定です。3 フェーズとも gate1・gate2 は有効（`enabled: true`）にし、gate3 だけフェーズごとに切り替えます。

**リスク表の厳しさ**（許可する `Impact × Severity` のセル。`High` を含むセルはいずれも許可しません）:

| 呼び方 | 許可するセル | 備考 |
| :---: | :--- | :--- |
| **普通** | `Low×Low` / `Low×Medium` / `Medium×Low` | gate1 / gate2 の既定値 |
| **緩め** | `Low×Low` / `Low×Medium` / `Medium×Low` / `Medium×Medium` | 普通に `Medium×Medium` を加えたもの |
| **厳しめ** | `Low×Low` のみ | gate3 の既定値 |

| 項目 | プロトタイプ | サービスの改善 | サービスの運用 |
| :--- | :--- | :--- | :--- |
| **状況** | 開発速度が速く、ユーザーがいない | 開発速度が速く、ユーザーが少ない | 開発速度が遅く、ユーザーが多い |
| **gate1**（実装前） | on / 普通 / 500 行 / 25 ファイル | on / 普通 / 500 行 / 25 ファイル | on / 普通 / 500 行 / 25 ファイル |
| **gate2**（PR 作成後） | on / 緩め / 1000 行 / 50 ファイル | on / 普通 / 800 行 / 40 ファイル | on / 普通 / 800 行 / 40 ファイル |
| **gate3**（自動マージ） | on / 厳しめ / 500 行 / 25 ファイル | on / 厳しめ / 500 行 / 25 ファイル | 使わない（`enabled: false`） |
| **運用方針** | gate1 は人間が判断できる量に絞り、gate2 は基本的に開発を止めず AI に任せる。影響が少なければそのままリリースする | gate1 は人間が判断できる量。gate2 は人間と AI の協調開発。影響が少なければそのままリリースする | 大きな変更が少なくユーザーも多いため、自動マージのリスクを取らず人間の Approve を必須にする |

`toheros.config.json` の抜粋例（`guardrails` 配下）:

**プロトタイプ**

```json
{
  "guardrails": {
    "gate1": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    },
    "gate2": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": true, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 50,
      "maxChangedLines": 1000
    },
    "gate3": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": false, "High": false },
        "Medium": { "Low": false, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    }
  }
}
```

**サービスの改善**

```json
{
  "guardrails": {
    "gate1": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    },
    "gate2": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 40,
      "maxChangedLines": 800
    },
    "gate3": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": false, "High": false },
        "Medium": { "Low": false, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    }
  }
}
```

**サービスの運用**

```json
{
  "guardrails": {
    "gate1": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    },
    "gate2": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 40,
      "maxChangedLines": 800
    },
    "gate3": {
      "enabled": false
    }
  }
}
```

**選び方の注意点**:

- **サービスの運用で gate3 を使わない理由**: 大きなコード変更が少なく、ユーザーも多いため、人間の Approve なしにマージされるリスクを取らないためです。
- **上限の大小関係**: すべての推奨値で `gate1` <= `gate2`（ファイル数・行数とも）を満たしています。上の「注意」のとおり、`gate1` が `gate2` より大きい場合は `gate2` の値に切り詰められます。
- **目安であること**: ここに示した値はあくまで目安です。プロダクトの状況（ユーザー数、リリース頻度、テストの充実度など）に応じて調整してください。
- **既定値との違い**: プロトタイプの `gate2`（1000 行 / 50 ファイル）やスターター設定の `gate2`（800 行 / 40 ファイル）などはエンジンの既定値（12 ファイル / 400 行）より大きいため、導入先の `toheros.config.json` で明示的に指定したときだけ有効になります。

### 信頼性

一時的な障害や AI の余計な編集があっても、処理が不安定にならず同じ結果に収束するようにするための仕組みです。

| 項目 | 対応内容 |
| :--- | :--- |
| **フォーマッタによる無関係な差分の除外** | Biome / Prettier 等が AI 未編集のファイルまで書き換えてチェック②に引っかかるのを防ぐため、作業前にベースブランチで `commands.lint` を実行して既存差分を記録し、AI が編集していないファイルの差分はコミット前に巻き戻します。 |
| **Issue 単位の単一ロックと `decide` / `think` / `apply` 分離** | 同一 Issue（およびリンク先 PR）に対する状態更新は `reusable-*.yml` 側のジョブ単位 `concurrency`（`toheros-<owner>/<repo>-issue-<N>`、リンクなし PR は `-pr-<M>`、デプロイは `-deploy`、いずれも `cancel-in-progress: false`）に集約し、呼び出し側ワークフローには `concurrency` を置きません（`jobs.*.if` 評価前の不要キャンセルを防止）。複数ジョブ系ではディシジョン判定を `<lock-key>-decide`、推論を `<lock-key>-think`、状態書き込みを `<lock-key>` に分離し、親 `Project` 進行（`advance-parent`）は親Issue ロックの独立後続ジョブで直列化します。 |
| **GitHub API 一時エラーの自動リトライ** | レート制限（`403` / `429`）、サーバーエラー（`5xx`）、ネットワーク切断などの一時的障害は、待機時間を段階的に延ばす指数バックオフで自動再実行します。 |

#### 排他制御（`concurrency`）の全体像

排他制御は `reusable-*.yml` 側のジョブ単位 `concurrency` に集約しています。ロックキーの種別は次のとおりです。

| ロックキー | 用途 |
| :--- | :--- |
| `toheros-<owner>/<repo>-issue-<N>` | Issue 単位の基本ロック。仕様書生成・Project 分割・カンバン同期・実装 / 修正 / 承認の状態書き込み（apply）が使用します。 |
| `toheros-<owner>/<repo>-pr-<M>` | リンク先 Issue がない PR のロック。`resolve-lock` / `prepare` が決定した `lock-key` として、レビューゲートや自動マージ判定（gate3）などが使用します。 |
| `<lock-key>-decide` | 4 ジョブ系（実装・PR 修正）のディシジョン判定（decide）専用ロック。推論や状態書き込みのロックを占有しません。 |
| `<lock-key>-think` | 複数ジョブ系（実装・PR 修正・リリース承認）の推論（think）専用ロック。状態書き込みのロックを占有しません。 |
| `toheros-<owner>/<repo>-issue-<親Issue番号>` | 親 `TaskGroup` / `ProjectGroup` 進行（`advance-parent`）用の親 Issue ロック。後続の独立ジョブで取得します。 |
| `toheros-<owner>/<repo>-deploy` | デプロイ・ループ用のロック（`reusable-release-deploy.yml`）。 |

```mermaid
flowchart LR
    Caller["呼び出し側ワークフロー<br/>(concurrency なし)"]

    subgraph Multi["複数ジョブ系: issue-implement / pr-revise / release-promote"]
        direction LR
        Decide["decide ジョブ<br/>ロック: lock-key-decide<br/>(issue-implement / pr-revise)"]
        Think["think ジョブ<br/>ロック: lock-key-think"]
        Apply["apply ジョブ<br/>ロック: lock-key"]
        Parent["advance-parent ジョブ<br/>ロック: 親 Issue ロック"]
        Decide --> Think --> Apply --> Parent
    end

    subgraph Single["単一ロック系"]
        direction LR
        Spec["issue-write-spec / issue-decompose-project / issue-decompose-group / board-sync<br/>ロック: issue-N"]
        Gate["pr-review / pr-auto-merge<br/>ロック: resolve-lock の lock-key<br/>(issue-N または pr-M)"]
        Spec ~~~ Gate
    end

    Deploy["release-deploy<br/>ロック: deploy"]

    Caller --> Multi
    Caller --> Single
    Caller --> Deploy
    Queue["同一キーの後続ジョブはキューで待機<br/>cancel-in-progress: false"]
    Apply -.-> Queue
    Spec -.-> Queue
    Deploy -.-> Queue
```

- **キューで待機**: 同一ロックキーのジョブは後続が待機キューに入り、`cancel-in-progress: false` のため実行中のジョブはキャンセルされません。異なるキー同士（例: `-decide` / `-think` と本ロック、Issue と `-deploy`）は互いを待たせません。
- **呼び出し側に `concurrency` を置かない理由**: ワークフローレベルで `concurrency` を置くと、`jobs.*.if` の評価前に無関係なイベントで実行中の run がキャンセルされるおそれがあるためです。
- **`decide` / `think` / `apply` 分離**: 複数ジョブ系では、ディシジョン判定を `<lock-key>-decide`（`issue-implement` / `pr-revise`）、時間のかかる推論を `<lock-key>-think`、状態書き込みを `<lock-key>` に分離し、判定・推論中も同一 Issue の他の状態更新を妨げません。
- **親 Project 進行の直列化**: `advance-parent` は親 Issue ロックを取る独立の後続ジョブとして実行し、同じ親配下の複数の子 Issue の完了処理を直列化します。

### 安全性

AI に外部入力やシークレットを渡さず、AI が実行するコードの影響範囲と改ざん経路を絞るための仕組みです。表の「区分」は、認証・権限 / 実行環境 / 改ざん防止の別を示します。

| 区分 | 項目 | 対応内容 |
| :--- | :--- | :--- |
| 認証・権限 | **短命トークンと OIDC による認証セキュリティ** | GitHub 側は GitHub App のジョブ単位トークン（有効期限1時間・Bot 名義）で権限を最小化し、Anthropic 側は Workload Identity Federation（OIDC）で長期 API キーの保管を不要にしています。 |
| 認証・権限 | **外部ユーザー入力の遮断** | イベント送信者・Issue 起票者・Issue コメント・PR レビュー・インラインレビューコメントの最終的な信頼境界は、エンジン側の Collaborator Permission API による `write` 以上（`admin` / `maintain` / `write`）と許可 Bot に統一しています。呼び出し側ワークフロー（`pr-revise` / `release-promote`）の `if:` における `author_association` 判定は、明らかな外部ノイズによる不要なランナー起動を抑止する一次フィルタとして併用します。 |
| 認証・権限 | **トークンの最小権限化** | GitHub App のトークンは、呼び出し元リポジトリ限定・必要な権限（Contents / Issues / Pull requests、およびカンバン利用時のみ Organization Projects）だけで発行します。App のインストールも `Only select repositories` で対象リポジトリに限定します（[Step 4](#step-4-github-appbotの準備)）。エンジンを PAT で取得する場合も、PAT を URL や `.git/config` に残しません。 |
| 実行環境 | **AI 実行環境からのシークレット隔離** | Claude Code と品質ゲート（AI が書いたコードを実行するコマンド）には `GH_TOKEN` / `PROJECT_PAT` / OIDC 発行用トークン / デプロイ用シークレット等を渡しません。checkout は `persist-credentials: false` で、git の認証はエンジン本体が持つ `GH_TOKEN` から実行時にだけ解決します。実行後は Git 設定・フックの改ざんを元に戻します。 |
| 実行環境 | **デプロイ時の秘密情報の扱い** | smoke test / build はトークン・デプロイ鍵を除去した環境で実行します。SSH 秘密鍵は ssh 実行中だけ一時ファイルに置き、終了後すぐ削除します。`DEPLOY_SSH_KNOWN_HOSTS` を設定するとホスト鍵を厳密に検証します。`DEPLOY_ENVIRONMENT` を設定すると、GitHub Environment の承認ルールをデプロイに適用できます。 |
| 改ざん防止 | **エンジン参照の固定** | スターターワークフローは、エンジンをリリースタグで固定して呼び出します（Step 1 参照）。 |
| 改ざん防止 | **保護領域とガードレール設定の改ざん防止** | `protectedGlobs`（`.github/**` 等）への変更は push 前に拒否します。`pr-review` / `pr-revise` / `release-promote` では、PR 側ではなく **ベースブランチ側** の `.github/toheros.config.json` を読み込みます（取得できない場合は安全側の既定値）。 |

> [!WARNING]
> AI エージェントは GitHub ホストランナー上で、エンジン本体と同じ OS ユーザーとして動きます。そのため、上記の対策だけではシークレットを完全には隔離できません（親プロセスの `/proc/<pid>/environ` を読む等の経路が残ります）。Public リポジトリでは、`develop` のブランチ保護（書き込み権限者の承認を必須にし、App にバイパスさせない）と、GitHub App の `workflows` 権限を付与しない設定も併せて行ってください。

### パフォーマンス

同じ依存関係や CLI を毎回取得し直さないことで、ワークフローの待ち時間を短縮するための仕組みです。

| 項目 | 対応内容 |
| :--- | :--- |
| **依存関係と Claude Code CLI のキャッシュ** | 各 Reusable Workflow 先頭の `src/stages/resolve-cache.ts`（`CacheLogic`）がロックファイル（`pnpm-lock.yaml` / `yarn.lock` / `package-lock.json`）の有無を判定してパッケージストアを `actions/cache` で保存・復元します（ロックファイルなしでもエラーにならずスキップ）。あわせて `TOHEROS_CLAUDE_CLI_PREFIX` ディレクトリを週次キャッシュし、ヒット時は Claude Code CLI の再インストールを省略します。 |

### コスト

Claude の利用量（モデル単価・ターン数・入力量・起動回数）を抑えつつ、精度を保つための工夫です。いずれも既定値で有効です。

| 項目 | 対応内容 |
| :--- | :--- |
| **決定論的コードで確定する経路では Claude を起動しない** | Gate 1 不可、ハード違反、`maxReviewIterations` 超過、保護パス競合などは、Claude を起動せずに `Wait` へ退避します。 |
| **Claude CLI の遅延起動** | Claude CLI は必要になった時点でのみ起動します。Claude の担当は 12 の判断・推論・編集タスクに限定しています。 |
| **実測ログ `[claude-usage]`** | `runJson()`（`--output-format json`）に加え、`runAgent()` も Claude Code CLI を `--output-format stream-json --verbose` で実行し、最終 `result` イベントから `total_cost_usd` / `num_turns` / `duration_ms` / トークン使用量（`input_tokens` / `output_tokens` / キャッシュ生成・読み取り）に加え、開発単位メタデータ（`stage` / `model` / `effort` / `issue` / `parent_issue` / `pr`）を実測・付与し、1 行の `[claude-usage] prompt=<名> ...` としてログ出力します。Claude を起動する全ステージが対象です（欠落項目は省略され、メトリクス全欠落時は出力しません）。 |
| **開発単位コスト集計ダッシュボード (`cost-dashboard.sh`)** | `.github/scripts/cost-dashboard.sh`（導入先テンプレートにも同梱。`gh` と `node` のみで単体動作）を実行すると、完了済み Workflow Run の `[claude-usage]` ログと Issue 親子関係（`Issue.parent`）を取得して `.cache/toheros-cost/` へ差分キャッシュし、Project / 子 Issue / 単体 Issue・工程別（`Decompose` / `Spec` / `Implement` / `Review` / `Revise`）・日次推移を集計した単一 HTML ダッシュボード（`cost-dashboard.html`）と CSV / JSON を生成してブラウザで表示します。 |
| **役割別モデルと推論強度** | 既定は `specWriter` / `projectDecomposer` / `implementer` / `prReviser` / `conflictResolver` が `sonnet`、軽量な `reviewJudge` / `specDecider` / `implementDecider` / `reviseDecider` / `acceptanceChecker` / `revisionSummarizer` / `issueDiscoverer` が `haiku` です。`models` で役割ごとに変更でき、`efforts` で役割ごとの推論強度（`--effort`）も指定できます。 |
| **役割別 `maxTurns` の上限** | 推論ターン数に上限を設けています（`implementer` / `prReviser` は 50、`projectDecomposer` は 20、`specWriter` / `conflictResolver` / `acceptanceChecker` は 15、`issueDiscoverer` は 12、`reviewJudge` は 8、`revisionSummarizer` は 6）。差分を入力に埋め込んでツールが不要な処理は 1 ターンです。 |
| **入力差分・ログの切り詰め** | Claude に渡す差分は、検収・監査などの PR 全体の差分が本文 80,000 文字、リビジョン要約用の差分が本文 35,000 文字までです。全変更ファイルの一覧を先頭に付け、実装・設定コード、テスト、ドキュメントの順に格納します（一覧は上限の対象外）。品質ゲート失敗ログは末尾 3,000 文字、人間コメントは 1 件あたり 4,000 文字で切り詰めます。 |
| **Prepare ステージでの変更候補ファイルの事前バンドル注入** | LLM を使わない `implement-prepare` で Issue 仕様書内の相対ファイルパスを自動抽出し、実在ファイルの型定義・シグネチャ抜粋（TypeScript / JavaScript は `import` / `interface` / `type` / `enum` / `class`・関数シグネチャ、その他のテキストは先頭抜粋）を `implementer.md` 末尾（`{{CHANGED_FILE_BUNDLE}}`）へ事前添付し、序盤の探索ターンを削減します。上限は最大 12 ファイル・1 ファイルあたり 6 KiB（読み取り上限 128 KiB）・合計 24 KiB（UTF-8）で、`protectedGlobs` 該当パス・URL・絶対パス・`..`・ディレクトリ・ロックファイル・バイナリ・リポジトリ外への symlink 脱出パスは除外されます（候補ゼロや読み取り失敗時は空文字で継続）。 |
| **読み取り専用ツール + 構造化 JSON による出力の限定** | 判定・要約系の役割は読み取り専用ツールと構造化 JSON の出力に限定し、ワークスペースを編集するエージェントは実装・手直し・コンフリクト解消の役割に分けています。 |
| **Gate 1 / Gate 2 / 手直し回数上限による早期停止** | 仕様段階の Gate 1、実差分の Gate 2、`maxReviewIterations`（既定 3）で、規模超過やリスク違反、収束しない手直しの無駄な実行を早めに止めます。 |
| **受け入れ条件検収・品質ゲートによる精度担保** | 仕様・`CLAUDE.md`・人間コメントを入力にし、`acceptance-checker` による受け入れ条件の検収と、品質ゲート（lint / typecheck / test 等）の失敗ログを使った自己修正ループで、手戻りを減らします。AI が編集していないファイルの差分も巻き戻します。 |
| **自律起票の上限** | `loop.maxOpenAiBacklogIssues`（既定 2）で、AI が起票した未着手 Issue の数を制限し、起票と実装の連鎖による利用量の増加を防ぎます。`repositories.parents` 設定時は、親リポジトリにある自リポジトリ発の open な `ai-discovered` Issue 数に対する子の上限に加え、親側の `loop.discoveredFromChildren.maxOpenPerChild`（子 1 つあたり）と `maxOpenTotal`（全子の合計）でも上限を制限できます。 |

#### コストダッシュボードの利用手順（`cost-dashboard.sh`）

導入先リポジトリ・本リポジトリのどちらでも、`gh`（`repo` 読み取り権限で認証済み）と `node` があれば外部 DB や追加パッケージなしで実行できます。完了済み Run の抽出結果は `.cache/toheros-cost/runs.jsonl` に永続化され、2 回目以降は未キャッシュ Run のみ差分取得します（`.gitignore` に `.cache/` を追加して管理してください）。

```bash
# ※ --role <parent|child> は必須オプションです（デフォルト値なし。子・単体リポジトリは child、親リポジトリは parent）
# 直近 30 日（既定）または直近 14 日の実行日ベース集計を生成してブラウザで開く
bash .github/scripts/cost-dashboard.sh --role child
bash .github/scripts/cost-dashboard.sh --role child --days 14

# 実行日（UTC, YYYY-MM-DD）の範囲を指定して集計する
bash .github/scripts/cost-dashboard.sh --role child --from 2026-12-01 --to 2026-12-31

# 特定の親 Project または単体/子 Issue のライフサイクル累計コストを集計する
bash .github/scripts/cost-dashboard.sh --role child --project 811
bash .github/scripts/cost-dashboard.sh --role child --issue 1066

# ブラウザを自動で開かずに HTML / CSV / JSON のみ出力する（CI・スクリプト連携向け）
bash .github/scripts/cost-dashboard.sh --role child --days 14 --no-open

# （任意）Anthropic Admin API キーを指定して Anthropic 側の実課金・トークン実績で日次データを補正する
# 未指定時は実測 [claude-usage] の工程別単価・トークン実績から欠損期間を自動で予測補完します
ANTHROPIC_ADMIN_API_KEY=sk-ant-admin-... bash .github/scripts/cost-dashboard.sh --role child --days 14
```

出力ファイルは `.cache/toheros-cost/` 配下に `cost-dashboard.html`・`cost-dashboard.csv`・`cost-dashboard.json` として生成され、HTML 画面上のボタンからも CSV / JSON をダウンロードできます。

> [!NOTE]
> **単一実装からの生成**: `.github/scripts/cost-dashboard.sh`（および `build-caller-templates.mjs` が出力する親・子スターター内の `cost-dashboard.sh`）は、`scripts/cost-dashboard/`（CLI・`gh` 取得・キャッシュ I/O）と `src/logic/implement/CostDashboard*.ts`（集計・リードタイム・予測補完・HTML/CSV/JSON 描画の純粋 Logic 層）を `esbuild` で単一 ESM にバンドルして生成されています。ダッシュボードのロジックや UI を変更した際は、`pnpm build:cost-dashboard`（または `pnpm build:templates`）を実行して `.github/scripts/cost-dashboard.sh` を再生成してください（CI の `tests/cost-dashboard-generate.test.ts` および `tests/caller-template-generator.test.ts` が再生成結果との完全一致を検査します）。

### ワークフローの 4 段階（prepare → decide → think → apply）

`reusable-issue-implement.yml` / `reusable-pr-revise.yml` / `reusable-release-promote.yml` は、次の段階を `./.toheros/.github/actions/run-stage` 経由で `src/stages/*.ts` として起動します（ロックの設計は「信頼性」の「Issue 単位の単一ロックと `decide` / `think` / `apply` 分離」を参照）。

```mermaid
flowchart LR
  P["prepare<br/>受付・ロックキー確定"] --> D["decide<br/>ディシジョンモデル判定<br/>(implement / revise-pr のみ)"]
  D --> T["think<br/>Claude による推論のみ<br/>(状態書き込みなし)"]
  T --> A["apply<br/>検証・状態更新"]
```

| 段階 | ジョブ | 役割 | 主な入力 | 主な出力・副作用 | 対応する stage ファイル | ロック |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| prepare | `prepare` | 起動受付、エンジン参照検証、`outcome` と `lock-key` の確定 | イベント、`toheros.config.json` | `outcome` / `lock-key`（後続ジョブの条件に使用）、prepare artifact | `implement-prepare.ts` / `revise-pr-prepare.ts` / `promote-release-prepare.ts` | なし |
| decide | `decide`（`needs: [prepare]`、`implement` / `revise-pr` のみ） | Claude 起動前のレイヤー 3 ディシジョンモデル判定（外部書き込み不可の隔離コンテナ `buildDecideContainer`・Caller 未チェックアウト） | prepare の artifact | `decision-result.json`、`outcome`（`proceed` / `wait` / `skipped_untrusted`） | `implement-decide.ts` / `revise-pr-decide.ts`（`promote-release` には存在しない） | `<lock-key>-decide` |
| think | `think`（`implement` / `revise-pr` は `needs: [prepare, decide]`、`promote-release` は `needs: [prepare]`） | Claude による推論・編集案の生成のみ。状態は書き込まない | prepare の出力、リポジトリ（読み取り専用） | 成果物（artifact） | `implement-think.ts` / `revise-pr-think.ts` / `promote-release-think.ts` | `<lock-key>-think` |
| apply | `apply`（`implement` / `revise-pr` は `needs: [prepare, decide, think]`、`promote-release` は `needs: [prepare, think]`） | decide / think の成果物を検証して適用（または `Wait` 退避）し、Issue / PR / ラベル / カンバンを更新 | prepare / decide / think の artifact、前段ジョブの結果 | push、Issue / PR / カンバンの状態更新 | `implement-apply.ts` / `revise-pr-apply.ts` / `promote-release-apply.ts` | `<lock-key>` |

### 3 ジョブ構成（Think / Apply / Publish）のセキュリティ前提

AI 実行を「Think（推論のみ）」「Apply（検証と適用）」「Publish（push）」の 3 ジョブに分ける構成では、次の前提を守ってください。

- **OIDC の波及リスクと対策**: Think の `id-token: write` による他クラウドへの波及は、クラウド側の OIDC 信頼ポリシーで `job_workflow_ref` により toheros の Reusable Workflow（`mamepon-developers/toheros/.github/workflows/*`）を除外して防ぎます。標準の `reusable-issue-implement.yml`・`reusable-pr-revise.yml`・`reusable-release-promote.yml` はこの **OIDC 専用方式** で、Think は `id-token: write` のみで secrets を受け取りません。独自フォーク等で OIDC を使わない場合は Anthropic API キー方式（Workspace の支出上限を設定）を使えます。
- **キャッシュ**: Think は cache の **restore のみ**行い、save はしません（AI 実行環境からキャッシュを汚染させないため）。save は信頼できるジョブだけが行います。
- **artifact**: Apply は Think の成果物を **artifact 名を指定して取得**し、内容（差分・保護領域・規模上限など）を検証してから適用します。名前指定なしの一括ダウンロードや未検証の適用はしません。
- **コスト**: ジョブが 3 つに分かれるため、ランナーが 3 回起動し、実行時間（分課金）とセットアップのオーバーヘッドが増えます。
- **ランナー前提**: **GitHub ホスト型のエフェメラルランナー**を前提とします。セルフホストランナーは、ジョブ間でファイル・認証情報・キャッシュが残り得るため、使用する場合はジョブごとに使い捨て（ephemeral）で分離し、AI 実行ジョブと信頼ジョブでランナーを共用しないでください。

---

## 4. ワークフローの分類と責務分担

不要なランナー起動・カンバン二重更新・LLM トークン消費・推論ゆらぎを防ぐため、すべての処理を **4 つの層（1 / 2 / 3 / 4）** に分離しています。上位の層（標準機能 → 決定論的コード → ディシジョンモデル）で完結できる処理は、下位の層（Claude による生成・編集）へ降ろしません。

新しい処理をどの層に置くかは、次の順序で判断します。上位の層で完結できる場合は下位の層へ降ろしません。

```mermaid
flowchart LR
    Start(["処理したい内容"]) --> Q1{"設定やドメインルールに依存せず、<br/>GitHub 標準イベントだけで完結する<br/>カンバン登録・初期配置か？"}
    Q1 -- "はい" --> L1["層 1: カンバン標準 Workflows"]
    Q1 -- "いいえ" --> Q2{"入力から結果が一意に決まる<br/>（ルール判定・ガードレール・状態遷移・<br/>Git / API 操作）か？"}
    Q2 -- "はい" --> L2["層 2: 決定論的コード（LLM なし）"]
    Q2 -- "いいえ" --> Q3{"埋め込み済み入力から<br/>「進めてよいか／合否」を返すだけの<br/>判断か？"}
    Q3 -- "はい" --> L3["層 3: ディシジョンモデル<br/>（haiku・ツール無し・1 ターン）"]
    Q3 -- "いいえ" --> Q4{"コード読解・生成・編集・<br/>起草が必要か？"}
    Q4 -- "はい" --> L4["層 4: Claude 生成・編集<br/>（Think 段階のみ）"]
    L3 -. "出力を検証して状態遷移" .-> L2
    L4 -. "出力を検証して状態遷移" .-> L2
```

| 分類 | 選定基準（何を任せるか） | 実行基盤・コスト | 境界ルール（やらせないこと） |
| :--- | :--- | :--- | :--- |
| **1. GitHub Projects v2（カンバン）標準 Workflows でやるべき機能** | 設定ファイルやドメインルールに依存せず、GitHub 標準イベントだけで即時完結するカンバン登録と初期配置 | GitHub 標準機能（Actions ランナー起動ゼロ） | `Release` / `Done` / `Wait` などのドメイン固有ステータス遷移には関与させない（競合する標準項目は OFF） |
| **2. GitHub Actions の決定論的コードでやるべき機能（LLM は使わない）** | 入力に対して結果が一意に決まるルール判定・ガードレール・状態遷移・Git / GitHub API 操作・コマンド実行 | GitHub Actions 上の TypeScript（LLM 呼び出し・CLI セットアップゼロ） | 決定論的にスキップ・`Wait` 退避・合格が確定する経路では LLM を起動しない |
| **3. ディシジョンモデルでやるべき機能（判断のみ）** | 埋め込み済みの入力（差分・仕様・ガードレール結果など）から「進めてよいか／合否／要人間判断か」を構造化 JSON で返すだけの意味判定 | 軽量モデル（既定 `haiku`）・ツール無し・1 ターンの Claude Code CLI（隔離した Decide コンテナ） | ファイル生成・編集・ツール実行は一切させない。出力は決定論的コードで検証し、ラベル・カンバン・PR は操作させない |
| **4. Claude（生成・編集）でやるべき機能** | コード読解・設計／分割・コード生成／編集・仕様書や要約の起草など、ツールを使う推論と編集 | Claude Code CLI（`Think` 段階でのみ遅延起動。既定 `sonnet`、Decide の `task_category`・実質リスク・リトライ状況に応じて `--effort`（`low` / `middle` / `high`）と `--max-turns`（`15` / `50`）を動的ルーティング） | 直接ラベルやカンバン・PR を操作させず、出力の検証と状態遷移は必ず決定論的コード側で行う |

### 3 と 4 の境界ルール・再分類マトリクス

3（ディシジョンモデル）は「判断だけ」、4（Claude）は「生成・編集」です。ツール実行やファイル編集が必要な処理は 3 に置きません。

| 層 | タスク | 役割キー（`anthropic.models` 等） | 内容 |
| :--- | :--- | :--- | :--- |
| **3** | 仕様起草前の判断（spec-decider） | `specDecider` | 初期 Impact / Severity と、起草へ進めてよい粒度かの判定 |
| **3** | 実装前の判断（implement-decider） | `implementDecider` | 実装へ進めてよいか・人間判断が必要かの判定 |
| **3** | 手直し前の判断（revise-decider） | `reviseDecider` | レビュー指摘への自動手直しを進めてよいかの判定 |
| **3** | PR 実差分の再評価（review-judge） | `reviewJudge` | Impact / Severity の悪化・仕様逸脱の判定 |
| **3** | 受け入れ条件の検収（acceptance-checker） | `acceptanceChecker` | 各受け入れ条件の達成可否の判定 |
| **4** | 仕様書の起草（spec-writer） | `specWriter` | コードベース調査と仕様書の生成 |
| **4** | Project の分割（project-decomposer） | `projectDecomposer` | 親 Issue の子 Issue への分割 |
| **4** | 実装（implementer） | `implementer` | コード生成・編集 |
| **4** | PR の手直し（pr-reviser） | `prReviser` | レビュー指摘に沿ったコード編集 |
| **4** | 競合解消（conflict-resolver） | `conflictResolver` | マージ競合の解消編集 |
| **4** | 改訂サマリー（revision-summarizer） | `revisionSummarizer` | 手直し内容の要約文の生成 |
| **4** | 改善案の探索（issue-discoverer） | `issueDiscoverer` | 次の改善案の探索と Issue 起票内容の生成 |

### ジョブ構成と安全側の原則

Decide / Think を持つ Reusable Workflow（`reusable-issue-implement.yml` の `implement-decide`、`reusable-pr-revise.yml` の `revise-pr-decide`）は `Prepare → Decide → Think → Apply` の 4 ジョブ順に分離します（`reusable-release-promote.yml` は Decide を持たない `Prepare → Think → Apply` の 3 ジョブ構成）。

| ジョブ | 層 | 役割 |
| :--- | :--- | :--- |
| `Prepare` | 2 | 適格性判定・ブランチ準備・入力の収集（決定論的コード） |
| `Decide` | 3 | `Prepare` と `Think` の間で実行するディシジョンモデル判定（ツール無し・1 ターン・書き込み権限を持たない `buildDecideContainer`・呼び出し元リポジトリ未チェックアウト）。進行可否・保護パス接触・実質リスクに加え、タスク種別 `task_category`（`docs` / `test-only` / `refactor` / `feature`）を含む `decision-result.json` と `outcome`（`proceed` / `wait`、`revise-pr-decide` の外部レビュー起動時は `skipped_untrusted`）を出力します。`guardrails.decision.enabled` が `false` の場合は LLM を呼ばず（`bypassed: true`）、決定論的なリスク表・事前判定のみで `proceed`（不適格時は `wait`）を返して従来フローと同様に進行します |
| `Think` | 4 | Claude による生成・編集（`Decide` が `outcome=proceed` を返した場合のみ起動。`decision-result.json` の `task_category`・実質リスク・リトライ状況から `ExecutionProfileLogic` が決定論的に実行プロファイルを導出し、軽微な `docs` / 低リスク `test-only` / 初回軽微指摘修正は `sonnet` + `--effort low` + `maxTurns: 15`、通常実装は `sonnet` + `middle` effort + `maxTurns: 50`、`Medium×Medium` 以上の複雑変更およびリトライ時は `sonnet` + `--effort high` + `maxTurns: 50` で実行します） |
| `Apply` | 2 | 出力の検証・Push・PR 作成・ラベル／カンバン更新、または `Prepare` / `Decide` が退避判定した場合の `Wait` 退避（決定論的コード） |

- **安全側優先と `wait` 時の退避**: 判断が曖昧・不整合な場合や保護パス接触・リスク上限超過を検出した場合は `outcome=wait` へ倒します。`outcome=wait` のとき `Think` は起動せず、`Apply` が `decision-result.json` を読み取ってコード変更・Push を行わずに理由コメント投稿と `status:wait` 退避（`AI` ラベル除去）を実行します。
- **エラー時退避**: Decide の実行失敗・出力の JSON 不正・タイムアウトは、自動で進めずコメント投稿のうえ `Wait` へ退避します。
- 決定論的な条件だけで結果が確定する経路では、Decide も Think も起動しません。

### 1. GitHub Projects v2（カンバン）標準 Workflows でやるべき機能

リポジトリ固有の設定（`.github/toheros.config.json`）やラベル体系を参照する必要がない、カンバンへの初期登録と初期ステータス配置だけを担います。

| トリガー | ビルトイン Workflow 名 | 設定 | 処理内容・責務（OFF の場合は無効化理由） |
| :--- | :--- | :---: | :--- |
| リポジトリで新規 Issue が Open されたとき<br/>（フィルタ: `is:issue is:open`） | **`Auto-add to project`** | **ON（必須）** | 新規オープン時の Issue を Projects v2 カンバンへ自動登録する（Actions ランナー起動ゼロ）。 |
| 親Issue に子Issue（Sub-issue）が追加されたとき | **`Auto-add sub-issues to project`** | **任意（ON 可）** | 子Issue（Sub-issues）をカンバンへ自動追加する（ステータスを上書きしないため競合しない）。 |
| カンバンにアイテム（Issue）が追加されたとき | **`Item added to project`** | **ON（必須）** | 追加直後のカードの初期フィールド値を `Status: Backlog` に設定する。 |
| Issue / PR がクローズされたとき | `Item closed` | **OFF（必須）** | 自動で `Done` へ移してしまい、単体・子Issue の完了状態（`Release`）を上書きするため無効化。 |
| PR がマージされたとき | `Pull request merged` | **OFF（必須）** | マージ時に `Done` へ移してしまい、`Release` を上書きするため無効化。 |
| PR が Issue にリンクされたとき | `Pull request linked to issue` | **OFF（必須）** | リンク時にステータスを書き換え、`Wait` やラベル同期結果を上書きするため無効化。 |
| カンバン上の Status が変更されたとき | `Auto-close issue` | **OFF（必須）** | スモークテスト通過前に Issue を自動クローズしてしまうため無効化。 |
| PR レビューが Approve されたとき | `Code review approved` | **OFF（必須）** | 承認時にステータスを書き換え、`Wait` などを上書きするため無効化。 |
| PR レビューで Request changes されたとき | `Code changes requested` | **OFF（必須）** | 変更要求時にステータスを書き換え、`Wait` などを上書きするため無効化。 |
| Issue が再オープンされたとき | `Item reopened` | **OFF（必須）** | 再オープン時にステータスを書き換え、ラベル正本の状態を上書きするため無効化。 |

- **スクリプト化できる範囲**: `setup-board.sh` はカンバン作成・リポジトリ連携・8ステータス＆Impact / Severity フィールド設定・`Kanban`（Board）ビュー作成に加え、ビルトイン Workflows の ON / OFF 状態の読み取り監査（`--check-workflows`）までを自動化します。
- **GitHub API の制限による手動範囲**: GitHub の GraphQL / REST API にはビルトイン Workflows の有効化・無効化やフィルタ条件・セット値を変更する書き込み API が存在しないため、ON / OFF の切り替えと条件設定自体は Web UI での手動操作が必要です（詳細は [Step 3](#step-3-ラベルとカンバンの作成) を参照）。

### 2. GitHub Actions の決定論的コードでやるべき機能（Claude は使わない）

同じ入力に対して常に同じ結果を返すべき制御・検査・外部 I/O を TypeScript（`router` / `handler` / `logic` / `presenter` / `workspace`）で担います。決定論的な条件だけで結果が確定する場合は Claude Code CLI のインストールも呼び出しも行いません（各 Reusable Workflow 先頭の `ResolveCacheHandler` / `CacheLogic` はキャッシュキー解決のみを担います）。

| トリガー（イベント・発火条件） | ワークフロー（`reusable-*.yml` / Handler） | 決定論的コードで行う内容（Claude 不使用領域） |
| :--- | :--- | :--- |
| **`issues: [labeled]`**<br/>`status:*` / `impact:*` / `severity:*` ラベル付与時 | **`board-sync.yml`**<br/>（`reusable-board-sync.yml` / `SyncKanbanHandler`・`AdvanceParentProjectHandler`） | ・同種プレフィックスの排他ラベル整理（最新ラベル1つのみ保持）<br/>・Projects v2 GraphQL への書き込み一本化（アイテム検索 → アーカイブ解除・追加 → `Status` / `Impact` / `Severity` 反映）<br/>・全子Issue が `Release` 揃いになった場合、親 `Project` の統合 PR を自動作成 |
| **`issues: [closed]`**<br/>Issue クローズ時 | **`board-sync.yml`**<br/>（`reusable-board-sync.yml` / `SyncKanbanHandler`・`AdvanceParentProjectHandler`） | ・完了ステータスの振り分けと同期（単体・子Issue・子が別リポジトリのみの親 → `status:release`、同一リポジトリ内に子を持つ親 `TaskGroup` / `ProjectGroup` Issue → `status:done`）<br/>・子Issue Close により全子Issue が `Release` 到達となった場合、親 `Project` の統合 PR を自動作成 |
| **`issues: [labeled]`**<br/>親 Repo で `status:projectgroup` と `AI` が揃ったとき（`status:sync` 無し・順不同） | **`issue-decompose-group.yml`**<br/>（`reusable-issue-decompose-group.yml` / `DecomposeProjectHandler.splitParent`） | ・信頼済み操作者・適格性チェック後、Claude を一切呼ばず親本文の `##` 見出し（無ければ未完了 `- [ ]`）ごとに同一リポジトリ内に `status:backlog`（`AI` 無し）の子 Issue を冪等作成・親本文の管理ブロックへ記録・Sub-issue リンク・Projects v2 ボード `Backlog` 同期（分割単位 0 件時は `status:wait` + `human-decision-required` で停止） |
| **`issues: [opened, labeled]`**<br/>`status:taskgroup` / `status:projectgroup` と `AI` ラベルが揃ったとき（親 Repo では `status:sync` または `status:taskgroup` + `AI`） | **`issue-decompose-project.yml`**<br/>（`reusable-issue-decompose-project.yml` / `DecomposeProjectHandler`） | ・未分割・起動適格性チェック、統合ブランチ（既定: `ai/project-<N>`、`branches.projectBase` で変更可）の作成・Push<br/>・*(Claude 分割後)* `status:taskgroup` / `status:projectgroup` 共通仕様として同一リポジトリ内に Task サブ Issue（`<!-- ai-spec-generated -->` 付き仕様本文）を一括作成・Sub-issues API 親子紐付け・自リポジトリの Projects v2 ボードへ登録・親Issue 本文への分割一覧＆`## Pull Request`（未作成）セクション追記（`repositories.children` 設定時でも他リポジトリへの分割は行わず、未登録の `target_repository` が含まれていた場合は自リポジトリへフォールバックして警告。要判断時は `status:wait` + `human-decision-required` で退避） |
| **`issues: [labeled]`**<br/>仕様未生成 Issue への `AI` 付与、または `AI` 付きへの `status:backlog` 付与時 | **`issue-write-spec.yml`**<br/>（`reusable-issue-write-spec.yml` / `WriteSpecHandler`） | ・適格性判定（本文が空／HTML コメントのみ、かつステータス未設定／`status:backlog` かを検査。記入済みなら上書きせず終了）<br/>・*(起草前 `spec-decider` 要判断時)* 本文を変更せず `Backlog` のまま `human-decision-required` 付与・`AI` ラベル削除・構造化確認事項（`decision_items`、無ければ `reason` 要約）のコメント投稿で保留<br/>・*(Claude 起草後)* 最新 Issue 再取得による競合防止、本文更新、`status:backlog` と `impact:*` / `severity:*` 付与（起草後の要確認事項はラベルを付与せず `Backlog` のまま本文バナーに `decision_reason` と `decision_items` を表示して注意喚起） |
| **`issues: [labeled]`**<br/>`AI` と `status:ready` ラベルが揃ったとき | **`issue-implement.yml`**<br/>（`reusable-issue-implement.yml` / `ImplementHandler`・`ImplementDecideHandler`・`ImplementThinkHandler`・`ImplementApplyHandler`） | ・**チェック①（Gate 1 / `RiskLogic`）**: `human-decision-required` 残存・必須リスクラベル・リスク表照合（不可なら Claude 未起動で `Wait` 退避）<br/>・`status:inprogress` 更新、作業ブランチ準備（既定: `ai/issue-<N>`。子Issue は統合ブランチ起点、`Wait` 再開時は既存 PR 引継ぎ）、既存フォーマッタ差分記録<br/>・**`implement-decide`（`Prepare` と `Think` の間）**: 隔離コンテナで進行可否と推定リスク（Issue ラベルと `mergeRiskLevels` で高い側を採用）・保護パス接触を判定。`outcome=wait` 時は `Think` をスキップして `Apply` が `decision-result.json` から `Wait` 退避、`guardrails.decision.enabled: false` 時は LLM を bypass して進行<br/>・*(Claude 実装・検収後)* 未編集ファイル差分巻き戻し、品質ゲート実行、変更があればパッチ検証後に Push・PR 作成（`AI` 付与。全達成時は `reviewers` 指定・`status:inreview` 更新、未完了・品質ゲート失敗・必須項目未達時は PR に理由をコメントし `Wait` 退避） |
| **`pull_request: [opened, synchronize, labeled]`**<br/>`AI` ラベル付き、または `ai/issue-*` ブランチの PR 作成・更新・`AI` ラベル付与時 | **`pr-review.yml`**<br/>（`reusable-pr-review.yml` / `EvaluateGateHandler`） | ・**チェック② ハード制約検査（Gate 2 / `DiffGuardrailLogic`）**: `protectedGlobs`・`maxChangedFiles`・`maxChangedLines`・`forbidTestDeletion` を検査（ハード違反時や AI 意味監査無効時は Claude 未起動で短絡評価）<br/>・監査結果を Issue に投稿し、合格なら PR に `auto-release:eligible` 付与、不合格なら `auto-release:blocked` 付与＋`status:wait` 退避 |
| **`pull_request: [labeled]` / `workflow_run: [completed]`**<br/>PR に `auto-release:eligible` が付与されたとき、または CI が完了したとき（`AI` ラベル付き） | **`pr-auto-merge.yml`**<br/>（`reusable-pr-auto-merge.yml` / `AutoMergeGate3Handler`） | ・**チェック③（Gate 3 / `ReleasePromotionLogic`）**: `gate3.enabled`・リスク表（`Impact` / `Severity` はリンク先 Issue のラベルを参照）・変更規模上限・保護パス・CI・競合などを判定し、すべて満たす場合のみ Squash Merge（既定は無効。CI `pending` 中は保留して完了時に再評価し、不許可時は人間 Approve 待ち） |
| **`pull_request_review: [submitted]`** / **`workflow_run: [completed]`**<br/>人間（非 Bot）が AI PR に `changes_requested` を送信したとき、または CI（非 Toheros ワークフロー）が失敗したとき | **`pr-revise.yml`**<br/>（`reusable-pr-revise.yml` / `RevisePrHandler`・`ReviseDecideHandler`） | ・レビュー指摘と CI 自己修正を合わせた手直し反復回数上限（`maxReviewIterations`）判定（超過時は Claude 未起動で `Wait` 退避）、失敗 Check Run 要約の取得・秘密情報マスク・上限切り詰め（Toheros 自身の実行は除外）<br/>・`status:inprogress` 更新、PR ブランチ取得、既存フォーマッタ差分記録<br/>・**`revise-pr-decide`（`Prepare` と `Think` の間）**: 外部ユーザーの起動は `skipped_untrusted` で拒否し、隔離コンテナで手直し進行可否・保護パス接触を判定。`outcome=wait` 時は `Think` をスキップして `Apply` が `Wait` 退避、`guardrails.decision.enabled: false` 時は LLM を bypass して進行<br/>・*(Claude 修正・要約後)* 未編集差分巻き戻し、品質ゲート実行、パッチ検証後に Push、PR 修正サマリー＆インライン返信投稿、再レビュー依頼、`status:inreview` 更新 |
| **`pull_request_review: [submitted]`** / **`pull_request: [closed]`**<br/>AI PR または親統合 PR が `approved` されたとき（または親統合 PR が tag ブランチへ手動マージされたとき） | **`release-promote.yml`**<br/>（`reusable-release-promote.yml` / `PromoteReleaseHandler`・`AdvanceParentProjectHandler`） | ・マージ適格性（`auto-release:eligible` または信頼済み Approve＋CI 成功、リリース候補 PR `feature/tag-*` は除外）と競合判定。競合なしなら直接 Squash Merge<br/>・ベース進行時は自動 `git rebase` を試行し、成功時は Claude 不使用で品質ゲート＆チェック②ハード制約を再検証して Squash Merge（保護パス競合時は Claude 未起動で `Wait` 退避）<br/>・単体・子Issue の `status:release` 更新、子Issue の明示的 Close、全子Issue `Release` 到達時の親 `Project` 統合 PR 自動作成、および tag ブランチ向けマージ時のリリース候補 PR 作成・更新 |
| **`push`（`feature/tag-*`、自動翻訳コミット除外）**<br/>または **`workflow_dispatch`**（`discover_only` 指定可） | **`release-deploy.yml`**<br/>（`reusable-release-deploy.yml` / `DeployAndDiscoverHandler`・`AdvanceParentProjectHandler`） | ・（通常実行時）`commands.smokeTest` および任意 SSH デプロイを実行。通過で対象 `Release` Issue およびマージ済み親統合 PR の親 Issue を完了 Close＆Cross-Repo 親進行通知、失敗で `Wait` 退避<br/>・次期改善 Issue 起票の起動条件（`loop.enabled`・未着手上限 `maxOpenAiBacklogIssues`）判定と、*(Claude 提案後)* 空本文＋`AI`・`ai-discovered` ラベル付き新規 Issue 起票（`repositories.parents` 設定時は、先頭の親リポジトリに発見元の行だけを本文に持つ Issue を起票） |

> [!NOTE]
> このリポジトリ（`toheros`）自身には、上記 9 本に加えて `push` / `pull_request` トリガーで並列実行される CI ワークフロー 3 本（`lint.yml` / `typecheck.yml` / `test.yml`）と、`README.md` を自動翻訳する `translate-readme.yml`（[「README の自動翻訳」](#readme-の自動翻訳)参照）も配置されています。

### 3. Claude（LLM）に実現させるべき機能

コードベース全体の文脈理解、自然言語の要件・レビュー指摘の解釈、進行可否の意味判定、設計・コード編集、意味的な妥当性判断など、決定論的コードでは書けない **12 の判断・推論・編集タスク（`prompts/*.md`）** のみを担います（必要な時点でのみ `ClaudeRepositoryImpl` が CLI を遅延起動します）。

各プロンプトは既定の使用モデル（`models` 設定。既定値は後述）に従って Haiku 担当と Sonnet 担当に振り分けています。1 行に複数のモデルが関わる場合は Sonnet 側に置きます。使用モデルは `models` 設定で変更できます。

#### 3-1. Haiku（軽量・判断／要約系）

| トリガー（呼び出し元ワークフローと起動条件） | プロンプト定義（`prompts/*.md`） | 権限・出力形式 | Claude が行う推論・編集内容 |
| :--- | :--- | :--- | :--- |
| **`issue-write-spec.yml`**<br/>空本文 Backlog Issue への `AI` 付与時（`decision.enabled` 有効時） | **`spec-decider.md`** | ツール無し・1 ターン<br/>＋ 構造化 JSON | Issue タイトルとコメントから初期 `Impact / Severity` と仕様起草へ進めてよい粒度かを事前判定し、要判断時は要約 `reason` と 4 カテゴリの構造化質問 `decision_items`（選択肢・推奨案・推奨理由）を出力する。 |
| **`issue-implement.yml`**<br/>`implement-prepare` 通過後、`Think` 起動前の `implement-decide` 実行時（`decision.enabled` 有効時） | **`implement-decider.md`** | ツール無し・1 ターン<br/>＋ 構造化 JSON | 仕様・人間回答コメントから実装へ進めてよいか・保護パス接触・推定 `Impact / Severity`・タスク種別 `task_category`（`docs` / `test-only` / `refactor` / `feature`）を判定する（不可時は `Wait` 退避）。 |
| **`issue-implement.yml`**<br/>実装＆品質ゲート通過後、未チェックの受け入れ条件があるとき | **`acceptance-checker.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | 実装差分（`git diff`）とテスト結果が各受け入れ条件を満たしているかを検証する（必須項目未達なら決定論的コード側で `Wait` 退避）。 |
| **`pr-review.yml`**<br/>チェック②ハード制約通過後、`checkRiskMatrix` / `checkSpecAlignment` 有効時 | **`review-judge.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | ハード制約を通過した実差分の意味的なリスク（`Impact / Severity`）再評価と、Issue 仕様からの逸脱有無の監査を行う。 |
| **`pr-revise.yml`**<br/>`revise-pr-prepare` 通過後、`Think` 起動前の `revise-pr-decide` 実行時（`decision.enabled` 有効時） | **`revise-decider.md`** | ツール無し・1 ターン<br/>＋ 構造化 JSON | レビュー指摘と仕様から自動手直しを進めてよいか・保護パス接触・要人間判断か・修正の `task_category` を判定する（不可時は `Wait` 退避）。 |
| **`pr-revise.yml`** または **`issue-implement.yml`**<br/>レビュー手直し（`Wait` 再開含む）の Push 直後 | **`revision-summarizer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | レビュー指摘に対して何をどう直したかの全体修正サマリーと、各インラインスレッドへの返信文を生成する。 |
| **`release-deploy.yml`**<br/>リリース完了後（または `discover_only: true` 時）で起票枠内のとき | **`issue-discoverer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | `focusAreas` のコードと直近 Issue を調査し、重複しない次の自律改善 Issue 候補（タイトル）を1件発見・提案する。 |

#### 3-2. Sonnet（生成・編集・設計系）

| トリガー（呼び出し元ワークフローと起動条件） | プロンプト定義（`prompts/*.md`） | 権限・出力形式 | Claude が行う推論・編集内容 |
| :--- | :--- | :--- | :--- |
| **`issue-decompose-project.yml`**<br/>`status:taskgroup` / `status:projectgroup` + `AI` 付与時（適格性チェック通過後） | **`project-decomposer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | 親 `TaskGroup` / `ProjectGroup` のコード調査を行い、ガードレール行数上限内で自己完結する子Issue 群へ分割・設計し、AI 担当と人間判断事項を切り分ける。 |
| **`issue-write-spec.yml`**<br/>空本文 Backlog Issue への `AI` 付与時（適格性チェック通過後） | **`spec-writer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | Issue タイトル・人間コメント・関連コード調査から、仕様・受け入れ条件チェックリスト・初期 `Impact / Severity`（および要確認時は `decision_reason` と `decision_items`）を起草する。 |
| **`issue-implement.yml`**<br/>`AI` + `status:ready` 付与後、Gate 1・`implement-decide` 通過時 | **`implementer.md`** | ワークスペース編集エージェント | 仕様・`CLAUDE.md`・人間コメント（`Wait` 再開時の未対応レビュー指摘を含む）に基づくコード実装と単体テスト追加を行う。 |
| **`pr-revise.yml`**<br/>PR `Request changes` 送信時、手直し回数上限以内かつ `revise-pr-decide` 通過時 | **`pr-reviser.md`** | ワークスペース編集エージェント | PR の `Request changes` 指摘（全体レビュー・インラインコメント）と Issue 仕様に基づき、コードを修正しテストを更新する。 |
| **`release-promote.yml`**<br/>自動 `git rebase` で保護パス以外の競合が発生したとき | **`conflict-resolver.md`** | ワークスペース編集エージェント | ベースブランチ更新時の Git リベース競合（保護パス以外）について、両変更の意図を整合させてコンフリクトを解消する。 |

---

## 5. ディレクトリ構成

- **ビルド不要の直接実行**: TypeScript は `tsx`（InversifyJS デコレータ対応）で直接実行するため、事前トランスパイルは不要です。
- **Core とレイヤーの分離**: 独立した `core/`（VO・DTO・定数・エラー／結果型・多言語 `i18n`・共通ユーティリティ）と、`src/` 配下の 6 レイヤー（`router` / `handler` / `presenter` / `client` / `repository` / `logic`）＋ Git 作業領域層 `workspace/` ＋ 起動シム `stages/` で構成されています。
- **ドッグフーディング構成**: このリポジトリ自身にも呼び出し用ワークフロー（9本）・`.github/toheros.config.json`・`CLAUDE.md` を配置しており、`.github/workflows/` 内で `reusable-*.yml`（10本）と呼び出し用 `*.yml`（9本）・`translate-readme.yml`（1本）・CI・リリース用ワークフローが共存しています。

### ディレクトリツリー

```text
toheros/
├── .github/                           # 内部 Composite Actions（prepare-trusted-stage / prepare-isolated-stage / archive-engine / run-stage）を含む
│   ├── toheros.config.json            # このリポジトリ自身のドッグフーディング設定
│   ├── dependabot.yml                 # GitHub Actions 依存関係の自動更新設定
│   ├── scripts/                       # このリポジトリ自身のラベル・カンバン・コスト集計・スモークテスト
│   ├── ISSUE_TEMPLATE/                # このリポジトリ自身の Issueテンプレート
│   └── workflows/                     # 再利用ワークフロー（10本）＋ 自己呼び出し用（9本）＋ README 自動翻訳（1本）＋ CI / Release
│       ├── reusable-board-sync.yml            # ラベル変更・Close → カンバンに反映
│       ├── reusable-issue-decompose-group.yml # 親 Repo 専用: ProjectGroup + AI を構文解析で Backlog 子Issueへ分割
│       ├── reusable-issue-decompose-project.yml # Project + AI / status:sync: 複数子Issueへ自動分割・子Repo同期
│       ├── reusable-issue-write-spec.yml      # Backlog: 仕様を書く
│       ├── reusable-issue-implement.yml       # Ready → InProgress → InReview: 実装して PR作成
│       ├── reusable-pr-review.yml             # InReview: 差分チェック
│       ├── reusable-pr-revise.yml             # Request changes → 修正
│       ├── reusable-release-promote.yml       # Approve → マージ
│       ├── reusable-pr-auto-merge.yml         # eligible PR を Gate 3 条件下で自動マージ（オプトイン）
│       ├── reusable-release-deploy.yml        # Release: スモークテスト・完了クローズ・次の Issue起票
│       ├── {board-sync,issue-decompose-project,issue-write-spec,issue-implement,pr-review,pr-revise,release-promote,pr-auto-merge,release-deploy}.yml
│       ├── translate-readme.yml           # README.md → README.en.md 自動翻訳（feature/tag-* への push 時）
│       ├── check-develop-base.yml         # develop 宛て PR の head ブランチ制約（feature/tag-x.y.z のみ許可）
│       └── {lint,typecheck,test}.yml      # CI（3本）
│
├── core/                              # 独立 Core 基盤（src/ への依存禁止）
│   └── entities/
│       ├── vo/                        # ValueObject 基底・IssueNumber / BranchName / KanbanStatus / CommitSha / SemVerVo / VersionBumpVo / TagBranchPatternVo / ConfigVo / GuardrailsVo / Transition*Vo 等のドメイン VO
│       ├── dto/                       # レイヤー間受け渡し用の VO ベース DTO（ToherosConfigDto / WorkflowContextDto / PatchArtifactDto / StateTransitionRuleDto / ThinkResultDto 等）・ClientDto.ts
│       ├── constants/                 # LabelsConst・WorkflowDefaultsConst・StateTransitionsConst・WaitReasonConst・MessagesConst
│       ├── errors/                    # AppError / ErrorCode / LogicResult<T>
│       ├── i18n/                      # Locale（9 ロケール解決）・MessageCatalog・SectionHeadings・ciFailureDetail・messages/{ja,en,zh-CN,zh-TW,es,fr,de,ko,pt}.ts
│       └── utility/                   # GitHubHttpClient（client/implement と di.config.ts 専用）・TemplateRenderer・ShellExecutor・UntrustedExecution・QualityGateFailure・Paths
│
├── src/                               # InversifyJS DI によるレイヤードエンジン実装
│   ├── DITypes.ts                     # DI サービス識別子（Symbol.for）
│   ├── di.config.ts                   # Composition Root（buildBaseContainer / buildDecideContainer / buildThinkContainer / buildApplyContainer / createContainer / runWorkflowStage）
│   ├── router/                        # 起動受付層（IClientRunContext / IClient*Api でイベント＋関連情報補完 → VO 入り DTO 構築 → Handler ディスパッチ）
│   │   ├── interfaces/                # IWorkflowContextLoader, IWorkflowRouter, IStageContextLoader, IStageBundleLoader, IAcceptanceContextLoader, IPromoteReleaseContextLoader, IRevisePrContextLoader, shared/{IRouterConfigSource,ITrustPolicy,IIssueContextResolver,IPrBundleLoader,IParentProjectContextLoader,IThinkPatchArtifactReader}
│   │   └── implement/                 # WorkflowContextLoader（各ローダーへの委譲）, WorkflowRouter, shared/{RouterConfigSource,TrustPolicy,IssueContextResolver,PrBundleLoader,ParentProjectContextLoader,ThinkPatchArtifactReader}, stages/*（ステージ別 *ContextLoader / *BundleLoader / *BundleSerializer）
│   ├── handler/                       # ワークフロー進行制御層（全体オーケストレーション）
│   │   ├── interfaces/                # IAdvanceParentProjectHandler ほか（IImplementDecideHandler / IReviseDecideHandler / IPromoteRelease{Prepare,Think,Apply}Handler / IRevisePrThinkHandler を含む全 18 Handler インターフェース。`I*Support` / `IPromoteReleaseEffects` は別掲）
│   │   └── implement/                 # SyncKanban / DecomposeProject / WriteSpec / Implement / ImplementDecide / ImplementThink / ImplementApply / EvaluateGate / RevisePr / RevisePrThink / ReviseDecide / PromoteRelease / PromoteRelease{Prepare,Think,Apply} / AutoMergeGate3 / DeployAndDiscover / ResolveCache / TranslateReadme / AdvanceParentProject（全 20 Handler ＋ 補助クラス *Support / PromoteReleaseEffects・TagBaseBranchResolver・configuredBoardOption）
│   ├── presenter/                     # 外部変更・表示整形層（テンプレート整形 ＋ IClient* 経由の Issue / PR / カンバン / 出力更新）
│   │   ├── interfaces/                # IIssuePresenter, IPullRequestPresenter, IKanbanPresenter, IActionOutputPresenter
│   │   └── implement/                 # IssuePresenter, PullRequestPresenter, KanbanPresenter, ActionOutputPresenter
│   ├── client/                        # 外部トラッカー・実行基盤接続層（IClient* 抽象と GitHub* 具象に API / GraphQL / GITHUB_* 環境変数を隔離）
│   │   ├── interfaces/                # IClientIssueApi, IClientPullRequestApi, IClientLabelApi, IClientBoardApi, IClientCheckRunApi, IClientRunContext
│   │   └── implement/                 # GitHubIssueApi, GitHubPullRequestApi, GitHubLabelApi, GitHubProjectBoardApi, GitHubCheckRunApi, GitHubActionsRunContext
│   ├── repository/                    # AI エージェント実行・認証層（Anthropic OIDC / Claude Code CLI）
│   │   ├── interfaces/                # IOidcAuthProvider, IClaudeRepository
│   │   └── implement/                 # OidcAuthProviderImpl, ClaudeRepositoryImpl
│   ├── logic/                         # 純粋ドメイン判定層（外部 I/O 非依存・全 28 Logic）
│   │   ├── interfaces/                # IBranchLogic, IBranchNamingLogic, ICacheLogic, IConfigLogic, ICostDashboardLogic, ICostDashboardRenderLogic, IDecompositionLogic, IDiffGuardrailLogic, IDiscoveryLogic, IEngineOriginLogic, IEvaluateGateThinkResultLogic, IExecutionProfileLogic, IFileBundleLogic, IHierarchyTermLogic, IKanbanLogic, IParentAggregationLogic, IParentSplitLogic, IPatchVerificationLogic, IProtectedPathLogic, IReadmeTranslationLogic, IReleasePromotionLogic, IRevisionLogic, IRiskLogic, IStateTransitionLogic, ISyncLogic, ITokenScopeLogic, IVersionLogic, IWorkflowPinLogic
│   │   └── implement/                 # ブランチ命名・作業／統合ブランチ解決・キャッシュ計画・設定正規化・コストダッシュボード集計／描画・親分解・差分ガードレール・自律起票・エンジン出自検証・Think 結果検証・実行プロファイル・ファイルバンドル・階層呼称・カンバン・親状態集約・親分割・パッチ検証・保護パス変更検出・README 翻訳補助・リリース昇格／Gate 3 判定・レビュー修正・リスク Gate・状態遷移表＆ロック解決・横断同期・トークンスコープ・SemVer 算出・ワークフロー SHA ピン検証
│   ├── workspace/                     # Git 作業領域・公開層（3 ジョブ分離の Think / Apply で読み取りと push 権限を分離）
│   │   ├── interfaces/                # IGitWorkspace, IGitPublisher
│   │   └── implement/                 # GitWorkspace（読み取り・パッチ出力）, GitPublisher（検証済みパッチ適用・Push・Rebase。Think コンテナ非バインド）
│   └── stages/                        # Reusable Workflows から呼ばれる薄い起動シム（di.config.ts の runWorkflowStage に委譲・全 22 本）
│       ├── {sync-kanban,resolve-cache,resolve-lock,advance-parent,decompose-project,write-spec,evaluate-gate-think,evaluate-gate-apply,auto-merge-gate3,deploy-and-discover,translate-readme}.ts
│       └── {implement-prepare,implement-decide,implement-think,implement-apply,revise-pr-prepare,revise-pr-decide,revise-pr-think,revise-pr-apply,promote-release-prepare,promote-release-think,promote-release-apply}.ts
│
├── prompts/                           # Claude Code へのプロンプト（13本）
│   ├── project-decomposer.md          # Project をガードレール適合粒度の複数子Issueに分割する
│   ├── spec-decider.md                # 仕様起草前の初期リスクと粒度を判定する
│   ├── spec-writer.md                 # 仕様を書く
│   ├── implement-decider.md           # 実装前の進行可否・保護パス接触・推定リスクを判定する
│   ├── implementer.md                 # 実装する
│   ├── acceptance-checker.md          # 受け入れ条件を確認する
│   ├── review-judge.md                # 差分のリスク・仕様とのずれを確認する
│   ├── revise-decider.md              # レビュー指摘への自動手直し進行可否を判定する
│   ├── pr-reviser.md                  # レビュー指摘を修正する
│   ├── revision-summarizer.md         # レビュー修正サマリーとインライン返信を生成する
│   ├── conflict-resolver.md           # マージの競合を解消する
│   ├── issue-discoverer.md            # 次の改善案を探す
│   └── translate-readme.md            # README を英語へ翻訳する
│
├── templates/
│   ├── github/                        # AI が作る Issue / PR の本文・監査コメントテンプレート（既定 ja および en/）
│   │   ├── issue/{spec-body,review-gate-comment}.md
│   │   ├── pull-request/{body,project-body,release-body}.md
│   │   └── en/{issue,pull-request}/*.md
│   ├── locales/                       # 多言語テンプレート（8 ロケール: de / en / es / fr / ko / pt / zh-CN / zh-TW）
│   │   └── {de,en,es,fr,ko,pt,zh-CN,zh-TW}/{github,caller-repo}/**
│   └── caller-repo/                   # 導入先スターターおよび本リポジトリ共通資産の生成元（重複なし正本 20 ファイル）
│       ├── shared/                    # 親・子共通の元ファイル（9本: ISSUE_TEMPLATE 3本 / scripts 3本 / workflows 2本 / CLAUDE.md）
│       ├── child/                     # 子・単体固有の元ファイル（8本: toheros.config.json + 呼び出し用ワークフロー7本）
│       └── parent/                    # 親固有の元ファイル（3本: toheros.config.json + issue-decompose-group.yml + issue-decompose-project.yml）
├── README.md                          # 日本語版（正本）
├── README.en.md                       # 英語版（translate-readme.yml による自動翻訳物・手動編集不可）
├── CLAUDE.md                          # このリポジトリ自身の Claude Code 開発ルール
└── tests/                             # 単体テスト・DI アーキテクチャ制約テスト（node --import tsx --test）
```

---

## 6. アーキテクチャの図

### レイヤー構成と依存方向

図の矢印は「呼び出す／参照する」向きを表します。各レイヤーは `interfaces/I*.ts`（抽象）と `implement/*.ts`（`@injectable()` 具象）に分離し、依存性逆転（DIP）で結合しています。

- **依存の基本ルール**: 各具象（`implement/*.ts`）は他レイヤーの `interfaces/I*.ts` だけを参照し、具象同士の結合は Composition Root（`src/di.config.ts`）に集約します。`core/` は全レイヤーから参照できますが、`core/` から `src/` へは依存しません。
- **各レイヤーの責務境界**: `router` はイベントペイロードと設定（`RouterConfigSource`）および信頼境界検証（`TrustPolicy`）を優先して VO / DTO を組み立て、不足する関連情報（コメント・リンク先 Issue・レビュー履歴・兄弟 Sub-issues 等）のみを `IClient*Api` で補完します（カンバン状態は読み取りません）。`logic` は外部 I/O（FS / HTTP / Shell / `process.env`）を持たない純粋判定層、外部書き込み整形は `presenter`、Git ワークスペース読み取り・検証済みパッチ公開は `workspace`（Think コンテナでは `IGitPublisher` を非バインドにして push を遮断）、Claude 通信は `repository` が担います。
- **`client` 層の命名と隔離規約**: クライアント非依存の抽象・DTO には `IClient*` / `Client*`（`src/client/interfaces/IClient*.ts`、`core/entities/dto/ClientDto.ts`）、GitHub 依存の具象には `GitHub*`（`src/client/implement/GitHub*.ts`）を付与します。`GitHubHttpClient`（および `IGitHubHttpClient` / `GitHubHttpError`）を参照できるのは `src/client/implement/**` と `src/di.config.ts` のみで、Git シェル操作（`git fetch` / `rebase` / `diff` / `commit` / `push` 等）は client 層に含めません。

```mermaid
block-beta
    columns 3

    WF["reusable-*.yml"] space GH[("GitHub API / Actions Env")]
    space:3
    STAGES["src/stages/*.ts<br/>(薄い起動シム・22本)"] space CLIENT["client<br/>IClient* / GitHub*"]
    space:3
    DI["src/di.config.ts<br/>(Composition Root)"] space:2
    space:3
    ROUTER["router<br/>WorkflowRouter / WorkflowContextLoader<br/>RouterConfigSource / TrustPolicy"] space PRESENTER["presenter<br/>Issue / PullRequest / Kanban / ActionOutput"]
    space:3
    space HANDLER["handler<br/>*Handler (20)"] space
    space:3
    WORKSPACE["workspace<br/>GitWorkspace / GitPublisher"] REPOSITORY["repository<br/>ClaudeRepository / OidcAuthProvider"] LOGIC["logic<br/>*Logic (17・純粋関数・I/O なし)"]
    space:3
    space CLAUDE[("Claude Code CLI / Anthropic OIDC")] space

    WF --> STAGES
    STAGES -- "runWorkflowStage(stage)" --> DI
    DI -- "interfaces/I*.ts と implement/*.ts を結合" --> ROUTER
    ROUTER --> HANDLER
    HANDLER --> LOGIC
    HANDLER --> PRESENTER
    HANDLER --> WORKSPACE
    HANDLER --> REPOSITORY
    ROUTER -- "read: 現在状態の取得 (IClient*)" --> CLIENT
    PRESENTER -- "write: 外部状態の更新 (IClient*)" --> CLIENT
    CLIENT -- "REST / GraphQL / GITHUB_*" --> GH
    REPOSITORY --> CLAUDE
```

### 実行シーケンス（例: `write-spec`）

全 22 本の stage は `runWorkflowStage` から起動します（`translate-readme` を除く 21 本は同一の `WorkflowRouter` パイプラインで動作）。`WorkflowRouter.run()` が `WorkflowContextLoader` で Context DTO を組み立てて対応する Handler へ委譲する流れを、空本文 Issue に `AI` ラベルが付与された際の `write-spec`（`WriteSpecHandler`）を例に示します（エラー時はコメント投稿・`human-decision-required` 付与・`AI` ラベル削除を行い `Backlog` のまま停止します）。

```mermaid
sequenceDiagram
    autonumber
    participant Caller as 呼び出し側 issue-write-spec.yml
    participant Reusable as reusable-issue-write-spec.yml
    participant Stage as src/stages/write-spec.ts
    participant DI as src/di.config.ts
    participant Router as WorkflowRouter
    participant Loader as WorkflowContextLoader
    participant Handler as WriteSpecHandler
    participant Logic as RiskLogic
    participant Repo as ClaudeRepository
    participant Presenter as IssuePresenter / KanbanPresenter
    participant Client as IClient* (GitHub*)
    participant GH as GitHub API / Actions Env
    participant Claude as Claude Code CLI

    Caller->>Reusable: uses (workflow_call)
    Reusable->>Stage: tsx src/stages/write-spec.ts
    Stage->>DI: runWorkflowStage("write-spec")
    DI->>Router: createContainer() & run("write-spec")
    Router->>Loader: loadWriteSpecContext()
    Loader->>Client: イベント読み取り / 不足情報の補完 (IClientRunContext / IClient*Api)
    Client->>GH: GITHUB_EVENT_PATH / REST・GraphQL
    Loader-->>Router: WriteSpecContextDto
    Router->>Handler: handle(ctx)
    Handler->>Logic: evaluateSpecWriteEligibility()
    Logic-->>Handler: eligible
    Handler->>Presenter: syncIssueKanban(Backlog)
    Presenter->>Client: resolveBoard() / updateSingleSelectField()
    Client->>GH: Projects v2 Status 更新
    Handler->>Repo: runJson("spec-writer.md", CLAUDE_TOOLS_READONLY)
    Repo->>Claude: OIDC 認証 + claude -p (JSON 推論)
    Claude-->>Repo: 仕様 JSON
    Repo-->>Handler: impact / severity / 仕様セクション
    Handler->>Logic: normalizeImpact() / normalizeSeverity()
    Handler->>Loader: ctx.reloadLatestState()
    Loader->>Client: getIssue()
    Client->>GH: 推論完了後の最新 Issue を再取得
    Handler->>Logic: evaluateSpecWriteEligibility() (再判定)
    Handler->>Presenter: renderSpecBody() → updateIssueBody()
    Presenter->>Client: updateBody()
    Client->>GH: Issue 本文を更新
    Handler->>Presenter: syncIssueKanban(targetStatus, impact, severity)
    Presenter->>Client: updateSingleSelectField()
    Client->>GH: Status / Impact / Severity 更新
    Handler-->>Router: LogicResult
    Router-->>DI: LogicResult (失敗時はログ出力・exit 1)
```

---

## 7. 導入手順

プロダクトのリポジトリ（`<product-org>/<product-repo>`）に導入する手順です。Step 1〜7 を順番に進めてください。

> [!TIP]
> リポジトリとカンバンは **GitHub Organization の下**に置くのがおすすめです（Free プランで OK）。Org 所有なら GitHub App にカンバン権限を付与できるため、個人の PAT が不要になります（個人アカウントで使う場合は Step 7 末尾の補足を参照してください）。

### Step 1. Actions の権限確認とファイルのコピー

1. プロダクト側 Org の **Settings > Actions > General** を開き、**Allow all actions and reusable workflows** が選択されていることを確認します（別 Org のワークフローを呼び出すため）。
2. 導入先リポジトリの役割に応じて、[`scripts/build-caller-templates.mjs`](./scripts/build-caller-templates.mjs) で **子・単体リポジトリ用（`--role child`）** または **Cross-Repo の親リポジトリ用（`--role parent`）** のスターター一式を導入先ディレクトリへ直接生成します（スクリプトの実行権限も自動付与されます）。
   - **子・単体リポジトリ用（`--role child`、全 18 ファイル）**: `issue-decompose-project.yml` を含む全 9 本のワークフロー一式が入ります。通常の単一リポジトリ導入、および Cross-Repo の子リポジトリにはこちらを使います。
   - **親リポジトリ用（`--role parent`、全 13 ファイル）**: `.github/workflows/` には Issue 仕様策定用の `issue-write-spec.yml`、親 Repo 専用分割（`status:projectgroup` + `AI`）用の `issue-decompose-group.yml`、子 Repo 同期（`status:sync` / `status:taskgroup`）用の `issue-decompose-project.yml`、カンバン同期および子からの進行通知受付用の `board-sync.yml` の **4 本** が入ります（設定ファイルには `repositories.role: "parent"` / `children` の設定例が含まれます）。

```bash
# 子・単体リポジトリへ導入する場合
node path/to/toheros/scripts/build-caller-templates.mjs --role child --out /path/to/your-product-repo

# Cross-Repo の親リポジトリへ導入する場合（ワークフローは issue-write-spec.yml / issue-decompose-group.yml / issue-decompose-project.yml / board-sync.yml の 4 本）
node path/to/toheros/scripts/build-caller-templates.mjs --role parent --out /path/to/your-parent-repo
```

| コピーされるファイル | 対象セット | 動くタイミング |
| :--- | :---: | :--- |
| `.github/workflows/issue-decompose-group.yml` | **親のみ** | `status:sync` を持たない親 Issue に `status:projectgroup` と `AI` が揃ったとき（付与順不問・Claude 不使用の構文分割） |
| `.github/workflows/issue-decompose-project.yml` | **親・子共通** | 子・単体では `AI` + `status:taskgroup` / `status:projectgroup`、親では `status:sync` または `AI` + `status:taskgroup` を付けたとき（親では `status:projectgroup` 経路を除外） |
| `.github/workflows/issue-write-spec.yml` | **親・子共通** | 本文未記載（ステータス未設定 / `status:backlog`）の Issue への `AI` ラベル付与 |
| `.github/workflows/board-sync.yml` | **親・子・単体** | ラベル変更・Issue Close・子リポジトリからの `workflow_dispatch`（`advance-parent` 起動） |
| `.github/workflows/issue-implement.yml` | 子・単体 | `AI` + `status:ready` を付けたとき |
| `.github/workflows/pr-review.yml` | 子・単体 | `AI` ラベル付き、または `ai/issue-*` ブランチの PR 作成・更新（`AI` ラベルのない統合 PR は対象外） |
| `.github/workflows/pr-revise.yml` | 子・単体 | PR に Request changes、または AI PR の CI（`workflow_run`）失敗時に起動 |
| `.github/workflows/release-promote.yml` | 子・単体 | PR を Approve |
| `.github/workflows/pr-auto-merge.yml` | 子・単体 | `AI` + `auto-release:eligible` ラベル付与時および CI（`workflow_run`）完了時に起動（`gate3.enabled: true` のときのみマージ） |
| `.github/workflows/release-deploy.yml` | 子・単体 | デフォルトブランチへの push・手動実行（`discover_only` で次の Issue 起票のみ） |
| `.github/ISSUE_TEMPLATE/{task-spec.md,task-spec.en.md,config.yml}` | **親・子共通** | Issue テンプレート |
| `.github/toheros.config.json` / `.github/scripts/*.sh` / `CLAUDE.md` | **親・子共通** | 設定（親用は `repositories` 設定例入り）・初期構築／スモークテスト用スクリプト（全 `.sh` で `--role parent\|child` 必須）・開発ルール |

> [!NOTE]
> - デフォルトブランチが `develop` 以外（`main` など）の場合は、`release-deploy.yml` の `on.push.branches: [develop]` を書き換えてください。
> - このリポジトリを fork して使う場合は、各ワークフローの `uses:` のリポジトリパスのみ書き換えてください。

> [!IMPORTANT]
> スターターワークフローは、エンジンを **コミット SHA（40桁）で固定** して呼び出します。固定は各ワークフローの `uses: mamepon-developers/toheros/.github/workflows/reusable-*.yml@<40桁SHA> # vX.Y.Z` の **1 箇所のみ** で行います（末尾コメントに人間可読のタグを残します）。可変ブランチ（`develop`）やタグだけの参照は、エンジン側の変更が導入先のシークレット付きで即座に実行されうるため使わないでください。更新するときは `uses:` の SHA とコメントのタグを同時に書き換えます。
> **v5.0.0 配布・移行時の SHA 更新に関する注意**: `reusable-<対象ドメイン>-<動作>.yml`（`reusable-issue-decompose-group.yml` を含む全 10 本）は v5.0.0 未満のリリースタグのコミット SHA には存在しません。スターター（`templates/caller-repo/{parent,child}/`）をリポジトリへ配布・適用する際は、必ず v5.0.0 以降のコミット SHA と `# vX.Y.Z` コメントおよび `uses:` の Reusable Workflow ファイル名を同時に更新してから配布してください。

### プライベート運用（`uses:` のリポジトリパス置換）

導入先とエンジンの公開範囲により、次の 3 パターンがあります。

| パターン | 構成 | 必要な対応 |
| :--- | :--- | :--- |
| (a) 導入先のみ private | エンジンは公開の `mamepon-developers/toheros` をそのまま利用 | 追加対応は不要です（`uses:` は既定のまま）。 |
| (b) エンジンを private fork | 導入先は public、エンジンは自組織の private fork | `uses:` のリポジトリパスを fork に置換し、fork 側の Actions アクセス許可を設定します。 |
| (c) 両方 private | 導入先もエンジンも private | (b) と同じ置換・許可設定を行います。 |

**バージョン固定と自動更新（Renovate / Dependabot）**: エンジンの参照は `uses: ...@<40桁SHA> # vX.Y.Z` の 1 箇所のみです。`uses:` の SHA とコメントのタグは、次のいずれかで自動更新できます。

- **Renovate**: `github-actions` マネージャーが `@<SHA> # vX.Y.Z` 形式を認識し、SHA とタグコメントを同時に更新する PR を作成します（`helpers:pinGitHubActionDigests` プリセットで SHA 固定を維持できます）。
- **Dependabot**: `.github/dependabot.yml` に `package-ecosystem: "github-actions"`（`directory: "/"`）を設定すると、同様に SHA とタグコメントを更新する PR が作成されます。

更新 PR は人間がレビューしてからマージしてください。

**Prepare 専用 audience `toheros-engine-ref` の OIDC（セキュリティ）**: reusable workflow は、最初の Prepare ジョブだけで audience `toheros-engine-ref` の GitHub OIDC トークンを発行し、そのトークンの `job_workflow_ref` / `job_workflow_sha` から、実際に呼び出されたエンジンのリポジトリ・参照・コミット SHA を導出します。`uses:` の固定値とこの OIDC の値が一致しない場合は失敗するため、caller 側から別のエンジンやリビジョンを差し込めません。この audience は Prepare 専用で、Claude 認証用などの他の OIDC とは分離されており、導入先のシークレットを渡す必要はありません。

**エンジン事前バンドル（後続ジョブの `pnpm install` / `tsx` 省略）**: 複数ジョブ構成の 4 つの reusable workflow（`implementer` / `review-gate` / `revise-pr` / `approve-release`）では、初段の Prepare / `resolve-lock` ジョブが OIDC で検証済みのエンジンを `scripts/bundle-engine.mjs`（`pnpm bundle:engine`、esbuild）で `dist/bundled/` に ESM バンドル化し、`dist/bundled`・`.github/actions`・`prompts`・`templates` のみを含む軽量な `toheros-engine.tar` を artifact として配布します。`node_modules` は同梱せず、後続ジョブは artifact を展開し、`ENGINE_SHA` の一致と `node_modules` の不在を検証したうえで、`pnpm install` や `tsx` を使わず `node dist/bundled/stages/<stage>.mjs` で実行します。OIDC による engine 参照の境界は変わりません。バンドルが存在しない場合は従来経路（`pnpm install` + `tsx`、`tsx` が無ければ `node --experimental-strip-types`）にフォールバックします。

**`uses:` の置換**: `uses: owner/repo/.github/workflows/reusable-*.yml@ref` は `${{ }}` で変数化できません。private fork を使う場合は、導入先ごとに `.github/workflows/` 配下のワークフロー（子・単体用は全 9 ファイル、親用は `issue-write-spec.yml` / `issue-decompose-group.yml` / `issue-decompose-project.yml` / `board-sync.yml` の 4 ファイル）の `uses:` の **リポジトリパスのみ** を置換してください（`@<40桁SHA> # vX.Y.Z` はそのまま、fork 側の対応する SHA とタグに合わせます）。

- `issue-write-spec.yml` / `issue-decompose-group.yml`（親のみ） / `issue-decompose-project.yml` / `issue-implement.yml` / `pr-review.yml` / `pr-revise.yml` / `release-promote.yml` / `pr-auto-merge.yml` / `release-deploy.yml` / `board-sync.yml`（いずれも `.github/workflows/` 配下）

```bash
# 例: <your-org>/toheros-private に置換する
sed -i 's#mamepon-developers/toheros#<your-org>/toheros-private#g' .github/workflows/*.yml
```

**Actions アクセス許可**: private なエンジン fork 側で **Settings → Actions → General → Access** を開き、「Accessible from repositories in the organization（または user）」を選んで導入先リポジトリからの reusable workflow 呼び出しを許可してください。

**エンジン取得の認証（(b)(c) で private なエンジン fork を使う場合）**: reusable workflow は、エンジン fork を checkout するための認証を次の順に試します。

1. **GitHub App のトークン**: App を **導入先とエンジン fork の両方** にインストールしてください。エンジン fork に必要な権限は **Contents: Read** です（導入先には通常の運用で必要な権限を付与します）。
2. **匿名**: App で取得できない場合は匿名で取得を試みます（public なエンジンのみ成功します）。
3. **`PROJECT_PAT`**: 上記で取得できない場合のフォールバックです。

導入先とエンジン fork の **owner が異なる** 場合、App は単一 owner にしかインストールできず取得できないため、エンジン fork を読める **`PROJECT_PAT`**（対象はエンジン fork を含む最小権限の Fine-grained PAT）が必要になります。

### Step 2. プロダクト用の設定（3ファイル）

- **`.github/toheros.config.json`**（詳細は [8. 設定リファレンス](#8-設定リファレンス)）: スターターひな形は言語中立（`packageManager: ""`・`commands` 空文字）になっているため、`board.owner`（Org 名）、対象言語に合わせた `commands`（`commands.setup` でのランタイム準備を含め、不要ステップは `""` でスキップ）、`guardrails.protectedGlobs`（保護対象パス。使用言語のマニフェスト・ロックファイルを追加）、`reviewers`（レビュアー）、`branches` / `pullRequest`（[ブランチ命名と PR テンプレート](#ブランチ命名と-pr-テンプレート) 参照）、`loop.focusAreas`（改善探索ディレクトリ）を設定します（Node.js プロジェクトのみ任意で `packageManager` を指定）。
- **`CLAUDE.md`**: アーキテクチャ、ディレクトリの役割、コーディング規約、テスト方針など、Claude Code に守らせる開発ルールを記述します。
- **`.github/scripts/smoke-test.sh`**: リリース後の動作確認（ビルド・テスト確認や `/health` 疎通チェックなど）を記述します。終了コードが 0 以外になると対象 Issue が `Wait` に退避します。

> [!IMPORTANT]
> **`npm` を使うプロダクトでのロックファイルの注意点**
> `packageManager: "npm"` にする場合は、**`package-lock.json` をリポジトリにコミットし、`commands.install` を `"npm ci"` にしてください**。未コミットのまま `"npm install"` にすると、ジョブ実行中にロックファイルが新規生成されてコミットに混ざり、`protectedGlobs`（`package-lock.json`）違反としてチェック②で `Wait` に止まります。

### Step 3. ラベルとカンバンの作成

`gh` CLI でラベル22個とカンバン（8ステータス）を作成します。スターターの全 `.sh` スクリプト（`setup-labels.sh` / `setup-board.sh` / `cost-dashboard.sh` / `smoke-test.sh`）は **`--role <parent|child>` オプションが必須**です（デフォルト値や環境変数・設定ファイルからの自動判定はありません。子・単体リポジトリは `--role child`、親リポジトリは `--role parent` を明示してください）。通常の `gh auth login` 直後はカンバン操作用の **`project` スコープ**が付いていないため、先に `gh auth refresh` を実行してください。

```bash
cd /path/to/your-product-repo

# 0. gh CLI に project スコープを追加（初回のみ・承認画面に <product-org> が出たら横の「Grant」も押す）
gh auth refresh -h github.com -s project

# 1. ラベル22個を作成（子・単体リポジトリは --role child で status:taskgroup、親リポジトリは --role parent で status:projectgroup を作成）
bash .github/scripts/setup-labels.sh --role child <product-org>/<product-repo>
# 親リポジトリの場合:
# bash .github/scripts/setup-labels.sh --role parent <product-org>/<parent-repo>

# 2. カンバン作成・リポジトリ連携・8ステータス＋Impact/Severity・Boardビュー設定（ビルトインWorkflowsも監査）
bash .github/scripts/setup-board.sh --role child <product-org>/<product-repo>
# 親リポジトリの場合（先頭ステータスが ProjectGroup になります）:
# bash .github/scripts/setup-board.sh --role parent <product-org>/<parent-repo>

# 3. （Web UI でビルトイン Workflows 設定後）ON/OFF 設定漏れ・競合がないか監査のみ実行
bash .github/scripts/setup-board.sh --role child --check-workflows <product-org>/<product-repo>
# 親リポジトリの場合:
# bash .github/scripts/setup-board.sh --role parent --check-workflows <product-org>/<parent-repo>
```

- **`board.projectNumber` の記録**: `setup-board.sh` が最後に表示する `projectNumber`（例: `1`）を `.github/toheros.config.json` の `board.projectNumber` に記載します（`null` でも自動検出しますが、Org 内に複数カンバンがある場合は固定が確実です。1 以上の整数または `"3"` のような正の整数文字列のみ有効で、それ以外は `null` 扱いになります）。
- **Board ビューの自動作成**: Status 列で並ぶ **Board レイアウトのビュー（既定名 `Kanban`、環境変数 `BOARD_VIEW_NAME` で変更可）** を REST API で自動作成します（既存があればスキップ、権限不足等で未作成の場合は警告を出して正常終了するため **"+ New view" → "Board"** で手動追加してください）。

#### スクリプトの自動化範囲と Web UI での手動設定範囲

| カンバン初期設定項目 | 自動化可否 | 理由・対応方法 |
| :--- | :---: | :--- |
| カンバン（Projects v2）の作成・リポジトリ連携 | **自動** | GraphQL（`createProjectV2` / `linkProjectV2ToRepository`）で実行 |
| 8 ステータス（親 Repo は `ProjectGroup`、子／単一 Repo は `TaskGroup`）・`Impact`・`Severity` フィールドと色の設定 | **自動** | GraphQL（`createProjectV2Field` / `updateProjectV2Field`）で実行 |
| `Kanban`（Board レイアウト）ビューの作成 | **自動** | REST API（`POST .../projectsV2/{number}/views`）で実行 |
| ビルトイン Workflows の ON / OFF 状態の監査・警告 | **自動（監査のみ）** | GraphQL（`ProjectV2.workflows`）で読み取り、`--check-workflows` で検査（未設定・競合時は終了コード `1`） |
| ビルトイン Workflows の **ON / OFF 切り替え** | **手動（Web UI）** | GitHub API に `ProjectV2Workflow` を有効化・無効化する Mutation / エンドポイントが存在しないため |
| ビルトイン Workflows の **フィルタ条件・セット値**（`is:issue is:open` / `Status: Backlog`） | **手動（Web UI）** | `ProjectV2Workflow` 型に条件・設定値フィールドが公開されておらず、API での読み書きが不可のため |
| 既定 `View 1`（Table）の変更・削除、カード表示項目（`Labels` / `Impact` / `Severity`）の ON | **手動（Web UI）** | Projects v2 Views API がビュー作成（`name` / `layout`）のみ対応しており、表示項目設定 API が未提供のため |

#### カンバン Web UI での初期設定手順

カンバンを Web（`https://github.com/orgs/<product-org>/projects/<N>`）で開き、以下の手動項目を設定します。設定後に `bash .github/scripts/setup-board.sh --role <parent|child> --check-workflows <product-org>/<product-repo>` を実行すると設定漏れを確認できます。

1. 右上の **`...` メニュー > Workflows** を開き、**Auto-add to project**（対象リポジトリを選択し、フィルタ `is:issue is:open` で保存）と **Item added to project**（Set value: `Status: Backlog` で保存）の2つを **ON（必須）** にします。
2. 同じ画面で、ステータス変更や自動クローズを行う他のビルトイン Workflow をすべて **OFF（必須）** にします（ON のままだと `Release` や `Wait` が上書きされたり、スモークテスト前に Issue が閉じられたりします）。
3. `Kanban`（Board）ビューを開き（未作成なら Column: `Status` の Board ビューを追加）、**Fields** で **`Labels`・`Impact`・`Severity`** を ON にして **Save** します。

| ビルトイン Workflow | 設定 | 理由 |
| :--- | :---: | :--- |
| `Auto-add to project` | **ON** | 新規 Issue（`is:issue is:open`）をカンバンに自動追加する |
| `Item added to project`（Status: Backlog） | **ON** | 追加された Issue を `Backlog` に置く |
| `Auto-add sub-issues to project` | **任意（ON 可）** | 子Issue（Sub-issues）をカンバンへ自動追加する（ステータスを上書きしないため競合しない） |
| `Item closed` | **OFF** | 既定で ON。Close 時に `Done` へ移し、`Release` を上書きする |
| `Pull request merged` | **OFF** | 既定で ON。マージ時に `Done` へ移し、`Release` を上書きする |
| `Pull request linked to issue` | **OFF** | PR リンク時にステータスを書き換え、`Wait` やラベル同期結果を上書きする |
| `Auto-close issue` | **OFF** | カンバンのステータス変更時に Issue を自動で Close し、スモークテスト通過前の `Release` 待機を壊す |
| `Code review approved` | **OFF** | レビュー承認時にステータスを変え、`Wait` などを上書きする |
| `Code changes requested` | **OFF** | 変更要求時にステータスを変え、`Wait` などを上書きする |
| `Item reopened` | **OFF** | Issue 再オープン時にステータスを書き換え、ラベル状態を上書きする |

#### 作成されるラベル22個

`setup-labels.sh` が作成するラベル一覧です。名前・色・説明は `core/entities/constants/LabelsConst.ts` の `LABEL_COLORS` / `LABEL_DESCRIPTIONS` と一致しており、実行時に未作成でも同じ定義で自動作成されます（付与者: 👤 人間 / 🤖 AI）。

##### AI 実行対象

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `AI` | `#7057ff` | 👤🤖 | 👤 仕様確認後に付与。🤖 子Issue 起票時（`issue-decompose-project.yml`）・PR 作成時（`issue-implement.yml`）・改善 Issue 起票時（`release-deploy.yml`） | AI に任せる Issue に付ける（`.github/toheros.config.json` の `aiLabel` で変更可） |

##### ステータス（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `status:projectgroup` | `#fb8500` | 👤 | 親リポジトリの親Issue 作成時に人が付与（`AI` と併用で `issue-decompose-project.yml` が起動） | カンバン `ProjectGroup`（Orange）。親リポジトリの親アンブレラ Issue 用 |
| `status:taskgroup` | `#fb8500` | 👤 | 子／単一リポジトリの親Issue 作成時に人が付与（`AI` と併用で `issue-decompose-project.yml` が起動） | カンバン `TaskGroup`（Orange）。子／単一リポジトリの親アンブレラ Issue 用 |
| `status:backlog` | `#cfd3d7` | 👤🤖 | Issue 作成時。🤖 子Issue・改善 Issue の起票時、仕様追記時（`issue-write-spec.yml`）、カンバン同期（`board-sync.yml`） | カンバン `Backlog`（Gray） |
| `status:ready` | `#0969da` | 👤 | 仕様確認後に `AI` と一緒に付与。`Wait` からの再開時も付け直す（`issue-implement.yml` が起動） | カンバン `Ready`（Blue）。`AI` と一緒に付けると実装開始 |
| `status:inprogress` | `#1a7f37` | 🤖 | 実装開始時（`issue-implement.yml`）、Request changes 後の修正時（`pr-revise.yml`） | カンバン `InProgress`（Green）。実装中・修正中 |
| `status:inreview` | `#fbca04` | 🤖 | PR 作成・更新時（`issue-implement.yml` / `pr-revise.yml`） | カンバン `InReview`（Yellow）。PR レビュー待ち |
| `status:release` | `#8250df` | 🤖👤 | PR の Approve → Squash Merge 時（`release-promote.yml`）、子・単体 Issue の Close 時、`status:sync` 親の全子Issue クローズ時 | カンバン `Release`（Purple）。子Issue・単体 Issue・子が別リポジトリのみの親の完了状態 |
| `status:wait` | `#cf222e` | 🤖👤 | 仕様の判断が必要・リスク表不許可・品質ゲート失敗・差分チェック不合格・スモークテスト失敗時（各ワークフロー）。人が手動で付けても可 | カンバン `Wait`（Red）。人間の判断待ち |
| `status:done` | `#f778ba` | 🤖👤 | 子Issue がすべて `Release` になった時（`release-deploy.yml` / `board-sync.yml`）、親Issue の Close 時 | カンバン `Done`（Pink）。同一リポジトリ内に子を持つ `TaskGroup` / `ProjectGroup`（親Issue）の完了状態 |

##### 影響度 / Impact（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `impact:low` | `#c2e0c6` | 🤖👤 | 仕様追記時に AI が初期評価（`issue-write-spec.yml` / `issue-decompose-project.yml`）。人が見直して変更可 | システムへの影響度：低 |
| `impact:medium` | `#fef2c0` | 🤖👤 | 同上 | システムへの影響度：中 |
| `impact:high` | `#f9d0c4` | 🤖👤 | 同上 | システムへの影響度：高 |

##### 深刻度 / Severity（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `severity:low` | `#bfdadc` | 🤖👤 | 仕様追記時に AI が初期評価（`issue-write-spec.yml` / `issue-decompose-project.yml`）。人が見直して変更可 | 機能・ビジネス上の深刻度：低 |
| `severity:medium` | `#f9c513` | 🤖👤 | 同上 | 機能・ビジネス上の深刻度：中 |
| `severity:high` | `#d93f0b` | 🤖👤 | 同上 | 機能・ビジネス上の深刻度：高 |

##### バージョン影響度 / SemVer（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `version:major` | `#b60205` | 🤖👤 | 仕様確認時に付与（人が見直して変更可） | SemVer メジャー（`(x+1).0.0`）：サービス外部での破壊的変更（公開 API・外部契約・設定キー・出力形式の削除・非互換変更） |
| `version:minor` | `#1d76db` | 🤖👤 | 同上 | SemVer マイナー（`x.(y+1).0`・既定値）：後方互換のある機能追加 / サービス内部（内部 IF / DTO 等）の非互換変更 |
| `version:patch` | `#5319e7` | 🤖👤 | 同上 | SemVer パッチ（`x.y.(z+1)`）：後方互換のある非破壊的変更（バグ修正・内部リファクタリング・ドキュメント/テスト/文言のみ） |

##### PR ゲート・自律ループ制御

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `auto-release:eligible` | `#0e8a16` | 🤖 | 差分チェック合格時に PR へ付与（`pr-review.yml`） | 差分チェック合格。人間が Approve すると自動マージされる |
| `auto-release:blocked` | `#d93f0b` | 🤖 | 差分チェック不合格時に PR へ付与（`pr-review.yml`） | 差分チェック不合格・エスカレーション。自動マージしない |
| `ai-discovered` | `#0052cc` | 🤖 | リリース後に AI が改善 Issue を起票する時（`release-deploy.yml`） | リリース後の自律ループで AI が起票した改善 Issue |
| `human-decision-required` | `#b60205` | 🤖 | 親Issue の分割に人の判断が必要な時（`issue-decompose-project.yml`） | 人間のレビュー・判断が必要な状態（`status:wait` と併用） |

### Step 4. GitHub App（Bot）の準備

AI 操作用の Bot アカウントを、**プロダクト側の Organization** に用意します。

> [!WARNING]
> **個人アカウント側の作成画面（`https://github.com/settings/apps/new`）と間違えないよう注意してください。**
> 個人側に作ると Organization のカンバン権限（`Projects`）を付与できません。必ず **`https://github.com/organizations/<product-org>/settings/apps/new`** で作成してください。

> [!TIP]
> **同じ Org 内の2つ目以降のリポジトリに導入する場合**
> 新規作成は不要です。`https://github.com/organizations/<product-org>/settings/installations` から既存 App の **Configure > Repository access** に対象リポジトリを追加するだけで、同じ `GH_APP_ID` と `.pem` 秘密鍵を使い回せます。

> [!NOTE]
> **自 App の識別（REVISION_SUMMARY コメント）**: レビュー修正ループは、`REVISION_SUMMARY` マーカー付きコメントのうち **自 App が書いたもの**（コメントの `performed_via_github_app` の `id` / `slug` が自 App と一致）だけを「対応済み」と判定します。他の bot や人が同じマーカーを書いても無視されます。自 App の識別子は環境変数 `GH_APP_SLUG`（必須相当。`app-slug` 入力から設定）と、任意の `GH_APP_ID` から取得します（`GET /app` は App JWT が必要なため使いません）。どちらも取得できない場合は、ログに警告を出して未対応扱い（安全側）にします。
>
> **Check Run による対応済み判定**: 修正完了時に head SHA へ Check Run `toheros/revision`（`external_id` = 対応したレビュー ID）を記録し、**作成者が自 App のもの**だけを優先して「対応済み」判定の入力にします（他の App の Check Run は無視）。`toheros/gate2` も同形式で記録します。Check Run の作成・取得にはワークフローの `permissions` に **`checks: write`** が必要です（導入先で人間が追加してください）。未付与（403）の場合は警告ログを出し、上記コメントによる判定へフォールバックして修正ループは継続します。

1. **`https://github.com/organizations/<product-org>/settings/apps/new`** を開き、基本情報を入力します。
   - **GitHub App name**: 一意な任意の名前（例: `<product>-toheros`。PR には `<product>-toheros[bot]` と表示されます）
   - **Homepage URL**: `https://github.com/<product-org>/<product-repo>`
   - **Webhook**: **`Active` のチェックを外す**（イベントは GitHub Actions で受け取るため不要）
2. 権限（Permissions）を最小権限で設定して作成します。必要なのは次の表の権限だけです。

   | 区分 | 権限 | 用途 |
   | :--- | :--- | :--- |
   | Repository permissions（必須） | `Contents: Read and write` | ブランチの push・リベース・マージ |
   | Repository permissions（必須） | `Issues: Read and write` | 仕様追記・チェックリスト・コメント・ラベル・Sub-issues |
   | Repository permissions（必須） | `Pull requests: Read and write` | PR 作成・レビュー取得・レビュアー指定・マージ |
   | Repository permissions（必須） | `Metadata: Read-only` | 自動選択される（変更不要） |
   | Organization permissions（任意） | `Projects: Read and write` | **Organization のカンバンを使う場合のみ**。カンバン更新に使用 |

   - **Where can this GitHub App be installed?**: `Only on this account`
   - **付与しない権限**: `Workflows`（AI が `.github/workflows/**` を push できないようにするため）、`Administration` / `Secrets` / `Members` などその他の Repository・Organization 権限、および User permissions / Account permissions はすべて **付与しないでください**（単一リポジトリ運用では `Actions` 権限も不要です。Cross-Repo 運用で子リポジトリ側から親リポジトリへ完了通知ディスパッチを行う子側 App にのみ `Actions: Read and write` を追加します。この App は親リポジトリにもインストールし、親リポジトリ単体で `actions: write` の短命トークンを発行できるようにします。詳細は [親子リポジトリ階層（`repositories`）](#親子リポジトリ階層repositories任意) を参照）。
   - **Subscribe to events**: 何も選択しません（Webhook は無効のため不要）。
   - カンバンを使わず App に `Projects` 権限を付けない場合は、各 Reusable Workflow の入力 `gh-app-organization-projects-permission` に `""` を渡してください。
   - ワークフローが発行するトークンは、呼び出し元リポジトリ（および `toheros.config.json` の `repositories.children` / `repositories.parents` に設定された同一オーナー内の関連リポジトリ）だけに限定（`repositories:`）されます。このスコープ判定は**既定ブランチ**の `toheros.config.json` に基づくため、PR 上での `repositories` 設定の変更は反映されません（設定を取得できない場合や JSON が不正な場合は自リポジトリ単体スコープになります。`repositories` 入力で明示した場合は従来どおり設定を参照しません）。設定した関連リポジトリが App の Repository access に含まれていない場合は、警告のみで単一リポジトリへ縮退せず、事前検査でエラーとなり Job Summary に不足リポジトリを出力します。`spec-writer` と `kanban-sync` は `contents: read` で動作しますが、他のワークフローが `contents: write` を要求するため、App 自体には上記の和集合の権限が必要です。
3. 作成後に次の3つを実施します。
   - 画面上部の **App ID**（数字）を控える
   - **Private keys > Generate a private key** で `.pem` ファイルを **1つだけ** ダウンロードして保管する
   - 左メニュー **Install App** から Org にインストールし、**`Only select repositories`** で対象リポジトリのみを選択する（`All repositories` は選ばない）

### Step 5. Anthropic の認証設定（API キーなし）

固定 API キーを発行せず、GitHub Actions の OIDC トークンで Claude Code を利用できるように設定します。

1. 以下のコマンドで Org とリポジトリの数値 ID を取得し、**Subject Pattern 用の文字列**を生成します。

```bash
ORG="<product-org>"
REPO="<product-repo>"
ORG_ID=$(gh api "orgs/${ORG}" --jq '.id')
REPO_ID=$(gh api "repos/${ORG}/${REPO}" --jq '.id')
echo "repo:${ORG}@${ORG_ID}/${REPO}@${REPO_ID}:*"
```

> [!IMPORTANT]
> リポジトリを別の Org に移管すると `<product-org>@<org_id>` が変わるため、移管時は Anthropic 側の **Subject Pattern** と **Claim Conditions** の両方を更新してください。

2. Anthropic Console（`https://platform.claude.com/keys/workload-identity`）で Workspace と Service Account を用意し、**Workload Identity Federation Rule** を作成します。
   - **Issuer URL**: `https://token.actions.githubusercontent.com`
   - **Audience**: `https://api.anthropic.com`
   - **Subject Pattern**: 上で出力された `repo:<product-org>@<org_id>/<product-repo>@<repo_id>:*`
   - **Claim Conditions**（任意）: `repository = "<product-org>/<product-repo>"` / `repository_owner = "<product-org>"`
3. 発行された4つの ID（`ANTHROPIC_FEDERATION_RULE_ID`: `fdrl_...`、`ANTHROPIC_ORGANIZATION_ID`: UUID、`ANTHROPIC_SERVICE_ACCOUNT_ID`: `svac_...`、`ANTHROPIC_WORKSPACE_ID`: `wrkspc_...`）を控えます。

> [!TIP]
> **2つ目以降のリポジトリ（別 Org でも可）に導入する場合**
> 既存の Organization / Workspace（`wrkspc_...`）/ Service Account（`svac_...`）をそのまま共通利用し、同じ Service Account 配下に新リポジトリ用の **Federation Rule（`fdrl_...`）を1つ追加するだけ**で完了します。

### Step 6. Variables と Secrets の登録

プロダクトのリポジトリの **Settings > Secrets and variables > Actions**（`https://github.com/<product-org>/<product-repo>/settings/secrets/actions`）で登録します。

> [!WARNING]
> GitHub Free プランの Org では Organization secrets の共有制限があるため、Private / Public を問わずリポジトリ単位の **Repository secrets / variables** に登録するのが確実です。

#### Variables（`Variables` タブ）

| 名前 | 必須 | 内容 |
| :--- | :---: | :--- |
| `GH_APP_ID` | ✅ | Step 4 の App ID（数字） |
| `ANTHROPIC_FEDERATION_RULE_ID` | ✅ | Step 5 の Federation Rule ID（`fdrl_...`） |
| `ANTHROPIC_ORGANIZATION_ID` | ✅ | Step 5 の Organization ID（UUID） |
| `ANTHROPIC_SERVICE_ACCOUNT_ID` | ✅ | Step 5 の Service Account ID（`svac_...`） |
| `ANTHROPIC_WORKSPACE_ID` | ✅ | Step 5 の Workspace ID（`wrkspc_...`） |
| `DEPLOY_ENVIRONMENT` | 任意 | デプロイジョブを実行する GitHub Environment 名。Environment 側で **Required reviewers** やブランチ制限を設定すると、デプロイ前に人間の承認を必須にできます |
| `LOG_LEVEL` | 任意 | エンジンログの出力最小レベル（`FATAL` / `ERROR` / `WARN` / `INFO` / `DEBUG` / `TRACE`、既定 `INFO`。詳細は[ログ出力（`LOG_LEVEL`）](#ログ出力log_level)を参照） |

#### Secrets（`Secrets` タブ）

| 名前 | 必須 | 内容 |
| :--- | :---: | :--- |
| `GH_APP_PRIVATE_KEY` | ✅ | Step 4 でダウンロードした `.pem` ファイルの中身すべて（`-----BEGIN ...` から末尾まで） |
| `DEPLOY_SSH_HOST` / `USER` / `KEY` / `COMMAND` | 任意 | リリース時に SSH でデプロイも実行したい場合 |
| `DEPLOY_SSH_KNOWN_HOSTS` | 任意（SSH デプロイ時は推奨） | デプロイ先のホスト鍵（`ssh-keyscan -H <host>` の出力などを確認したもの）。設定するとホスト鍵を厳密に検証します（未設定時は初回接続を信頼する `accept-new` になり、警告が出ます） |
| `PROJECT_PAT` | 任意 | GitHub App の代わりに PAT を使う場合。**対象リポジトリ限定・最小権限の Fine-grained PAT が必須**です（private なエンジン fork の取得にも使う場合は、対象にエンジン fork を含め Contents: Read を付与します。エンジン取得では App → 匿名 → `PROJECT_PAT` の順に試すため、導入先とエンジンの owner が異なる場合に必要になります）。Classic PAT や全リポジトリ対象などリポジトリ横断の PAT は使わないでください |
| `ANTHROPIC_API_KEY` | 任意 | OIDC の代わりに API キーを使う場合（ワークフローの書き換えは不要） |

<details>
<summary>💻 <code>gh</code> CLI でまとめて登録・確認するコマンド例（クリックで展開）</summary>

※ `<...>` の部分は必ず実際の値に置き換えてから実行してください。実行後に `gh variable list` でプレースホルダー文字列が残っていないか確認できます。

```bash
TARGET_REPO="<product-org>/<product-repo>"

gh variable set GH_APP_ID                    --repo "$TARGET_REPO" --body "<App ID(数字)>"
gh variable set ANTHROPIC_FEDERATION_RULE_ID --repo "$TARGET_REPO" --body "<fdrl_...>"
gh variable set ANTHROPIC_ORGANIZATION_ID    --repo "$TARGET_REPO" --body "<Organization UUID>"
gh variable set ANTHROPIC_SERVICE_ACCOUNT_ID --repo "$TARGET_REPO" --body "<svac_...>"
gh variable set ANTHROPIC_WORKSPACE_ID       --repo "$TARGET_REPO" --body "<wrkspc_...>"

gh secret set GH_APP_PRIVATE_KEY --repo "$TARGET_REPO" < /path/to/your-app.private-key.pem

# 登録値の確認
gh variable list --repo "$TARGET_REPO"
gh secret list   --repo "$TARGET_REPO"
```

</details>

### Step 7. マージして動作確認

ワークフローは **デフォルトブランチにマージされてから** 稼働します。Step 1〜2 のファイルを PR でデフォルトブランチへマージしたあと、次の順で動作を確認します。

| # | やること | 確認すること |
| :---: | :--- | :--- |
| 1 | 小さなタスク（例:「〇〇関数の境界値テストを追加」）を**本文を空のまま** Issue 作成し、続けて **`AI` ラベル**を付ける | カンバン `Backlog` に入り、本文への仕様追記と `status:backlog`・Impact / Severity ラベル付与が行われる |
| 2 | 仕様を確認して `status:ready` を付ける（`AI` は付いたまま） | `Ready` → `InProgress` → `InReview` と進み、PR 作成・レビュアー指定・受け入れ条件チェック・PR リンク反映・差分チェック合格（`auto-release:eligible`）が行われる |
| 3 | （任意）PR に Request changes で軽い修正を依頼 | 一度 `InProgress` に戻り、修正が push されて再レビュー依頼が来る |
| 4 | PR を Approve | Bot が Squash Merge して `Release` に移り、スモークテスト通過で完了クローズと次 Issue 起票が実行される |
| 5 | （任意）`status:taskgroup`（親 Repo は `status:projectgroup`）+ `AI` で親Issue を試す | ガードレール適合粒度の複数子Issue が作成され、全子Issue の `Release` 到達後に統合 PR 経由で親Issue が `Done` になり完了クローズされる |

<details>
<summary>💡 補足: Organization を使わず、個人アカウントで使う場合</summary>

個人アカウントのカンバン（`users/<username>/projects/<N>`）には GitHub App 権限を付与できないため、**自動化専用の GitHub アカウント**を用意して PAT で運用します。

1. 自動化専用の GitHub アカウントを作成し、対象リポジトリの **Collaborators** とカンバンの **Manage access（Write）** に招待する。
2. そのアカウントで **Fine-grained PAT（対象リポジトリ限定・最小権限）** を発行する。Repository access は `Only select repositories` で対象リポジトリだけを選び、権限は Contents / Issues / Pull requests（Read and write）と、カンバン利用時の Projects（Read and write）に絞ります（GitHub App の最小権限と同じ範囲）。
   - **Classic PAT や全リポジトリ対象の PAT など、リポジトリ横断の権限を持つ PAT は使わないでください**（漏えい時に無関係なリポジトリまで操作される恐れがあります）。
3. `GH_APP_ID` / `GH_APP_PRIVATE_KEY` の代わりに Secret **`PROJECT_PAT`** へ登録する（ワークフローの書き換えは不要）。

</details>

---

## 8. 設定リファレンス

`.github/toheros.config.json` の設定一覧です。各キーはすべて省略可能で、省略時はコメントに記載のデフォルト値が使われます（GitHub Actions Variables で指定するログ出力レベルについては[ログ出力（`LOG_LEVEL`）](#ログ出力log_level)を参照してください）。

> [!NOTE]
> 設定ファイルの既定パスは `.github/toheros.config.json`（単一パス）です。旧名（`.github/ai-loop.config.json` / `.github/toheros.json`）へのフォールバックはありません（旧ファイルのみ残っていて `.github/toheros.config.json` が存在しない場合、ローカル実行ステージは警告なしでエンジン既定値 `{}` で動作し旧ファイルのカスタム `guardrails` / `commands` 等は適用されず、PR 系ステージはベースブランチからの取得失敗を警告ログに出力して既定値 `{}` で動作し、親リポジトリ連携の登録確認では「設定を読めない」として警告ログ・Job Summary を出力し起票をスキップします）。標準 JSON のためコメント（`// ...`）は記述できません。そのまま使えるひな形は子・単体用の [`templates/caller-repo/child/.github/toheros.config.json`](./templates/caller-repo/child/.github/toheros.config.json) または親用の [`templates/caller-repo/parent/.github/toheros.config.json`](./templates/caller-repo/parent/.github/toheros.config.json) を参照してください。

```jsonc
{
  // string (default: "AI") — AI に任せる Issue に付けるラベル名
  "aiLabel": "AI",

  // string (default: "ja") — 統合キー。Claude の自然文出力言語（{{OUTPUT_LANGUAGE}}）とエンジン定型文・内蔵テンプレートの表示ロケールを 1 キーで決める
  // 9 ロケール（ja / en / zh-CN / zh-TW / es / fr / de / ko / pt）と別名を受け付け、{{OUTPUT_LANGUAGE}} には自然言語名（例: "ja" → "Japanese"）が渡る
  // 自由記述の言語名（例: "Italian"）はそのまま {{OUTPUT_LANGUAGE}} に渡り、表示ロケールは en になる
  "language": "ja",

  // string (default: "") — 外部チケット管理（Jira 等）併用時のキー接頭辞（例: "PROJ"）。末尾の "-" と前後空白は除去され、英字始まりの英数字・_ 以外は "" 扱い
  // 空文字なら従来どおり PR 本文は `- Refs #123 <タイトル>` / `- Closes #123 <タイトル>`。指定時は `- Refs PROJ-123 <タイトル>` / `- Closes PROJ-123 <タイトル>` を出力・抽出し、コミットメッセージのフォールバック抽出も PROJ-123 のみを対象にする（Squash Merge 末尾の `(#45)` は誤抽出しない）
  // "issueKeyPrefix": "PROJ",

  // string (default: "github") — チケット（Issue）・ボード・ラベル操作の基盤。"github" | "jira"。未指定・空・不正値は "github"
  // "jira" は具象が未実装のため、Composition Root（src/di.config.ts）が AppError で明示的に失敗し、GitHub へはフォールバックしない
  // Pull Request・Check Run・RunContext・PR ラベル操作は provider によらず常に GitHub のコードリポジトリ側を使う
  // "tracker": { "provider": "github" },

  // object (任意) — OIDC 設定（通常は GitHub Actions Variables で渡す）および役割別の Claude モデル・推論強度の任意オーバーライド
  // models 未指定または空文字の役割キーはエンジン既定値（specWriter / projectDecomposer / implementer / prReviser / conflictResolver = "sonnet"、reviewJudge / specDecider / implementDecider / reviseDecider / acceptanceChecker / revisionSummarizer / issueDiscoverer = "haiku"）にフォールバックし、efforts 未指定キーは ""（--effort 付与なし）になる（スターター設定では受け入れ条件検収の精度を高めるため acceptanceChecker のみ "sonnet" を指定）
  "anthropic": {
    // "oidc": {
    //   "federationRuleId": "",
    //   "organizationId": "",
    //   "serviceAccountId": "",
    //   "workspaceId": "",
    //   "audience": "https://api.anthropic.com"
    // },
    "models": {
      // "specWriter": "sonnet",
      // "projectDecomposer": "sonnet",
      // "implementer": "sonnet",
      // "prReviser": "sonnet",
      // "conflictResolver": "sonnet",
      // "reviewJudge": "haiku",
      // "specDecider": "haiku",
      // "implementDecider": "haiku",
      // "reviseDecider": "haiku",
      "acceptanceChecker": "sonnet" // string (エンジン既定: "haiku" / スターター設定: "sonnet") — 受け入れ条件の検収モデル
      // "revisionSummarizer": "haiku",
      // "issueDiscoverer": "haiku"
    }
    // "efforts": {
    //   "implementer": "",
    //   "specDecider": "",
    //   "implementDecider": "",
    //   "reviseDecider": ""
    // },
    // // number | object (default: null = 上限なし) — 1 回の Claude CLI 実行あたりの課金上限（--max-budget-usd, USD）。数値は全ロール共通、オブジェクトはロール別。0 以下・不正値は上限なし
    // "maxBudgetUsd": { "implementer": 5, "reviewJudge": 1, "specDecider": 0.5, "implementDecider": 0.5, "reviseDecider": 0.5 }
  },

  "board": {
    // string (default: "") — カンバンを持つ Org 名（またはユーザー名）。空文字ならリポジトリのオーナー
    "owner": "<product-org>",
    // number | null (default: null) — カンバン番号（URL の .../projects/<N>）。null ならリンク済みカンバンを自動検出
    "projectNumber": 1,
    // object — カンバンのフィールド名（setup-board.sh で作成した名前と合わせる）
    "fields": {
      "status": "Status",
      "impact": "Impact",
      "severity": "Severity"
    },
    // object — カンバンのステータス選択肢名（setup-board.sh で作成した名前と合わせる）
    "statuses": {
      "projectgroup": "ProjectGroup",
      "taskgroup": "TaskGroup",
      "sync": "Sync",
      "backlog": "Backlog",
      "ready": "Ready",
      "inprogress": "InProgress",
      "inreview": "InReview",
      "release": "Release",
      "wait": "Wait",
      "done": "Done"
    }
  },

  // string (Node.js プロジェクト向けの任意項目。スターター既定: "" / キー省略時のエンジン後方互換既定: "pnpm@10.11.0")
  // 例: ""（非 Node.js プロジェクトで Corepack 無効）, "pnpm@10.11.0", "yarn@4.5.0", "npm"（旧キー nodeVersion は廃止済みで指定不要）
  // Corepack を使うのは "pnpm" / "yarn" のみ。"npm" や空文字 ""（Python / Go / Rust / Java 等の非 Node リポジトリ）では Corepack をスキップ
  "packageManager": "",

  // object (各キー string) — 実装・チェック時に上から順で実行。空文字 "" にするとそのステップをスキップ（スターターひな形は smokeTest 以外 ""）
  "commands": {
    "setup": "",     // default: ""（Corepack / install の前に実行するランタイム・ツールチェーン準備）
    "install": "",   // スターター既定: ""（キー省略時のエンジン後方互換既定: "pnpm install --frozen-lockfile"）
    "lint": "",      // スターター既定: ""（キー省略時のエンジン後方互換既定: "pnpm lint"）
    "typecheck": "", // スターター既定: ""（キー省略時のエンジン後方互換既定: "pnpm typecheck"）
    "build": "",     // スターター既定: ""（キー省略時のエンジン後方互換既定: "pnpm build"）
    "test": "",      // スターター既定: ""（キー省略時のエンジン後方互換既定: "pnpm test"）
    "smokeTest": "bash .github/scripts/smoke-test.sh --role child" // default: ""（リリース後に実行。親用スターター既定は --role parent、空文字ならスキップ）
  },

  "guardrails": {
    // チェック①（実装開始前のリスク表チェック）
    "gate1": {
      "enabled": true,            // boolean (default: true) — チェック①を使うか
      "riskMatrix": {             // object (default: Low×Low / Low×Medium / Medium×Low) — チェック①のリスク表
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": true, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "requireRiskLabels": true,  // boolean (default: true) — Impact / Severity ラベル未付与の Issue を Wait に移すか
      "maxChangedFiles": 25,      // number | null (default: gate2 の値) — 仕様作成・Project 分割時の見積もりファイル数上限（null / 0 で無制限。常に gate2 以下に切り詰め）
      "maxChangedLines": 500      // number | null (default: gate2 の値) — 仕様作成・Project 分割時の見積もり行数上限（null / 0 で無制限。常に gate2 以下に切り詰め）
    },
    // チェック②（PR 作成後の実差分チェック）
    "gate2": {
      "enabled": true,            // boolean (default: true) — チェック②を使うか
      "riskMatrix": {             // object (default: Low×Low / Low×Medium / Medium×Low) — チェック②のリスク表（再評価した Impact × Severity に使用）
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "checkRiskMatrix": true,    // boolean (default: true) — 差分から AI が再評価した Impact × Severity でもリスク表を判定するか
      "checkSpecAlignment": true, // boolean (default: true) — Issue の仕様から逸脱していないかを確認するか
      "maxChangedFiles": 40,      // number | null (default: 12) — 実差分の変更ファイル数上限（null / 0 で無制限。数値文字列可）
      "maxChangedLines": 800      // number | null (default: 400) — 実差分の変更行数（追加 + 削除）上限（null / 0 で無制限）
    },
    // チェック③（自動マージ。デフォルト無効）
    "gate3": {
      "enabled": false,           // boolean (default: false / スターター設定: false) — 自動マージを使うか（オプトイン）
      "riskMatrix": {             // 自動マージを許可する Impact × Severity（デフォルト: Low × Low のみ）
        "Low": { "Low": true, "Medium": false, "High": false },
        "Medium": { "Low": false, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,      // number | null (default: 12) — 自動マージ対象の変更ファイル数上限（null / 0 で無制限）
      "maxChangedLines": 500,     // number | null (default: 400) — 自動マージ対象の変更行数上限（null / 0 で無制限）
      "excludeProjectChildPr": true // boolean (エンジン既定: false / スターター設定: true) — Project 子 PR（base が親統合ブランチ）を自動マージ対象から除外し人間レビューへ回すか
    },
    // number (default: 3) — Request changes による自動手直しの上限回数（1 以上の整数。超えたら Wait へ）
    "maxReviewIterations": 3,
    // boolean (default: true) — Approve 時に競合があれば自動でリベース・競合解消するか（false または解消不可なら Wait へ）
    "autoRebaseOnConflict": true,
    // string[] (エンジン既定: [".github/**", "CLAUDE.md", ".claude/**", "prompts/**", "**/Dockerfile", "package.json", "pnpm-lock.yaml", "package-lock.json"])
    // AI に変更させないルート相対パスパターン（1つでも変更されたら Wait へ。使用言語のマニフェスト・ロックファイルを追加してください）
    "protectedGlobs": [
      ".github/**",
      "CLAUDE.md",
      ".claude/**",
      "prompts/**",
      "**/Dockerfile",
      "migrations/**",
      "src/auth/**"
    ],
    // string[] (default: []) — gate1〜gate3 およびパッチ適用前検証の変更規模判定（maxChangedFiles / maxChangedLines）から除外するテストディレクトリ（プレフィックスまたは glob。例: ["tests", "src/**/__tests__"]）。protectedGlobs（保護パス検査）と forbidTestDeletion（テスト削除検査）は除外されない
    "testDirs": [],
    // { globs: string[], impact?: "Low"|"Medium"|"High", severity?: "Low"|"Medium"|"High" }[] (エンジン既定: [] / スターター設定: src/payment/**, infra/** を High × Medium に設定) — 変更パスが globs に一致したとき、その PR の Impact / Severity に最低値（下限）を課す。省略した軸は Low（下限なし）。globs が空のエントリは無視される。値は大文字小文字・前後空白を無視して解釈し、解釈できない値（綴り誤り・非文字列）は安全側の High 扱いとなり警告ログが出力される。
    // protectedGlobs が該当パスの変更自体を止めて Wait へ移すのに対し、riskFloors は変更を止めずに危険度（Impact / Severity）を高めに見るための設定であり、protectedGlobs と重ならないパスを指定する。
    // 複数のエントリに一致した場合は各軸の最大値を採用。Gate 1 には適用されず、Gate 2 は max(AI 判定, 既存下限, パス下限)、Gate 3 は max(ラベル, パス下限) でリスク表を判定する。
    // 一致判定は testDirs の影響を受けない（testDirs 配下のファイルも対象）。Gate 3 で変更パスを取得できない場合は安全側に倒し risk_not_allowed（自動マージ不可）。既定の空配列では挙動は変わらない
    "riskFloors": [
      { "globs": ["src/payment/**", "infra/**"], "impact": "High", "severity": "Medium" }
    ],
    // boolean (default: true) — 既存テストの削除（テストファイル削除・it() / test() 数の減少）を禁止するか
    "forbidTestDeletion": true,
    // object — 第4章の 3（ディシジョンモデル）の制御
    "decision": {
      "enabled": true             // boolean (default: true) — Decide ステージ（spec / implement / revise の判断モデル）を使うか。false ならモデルを呼ばず（bypassed: true）、決定論的なリスク表判定のみで進める
    }
  },

  // string[] (default: []) — PR 作成時にレビュアーに指定する GitHub ユーザー名
  "reviewers": ["<your-github-username>"],

  "loop": {
    "enabled": true,              // boolean (default: true) — リリース後に次の改善案を探して Issue を起票するか
    "maxOpenAiBacklogIssues": 2,  // number (default: 2) — AI が起票した未着手 Issue の上限数（作りすぎ防止）
    "discoverOnPush": true,       // boolean (default: true) — 通常デプロイ（push）ごとに探索するか（false のときは discover_only 実行時のみ探索）
    "focusAreas": ["src"],        // string[] (default: []) — 改善案を優先探索するディレクトリ（空なら保護パスを除く全体）
    "discoveredFromChildren": {   // object (optional, 親リポジトリに設定) — 子リポジトリからの自律起票の受け入れ設定
      "aiLabel": true,            // boolean (default: true) — 子から起票される Issue に子の aiLabel を付けるか（false なら ai-discovered のみ付与。真偽値以外は設定エラー）
      "maxOpenPerChild": 2,       // number (optional, 未設定は制限なし / 0 は起票しない) — 子 1 つあたりの、親で open な起票件数の上限
      "maxOpenTotal": 6           // number (optional, 未設定は制限なし / 0 は起票しない) — すべての子から起票され、親で open な件数の合計の上限
    }
  },

  "branches": {
    "projectBase": "ai/project-{{ISSUE_NUMBER}}", // string (default: "ai/project-{{ISSUE_NUMBER}}") — 親Issue の統合ブランチ名
    "issue": "ai/issue-{{ISSUE_NUMBER}}",         // string (default: "ai/issue-{{ISSUE_NUMBER}}") — 単体 Issue の作業ブランチ名
    "childIssue": "ai/issue-{{ISSUE_NUMBER}}",    // string (default: branches.issue と同じ) — 子Issue の作業ブランチ名
    "tag": "feature/tag-{{VERSION}}"              // string (default: "feature/tag-{{VERSION}}") — SemVer リリース候補（tag）ブランチ名
  },

  "repositories": {
    // object[] (default: []) — `status:sync` 付与時に影響判定（登録 1 件なら省略）のうえ 1Repo1Issue で起票できる管理対象の子リポジトリ一覧（`status:projectgroup` / `status:taskgroup` の分解では他リポジトリへ分割せず同一リポジトリ内に起票）
    "children": [
      // slug: "owner/repo" 形式（必須）、role / description: 任意（分割時の振り分けの手がかり）
      { "slug": "your-org/your-backend", "role": "backend", "description": "API サーバー" }
    ]
  },

  "pullRequest": {
    "issue": {
      // string (default: "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})") — Issue の実装 PR のタイトル
      "titleTemplate": "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
      // string (default: "") — Issue の実装 PR 本文のカスタムテンプレート（ルート相対パス。"" なら内蔵テンプレート）
      "bodyTemplatePath": ""
    },
    "projectIntegration": {
      // string (default: "TaskGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ"、親リポジトリでは "ProjectGroup #...") — 統合 PR のタイトル
      "titleTemplate": "TaskGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ",
      // string (default: "") — 統合 PR 本文のカスタムテンプレート（ルート相対パス。"" なら内蔵テンプレート）
      "bodyTemplatePath": ""
    }
  }
}
```

### 親子リポジトリ階層（`repositories`・任意）

複数リポジトリにまたがる親子 Issue（Cross-Repo）を扱うための任意設定です。**未指定（または有効な要素が 0 件）の場合は、従来どおりの単一リポジトリ動作**になります。

```jsonc
{
  "repositories": {
    // 任意: "parent" | "child"（省略時は children が 1 件以上あれば "parent"、それ以外は "child"）
    // 親を後から追加する予定で子リポジトリのみ先に運用する場合も既定で "child"（TaskGroup / Task）になる
    "role": "parent",
    // 子リポジトリ（このリポジトリの Issue の Sub-issue を持つ側）
    "children": [
      {
        "slug": "my-org/child-repo",          // 必須: `owner/repo` 形式
        "role": "backend",                     // 任意: 役割
        "description": "バックエンド API"      // 任意: 説明
      }
    ],
    // 親リポジトリ（このリポジトリの Issue を子として持つ側）
    "parents": [
      { "slug": "my-org/parent-repo" }
    ]
  }
}
```

- `children` / `parents` は配列で、どちらも**複数指定できます（多対多）**。
- 各要素は `slug`（必須・`owner/repo` 形式）と、`role` / `description`（任意）を持ちます。
- `slug` が不正な要素、`slug` が重複した要素（大文字小文字を区別しない）、自リポジトリ自身を指す要素は無視されます。

#### 改善 Issue の起票先（親リポジトリ連携時）

`repositories.parents` を設定したリポジトリでは、`release-deploy.yml` の自律起票（`discover_only` を含む）の起票先が**親リポジトリ**に変わります。親を複数指定した場合は**先頭の親**だけが対象です。未設定または空配列の場合は、従来どおり自リポジトリに起票します。起票先を判定するための追加の AI 実行やワークフローはありません。

| 項目 | 親リポジトリ連携時の動作 |
| :--- | :--- |
| **受け入れ条件（登録確認）** | 起票前に親の既定ブランチの `.github/toheros.config.json`（単一パス。旧ファイル名へのフォールバックはなく、子側のカスタム `config-path` 指定も親には適用しません）から設定を読み、親の `repositories.children` の `slug` に自リポジトリ（`owner/repo`・大文字小文字は区別しない全体一致）が登録されていることを確認します。未登録の場合や親の設定を読めない場合（ファイルなし・JSON 破損・設定エラー・API エラー）は、親にも子にも起票せず、警告ログと Job Summary にリポジトリ名と理由の種類（未登録 / 設定を読めない）だけを出力して成功扱いにします。 |
| **本文とラベル** | 本文に発見元の行（`Discovered-From: <子の owner>/<子の repo>`）を記載します。親の `loop.discoveredFromChildren.aiLabel`（真偽値、既定 `true`。真偽値以外は設定エラー）が `true` または未指定なら子の `aiLabel` と `ai-discovered` ラベルを付け、`false` なら `ai-discovered` だけを付けます（人間が確認してから `AI` ラベルを付与して仕様策定へ回せます）。 |
| **重複判定** | 親の open な全 Issue と同じタイトル（前後・連続する空白と大文字小文字は区別しない）の場合は起票しません。探索プロンプトに渡す既存タイトルは、親の open な Issue のうち新しい順に最大 25 件です。 |
| **上限判定** | 親の既定ブランチから読んだ設定を使い、①子の `loop.maxOpenAiBacklogIssues`（当該の子が起票した親で open な `ai-discovered` 件数）、②親の `loop.discoveredFromChildren.maxOpenPerChild`（同）、③親の `loop.discoveredFromChildren.maxOpenTotal`（`Discovered-From` を持つ親で open な `ai-discovered` Issue の全ページ合計、1 Issue につき 1 件）をそれぞれ対応する件数と比べ、1 つでも上限に達していれば起票しません（`aiLabel: false` で `AI` ラベルが付かない Issue も含めて集計し、ステータスは問いません。親が未設定の上限は制限なし、`0` は起票しない、負数・非整数等の不正値は未設定扱い）。上限到達でスキップした場合は、到達したすべての上限の名前・上限値・現在の件数を警告ログと Job Summary に出力します（複数子からの同時起票時は競合により一時的に `maxOpenTotal` を超える場合があります）。 |
| **権限エラー** | 親の読み取りまたは起票が権限エラー（401 / 403 / 404）の場合は、子リポジトリにも起票せず、警告ログと Job Summary に理由を出力して成功扱いにします。レート制限などその他のエラーは失敗になります。 |

**必要な権限**: 子リポジトリ用 App に **`Contents: Read`**（親の既定ブランチ上の設定ファイルの読み取り）および **`Issues: Read and write`** があり、親リポジトリにもインストールされている必要があります。

**注意点**:

- 親リポジトリでも、本機能を含むバージョンのエンジンを使ってください（古いバージョンでは、発見元の行だけの本文が空とみなされず、仕様策定が起動しません）。
- 親側で仕様策定などが起動するかは、親の設定に従います。子と親で `aiLabel` が異なる場合、子が付けた `aiLabel` では親のワークフローは起動しません。
- AI が提案した Issue のタイトル（子リポジトリの内容を含みうる）が親リポジトリに公開されます。親の閲覧範囲が子より広い場合は注意してください。
- 同じ Organization の親に App が未インストールの場合は、トークン発行時の事前検査（`Verify GitHub App Installation Repositories Scope`）でステージが失敗します。別 Organization の親はトークンの対象に含まれないため、上記の権限エラーの扱いになります。

**認証と最小権限の導入手順（Cross-Repo）**: Cross-Repo では、親子それぞれのリポジトリが**各自の GitHub App を使い、権限を分離**します（[Step 4](#step-4-github-appbotの準備) の最小権限方針を拡張）。

| 対象 | GitHub App の権限 | インストール対象（`Only select repositories`） | 動作とトークンスコープ |
| :--- | :--- | :--- | :--- |
| **親リポジトリ用 App** | Step 4 の標準権限（`Contents` / `Issues` / `Pull requests`: Read & write、カンバン利用時は `Projects`: Read & write。親リポジトリ用 App 自身には `Actions` 権限は不要。親リポジトリへの `actions: write` は下記の子リポジトリ用 App が担います） | **親リポジトリ + `repositories.children` の全子リポジトリ** | `prepare-trusted-stage` が `repositories.children`（同一 Org）をトークンスコープへ自動展開し、`decompose-project` による子 Repo への Issue 起票・`AI` ラベル付与（子 Repo 側の `issue-write-spec.yml` が連鎖発火）・`linkSubIssue`、および `advance-parent` の `getHierarchy` 取得を行います |
| **子リポジトリ用 App** | Step 4 の標準権限 **+ `Actions: Read and write`** | **当該子リポジトリ + `repositories.parents` の全親リポジトリ** | 各ステージでは `prepare-trusted-stage` が `repositories.parents` を含めて `getHierarchy` で親階層を参照します。子 Issue が `Release` / `Done` に達した際は、`run-stage` が**親リポジトリ単体かつ `permission-actions: write` のみ**に絞った短命トークンを別途発行し（親リポジトリの `contents: write` は渡しません）、親リポジトリの `board-sync.yml` を `workflow_dispatch` で起動します |

1. 親リポジトリと各子リポジトリそれぞれに専用 GitHub App を作成し、上表の**インストール対象のとおり親子すべてのリポジトリにインストール**します（親用 App は親 + 全子、子用 App は子 + 全親）。各リポジトリの Variables / Secrets に `GH_APP_ID` と `GH_APP_PRIVATE_KEY` を登録します。
2. 親リポジトリの `.github/toheros.config.json` に `repositories.children` を、各子リポジトリの `.github/toheros.config.json` に `repositories.parents` を設定します（App のインストール対象（Repository access）に未追加の関連リポジトリがある場合は、単一リポジトリへフォールバックせず、トークン発行後の事前検査（`Verify GitHub App Installation Repositories Scope`）でエラー終了し、不足リポジトリと対処手順を Job Summary に出力します。対処は、App の **Repository access**（Only select repositories）へ不足リポジトリを追加するか、`repositories.children` / `repositories.parents` から対象外のリポジトリを外すかのいずれかです）。スコープ判定は既定ブランチの `toheros.config.json` に基づき、PR での変更は反映されません。設定を取得できない場合や JSON が不正な場合も自リポジトリ単体スコープになります。`repositories` 入力で明示した場合は、従来どおり設定を参照しません。
3. 親リポジトリと各子リポジトリの `.github/workflows/board-sync.yml` が最新のスターター（`on.workflow_dispatch` 付き）に更新されていることを確認します。手動で親 Project の進行判定を再実行したい場合は、親リポジトリの Actions タブから **`Kanban Label Sync (Label / Close -> Board)` > Run workflow** で `parent_issue_number` を指定して実行できます（冪等）。

**親リポジトリに `actions: write` が必要な理由**: 子 Issue が `Release` / `Done` に達すると、子側のワークフローが親リポジトリの `board-sync.yml` を `workflow_dispatch` して完了を通知します。このディスパッチ用トークンは、子リポジトリ用 App から**親リポジトリ単体・`actions: write` のみ**で発行される短命トークンで、`contents: write` は渡されません。そのため、子リポジトリ用 App には `Actions: Read and write` の付与と親リポジトリへのインストールが必要です。

**PAT（`PROJECT_PAT` / `dispatch-fallback-pat`）は非推奨の予備手段**: App トークンを発行できない場合に限り、Secret `PROJECT_PAT` が `run-stage` の `dispatch-fallback-pat` としてフォールバック利用されます。PAT は権限が広くなりやすいため、**GitHub App の利用を推奨し、PAT は非推奨**です。やむを得ず使う場合は、対象リポジトリを限定し最小権限に絞った Fine-grained PAT にしてください。

**設定例（親リポジトリの `.github/toheros.config.json`）**:

```jsonc
{
  "loop": {
    "discoveredFromChildren": {
      "aiLabel": true,
      "maxOpenPerChild": 2,
      "maxOpenTotal": 6
    }
  },
  "repositories": {
    "children": [
      { "slug": "my-org/child-repo", "role": "backend", "description": "バックエンド API" }
    ]
  }
}
```

**設定例（子リポジトリの `.github/toheros.config.json`）**:

```jsonc
{
  "repositories": {
    "parents": [
      { "slug": "my-org/parent-repo" }
    ]
  }
}
```

### ログ出力（`LOG_LEVEL`）

エンジンのログは 1 行 1 JSON の JSON Lines 形式で標準出力へ書き出されます。環境変数 `LOG_LEVEL`（`FATAL` / `ERROR` / `WARN` / `INFO` / `DEBUG` / `TRACE`、大文字小文字は区別しない）で出力する最小レベルを指定できます。未設定または不正な値のときは `INFO` になります。`LOG_LEVEL` は Composition Root（`src/di.config.ts`）のみが読み取り、パース済みのレベルを Logger に渡します。GitHub Actions 上では、導入先（または本リポジトリ）の Repository / Organization Variable に `LOG_LEVEL` を設定すると、呼び出し側ワークフローを編集せずに全 `reusable-*.yml` ステージへ反映されます。なお、Claude の課金テレメトリ（`[claude-usage]` 行）は `cost-dashboard.sh` がジョブログから機械抽出するため、`LOG_LEVEL` に関係なくそのまま出力されます。

### ランタイムでのセットアップ（`commands.setup`）

Think ジョブ（`ubuntu-latest`）でエンジン本体が事前セットアップするのは、エンジン自身と Claude Code CLI を動かすための Node.js のみです。プロダクトのランタイム（Node.js / Python / Go / Rust / Java / Ruby など）は、言語を問わず `packageManager` と `commands.*` で準備してください。Corepack を使わない場合は `packageManager: ""` とし、`commands.setup` で対象ランタイムやツールチェーンを導入します（該当言語のマニフェスト・ロックファイルも `guardrails.protectedGlobs` に追加することを推奨します）。

```jsonc
// 例1: Python（uv を使う場合）
{
  "packageManager": "",
  "commands": {
    "setup": "curl -LsSf https://astral.sh/uv/0.6.14/install.sh | sh",
    "install": "uv sync --frozen",
    "lint": "uv run ruff check .",
    "typecheck": "uv run mypy src",
    "build": "",
    "test": "uv run pytest"
  }
}

// 例2: Go（ubuntu-latest 同梱の go またはツール導入を使う場合）
{
  "packageManager": "",
  "commands": {
    "setup": "go install github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8",
    "install": "go mod download",
    "lint": "$(go env GOPATH)/bin/golangci-lint run",
    "typecheck": "",
    "build": "go build ./...",
    "test": "go test ./..."
  }
}

// 例3: Rust（cargo / rustup を使う場合）
{
  "packageManager": "",
  "commands": {
    "setup": "rustup component add clippy rustfmt",
    "install": "cargo fetch --locked",
    "lint": "cargo fmt --check && cargo clippy --all-targets -- -D warnings",
    "typecheck": "",
    "build": "cargo build --locked",
    "test": "cargo test --locked"
  }
}

// 例4: Node.js（pnpm / Corepack を使う場合。protectedGlobs に "package.json", "pnpm-lock.yaml" も追加）
{
  "packageManager": "pnpm@10.11.0",
  "commands": {
    "setup": "",
    "install": "pnpm install --frozen-lockfile",
    "lint": "pnpm lint",
    "typecheck": "pnpm typecheck",
    "build": "pnpm build",
    "test": "pnpm test"
  }
}
```

- **サブプロセス分離と `PATH`**: `commands.setup`・`commands.install`・各品質ゲートは個別の `bash -c` サブプロセスとして実行されるため、`commands.setup` 内の `export PATH=...` は後続コマンドに引き継がれません。`ubuntu-latest` で既定の `PATH` に含まれるディレクトリ（`~/.local/bin`、`~/.cargo/bin`、`/usr/local/bin` 等）へ配置するか、例2のように実行パスを明示してください。
- **信頼境界とセキュリティ方針**: `commands.setup` と `commands.install` は Think ジョブの隔離方針（書き込みトークン無し・GitHub secrets 無し）のもと、`sanitizeEnvForRepoCode`（トークン・API キー除去）および `.git/config`・`.git/hooks` の改ざん復元を適用して実行されます。外部からランタイムやインストーラを取得する場合は、バージョン固定・チェックサム検証・公式パッケージの利用など、各リポジトリのセキュリティ基準に合わせて手順を構成してください。

### ブランチ命名と PR テンプレート

#### バージョン管理とリリース手順（SemVer・4 階層ブランチ）

- **SemVer 3 区分**: 各ラベルで Issue のバージョン影響度を表します（`setup-labels.sh` で作成されます。例: 現行 `1.0.0` → `patch`: `1.0.1` / `minor`: `1.1.0` / `major`: `2.0.0`）。`spec-writer` / `project-decomposer` / `review-judge` は以下の定義表を厳密に参照して判定し、迷う場合・省略・不正値は既定の `minor`（`version:minor`）として扱います。

| 区分 | ラベル | バージョン更新 | 定義・判定基準 |
| --- | --- | --- | --- |
| パッチ<br>(`patch`) | `version:patch` | `x.y.(z+1)` | 後方互換のある非破壊的変更<br>・バグ修正<br>・内部リファクタリング<br>・ドキュメント、テスト、文言のみの変更 |
| マイナー<br>(`minor`)<br>※既定値 | `version:minor` | `x.(y+1).0` | 後方互換のある機能追加 / サービス内部の非互換変更<br>・新機能の追加、公開仕様（設定項目・出力）の後方互換な追加<br>・サービス外部に影響しない内部構造や内部 IF / DTO のシグネチャ変更 |
| メジャー<br>(`major`) | `version:major` | `(x+1).0.0` | サービス外部での破壊的変更（後方互換を壊す変更）<br>・公開 API（エンドポイント等）や外部契約の削除・非互換変更<br>・利用者の設定キーや出力形式の削除・意味変更 |
- **4 階層ブランチ**: `develop` ← `feature/tag-<x.y.z>`（`branches.tag`、`{{VERSION}}` を含むパターン。既定 `feature/tag-{{VERSION}}`） ← 統合ブランチ（`branches.projectBase`、既定 `ai/project-<親>`） ← 子Issue の作業ブランチ（`branches.childIssue`、既定 `ai/issue-<子>`）。なお `feature/base-issue-<親>` / `feature/issue-<子>` は既定値ではなく、後述の設定例で指定するブランチ名の一例です。
- **tag ブランチの算出・再利用・繰り上げ**: 最新リリースタグに、対象 Issue の最大区分を適用して次バージョンを算出します。同一バージョンの tag ブランチがあれば再利用し、より大きな区分の Issue が加わったら新バージョンへ繰り上げます。
- **`develop` への直接マージ禁止**: 統合ブランチおよび単体 Issue ブランチは tag ブランチ経由でのみ `develop` に取り込みます（本リポジトリ自身では `.github/workflows/check-develop-base.yml` が `develop` 宛て PR の head ブランチを `^feature/tag-[0-9]+\.[0-9]+\.[0-9]+$` で機械検査し、`feature/tag-x.y.z` 以外のマージをブロックします。base ブランチ変更（`edited`）時にも起動し、base を `develop` 以外へ変更した場合は検査対象外として `SUCCESS` になり先に記録された失敗ステータスが上書きされ、`develop` へ変更した場合は従来どおり head を検査します）。
- **リリース PR は人間が判断**: tag ブランチ → `develop` のリリース PR は人間がレビューしてマージします。
- **本リポジトリの `develop` ブランチ保護（Rulesets 2 本構成）**: 本リポジトリ（`mamepon-developers/toheros`）では `refs/heads/develop`（`enforcement: active`）に対して役割を分離した 2 本の Ruleset を重ねて適用しています（既存のタグ保護 `protect-engine-tags` と併用）。
  - **`protect-develop-branch`（Bypass なし: `bypass_actors: []`）**: bot を含む一切の Bypass を認めず、ブランチ削除禁止（`deletion`）・force push 禁止（`non_fast_forward`）・直接 push 禁止（PR 経由必須: `pull_request` / `required_approving_review_count: 0`）・**Merge commit のみ許可**（`allowed_merge_methods: ["merge"]`。後述のリリースタグ付与コミット `C1` の SHA を書き換えずに `develop` の祖先履歴として保持するため）・必須ステータスチェック 4 本（すべて GitHub Actions `integration_id: 15368` 指定: `Require feature/tag-x.y.z head branch` / `lint` / `typecheck` / `test`）を強制します。
  - **`require-develop-review`（Repository Admin ロール `actor_id: 5` のみ `bypass_mode: "pull_request"`）**: PR 承認 1 件必須（`required_approving_review_count: 1`、`require_last_push_approval: false`、`allowed_merge_methods: ["merge"]`）を強制します。`toheros[bot]` が自動作成したリリース PR はメンテナーが通常どおり Approve してマージし、メンテナー自身が PR 作成者となって自己 Approve できない場合のみ承認要件だけを PR Bypass してマージします（`protect-develop-branch` に Bypass がないため、Admin であっても直接 push や必須チェック未通過でのマージはできません）。
- **本リポジトリのリリース手順（`feature/tag-X.Y.Z` 内で完結）**: リリース後の別 PR は作らず、1 本のリリース PR（`feature/tag-X.Y.Z` → `develop`）内でタグ作成とエンジン参照更新まで完結させます。
  1. **`C1` の確認**: `feature/tag-X.Y.Z` 上で収録変更および `README.en.md` の翻訳コミットが揃い、必須チェック 4 本（`Require feature/tag-x.y.z head branch` / `lint` / `typecheck` / `test`）が Green になったコミット（`C1`）を確認します。
  2. **`vX.Y.Z` タグ作成**: `C1` にリリースタグ `vX.Y.Z` を作成して push します。
  3. **`C2` でエンジン参照更新**: 同じ `feature/tag-X.Y.Z` ブランチ上で `node scripts/build-caller-templates.mjs --pin-engine <C1の40桁SHA> vX.Y.Z` を実行し、`templates/caller-repo/{shared,child,parent}/` 内のワークフロー元ファイル 11 本と本リポジトリの `.github/workflows/` 自己呼び出し 9 本の `uses:` を `@<C1の40桁SHA> # vX.Y.Z` に一括更新するコミット（`C2`）を積んで push し、必須チェック 4 本が Green になることを確認します（`require_last_push_approval: false` のため `C2` の push 後も `toheros[bot]` 作成 PR をメンテナー自身が Approve できます）。
  4. **Approve → Create a merge commit**: リリース PR を Approve（メンテナー作成 PR の場合のみ PR Bypass を使用）し、**Create a merge commit** で `develop` にマージします。
- **リリース手順書**: CHANGELOG の更新から GitHub Release の作成・既存タグへの遡及作成までの手順は [`docs/release.md`](./docs/release.md) を参照してください。

#### 使えるプレースホルダー

| プレースホルダー | 内容 | 使える場所 |
| :--- | :--- | :--- |
| `{{ISSUE_NUMBER}}` | Issue 番号（統合ブランチ・統合 PR では親Issue の番号） | `branches.{projectBase,issue,childIssue}`（**必須・ちょうど1回**）、すべての PR タイトル・本文 |
| `{{VERSION}}` | SemVer の次バージョン文字列（例: `2.6.0`） | `branches.tag`（**必須・ちょうど1回**）、リリース候補 PR 本文 |
| `{{ISSUE_TITLE}}` | Issue のタイトル（統合 PR では親Issue のタイトル） | すべての PR タイトル・本文 |
| `{{ISSUE_REFERENCE}}` | キーワード・番号（`issueKeyPrefix` 対応）・タイトルを結合した Issue 参照文字列（実装 PR: `Refs #<番号> <タイトル>`、統合 PR: `Closes #<親Issue番号> <タイトル>`） | 実装 PR・統合 PR 本文 |
| `{{HEAD_BRANCH}}` | PR の作業ブランチ名（統合 PR では統合ブランチ名、リリース候補 PR では tag ブランチ名） | PR タイトル、統合 PR・リリース候補 PR 本文 |
| `{{BASE_BRANCH}}` | PR のマージ先ブランチ名 | PR タイトル、統合 PR・リリース候補 PR 本文 |
| `{{PROJECT_OVERVIEW}}` | 親Issue の概要（`## 1. 概要・目的` / `## 概要` セクション。1500 文字で切り詰め） | 統合 PR 本文 |
| `{{SUB_ISSUE_LIST}}` | 統合ブランチに取り込まれた子Issue の一覧（`- Refs #<番号> <タイトル>`、番号順） | 統合 PR 本文 |
| `{{BASE_BRANCH_NOTE}}` | 子Issue の PR が統合ブランチ向けのときの補足（親Issue 番号つき）。それ以外は空 | Issue の実装 PR 本文 |
| `{{VERSION_LABEL}}` | リリース候補 PR のバージョン影響度ラベル（`version:major` / `version:minor` / `version:patch`） | リリース候補 PR 本文 |
| `{{INCLUDED_PR_LIST}}` | リリース候補ブランチに取り込まれた PR の一覧 | リリース候補 PR 本文 |

- **ブランチ名の検証ルール**: `branches.projectBase` / `branches.issue` / `branches.childIssue` は `{{ISSUE_NUMBER}}` をちょうど1回含み、展開後に有効な Git ブランチ名になる必要があります（違反時は既定値へフォールバックし、`childIssue` は `branches.issue` の値へ戻ります）。`branches.tag` は `{{VERSION}}` をちょうど1回含み、展開後に有効な Git ブランチ名になる必要があります（違反時は設定エラーになります）。
- **PR タイトル・本文のカスタマイズ対象**: `pullRequest.issue.titleTemplate` / `pullRequest.issue.bodyTemplatePath`、および `pullRequest.projectIntegration.titleTemplate` / `pullRequest.projectIntegration.bodyTemplatePath` で個別に設定できます。

#### 設定例: `feature/` 系のブランチ名にする

既定値は `ai/project-*` / `ai/issue-*` です。以下は `feature/` 系の名前に変更する場合の**例**です（既定値ではありません）。

```json
{
  "branches": {
    "projectBase": "feature/base-issue-{{ISSUE_NUMBER}}",
    "issue": "feature/issue-{{ISSUE_NUMBER}}"
  },
  "pullRequest": {
    "issue": {
      "titleTemplate": "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
      "bodyTemplatePath": ".github/toheros/pr-body.md"
    },
    "projectIntegration": {
      "titleTemplate": "TaskGroup #{{ISSUE_NUMBER}}: {{ISSUE_TITLE}}",
      "bodyTemplatePath": ".github/toheros/project-pr-body.md"
    }
  }
}
```

この設定では、親Issue #10 の統合ブランチは `feature/base-issue-10`、子Issue #11 の作業ブランチは `feature/issue-11` になります（`childIssue` 省略時は `issue` と同じパターンになります）。

#### Cross-Repo（親 Issue が別リポジトリにある場合）のブランチ運用と完了ロールアップ

親 `ProjectGroup` Issue と子 Issue が別リポジトリに分かれる Cross-Repo 構成では、次のとおり動作します。

- **子 Repo 側の再分解条件**: 子 Repo の Issue が `status:taskgroup` + `AI` で、かつ親が別リポジトリの場合に限り、子 Repo 側で 1 段階だけ再分解できます（孫 Issue のさらなる再分解は行いません）。
- **子 Repo 側のブランチ運用**: 子 Repo の `TaskGroup` は `feature/base-issue-<子 Repo の TaskGroup 番号>` を統合ブランチとして使い、その配下の子 Issue PR を積み上げます。親が別リポジトリの単体 Issue は、統合ブランチを介さず子 Repo のデフォルトブランチ向けの通常 PR になります。
- **親 Repo の状態集約・完了ロールアップ条件**: 親 Issue のステータスは全 Sub-issues（別リポジトリ分を含む）の状態から集約されます。1 つでも `Wait` があれば **`Wait`**（最優先）、全 Sub-issues がレビュー以降（`InReview` / `Release` / `Done`）に進んでおり未完了があれば **`InReview`**、1 つでも着手済み（`InProgress` 以降）があれば **`InProgress`**、すべて未着手（`Backlog` 等）または 0 件なら変更しません。全 Sub-issues が `Release` または `Done` になると完了と判定し、親 Repo に統合ブランチがある場合は統合 PR を作成（統合 PR のマージまで `Done` にはせず適切なステータスを維持）、統合ブランチがない場合は親が同一リポジトリ内に子を持つ `TaskGroup` / `ProjectGroup` なら **`Done`**、子が別リポジトリのみの親や `Task` なら **`Release`** に更新します（未完了の Sub-issue は `owner/repo#N` 形式の進捗リンクで一覧表示されます）。
- **対象外**: `CostDashboardLogic` の集計では Cross-Repo のロールアップは対象外です。
- **ワークフロートリガー連携**: 子 Repo 側で Sub-issue が `Release` または `Done`（`kanban-sync` 経由のラベル同期では `InProgress` / `InReview` / `Wait` も含む）に遷移すると（`approve-release` / `auto-merge-gate3` / `kanban-sync` / `deploy-and-loop`）、親 Repo 単体・`permission-actions: write` のみの短命トークンで親 Repo（`templates/caller-repo/shared/.github/workflows/board-sync.yml` 生成）の `board-sync.yml` を `workflow_dispatch`（`parent_issue_number` / `parent_repository`）起動し、親 Repo 側で排他ロック（`toheros-<親Repo>-issue-<親番号>`）のもと `advance-parent` ステージ（`STAGE_PARENT_ISSUE_NUMBER` / `STAGE_PARENT_REPOSITORY`）を実行します。

#### カスタム本文テンプレートの配置とフォールバック

- **相対パス指定**: `bodyTemplatePath` には導入先リポジトリのルートからの相対パス（例: `.github/toheros/pr-body.md`）を指定し、プレースホルダーを含む Markdown を配置します。
- **安全なフォールバック**: 絶対パス、`..` を含むパス、リポジトリ外へのシンボリックリンク、未存在・読み込み失敗時はエラーで停止せず、警告を出して内蔵テンプレート（`templates/github/pull-request/body.md` / `project-body.md`）を使用します。
- **Issue 参照の自動補完**: 本文に関連 Issue 参照が含まれない場合は先頭に自動付与されるため（実装 PR は `- Refs #<番号> <タイトル>`、統合 PR は `- Closes #<親Issue番号> <タイトル>`。タイトル省略時は番号のみ）、カスタムテンプレートでもチェック②や親Issue クローズが正常に動作します。

#### 統合 PR の本文構成とレビュアー

- **Issue・概要セクション**: `## Issue` 見出し配下に `- Closes #<親Issue番号> <タイトル>` を出力し、`## 概要` セクションに統合ブランチ → ベースブランチの説明、親Issue の概要（`{{PROJECT_OVERVIEW}}`）を出力します。
- **変更内容セクション**: 統合ブランチに取り込まれた子Issue の一覧（`{{SUB_ISSUE_LIST}}`）を番号順で列挙します。
- **レビューセクションと自動アサイン**: AI Review Gate と自動マージの対象外であり人間が Approve・手動マージする旨を明記し、`reviewers` のユーザーを自動でレビュアー指定します（指定失敗時も PR 作成は続行）。

#### `pr-review.yml` の起動条件

- **ラベル＋ブランチ名のハイブリッド判定**: スターターの `pr-review.yml` は `contains(github.event.pull_request.labels.*.name, 'AI') || startsWith(github.head_ref, 'ai/issue-')` を条件としており、`branches.*` を変更しても実装 PR に付く `AI` ラベルで起動し、`AI` ラベルの付かない統合 PR は対象外になります。
- **ラベル変更・旧スターター利用時の注意**: `aiLabel` を変更した場合は条件内の `'AI'` も同じ名前に合わせ、旧条件（`startsWith(github.head_ref, 'ai/issue-')` のみ）を使っている場合は上記の `if` 条件へ更新してください。

### 多言語化（i18n: `language`）

Issue / PR 本文テンプレート、エンジンが投稿する進行・保留・監査コメント、および Claude の自然文応答言語は、`.github/toheros.config.json` の統合キー `language` 1つで制御できます（スターター設定は `"language": "ja"`）。

| 正規値 | `{{OUTPUT_LANGUAGE}}` | 主な別名 |
| :--- | :--- | :--- |
| `ja` | `Japanese` | `ja-JP`, `Japanese`, `日本語` |
| `en` | `English` | `en-US`, `en-GB`, `English` |
| `zh-CN` | `Simplified Chinese` | `zh`, `zh-Hans`, `Chinese`, `Simplified Chinese`, `简体中文`, `中文` |
| `zh-TW` | `Traditional Chinese` | `zh-Hant`, `zh-HK`, `zh-MO`, `Traditional Chinese`, `繁體中文` |
| `es` | `Spanish` | `es-ES`, `es-MX`, `Spanish`, `Español` |
| `fr` | `French` | `fr-FR`, `fr-CA`, `French`, `Français` |
| `de` | `German` | `de-DE`, `German`, `Deutsch` |
| `ko` | `Korean` | `ko-KR`, `Korean`, `한국어` |
| `pt` | `Portuguese` | `pt-BR`, `pt-PT`, `Portuguese`, `Português` |

- **統合キー `language`（既定値 `"ja"`）**: 大文字小文字・前後の空白・`_` / `-` の違いを無視して上記 9 ロケールを解決し、Claude の出力言語（`{{OUTPUT_LANGUAGE}}`）と表示ロケールの両方を決定します（省略時は `Japanese` / `ja`。旧互換キー `locale` は v5.0.0 で廃止され無視されます）。
- **自由記述の言語名**: 上記表にない言語名（例: `"language": "Italian"`）は原文のまま `{{OUTPUT_LANGUAGE}}` に渡り、表示ロケール（定型文・内蔵テンプレート）は `en` にフォールバックします。
- **Claude の応答言語と統合 PR タイトル**: 全 9 種のプロンプトへ `{{OUTPUT_LANGUAGE}}` が渡され自然文応答がその言語になります（JSON キー名やコード識別子は不変）。また表示ロケールが `ja` 以外で統合 PR タイトル未指定の場合は英語の既定タイトルが使われます。
- **ロケール別テンプレートの配置**: 内蔵テンプレートは `templates/locales/<locale>/**`（英語版は `templates/locales/en/github/**` および `templates/github/en/**`）に配置されています。英語運用の導入先向け手動仕様テンプレートも `templates/caller-repo/{parent,child}/.github/ISSUE_TEMPLATE/task-spec.en.md`（および `templates/locales/en/caller-repo/.github/ISSUE_TEMPLATE/task-spec.md`）に用意しています。
- **本文テンプレートの解決優先順位（代替順: 指定ロケール → en → ja）**: ① `pullRequest.*.bodyTemplatePath` のカスタムテンプレート（最優先） → ② 指定ロケールの内蔵テンプレート（`templates/locales/<locale>/**` / `templates/github/<locale>/**`） → ③ 英語（`en`）内蔵テンプレート → ④ 既定の日本語（`ja`）内蔵テンプレート（`templates/github/**`）の順で解決します。

---

## 9. このリポジトリの開発

このリポジトリ（`mamepon-developers/toheros`）自身も、自分自身のワークフローとカンバンで自律運用（ドッグフーディング）しています。実運用設定の例として [`.github/toheros.config.json`](./.github/toheros.config.json) と [`CLAUDE.md`](./CLAUDE.md) をそのまま参照できます。

```bash
pnpm install --frozen-lockfile                        # 依存パッケージのインストール
pnpm lint:check                                       # Lint・フォーマット検査 (biome check .)
pnpm typecheck                                        # 型チェック (tsc --noEmit)
pnpm test                                             # 単体テスト (node --import tsx --test)
bash .github/scripts/smoke-test.sh                                  # スモークテスト一括実行
bash .github/scripts/setup-board.sh --role child --check-workflows  # カンバンのビルトイン Workflows 設定監査
bash .github/scripts/cost-dashboard.sh --role child --days 14       # 直近 14 日の Claude コスト集計ダッシュボード生成
pnpm build:cost-dashboard                                           # TypeScript (Logic層 + CLI) から .github/scripts/cost-dashboard.sh を再生成
pnpm build:templates                                                # 本リポジトリ共通 .github/** 12本を更新し dist/caller-repo/{parent,child} にスターター一式を生成
node scripts/build-caller-templates.mjs --check                     # 元ファイルとコミット済み生成物12本のバイト一致・未登録重複ファイルなしを非破壊検査
```

### スターター・自己呼び出しテンプレートの生成と編集手順

リポジトリ内の [`templates/caller-repo/{shared,child,parent}/`](./templates/caller-repo) には**重複コピーを一切置かず、20 個の静的元ファイルのみ**を保持しています。導入先スターター（親用 13 個・子用 18 個）および本リポジトリが共通利用する 12 個（呼び出しワークフロー 9 本・`setup-board.sh`・`cost-dashboard.sh`・`.github/ISSUE_TEMPLATE/config.yml`）の計 **43 出力**は、[`scripts/build-caller-templates.mjs`](./scripts/build-caller-templates.mjs) の単一マニフェスト定義（`CALLER_TEMPLATE_MANIFEST`、全 21 エントリ：`templates/caller-repo/` の 20 個＋`scripts/cost-dashboard/main.ts` からの直接 esbuild バンドル 1 エントリ）からヘッダーなしで生成します（GitHub Actions の実行に必要な本リポジトリ `.github/**` の 12 個のみコミットし、親・子スターター一式は `dist/caller-repo/{parent,child}` または `--role <parent|child> --out <dir>` へオンデマンド出力します）。

- **編集手順（生成物の直接編集禁止）**:
  1. 本リポジトリの生成対象出力（`.github/workflows/{issue-write-spec,...}.yml` 等 12 個）を直接編集せず、`templates/caller-repo/{shared,child,parent}/` 内の対応する元ファイルを編集します（`cost-dashboard.sh` は `scripts/cost-dashboard/`・`src/logic/implement/CostDashboard*.ts` を編集します）。
  2. `pnpm build:templates`（`node scripts/build-caller-templates.mjs`）を実行すると、本リポジトリの `.github/**` 12 個が更新され、あわせて `dist/caller-repo/{parent,child}`（`.gitignore` 対象）に親・子スターター一式が出力されます。
  3. リリース手順 `C2` でエンジンの固定 SHA を更新する際は、`node scripts/build-caller-templates.mjs --pin-engine <40桁SHA> vX.Y.Z` を実行すると元ファイル 11 本と本リポジトリの `.github/workflows/` 9 本（および `dist/caller-repo`）が一括更新されます（`.github/dependabot.yml` でも `mamepon-developers/toheros*` を除外し、生成物のみの単独書き換えを防いでいます）。
  4. `pnpm test`（`tests/caller-template-generator.test.ts`）が作業ツリーを書き換えずに全出力とのバイト一致と `templates/caller-repo/` への重複ファイル混入なしを検査し、不整合があれば該当パスを表示して失敗します。

| 分類 | 元ファイル | 出力先 | 件数・備考 |
| :--- | :--- | :--- | :--- |
| **3 者すべて同一**<br>（親用・子用・toheros） | `shared/.github/ISSUE_TEMPLATE/config.yml`<br>`shared/.github/scripts/setup-board.sh`<br>`shared/.github/workflows/{board-sync,issue-write-spec}.yml`<br>`scripts/cost-dashboard/main.ts`（`esbuild` 直接生成） | `parent` / `child` / `toheros` | 元 5 エントリ → 出力 15 個（うち workflow 2 本は「親用＝子用 10 個」と「子用＝toheros workflow 9 個」の重複部分） |
| **親用と子用で同一** | `shared/.github/ISSUE_TEMPLATE/{task-spec.md,task-spec.en.md}`<br>`shared/.github/scripts/{setup-labels,smoke-test}.sh`<br>`shared/CLAUDE.md` | `parent` / `child` | 元 5 個 → 出力 10 個（上記 5 個と合わせて親用・子用で同一のファイルは計 **10 個**） |
| **子用と toheros で同一** | `child/.github/workflows/{issue-implement,pr-auto-merge,pr-review,pr-revise,release-deploy,release-promote}.yml` | `child` / `toheros` | 元 6 個 → 出力 12 個（3 者同一の 2 本＋下記 `child` 版 `issue-decompose-project.yml` と合わせて子用・toheros 同一 workflow は計 **9 個**） |
| **1 つしかない** | `parent/.github/workflows/issue-decompose-group.yml` | `parent` | 元 1 個 → 出力 1 個（親スターター専用。子スターター単体専用のファイルは 0 個） |
| **同名で差分あり** | `parent/.github/workflows/issue-decompose-project.yml`（→ `parent`）<br>`child/.github/workflows/issue-decompose-project.yml`（→ `child` / `toheros`）<br>`parent/.github/toheros.config.json`（→ `parent`）<br>`child/.github/toheros.config.json`（→ `child`） | 役割別の出力先 | 2 組（元 4 個 → 出力 5 個）。独自置換構文を入れず有効な YAML / JSON として出力先別に保持 |
| **生成対象外** | `.github/workflows/reusable-*.yml`（10 本）<br>`.github/actions/*/action.yml`（4 本）<br>`.github/workflows/{check-develop-base,check-release-version,lint,release,test,translate-readme,typecheck}.yml`（7 本）および `.github/dependabot.yml`<br>ルート `CLAUDE.md`・`.github/toheros.config.json`・`.github/scripts/{smoke-test,setup-labels}.sh`・`.github/ISSUE_TEMPLATE/task-spec.md`（5 本）<br>`templates/{github,locales}/**` | なし（直接管理） | `reusable-*` と `actions/*` はエンジン本体、CI / Release / 翻訳 7 本と `dependabot.yml` は toheros 固有 CI（Dependabot 更新対象）、ルート `CLAUDE.md` 等 5 本は toheros 自身のプロダクト固有設定、`templates/{github,locales}/**` は実行時描画用テンプレートのため対象外 |

- **並列 CI ワークフローと `develop` Rulesets**: Push / Pull Request 時には [`.github/workflows/lint.yml`](./.github/workflows/lint.yml)（チェック名: `lint`）・[`.github/workflows/typecheck.yml`](./.github/workflows/typecheck.yml)（`typecheck`）・[`.github/workflows/test.yml`](./.github/workflows/test.yml)（`test`）の 3 本が並列で自動実行されます。加えて `develop` 宛ての Pull Request では [`.github/workflows/check-develop-base.yml`](./.github/workflows/check-develop-base.yml)（チェック名: `Require feature/tag-x.y.z head branch`）が head ブランチ名を検査し、`feature/tag-<x.y.z>`（`v` なし SemVer）以外の直接マージを拒否します。これら 4 本のチェックは `refs/heads/develop` 対象の Ruleset `protect-develop-branch`（Bypass なし・直接 push / force push / 削除禁止・Merge commit のみ許可）で Required status checks（`integration_id: 15368`）として強制され、あわせて `require-develop-review`（承認 1 件必須・Repository Admin の PR Bypass のみ許可）によりレビュー記録を残します（詳細は[「バージョン管理とリリース手順」](#バージョン管理とリリース手順semver4-階層ブランチ)参照）。

### README の自動翻訳

`README.en.md` は [`.github/workflows/translate-readme.yml`](./.github/workflows/translate-readme.yml)（`TranslateReadmeHandler` / `prompts/translate-readme.md`）が、リリース候補ブランチ（`feature/tag-*`）への push で `README.md` が変更されたときに自動翻訳して同ブランチへコミット更新します（通常の差分翻訳は軽量プロファイル `sonnet` + `--effort low` + `maxTurns: 15`、初回全文翻訳のみ `middle` プロファイルで実行します。`develop` への直接 push は行わず、リリースタグ `vX.Y.Z` 時点ですでに最新の `README.en.md` が含まれます）。**`README.en.md` は手動で編集せず、`README.md`（日本語版）だけを更新してください。**

---

## 10. ライセンス

[Apache License 2.0](./LICENSE)
