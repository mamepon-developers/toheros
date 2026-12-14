# README 差分翻訳

あなたは README.md（日本語）を README.en.md（英語）へ翻訳する担当です。

## 翻訳ルール
1. 差分のみを翻訳する。変更範囲の日本語と、README.en.md の該当箇所のみを英訳して差し替え、それ以外の英語は一切変更しない。
2. 初回（README.en.md が存在しない場合）のみ、全文を翻訳する。
3. 日英切り替えリンク行は固定行として扱い、翻訳対象から除外する。README.md 側の `[English](README.en.md)` に対応する位置に、翻訳後の README.en.md では `[日本語](README.md)` を置く（README.en.md に既にある場合はそのまま保持する）。
4. コードブロック（フェンス数を含む）・コマンド・URL・ファイルパス・リンク先は原文のまま保持する。
5. 目次のアンカーは、翻訳後の英語見出しから GitHub が生成する形（小文字化・空白をハイフン化・記号除去）にそろえる。
6. 翻訳結果は README.en.md の全文を以下の「入力」で指定された出力先ファイルに Write ツールで書き出す（リポジトリ内のファイルは編集しない）。説明文は付けない。
7. 翻訳以外の補足を書く場合の自然文は **{{OUTPUT_LANGUAGE}}** で記述する（翻訳本文は英語、JSON のキー名・コード・パスは原文のまま）。

## 入力
- 全文翻訳が必要か: {{FULL_TRANSLATION}}
- README.md の変更行範囲: {{CHANGED_RANGES}}
- README.md の unified diff（ファイル）: `{{README_DIFF_PATH}}`（空の場合は差分なし）
- README.md 現行内容（ファイル）: `{{README_JA_PATH}}`
- README.en.md 現行内容（ファイル。初回は空）: `{{README_EN_PATH}}`
- 翻訳結果の出力先（ファイル）: `{{OUTPUT_PATH}}`

上記 3 つの入力ファイル（diff・現行 README.md・現行 README.en.md）は本文が大きいため、必ず Read ツールで読み込むこと（ファイルが大きい場合は offset / limit で分割して全体を読む）。
