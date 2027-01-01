# コントリビューションガイド (Contributing Guidelines)

monopo (モノポ) プロジェクトへのご関心、ありがとうございます。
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

1. `bunfig.toml` の `[install]` に `minimumReleaseAgeExcludes = ["<パッケージ名>@<版>"]` を追加する。パッケージ名だけを書くと全版が対象外になるため、必ず版を指定する。
2. 対象のパッケージを解決し直す。`bun install` は、`bun.lock` の版が `package.json` の指定を満たす限り版を変えないため、この手順には使わない。
   - 直接依存は `bun add <パッケージ名>@<版>` を実行する（開発用の依存は `-d` を付ける）。`package.json` の指定に `^` や `~` が付いている場合は、`<パッケージ名>@^<版>` のように同じ記号を付ける。
   - `package.json` の `overrides` にも載っている直接依存（`vite` など）には、`bun add` を使わない。`bun add` は `overrides` の指定を書き換えないため、`bun.lock` の版が変わらない場合がある。`overrides` と `dependencies` / `devDependencies` の指定を両方とも必要な版に書き換えてから（`^` や `~` は残す）、`bun install` を実行する。版を上げる場合は `bun.lock` の版が新しい指定を満たさないため、`bun install` で解決し直される。
   - 推移的依存は `bun update <パッケージ名>` を実行する。
   - `bun.lock` の版より低い版に切り替える場合は、`^` や `~` を付けた指定を `bun.lock` の版が満たすことがあり、版が下がらない。次のように版を固定して解決し直し、低い版が必要な間は固定したままにする。範囲指定に戻すと、`bun.lock` を作り直したときに、避けた版が再び選ばれることがある。
     - 直接依存は、`dependencies` / `devDependencies`（`overrides` にも載っていれば両方）の指定を `^` や `~` を付けない `<版>` に書き換えて `bun install` を実行する。
     - 推移的依存は、`overrides` に `"<パッケージ名>": "<版>"` を追加（既にあれば書き換え）して `bun install` を実行する。この指定は同じ名前の依存すべてに適用され、ほかの依存元が要求する版も置き換わる。`bun why` の `requires` で各依存元の要求範囲を確認する。置き換えたくない依存元がある場合は、キーを `"<親パッケージ名>><パッケージ名>"` にする。`"<パッケージ名>"` の指定が既にある場合は書き換えずに残し、親を指定したキーを追加する。置き換えると、ほかの依存元への指定が失われる。
3. 別のパッケージが `blocked by minimum-release-age` で止まった場合は、新しく公開された推移的依存が掛かっている。`bun info <パッケージ名> time` で版と公開時刻を確認し、問題がなければその版も除外に追加して、手順 2 を繰り返す。
4. `bun why <パッケージ名>` を実行し、`bun.lock` の版が必要な版に変わったことを確認する。推移的依存の版が変わらず、必要な版が親パッケージの要求範囲（`bun why` の `requires`）の外にある場合は、次のように対処して、もう一度確認する。
   - 必要な版を受け入れる版の親パッケージがあれば、親パッケージを手順 2 の方法で更新する。
   - そのような版がなければ、`package.json` の `overrides` に `"<パッケージ名>": "^<版>"` を追加して `bun install` を実行する。この指定は同じ名前の依存すべてに適用される。ほかの依存元の版を変えたくない場合は、キーを `"<親パッケージ名>><パッケージ名>"` にする。この場合も、既にある `"<パッケージ名>"` の指定は残す。
5. `bunfig.toml`、`bun.lock`、変更した場合は `package.json` をコミットする。
6. 除外した版がすべて公開から 3 日を過ぎたら、除外を削除する。
7. 手順 4 で `overrides` に指定を追加した場合は、親パッケージが必要な版を受け入れるようになったら、親パッケージを更新して追加した指定を削除し、`bun install` を実行して `bun why` で版を確認する。親パッケージの更新前に指定を削除すると、旧版に戻る。
8. 手順 2 で版を固定した場合は、固定を外して最新の版が選ばれても要件を満たすようになったら、元の指定に戻す。元の指定がなければ削除するが、親パッケージが要件を満たす版を受け入れるようになるまでは残す。親パッケージの更新前に削除すると、旧版に戻ることがある。戻すか削除した後は、`bun install` を実行して `bun why` で版を確認する。`bun install` は固定していた版を `bun.lock` に残すことがある。選ばれた版が要件を満たさない場合は、手順 2 で版を上げる方法を使って解決し直し、もう一度確認する。

