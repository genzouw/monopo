# コントリビューションガイド (Contributing Guidelines)

monopo (モノポ) プロジェクトへのご関心、ありがとうございます！
皆様からのコントリビューション（バグ報告、機能追加、ドキュメント改善など）を歓迎します。

以下のガイドラインに沿ってプロジェクトにご協力ください。

## 開発環境のセットアップ

本プロジェクトはパッケージマネージャーとして **必ず `bun` を使用してください**。`npm` / `yarn` / `pnpm` は使用しないでください。Bun は v1.4.4 以上が必須です。Node.js は v22 (LTS) 以上を推奨します。なお、`bun.lock` の脆弱性は OSV-Scanner の結果（Code scanning）で確認しています。`bun audit` は推移的依存の脆弱性で失敗するため、CI では実行していません。

```bash
# 依存関係のインストール
bun install

# 開発サーバーの起動
bun run dev
```

## 依存パッケージの追加と更新

リポジトリ直下の `bunfig.toml` の設定により、`bun add` / `bun update` は公開から 3 日（259200 秒）未満の版を選びません。直接依存と推移的依存の両方が対象です。乗っ取られたアカウントから公開された悪意のある版が、取り下げられる前に入ることを避けるためで、Renovate の `minimumReleaseAge` と同じ基準です。ただし、`bunx` が未インストールのパッケージを取得する場合には適用されません。

### 週 1 回の `bun.lock` 更新 PR

Renovate は毎週月曜に `bun.lock` を作り直し、`package.json` の範囲内で依存を更新する PR（`chore(deps): lock file maintenance`）を出します。この PR は draft で作られます。auto-merge にせず、`Visual (Playwright screenshots)` の結果を確認してから Ready for review にして、手動でマージしてください。`Visual` は必須チェックではないため、auto-merge にすると結果を待たずにマージされることがあります。比較が失敗した場合は、差分が意図どおりかを確認してから、`Update Screenshots` ワークフローを PR のブランチを選んで実行し、基準画像を撮り直してコミットします（手順は [README](./README.md) の `test:e2e:visual` を参照）。画像をコミットすると Renovate はそのブランチを自動で rebase しなくなるため、以後の追従は手作業になります。

### 公開から 3 日未満の版が必要な場合

脆弱性の修正版を 3 日待たずに入れる場合などは、版を限定して待機期間の対象から外します。Renovate の脆弱性修正 PR で `bun.lock` の更新が失敗した場合は、その PR のブランチで次の手順を実行してください。

1. `bunfig.toml` の `[install]` に `minimumReleaseAgeExcludes = ["<パッケージ名>@<版>"]` を追加します。パッケージ名だけを書くと全版が対象外になるため、必ず版を指定してください。
2. 対象のパッケージを解決し直します。`bun install` は、`bun.lock` の版が `package.json` の指定を満たす限り版を変えないため、この手順には使いません。
   - 直接依存は `bun add <パッケージ名>@<版>` を実行します（開発用の依存は `-d` を付けます）。`package.json` の指定に `^` や `~` が付いている場合は、`<パッケージ名>@^<版>` のように同じ記号を付けます。
   - `package.json` の `overrides` にも載っている直接依存（`vite` など）には、`bun add` を使いません。`bun add` は `overrides` の指定を書き換えないため、`bun.lock` の版が変わらない場合があります。`overrides` と `dependencies` / `devDependencies` の指定を両方とも必要な版に書き換えてから（`^` や `~` は残します）、`bun install` を実行します。版を上げる場合は `bun.lock` の版が新しい指定を満たさないため、`bun install` で解決し直されます。
   - 推移的依存は `bun update <パッケージ名>` を実行します。
   - `bun.lock` の版より低い版に切り替える場合は、`^` や `~` を付けた指定を `bun.lock` の版が満たすことがあり、版が下がりません。次のように、いったん版を固定して解決し直します。
     - 直接依存は、`dependencies` / `devDependencies`（`overrides` にも載っていれば両方）の指定を `^` や `~` を付けない `<版>` に書き換えて `bun install` を実行します。その後、記号を付けた指定に戻して、もう一度 `bun install` を実行します。
     - 推移的依存は、`overrides` に `"<パッケージ名>": "<版>"` を追加（既にあれば書き換え）して `bun install` を実行します。その後、`overrides` を元に戻して、もう一度 `bun install` を実行します。
