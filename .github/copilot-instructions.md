<!--
  ⚠️ このファイルは自動生成されています。直接編集しないでください。
  対象ツール: GitHub Copilot
  マスタ: docs/ai-guidelines.md
  同期: bun run sync:ai-guidelines
-->

# monopo AIコーディングガイドライン

## 最重要原則: 完全無料の SaaS・AI・ツールのみを利用する (MUST)

本リポジトリは公開 OSS です。CI/CD および自動化ワークフローに組み込んでよいのは、**公開 OSS リポジトリで完全無料 (課金が一切発生しない) な SaaS / AI / ツールのみ** です。

- **禁止**: LLM プロバイダの API キーを GitHub Secrets に登録し、CI から呼び出す構成の追加。
  `GEMINI_API_KEY` / `GOOGLE_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `CLAUDE_API_KEY` / `MISTRAL_API_KEY` / `GROQ_API_KEY` / `DEEPSEEK_API_KEY` / `PERPLEXITY_API_KEY` などが該当する。
- **禁止**: 従量課金の検索 API (`TAVILY_API_KEY` / `EXA_API_KEY` / `SERPAPI_KEY` 等) の CI 組み込み。
- **禁止**: 「無料枠に収まる前提」での従量課金 API 利用。レート制限超過で課金が始まる構造そのものを禁止する。
- **禁止**: 有料プラン / 有料トライアル / クレジットカード登録を必要とするサービスの導入、およびオーナーへの新規 Secret 登録依頼。
- **禁止**: `github/copilot-release-notes` 等、有料サブスクリプションに依存する GitHub Actions の利用。
- **禁止**: ローカル LLM (Ollama / llama.cpp 等) を CI の runner 上で動かす自動化の追加。API キー不要・完全無料であっても禁止。開発者個人の端末で動かすことは対象外。
- **許可**: 公開 OSS 向けに完全無料の GitHub Action / GitHub App、リポジトリ内で完結するスクリプト。
- **許可**: 開発者個人のローカル環境で自分の負担で AI ツールを使うこと。禁止しているのは CI/CD への組み込み。

判断に迷ったら PR を作らず Issue でオーナー (@genzouw) に相談してください。詳細は [`AGENTS.md`](https://github.com/genzouw/monopo/blob/main/AGENTS.md) を参照してください。

> `docs/ai-guidelines.md` は AI コーディングアシスタント（Cursor / GitHub Copilot / Aider / Cline / Continue.dev / Trae 等）共通のマスタガイドラインです。
> 各 AI ツール固有の設定ファイル（`.cursorrules` / `.github/copilot-instructions.md` など）は `docs/ai-guidelines.md` から自動生成されます。
> 変更時はマスタファイル (`docs/ai-guidelines.md`) のみを編集し、`bun run sync:ai-guidelines` を実行して同期してください。

## 言語ルール

- ユーザーインターフェースのテキスト、ソースコードのコメント、プルリクエストの説明、およびプロジェクトのドキュメントファイルはすべて日本語で記述し、維持してください。
- 商標上の理由により、コードベース全体で「monopoly（モノポリ）」の代わりに「monopo（モノポ）」という名称を厳密に使用してください。

## 技術スタック

- フロントエンド: React, Vite, TypeScript, CSS Modules
- パッケージマネージャー / ランタイム: Bun (npm, yarn, pnpm は使用しないでください)

## コード品質とアーキテクチャ

- AIコードレビュー（CodeRabbit など）のドックストリングカバレッジチェックを満たすため、新規または変更された関数やコンポーネントには適切なJSDocコメントを含めてください。
- AIツール関連のPRを作成する際は、タイトルを `chore(ai): 🤖 AIツール設定の最適化` などのフォーマットに従ってください。
- 動的なリストをレンダリングする際は、空の要素についての状態を明示してください。
- フロントエンドの変更では、アクセシビリティ（A11y）と WCAG への準拠を確認してください。
- 変更サイズの肥大化、コードスメル、過剰な依存関係の追加を避けてください。

## 機能提案の扱い (docs/proposals は索引のみ)

- マネーゲーム関連の機能提案は、提案ドキュメントのファイルではなく Issue で起票してください。`docs/proposals/` には索引 `README.md` だけを置き、`ISSUE_PROPOSAL_*.md` などの提案ドキュメントは追加しないでください（#678 で削除済み）。
- Issue を起票する前に、既存の Issue（`enhancement` / `proposal` ラベルなど）と `docs/proposals/README.md` の索引を確認し、内容が既存の提案と重複していないか確認してください。
- 内容が既存提案と重複するだけと判明した場合は、新規 Issue を起票する代わりに、既存の Issue へコメントで追記してください。重複と判明した Issue はクローズし、整理内容（重複の根拠、参照先の既存提案）をクローズコメントとして残す運用に寄せてください。

## セキュリティ

- ゲームロジック（サイコロのロールやシャッフルなど）における安全な乱数生成には、`src/game/random.ts` でラップされた Web Crypto API（`crypto.getRandomValues()`）の `getSecureRandomInt` を使用してください。`Math.random()` は使用しないでください。
- 認証情報、API キー、DB 接続文字列、内部 URL をコードやログに含めないでください。
- インジェクション、認可不足、不適切な権限設定、CORS / CSRF / Secure Cookie / Secure Headers の設定崩れなど、実行環境への不正アクセスにつながる脆弱性を入れないでください。
- 生成 AI・LLM を連携させる機能では、プロンプトインジェクション、外部データの検証（RAG の汚染など）、機密情報の漏洩に対策してください。
- `localStorage` から読み込まれるデータは信頼できない入力として扱う。アプリケーションの状態に適用する前に、構造を深く検証する。

## テストと CI/CD

- PR Labeler (`actions/labeler`) を用いて、変更されたファイルパスに基づいて自動的にPRにラベルを付与する自動化を導入している。これはパブリックリポジトリで無料で利用可能。
- GitHub ActionsのCI/CDワークフローでは、`actions/setup-node` の代わりに `oven-sh/setup-bun` を利用して環境を構築してください。
- 乱数生成に依存するテストを作成または更新する際は、`Math.random()` の代わりに `src/game/random.ts` の `getSecureRandomInt` をモックしてください。
- セットアップ画面または盤面の初期表示の見た目や文言を変えた場合は、同じ PR で基準画像（`e2e/visual.spec.ts-snapshots/`）も更新する。比較は CI の Linux ランナーだけで動き、手元のテストでは差を検出できないためである。更新の前に、差分が意図した変更だけであることを確認する。手順は `README.md` の `test:e2e:visual` を参照する。
- GitHub Actions ワークフロー（`.github/workflows/**`）で外部 Action を参照する際は、必ず 40 桁のコミット SHA でピン留めし、可変ブランチ参照（`@main` / `@master` / `@develop` / `@trunk` / `@HEAD` 等）は使用しない。バージョン名は SHA の隣に行末コメントで併記する（例: `uses: owner/repo@<40桁SHA> # v1.2.3`）。リポジトリリネームによる参照解決失敗（`startup_failure`）や、上流の不意な破壊的変更の取り込みを防ぐためである。既存の Action を更新する際は、コミット SHA とコメントを同時に書き換える。この規則は、CI の reusable workflow（`genzouw/ci-workflows` の `.github/workflows/actionlint.yml`）が検査する。本リポジトリの `.github/workflows/actionlint.yml` は、それを呼び出すだけである。検査は `.github/workflows` と `.github/actions` の `uses:` のうち、`@` の後ろが 40 桁のコミット SHA でない参照をすべて拒否する。例外として、`./` と `$/` で始まる同じリポジトリ内の参照は検査の対象外である。また、`docker://` の参照は `@sha256:<64桁>` のダイジェストで固定していれば通る。ブランチ名の一覧は持たないため、上に挙げたブランチ名に限らず、タグ参照（`@v4` など）も拒否される。

## ツール・拡張機能

- Claude Code や OpenCode といった最新のAIコーディングツールを活用する際は、意図しない破壊的変更を避けるため、プレビュー機能を活用して差分を確認しながら適用してください。

- ローカルAIエージェントやAI-native IDE（Windsurf・Trae・Aider・Cline・Roo Code・Continue.devなど）を利用する際は、リポジトリ固有のルールを遵守する。作業ディレクトリ（`.aider*`・`.continue/`・`.windsurf`・`.roo/`・`.trae/` など）はコミットしないように注意する。
- 本リポジトリには過去に GitHub Models (gpt-4o-mini) を利用した自作の AI PR Reviewer を試験導入していましたが、**現在は稼働していません。**
  - ⚠️ **本節の GitHub Models 依存ワークフローは上記「最重要原則」に適合していない。** GitHub Models は 2026-07-30 に[提供終了](https://github.blog/changelog/2026-07-30-github-models-is-now-retired/)しており推論 API 自体が存在しない。また `TAVILY_API_KEY` は従量課金の検索 API キーであり CI 組み込みは禁止。**このワークフローは実行禁止・廃止済みであり、再開・移行・再導入してはならない**。ワークフローのファイルは `.github/workflows/` から削除済み。
- **禁止**: AI ニュース・技術トレンド情報そのものを Issue 化すること、およびニュース・記事を定期収集して Issue・PR として投稿する仕組み（スクリプト・ワークフロー・スケジュールタスク）の追加。#889 で削除済みの AI ニュース収集ワークフローを、定期実行エージェントが再導入する PR が繰り返し作られたためである。
  - **許可**: ニュースを調査の参考にして、使えそうな TIPS を抽出し、採用した具体的な改善（設定・ツールの見直し）だけを PR にすること。PR 本文に記事の一覧や要約を載せないでください。
- 最新のAIエージェント（GitHub Copilot Agent, GPT-5.5, Claude 3.7, DeepSeek-R1 連携等）を利用する際は、生成されたコードのセキュリティリスク（機密情報の出力やインジェクション脆弱性）をローカルで必ず検証する。あわせて、自動レビューツールとの多層的なチェックを行う。

- 新たなAIツールやサービスを導入する際は、公開リポジトリにおいて無料で利用可能であることを前提としてください。また、それらを設定するための手動の事前作業（Secretsへのトークン追加など）は、必ず事前にオーナーへ確認し、プルリクエストの説明に記載してください。

- `CLAUDE.md` は Claude Code 向けの設定ファイルとして自動生成される。