人がコミットを追加したブランチは Renovate が自動で rebase しなくなるため、以後の追従は手作業になります。

## コーディング規約とプロジェクトルール

コードの品質と一貫性を保つため、以下のルールに従ってください：

1. **名称に関する注意 (重要)**
   - 商標上の理由により、UI、ドキュメント、ファイル名、ローカルストレージのキーなど、リポジトリ全体で必ず「**monopo**」または「**モノポ**」という名称を使用する（「monopoly」や「モノポリ」は使用厳禁）。
2. **コンポーネントの使用**
   - インタラクティブな要素（ボタンなど）には、生HTMLの `<button>` ではなく、必ず共通コンポーネントである `<Button>` (`src/components/common/Button.tsx`) を使用する。これによりスタイルとアクセシビリティが一貫する。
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

定期実行が失敗すると、`report-failure` ジョブが `ci: 🎡 property-explore の定期実行の失敗` という題名の Issue を作ります。同じ題名の open の Issue があれば、その Issue にコメントを足します。翌日の実行が成功しても Issue は閉じません。シードが変わっただけの成功と、修正による成功を区別できないためです。閉じる前に、本文とコメントにあるすべての実行について、原因を直したことを確かめてください。シードは実行ログにだけ残ります。対応がログの保持期間（90 日）を超えそうな場合は、Issue に書き写してください。

すべてのチェックとテストが通過することを確認してからコミットを行ってください。

テストを追加したら `bun run test:coverage` も実行してください。カバレッジが閾値を上回ると `vite.config.ts` の `coverage.thresholds` が自動で引き上げられるので、更新された閾値もあわせてコミットしてください。CI（環境変数 `CI` が設定された環境）では閾値を書き換えません。

## 不具合報告の発生箇所を元のソースに戻す

エラー画面から作られた不具合報告の「発生箇所」は、本番ビルドのファイル名・行・列です。次のコマンドで、公開中のソースマップを取得して元のソースの位置に戻します。`POS` には「発生箇所」の 1 行を入れてください。

```bash
POS='assets/index-XXXXXXXX.js:21:1170'
curl -fsS "https://genzouw.github.io/monopo/${POS%%:*}.map" -o index.js.map
node --input-type=module -e '
import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
const [, line, column] = process.argv[1].split(":");
const map = new SourceMap(JSON.parse(readFileSync("index.js.map", "utf8")));
console.log(map.findOrigin(Number(line), Number(column)));
' "$POS"
```

公開中の版が報告時より新しく、`curl` が 404 になる場合は、次の手順で `.map` を作り直します。

1. 次のコマンドを実行し、入力待ちになったら報告の「コミット」の値を貼り付ける。40 桁の 16 進数で、`main` のコミットである場合だけチェックアウトする。報告の本文は投稿者が書き換えられるため、値をコマンドの中に直接貼り付けない。チェックアウトできなかった値はビルドしない。

   ```bash
   read -r SHA
   ```

   ```bash
   git fetch origin main &&
     printf '%s\n' "$SHA" | grep -qxE '[0-9a-f]{40}' &&
     git merge-base --is-ancestor "$SHA" origin/main &&
     git checkout --detach "$SHA"
   ```

2. `bun install --frozen-lockfile --ignore-scripts` と `bun run build` を実行する。
3. `dist/assets` の JS のファイル名が報告と一致したら、その版の `.map` を `index.js.map` にコピーし、上の `node` コマンドを実行する。SHA のコミットで一致しない場合は、その版の `.map` を使えない。別のコミットの `.map` で代用しない。

「コミット」に SHA が無い報告では、報告より前の `main` のコミットを新しい順にチェックアウトし、JS のファイル名が一致するまで手順 2 と 3 を繰り返します。

## プルリクエスト (PR) の作成手順

1. リポジトリをフォークし、ローカルにクローンする。
2. 作業用の新しいブランチを作成する（例: `feature/add-new-board-space`, `fix/dice-roll-bug`）。

   ```bash
   git checkout -b feature/your-feature-name
   ```