3. 別のパッケージが `blocked by minimum-release-age` で止まった場合は、新しく公開された推移的依存が掛かっています。`bun info <パッケージ名> time` で版と公開時刻を確認し、問題がなければその版も除外に追加して、手順 2 を繰り返します。
4. `bun why <パッケージ名>` を実行し、`bun.lock` の版が必要な版に変わったことを確認します。推移的依存の版が変わらず、必要な版が親パッケージの要求範囲（`bun why` の `requires`）の外にある場合は、次のように対処して、もう一度確認します。
   - 必要な版を受け入れる版の親パッケージがあれば、親パッケージを手順 2 の方法で更新します。
   - そのような版がなければ、`package.json` の `overrides` に `"<パッケージ名>": "^<版>"` を追加して `bun install` を実行します。この指定は同じ名前の依存すべてに適用されます。ほかの依存元の版を変えたくない場合は、キーを `"<親パッケージ名>><パッケージ名>"` にします。
5. `bunfig.toml`、`bun.lock`、変更した場合は `package.json` をコミットします。
6. 除外した版がすべて公開から 3 日を過ぎたら、除外を削除します。
7. 手順 4 で `overrides` に指定を追加した場合は、親パッケージが必要な版を受け入れるようになったら、親パッケージを更新して追加した指定を削除し、`bun install` を実行して `bun why` で版を確認します。親パッケージの更新前に指定を削除すると、旧版に戻ります。

人がコミットを追加したブランチは Renovate が自動で rebase しなくなるため、以後の追従は手作業になります。

## コーディング規約とプロジェクトルール

コードの品質と一貫性を保つため、以下のルールに従ってください：

1. **名称に関する注意 (重要)**
   - 商標上の理由により、UI、ドキュメント、ファイル名、ローカルストレージのキーなど、リポジトリ全体で必ず「**monopo**」または「**モノポ**」という名称を使用してください。（「monopoly」や「モノポリ」は使用厳禁です）
2. **コンポーネントの使用**
   - インタラクティブな要素（ボタンなど）には、生HTMLの `<button>` ではなく、必ず共通コンポーネントである `<Button>` (`src/components/common/Button.tsx`) を使用してください。これによりスタイルとアクセシビリティが一貫します。
3. **アクセシビリティ**
   - 新しいコンポーネントやインタラクティブ要素を追加する際は、キーボード操作の対応や適切な `aria-label` の設定など、アクセシビリティに配慮してください。
4. **スタイリング**
   - スタイリングには CSS Modules を使用してください。グローバルなCSSの追加は避け、各コンポーネントごとのモジュールファイルで定義してください。

## 変更の検証 (テストとリント)

プルリクエストを作成する前に、変更が既存の機能を壊していないこと、またコーディング規約に沿っていることを確認してください。

```bash
# コードのフォーマット
bun run format

# 静的解析 (Lint)
bun run lint

# TypeScriptの型チェック
bun run typecheck

# テストの実行
bun run test
```

fast-check のプロパティテストはシードを固定して実行します。定期実行（`property-explore`）が失敗したときは、ログのメッセージで手順を分けます。

`Property failed after <回数> tests` は反例が見つかった失敗です。ログのシードと定期実行と同じ実行回数を渡すと反例を再現できます。コマンドは `FC_SEED=<ログの seed> FC_NUM_RUNS=<実行回数> bun run test .property.test --testTimeout=<タイムアウト>` です。実行回数とタイムアウトには、`.github/workflows/property-explore.yml` の `explore` ジョブが渡している `FC_NUM_RUNS` と `--testTimeout` の値を使ってください。実行回数を省くと 100 回で止まり、101 回目以降で見つかった反例に届きません。

`Property interrupted after <回数> tests` は、時間の上限（`FC_TIME_LIMIT_MS`）で探索を打ち切った失敗で、反例ではありません。上のコマンドは上限を指定しないため、成功することがあります。上限はテストごとの探索にかかります。上のコマンドに `--reporter=verbose` を足して実行し、打ち切られたテストの所要時間を `explore` ジョブの `FC_TIME_LIMIT_MS` と比べてください。処理時間は実行環境で変わるため、手元が上限内でも CI では超えることがあります。

すべてのチェックとテストが通過することを確認してからコミットを行ってください。

テストを追加したら `bun run test:coverage` も実行してください。カバレッジが閾値を上回ると `vite.config.ts` の `coverage.thresholds` が自動で引き上げられるので、更新された閾値もあわせてコミットしてください。CI（環境変数 `CI` が設定された環境）では閾値を書き換えません。

## プルリクエスト (PR) の作成手順

1. リポジトリをフォークし、ローカルにクローンします。
2. 作業用の新しいブランチを作成します。（例: `feature/add-new-board-space`, `fix/dice-roll-bug`）

   ```bash
   git checkout -b feature/your-feature-name
   ```

3. 変更を加え、コミットします。コミットメッセージは [Conventional Commits](https://www.conventionalcommits.org/ja/v1.0.0/) 形式（`type(scope): subject`、例: `fix(setup): セットアップ画面を修正`）でわかりやすく簡潔に記述してください。commit-msg フックの commitlint（設定: `commitlint.config.js`）が形式を検査し、違反するとコミットが失敗します。
4. フォークしたリポジトリにプッシュします。

   ```bash
   git push origin feature/your-feature-name
   ```

5. 本リポジトリに対してプルリクエストを作成します。
6. PRを作成する際は、テンプレート（`.github/PULL_REQUEST_TEMPLATE.md`）に沿って必要な情報を記入してください。

## セキュリティに関する報告

セキュリティ上の脆弱性を発見した場合は、公開のIssue等で報告せず、リポジトリの管理者宛に直接ご報告いただくようお願いいたします。詳細は `SECURITY.md` を参照してください。

### ローカル環境での漏洩防止 (Secret Leak Prevention)

本プロジェクトでは、API キーや環境変数などの秘密情報が誤って公開リポジトリへコミットされるのを防ぐため、以下の対策を設けています。詳細は `SECURITY.md` をご確認ください。

- **gitleaks の必須化**: コミット時に pre-commit および commit-msg フックでローカルスキャンを行います（ソースコードおよびコミットメッセージを検査します）。事前に `gitleaks` をインストールしてください。なお commit-msg フックでは、gitleaks の前に commitlint によるコミットメッセージ形式の検査も行います。
- **エディタの安全設定**: `.vscode/settings.json` により、`.env` や鍵ファイル、AI エージェントの作業ディレクトリ（`.cursor/`, `.claude/` など）およびログファイル等を検索・ファイルツリーから除外し、画面共有時や AI による自動読み込みによる漏洩を防いでいます。
- **.gitattributes 保護**: 秘密情報ファイルの差分表示をブロック (`-diff`) しています。
- **`pre-commit` の必須化**: さらなる検証のため、`pre-commit` framework を利用しています。`gitleaks` と同様にインストールが**必須**であり、未インストールの場合はコミットがブロックされます。ローカル環境に `pre-commit` をインストールしてください (`pip install pre-commit` または `brew install pre-commit`)。**`pre-commit install` は実行しないでください**。本プロジェクトでは Husky が `.git/hooks/pre-commit` を管理しており、Husky から `pre-commit run` を呼び出す構成になっています。`pre-commit install` を実行すると Husky フックが上書きされ、競合が発生します。
  - **Docker が必須（`actionlint-docker`）**: `.github/workflows/` 配下のファイルを変更してコミットする場合、`actionlint-docker` フック（内部に同梱された `shellcheck` / `pyflakes` と連携）が Docker イメージとして実行されます。事前に Docker（Docker Desktop 等）を起動しておいてください。Docker が起動していないとコミット時にこのフックが失敗します。詳細は `SECURITY.md` を参照してください。

---

ご不明な点があれば、Issueでお気軽にご質問ください！

## コスト方針 (Cost Policy) — 最重要

本プロジェクトは公開 OSS であり、**CI/CD および自動化ワークフローに組み込んでよいのは、公開 OSS リポジトリで完全無料 (課金が一切発生しない) な SaaS / AI / ツールのみ** です。

- LLM プロバイダの API キー (`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` 等) や従量課金の検索 API キー (`TAVILY_API_KEY` / `EXA_API_KEY` 等) を GitHub Secrets に登録し、CI から呼び出す構成の追加は **禁止** です。
- 「無料枠に収まる前提」での従量課金 API 利用も禁止です。レート制限超過で課金が始まる構造そのものを禁止しています。
- 有料プラン / 有料トライアル / クレジットカード登録を必要とするサービスの導入も禁止です。
- 開発者個人のローカル環境で、自分の負担で AI ツールを使うことは問題ありません。禁止しているのは CI/CD への組み込みです。

このポリシーに反する Pull Request は、内容の良し悪しにかかわらずクローズされます。例外を検討したい場合は PR ではなく Issue で提案してください。
完全な規範は [AGENTS.md](AGENTS.md) を参照してください。