3. 変更を加え、コミットする。コミットメッセージは [Conventional Commits](https://www.conventionalcommits.org/ja/v1.0.0/) 形式（`type(scope): subject`、例: `fix(setup): セットアップ画面を修正`）でわかりやすく簡潔に記述する。commit-msg フックの commitlint（設定: `commitlint.config.js`）が形式を検査し、違反するとコミットが失敗する。
4. フォークしたリポジトリにプッシュする。

   ```bash
   git push origin feature/your-feature-name
   ```

5. 本リポジトリに対してプルリクエストを作成する。
6. PRを作成する際は、テンプレート（`.github/PULL_REQUEST_TEMPLATE.md`）に沿って必要な情報を記入してください。

## セキュリティに関する報告

セキュリティ上の脆弱性を発見した場合は、公開のIssue等で報告せず、リポジトリの管理者宛に直接ご報告いただくようお願いいたします。詳細は `SECURITY.md` を参照してください。

### ローカル環境での漏洩防止 (Secret Leak Prevention)

本プロジェクトでは、API キーや環境変数などの秘密情報が誤って公開リポジトリへコミットされるのを防ぐため、以下の対策を設けています。詳細は `SECURITY.md` をご確認ください。

- **gitleaks の必須化**: コミット時に pre-commit および commit-msg フックでローカルスキャンを行う（ソースコードおよびコミットメッセージを検査する）。事前に `gitleaks` をインストールすること。なお commit-msg フックでは、gitleaks の前に commitlint によるコミットメッセージ形式の検査も行う。
- **エディタの安全設定**: `.vscode/settings.json` により、`.env` や鍵ファイル、AI エージェントの作業ディレクトリ（`.cursor/`, `.claude/` など）およびログファイル等を検索・ファイルツリーから除外し、画面共有時や AI による自動読み込みによる漏洩を防いでいる。
- **.gitattributes 保護**: 秘密情報ファイルの差分表示をブロック (`-diff`) している。
- **`pre-commit` の必須化**: さらなる検証のため、`pre-commit` framework を利用している。`gitleaks` と同様にインストールが**必須**であり、未インストールの場合はコミットがブロックされる。ローカル環境に `pre-commit` をインストールすること (`pip install pre-commit` または `brew install pre-commit`)。**`pre-commit install` は実行しないこと**。本プロジェクトでは Husky が `.git/hooks/pre-commit` を管理しており、Husky から `pre-commit run` を呼び出す構成になっている。`pre-commit install` を実行すると Husky フックが上書きされ、競合が発生する。
  - **Docker が必須（`actionlint-docker`）**: `.github/workflows/` 配下のファイルを変更してコミットする場合、`actionlint-docker` フックが Docker イメージとして実行される。このフックは、内部に同梱された `shellcheck` / `pyflakes` と連携する。事前に Docker（Docker Desktop 等）を起動しておくこと。Docker が起動していないとコミット時にこのフックが失敗する。詳細は `SECURITY.md` を参照。

---

ご不明な点があれば、Issueでお気軽にご質問ください。

## コスト方針 (Cost Policy) — 最重要

本プロジェクトは公開 OSS であり、**CI/CD および自動化ワークフローに組み込んでよいのは、公開 OSS リポジトリで完全無料 (課金が一切発生しない) な SaaS / AI / ツールのみ** です。

- 次の API キーを GitHub Secrets に登録し、CI から呼び出す構成の追加は **禁止**。対象は LLM プロバイダの API キー (`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` 等) と、従量課金の検索 API キー (`TAVILY_API_KEY` / `EXA_API_KEY` 等)。
- 「無料枠に収まる前提」での従量課金 API 利用も禁止。レート制限超過で課金が始まる構造そのものを禁止している。
- 有料プラン / 有料トライアル / クレジットカード登録を必要とするサービスの導入も禁止。
- 開発者個人のローカル環境で、自分の負担で AI ツールを使うことは問題ない。禁止しているのは CI/CD への組み込み。

このポリシーに反する Pull Request は、内容の良し悪しにかかわらずクローズされます。例外を検討したい場合は PR ではなく Issue で提案してください。
完全な規範は [AGENTS.md](AGENTS.md) を参照してください。
