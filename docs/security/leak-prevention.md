# 情報漏洩防止ガイドライン (Leak Prevention)

本リポジトリでは、ソースコードや設定ファイルに認証情報（API キー、パスワード、トークン、秘密鍵など）や個人情報が意図せずコミットされ、公開リポジトリを通じて漏洩することを防ぐため、以下の多層的な防御策を導入しています。

## 1. コミット前検知（ローカル防御）

開発者が自身のローカル環境で誤って秘密情報をコミットするのを防ぎます。

- **`gitleaks` フック**: コミット時に `.husky/pre-commit` および `.husky/commit-msg` フックを通してローカルで `gitleaks` が実行され、ソースコードやコミットメッセージ自体から秘密情報を検知した場合はコミットをブロックする。
  - **⚠️ 注意**: `gitleaks` が未インストールの場合、コミットは自動的にブロックされる。意図せぬ秘密情報の混入を防ぐため、gitleaks のインストールが**必須**となっている。
  - **自動セットアップ**: 本リポジトリでは `package.json` の `prepare` スクリプトにより、初回 `bun install` 時に自動で Husky と pre-commit フックがセットアップされる。
  - **必須**: 開発環境には [gitleaks](https://github.com/gitleaks/gitleaks) をインストールしてください。（例: `brew install gitleaks` または GitHub のリリースページからダウンロード）
- **`secretlint` 連携 (`lint-staged`)**:
  - Node.js エコシステムに特化した `secretlint` を `lint-staged` に統合し、`.secretlintignore` で除外したロックファイル等を除くコミット対象のファイルに対して高速なシークレットスキャンを実行する。`gitleaks` と二重化することで検知精度を向上させている。
- **`.gitignore` と `.gitattributes` による除外・保護**:
  - `.env`, `.env.*` (ただし `.env.example` は除く)
  - `*.pem`・`*.key`・`id_rsa`・`id_ed25519`・`id_ecdsa`・`id_dsa`・`*credentials*.json`・`*secret*.json`・`*.npmrc`・`.netrc`・DBファイル(`*.sqlite` 等) 等
  - クラウド・インフラ系ツールのローカル状態ディレクトリやファイル（`.vercel/`・`.netlify/`・`.wrangler/`・`.serverless/`・`.sst/`・`.envrc` 等）は、クラウド識別子やデプロイ用の一時トークンが含まれるリスクがあるため除外している。
  - 次のファイルは、ローカル環境特有の秘密情報や未公開コードが含まれるリスクがあるため除外している。AI エージェントの作業跡（`.copilot/`・`.cursor/`・`.claude/`・`.aider*`・`.cline/`・`.windsurf/`・`.trae/`・`.roo/` 等）。エディタのローカル履歴（`.history/`）。デバッグ等で出力されるログファイル・レポートファイル（`*.log`・`*-report.md`）。ソースコードの差分ファイル（`*.patch`・`*.diff`）。
  - **さらに、`.gitattributes` で二重に保護している**。これにより、これらの秘密情報ファイルが誤って `git add` された場合でも、diff の中身はレビュー画面・ログ・PR 上で表示されない。`-diff` 指定によりバイナリ扱いとなり、`Binary files differ` と表示されるためである。リポジトリのアーカイブにも含まれないように設定している（`export-ignore`）。
- **VS Code / Cursor 用安全側プリセット (`.vscode/settings.json`)**: リポジトリの事前設定により、エディタのエクスプローラーや検索から機密性のあるファイルを除外する (`files.exclude`, `search.exclude`)。目的は誤露出・誤操作のリスク低減。対象はシークレットファイル (`.env`・`*.pem`・`id_rsa`等)、AIエージェントの作業跡、エディタ履歴 (`.history/`)、ソースコードの差分ファイル（`*.patch`・`*.diff`）など。AIエージェントの作業跡は、`.copilot/`・`.cursor/`・`.claude/` 等と、`ai-report-*.md` などの一時ファイル。コミット防止は `.gitignore` および各種フック（`gitleaks`、`forbid-sensitive-files`）で担保する。
  - これは VS Code/Cursor のワークスペース設定を利用した補助的な防御であり、他のエディタや設定を無効化・上書きされた環境には適用されません。設定反映後はエディタを再起動し、`test.patch` 等が Explorer と検索結果から除外されること、GitHub の Push Protection が有効であることを確認してください。
- **`pre-commit` framework**: `.husky/pre-commit` を通して `.pre-commit-config.yaml` による標準的なフック（秘密鍵の検知、YAML構文チェックなど）に加え、`trufflehog`、`detect-secrets` など多層的なシークレット検知が行われる。これによりコミット前の安全性をさらに高めている。`gitleaks` と同様にインストールが**必須**となっており、未インストールの場合はコミットがブロックされる（例: `brew install pre-commit` または `pip install pre-commit`）。
  - **`detect-secrets`**: `gitleaks` を補完し、エントロピーベースで未知の高乱数なシークレットや独自フォーマットのトークンを検知する。
    - **セットアップ**: `detect-secrets` は `pre-commit` のフック依存として自動的に解決・実行されるため、追加の手動インストールは不要。ただし、Git フックは Husky（`.husky/pre-commit`）が一元管理しているため、`.git/hooks/pre-commit` を上書きしてしまう `pre-commit install` コマンドは実行しないこと。実行すると、Husky 経由の `lint-staged`・`gitleaks`・型チェック・テストがすべて回避される。`pre-commit` 本体はローカルへのインストールのみで十分（例: `brew install pre-commit` または `pip install pre-commit`）。
    - **ベースラインファイル (`.secrets.baseline`)**: リポジトリ直下に配置し、バージョン管理下に含める。初回生成は `detect-secrets scan > .secrets.baseline`、更新は `detect-secrets scan --baseline .secrets.baseline` で行う。
    - **未検証検出 (`is_verified: false`) の扱い**: ベースラインへのコミット前に対象箇所を目視確認する。誤検知（GitHub Actions secrets 参照など）の場合は該当行に `# pragma: allowlist secret` コメントを追加してから再スキャンし、エントリを削除する。実際のシークレットの場合は即座にローテーション（無効化・再発行）を行う。
    - **検出の限界**: 低エントロピーの短いパスワードや独自フォーマットの秘密情報は検知困難な場合がある。`gitleaks` との多層防御で補完している。
    - **トラブルシューティング**: 誤検知が出た場合は `# pragma: allowlist secret` コメントを行末に追加するか、`detect-secrets scan --baseline .secrets.baseline` でベースラインを更新して既知の誤検知として登録する。また、ローカル環境に `detect-secrets` をインストール（例: `pip install detect-secrets`）後、`detect-secrets audit .secrets.baseline` を実行してインタラクティブに誤検知を確認・登録できる。
  - **自動依存解決**: `pre-commit` framework が実行する gitleaks フックには、pre-commit が自動で依存関係を解決して実行する `gitleaks` を使用している。システム依存の `gitleaks-system` は使わない。これにより CI 環境や新規開発者の環境での実行エラーを防ぎ、安定性を向上させている（なお、上記「`gitleaks` フック」の項に記載の `.husky/pre-commit` 経由の gitleaks 実行には、引き続きローカルへの gitleaks インストールが必要）。
- **`actionlint` および `zizmor` フック (pre-commit)**: `.github/workflows/` 配下の YAML ファイルに対して、コミット前に `actionlint` と `zizmor` を実行する。
  - **`actionlint` の外部ツール連携**: `actionlint` 単体ではカバーしきれない `run:` ブロック内のシェルスクリプトや Python スクリプトのインジェクションリスク、構文エラーがある。これらをローカルでより確実に検知するため、`actionlint-docker` フックを使用し、内部に同梱された `shellcheck` および `pyflakes` を連携させている。
    - **必須（Docker）**: `actionlint-docker` は Docker イメージとして実行されるため、`.github/workflows/` 配下のファイルをコミットする際は事前に Docker（Docker Desktop 等）を起動しておく必要がある。Docker が未起動の場合、コミット時にこのフックが失敗しブロックされる。`pre-commit run --all-files` を実行することで、コミット前にローカルで動作確認できる。
  - **バージョン固定の整合性検証 (`actionlint-pin-consistency`)**: `actionlint-docker` の `entry` は digest 固定（CWE-494: 整合性チェックなしのコード取得対策）している。一方、Renovate の pre-commit 更新は `rev` 行しか書き換えない。`rev` だけが上がって `entry` が古いまま残ると、フック定義と実際に実行されるイメージがずれる。`scripts/check-actionlint-pin.sh` を実行するローカルフックで両者のバージョン一致を検証し、不一致のまま `.pre-commit-config.yaml` を変更できないようにしている。
  - **digest の実体検証 (`actionlint-digest` ワークフロー)**: 上記のフックが見るのはバージョン文字列の一致までである。そのため、`entry` の digest がそのタグの実体と一致しているかは検証できない。これはオフラインで完結させるためである。そこで、`.pre-commit-config.yaml` を変更する PR に限り、実体を検証する。`.github/workflows/actionlint-digest.yml` が `scripts/verify-actionlint-digest.sh` を実行する。このスクリプトは、`docker buildx imagetools inspect` で取得したタグの manifest digest と `entry` の digest を比較する。不一致は失敗にする。docker を実行できない場合と、タグがレジストリに無い場合（`manifest unknown`）も、再試行しても直らず検証が空振りになるため失敗にする。レジストリへ到達できない場合（ネットワーク断・rate limit・認証失敗。再試行後）だけは、最後の stderr 1 行を含む `::warning::` を残して成功扱いとする。これは、ネットワーク不調で無関係な PR を止めないためである。ローカルの pre-commit には組み込まない。このチェックは助言的なもので、必須チェックではない（`paths` フィルタ付きのため、対象外の PR では実行されず、必須にすると未実行のまま待ち続ける）。必須化するかはオーナーの判断で、その場合は `paths` を外して常時実行にする必要がある。
  - **`zizmor` の検査範囲**: `zizmor` はワークフローファイルに加えて `action.yml` / `action.yaml`（コンポジットアクション）も検査対象に含む。
  - **実行モードの固定**: `args: ['--no-progress', '--offline']` により**オフラインモードに固定**している。`zizmor` は `GH_TOKEN` / `GITHUB_TOKEN` / `ZIZMOR_GITHUB_TOKEN` のいずれかが環境変数にあると自動でオンラインモードへ切り替わり、追加検知によってコミットがブロックされる。固定しない場合「トークンを export している開発者だけコミットできない」状態となり、その回避に使われる `git commit --no-verify` が gitleaks を含む**すべての**フックを無効化してしまうため、ローカルはオフラインに固定している。オンライン検査は CI (`.github/workflows/zizmor.yml`) が担当する。
  - これにより、インジェクションリスクや不適切な権限指定といった CI 固有の脆弱性を**ローカルで早期に検知する**。ただし `git commit --no-verify` やフック未インストールの場合は素通りするため、これは「未然の防止」ではなく早期検知の層である。すり抜けた場合は CI の `zizmor.yml` で検知する。
  - **検知漏れの補完**: 動的に取得される外部スクリプトなど `actionlint` の対象外となるリスクは、`zizmor` および `permissions-audit.yml` の CI 検査で補完する。

## 2. CI 検知（リポジトリ防御）

ローカル環境の防御をすり抜けた場合でも、GitHub へプッシュされた時点で自動スキャンが実行されます。

- **Secretlint ワークフロー (`.github/workflows/secretlint.yml`)**:
  - 全てのブランチへの push および全ての PR、さらに週次のスケジュールで `secretlint` のジョブを実行し、Node.js エコシステムに特化したシークレット漏洩スキャンを行う。これにより、ローカルのフックをすり抜けた場合でも追加の検知層として機能する（ただし、未知のパターンや `.secretlintignore` で除外した対象までは検知できない）。
- **Gitleaks ワークフロー (`.github/workflows/gitleaks.yml`)**:
  - 全ての PR とすべてのブランチへのプッシュ時に、対象となるソースコードをスキャンし、シークレットの漏洩があれば CI がエラー（赤検知）となる。正規表現とエントロピーによるパターンベースで検知する。
  - **カスタムルールの適用**: リポジトリ直下の `.gitleaks.toml` を使用し、デフォルトの Gitleaks ルールに加えて、個別の汎用ルールも追加で検知するように強化されている。例はクレジットカード番号、個人情報 [PII]（メールアドレス・国内電話番号・マイナンバー等）のハードコード、クラウド識別子 [AWS Account ID / GCP Project ID / GCP サービスアカウント]。ほかに、内部IPアドレス、各種 SaaS・AI トークン (Groq・OpenRouter・DeepSeek 含む)、Observability トークン (Sentry・Datadog)、Payment トークン (Stripe) も含む。
  - **クレジットカード番号ルールの検知範囲と誤検知方針**: スペース・ハイフン区切りと Mastercard 2-series BIN 帯 (222100-272099) を含めて検知する。gitleaks 8.x にはルール単位の Luhn チェックが無く、桁数とプレフィックスだけで判定するため、数値定数や ID が誤検知される場合がある。決済事業者が公開している既知のテスト番号のみ `.gitleaks.toml` の allowlist で除外し、それ以外は該当行への `# gitleaks:allow` などで個別に解消する。検知範囲は `scripts/test-gitleaks-rules.sh` の回帰テストで固定している。
- **Checkov による IaC / 汎用マニフェスト セキュリティスキャン (`.github/workflows/checkov.yml`)**:
  - 現状リポジトリに IaC は無い。主な対象は `.github/workflows/` とシークレット。Dockerfile / Terraform / Kubernetes マニフェストを追加した場合は、`checkov.yml` の `framework` に `dockerfile` / `terraform` / `kubernetes` などを追加する。`soft_fail: false` のため検知時は Checkov ジョブが失敗する（マージのブロックには required status checks への登録が別途必要）。検知結果は引き続き Security タブの Code scanning alerts にも集約される。
- **TruffleHog ワークフロー (`.github/workflows/trufflehog.yml`)**:
  - `gitleaks` を補完する形で、実際に外部プロバイダ API に対して有効性を検証できたシークレット（有効性検証済み）のみを検知する（`--only-verified`）。誤検知を減らしつつ、漏洩したキーが現在も利用可能かどうかの重大なリスクを即座にブロックする。
- **Trivy ワークフロー (`.github/workflows/trivy.yml`)**:
  - パッケージの脆弱性や IaC の設定ミスに加え、シークレットのスキャン (`secret` スキャナ) も実施し、多角的に検知する。設定ミスやシークレットが検知された場合は CI をブロック（`--exit-code 1`）しますが、パッケージの脆弱性検知時は開発の利便性を考慮しブロックしない（`--exit-code 0`）。
  - **対象範囲の拡張**: すべての重要度（`UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL`）のシークレットおよび設定ミスをスキャン対象とし、軽微な情報漏洩リスクも見逃さないように厳格に運用している。
- **Bearer ワークフロー (`.github/workflows/bearer.yml`)**:
  - 静的解析を用いてコード内の PII (メールアドレス等の個人情報) やデータセキュリティリスクを継続的に検査し、検知結果を SARIF として Code scanning に報告する。
- **CodeQL ワークフロー (`.github/workflows/codeql.yml`)**:
  - `security-extended` および `security-and-quality` クエリを使用して、データフロー解析によるシークレットのハードコード検知や品質チェックなど、高度に静的解析する。
- **Zizmor ワークフロー (`.github/workflows/zizmor.yml`)**:
  - `zizmor` を利用して、GitHub Actions ワークフロー自体の脆弱性（インジェクションリスクや不適切な権限設定など）を静的解析し、**検知結果を SARIF として Code scanning に報告する**。本ワークフローが呼び出す reusable workflow (`genzouw/ci-workflows`) は `continue-on-error: true` で実行されるため、検知が発生しても CI はブロックされない。検知内容は Code scanning のアラートとして確認する。
- **権限 (Permissions) の最小化**:
  - CI の各ワークフロー (`.github/workflows/*.yml`) では `permissions` が明示されており、GitHub Actions が必要以上にリポジトリを書き換える権限を持たないように設計されている。

## 3. 定期監査（継続的棚卸し）

過去の履歴を含めて、見逃しがないかを継続的に監視します。

- **週次スケジュールスキャン**:
  - `gitleaks.yml`、`trufflehog.yml`、および `trivy.yml` には定期実行トリガー（毎週月曜日）が設定されており、Gitコミット履歴全体のスキャンおよび最新の脆弱性情報の取得を自動で行う。TruffleHog は定期監査においても有効なシークレットを継続的に監視する。
- **サプライチェーン・セキュリティ監視 (SBOM生成)**:
  - `sbom.yml` には定期実行トリガー（毎週月曜日）が設定されており、リポジトリ全体のソフトウェア部品表 (SBOM) を自動生成し、GitHub Dependency Graph にアップロードする。これにより、依存関係に起因する脆弱性やサプライチェーンリスクを可視化して管理する。
- **ライセンスコンプライアンス監視**:
  - `license-compliance.yml` には定期実行トリガー（毎週月曜日）が設定されており、依存パッケージに商用利用の支障となるライセンス (GPL, AGPL等) が含まれていないかを自動で走査・検証する。
  - 監査ツール本体 (`license-checker-rseidelsohn`) は `package.json` の `devDependencies` と `bun.lock` に固定（ピン留め）されている。実行するのは、`bun install --frozen-lockfile` でインストールしたバージョンであり、`bunx --no-install` を使う。これにより、サプライチェーンの再現性を担保している。
  - `--failOn` はライセンス文字列の完全一致で判定される。そのため、`GPL` / `AGPL` のような総称は使わない。代わりに、`GPL-2.0-only` / `GPL-2.0-or-later` / `GPL-3.0-only` / `GPL-3.0-or-later` / `AGPL-3.0-only` / `AGPL-3.0-or-later` といった SPDX 識別子を明示的に列挙している。互換のため、旧来の短縮識別子 `GPL-2.0` / `GPL-3.0` / `AGPL-3.0` も含む。いずれも実際に検出され得る識別子である。
  - **既知の制限**: このツールの `--failOn` は単純な文字列完全一致のため、`(MIT OR GPL-3.0-only)` のような複合（デュアルライセンス）の SPDX 式には一致せず、検出漏れとなる場合がある。これはツール側の既知の制約であり、検出結果は必ず `--summary` の出力を目視でも確認する。

## 開発者の皆様へお願い

- **推奨（リポジトリ管理者向け）**: リポジトリ設定 (Settings > Code security and analysis) から、GitHub ネイティブの **Secret Scanning** と **Push Protection** を有効化することを強く推奨する。これにより、プッシュ時の検知がさらに強化される（※この設定はリポジトリ管理者のみが変更できる）。
- 本番のシークレットや接続情報（DB、SaaS）を直接コードにハードコードせず、必ず環境変数を使用してください。
- PR 作成時など、誤って秘密情報を含めてしまったことに気づいた場合は、速やかに管理者に連絡し、必要に応じて該当シークレットの無効化（ローテーション）を行ってください。

### GitHub Actions の権限 (Permissions) の最小化

CI の各ワークフロー (`.github/workflows/*.yml`) では、予期せぬスクリプト実行や悪意ある Action からリポジトリを保護するため、**トップレベルでの `permissions` の明示を必須**としています。
未指定の場合、GitHub のデフォルト設定によっては過剰な権限（例: リポジトリの書き換え権限）が与えられる可能性があります。
CI の監査ワークフロー (`.github/workflows/permissions-audit.yml`) にて、全ワークフローファイルが `permissions:` を明示しているかを検査します。これにより、漏洩防止の基盤として「最小権限の原則 (Principle of Least Privilege)」を徹底しています。

### CIの対象ブランチ拡張について

シークレット漏洩のリスクは `main` ブランチだけでなく、開発中のフィーチャーブランチにも存在します。そのため、本リポジトリでは `gitleaks`、`trufflehog`、および `checkov` によるシークレット検知・設定のスキャンを **すべてのブランチの push および PR 時に実行** するよう設定しています。

### インフラ構成・内部エンドポイントの露出防止

ローカル環境やCI環境の `gitleaks` によるシークレットスキャンにおいて、内部インフラ特有のドメイン（例: `.internal`, `.local`, `.corp`, `staging.monopo.com` など）のハードコードを検知・ブロックしています。検知には `.gitleaks.toml` カスタムルール (`monopo-internal-domain`) を使います。これにより、意図せぬ社内ネットワーク情報の過剰露出を防ぎます。

### CI ワークフローの権限最小化 (Least Privilege in CI)

リポジトリに対する予期せぬ変更やインジェクション攻撃時の二次被害を防ぐため、`.github/workflows/` 配下の CI ワークフローでは**トップレベルの権限を読み取り専用 (`contents: read` など最小限) に制限**しています。書き込み権限（例: `pull-requests: write`, `security-events: write`）が必要な場合は、トップレベルではなく、その権限を実際に必要とする**ジョブ単位 (`jobs.<job_name>.permissions`) に絞って付与**することを徹底しています。

### pre-push フックの追加 (防御層の強化)

ローカルで `git commit --no-verify` などを用いて pre-commit をバイパスされた場合への最後の防壁として、新たに `.husky/pre-push` フックによる gitleaks 検知を導入しました。これにより、リモートリポジトリへ秘密情報がプッシュされることを水際で防ぎます。
さらに、プッシュ操作は必ずネットワーク接続を伴うため、有効なクレデンシャルの検証に最適なタイミングです。そのため、本フックには `trufflehog` (`--only-verified`) によるスキャンも追加しています。push 対象の各 ref について、`remote_sha` から `local_sha` までの範囲を直接スキャンします。どちらも stdin から受け取る値で、`remote_sha` はリモート未反映のコミットの起点、`local_sha` は push しようとしているコミットです。これにより、実際に外部プロバイダで有効性が確認できるシークレットの検知を図ります。`trufflehog` が未インストールの場合は `gitleaks` や `pre-commit` と同様に push 自体を失敗させる fail-closed 設計とします。これにより、検知を経ずにシークレットがプッシュされることを防ぎます（ただし `git push --no-verify` によるバイパスや `trufflehog` 自体の検知限界は残るため、最終防衛層として CI の `trufflehog.yml` ワークフローと組み合わせています）。

## 4. クライアントサイドの防御 (Client-Side Defense)

- **Referrer-Policy**: `index.html` に `<meta name="referrer" content="no-referrer" />` を設定する。これにより、アプリケーション内から外部リソースを参照した際や外部リンクへ遷移した際に、現在のURLや機密情報がリファラとして外部に漏洩することを防ぐ。

### 追加のセキュリティ要件 (Trivy ブランチ拡張)

シークレット漏洩・設定ミス検知のリスクは `main` ブランチだけでなく、開発中のフィーチャーブランチにも存在します。そのため、本リポジトリでは `trivy` によるスキャンも **全ての PR とすべてのブランチへのプッシュ時に実行** するよう拡張設定しています。

### pull_request_target の使用禁止

フォーク元から悪意のあるコードがシークレット付きで実行されるリスクがあるため、`pull_request_target` トリガーの使用を CI (`permissions-audit.yml`) で明示的に禁止・ブロックしています。

### 追加の漏洩検知・抑止対策 (Pre-commit 強化)

ローカル環境での検知・抑止力をさらに高めるため、`.pre-commit-config.yaml` に **TruffleHog** を追加しました。これにより、有効性が検証可能なシークレット（API キーなど）がコミットされる前にローカル環境で即座に検知・抑止されます。

- **必須**: 開発環境には [TruffleHog](https://github.com/trufflesecurity/trufflehog) をインストールする（例: `brew install trufflehog`）。未インストールの場合、コミット時にエラーが発生してブロックされる。
- **オフライン時の回避策**: TruffleHog はデフォルトでシークレットの有効性を外部プロバイダに問い合わせて検証するため、オフライン環境ではコミットが失敗する場合がある。その場合は `SKIP=trufflehog git commit ...` のようにフックを一時的にスキップする。

### Renovate による pre-commit フック・GitHub Actions・Python (pip) パッケージの自動更新とグループ化

Renovate（`.github/renovate.json`）で、`pre-commit` フックと CI ワークフローで利用する GitHub Actions の自動更新を有効にしています。`pre-commit` フックには、シークレット検知ツール（gitleaks, trufflehog, detect-secrets）が含まれます。新しいシークレットパターンへの対応や脆弱性修正が継続的に取り込まれるため、漏洩防止の防御力が維持されます。依存更新は #708 で Dependabot から Renovate へ移行しており、`.github/dependabot.yml` はリポジトリにありません。Dependabot の設定ファイルを新しく作ると、同じ依存の更新 PR が Renovate と Dependabot から二重に作られます。

更新 PR の乱立によるアラート疲労を防ぐため、GitHub Actions・`pre-commit`・pip の**バージョン更新**は、`packageRules` の `groupName` でそれぞれ 1 つの PR にまとめています。ただしメジャー版の更新は、Renovate の既定（`separateMajorMinor: true`）により、同じグループでもマイナー・パッチの更新とは別の PR になります（例: #1008）。`bun.lock` は `lockFileMaintenance` で週 1 回作り直し、`package.json` の範囲内で推移的依存も更新します。

一方、**脆弱性修正**の PR は `vulnerabilityAlerts` の設定で作られ、Renovate の既定（`groupName: null`）によりグループ化の対象外です。本リポジトリでは `minimumReleaseAge`（3 日の待機）と `schedule` の対象からも外しているため、脆弱性修正は他のバージョン更新の検証待ちでブロックされず、個別の PR として即時に作られます。Renovate はこの PR を、GitHub の Dependabot alerts（リポジトリ設定で有効）を読み取って作ります。そのため Dependabot alerts を無効にすると、脆弱性修正の PR も作られなくなります。Dependabot 自身が修正 PR を作る Dependabot security updates はリポジトリ設定で無効にしているため、脆弱性修正の PR が Dependabot から届くことはありません。

**pip 対象ファイルに関する備考**: `requirements-ddgs.txt` はハッシュ固定ファイルです。ファイル先頭のコメントのとおり、次のコマンドで生成されています。`pip-compile --allow-unsafe --generate-hashes --no-index --output-file=requirements-ddgs.txt requirements.in`。ただし、対応する `requirements.in` はリポジトリに含まれていません。Renovate は `pip_requirements` マネージャーでこのファイルを通常の requirements ファイルとして扱い、バージョンと `--hash` の値を書き換えた更新 PR を作ります（例: #996）。`requirements.in` の追加を検討する場合は、`pip-compile` による依存関係管理（上限バージョンの明示や再コンパイルの自動化など）へ移行する設計変更として位置づけてください。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化 - IMDS・インフラ情報露出防止)

AWS/Azure/GCP などのクラウドインスタンスメタデータサービス (IMDS) のエンドポイント（`169.254.169.254`、`metadata.google.internal`、`100.100.100.200` 等）がコードベースにハードコードされるリスクがあります。これを防ぐため、リポジトリ直下の `.gitleaks.toml` にカスタムルールを追加しました。
これにより、未公開バックエンド URL やインフラ構成の過剰露出による SSRF の二次被害などのリスクがローカルおよび CI の双方で早期に検知・ブロックされます。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化)

クラウドリソースの識別子（Azure Subscription ID など）や、最新の AI サービストークン（OpenAI Service Account Token など）がコードベースにハードコードされるリスクがあります。これを防ぐため、リポジトリ直下の `.gitleaks.toml` カスタムルールを拡張しました。
これにより、標準の Gitleaks ルールではカバーしきれない特定のクラウドプロバイダや AI ツールの識別子がローカルおよび CI の双方で早期に検知・ブロックされ、漏洩リスクをさらに低減しています。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化 - 汎用トークン・Basic認証対応)

LINE Messaging API や Notion などの SaaS API キー、および Basic 認証 URL、汎用的な Bearer トークンがコードベースにハードコードされるリスクを防ぐため、リポジトリ直下の `.gitleaks.toml` カスタムルールをさらに拡張しました。
以上の拡張により、特定のクラウドプロバイダや AI ツール以外にも、一般的な SaaS 連携時のクレデンシャル露出リスクを、ローカルと CI で早期に検知・ブロックできます。

- **Notion API キー**: 2024年9月25日以降に発行される新形式トークン（`ntn_` プレフィックス）と、それ以前から継続利用されているレガシー形式トークン（`secret_` プレフィックス）の両方を検知対象としている。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化 - AI トークン変数名およびデバッグURL検知)

AI エージェントの開発・デバッグ環境に特有の漏洩リスクを防ぐため、リポジトリ直下の `.gitleaks.toml` カスタムルールを拡張しました。

- **AI トークン変数名の汎用検知**: `GH_MODELS_TOKEN`, `TAVILY_API_KEY` などの AI 関連変数がハードコードされた場合は、検知・ブロックする。引用符の有無やドット区切りを含む値の形式は問わない（変数名は単語境界で厳密に一致させ、`MY_OPENAI_API_KEY` のような部分一致による誤検知は起こさない）。
- **デバッグ用ローカルトンネルURL検知**: `ngrok`, `localtunnel`, `trycloudflare` 等のデバッグ用一時 URL がハードコードされた場合、これを検知・ブロックし、意図せぬ社内ネットワーク情報や一時エンドポイントの露出を防ぐ。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化 - コミュニケーション・デザインツール対応)

Slack や Discord などのコミュニケーションツール、および Figma などのデザインツールの API トークンがコードベースにハードコードされるリスクを防ぐため、リポジトリ直下の `.gitleaks.toml` カスタムルールをさらに拡張しました。
以上により、外部コラボレーションツール連携時のクレデンシャル露出リスクを、ローカルと CI で早期に検知・ブロックできます。

- **Slack Token**: Bot/User/App の各トークン（`xoxb-` / `xoxp-` / `xapp-` 等）に加え、Token Rotation 有効時に発行される `xoxe.xoxp-` / `xoxe.xoxb-` 形式のトークンも検知対象です（Webhook URL は対象外）。
- **Discord**: Bot Token に加え、Webhook URL（`discord.com` / `discordapp.com` の `/api/webhooks/...`）も検知対象。
- **Figma**: Personal Access Token（`figd_` プレフィックス）のみが検知対象で、Webhook URL は対象外。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化 - 最新 AI プロバイダ・エディタ・Cloudflare 対応)

開発で利用頻度が高まっているサービスの API トークンやアカウント ID には、ハードコードされるリスクがあります。対象は次のとおりです。新しい AI プロバイダ (Cohere・Mistral・Perplexity・Together AI・Azure OpenAI 等)。最新 AI エディタ・拡張機能 (Cursor・Windsurf・Cline・Codeium 等)。VectorDB (Qdrant・Weaviate・Milvus) と Cloudflare。このリスクを防ぐため、リポジトリ直下の `.gitleaks.toml` カスタムルールをさらに拡張しました。
これにより、特定の新しいプロバイダやエディタのクレデンシャル露出リスクもローカルおよび CI の双方で早期に検知・ブロックされます。

**検知範囲**: 上記ルール（`monopo-ai-token-assignment-extended` / `monopo-cloudflare-token-assignment`）の検知対象は、次の両方を満たす場合のみです。1 つ目は、次のような列挙された変数名への代入形式であることです（例: `COHERE_API_KEY`, `CURSOR_API_KEY`, `CLOUDFLARE_API_TOKEN` 等）。代入形式には `KEY=value` / `KEY: value` を含みます。`vercel.json` や `app.json`（Expo）のようにキーが引用符で囲まれる JSON 形式 `"KEY": "value"` も対象です。2 つ目は、値が10文字以上で、限定文字集合（英数字・`._-+/=`）であることです。未認識の変数名、10文字未満の値、代入形式でない生のトークン文字列は検知対象外です。加えて、次の値は許可リストにより検知対象から除外されます。`${...}` のような環境変数参照、`<REDACTED>`、プレースホルダー語だけを区切り文字で連結した値が該当します。最後の値は `dummy-token` / `your-key-here` などです（詳細は後述のフロントエンド公開プレフィックスルールの節を参照。3ルールで同期）。`VERTEX_AI_CREDENTIALS` に代入されたファイルパス形状の値（例: `./keys/vertex.json` のような `.json` パス）も同様に許可リストで検知対象から除外されます。一方、サービスアカウントの認証情報を JSON 形式のまま直接代入した場合（例: `VERTEX_AI_CREDENTIALS='{"type":"service_account",...}'` <!-- gitleaks:allow --> ）は、別ルール `monopo-vertex-ai-credentials-json` により検知します。このため、これらのルールのみで漏洩を完全に防げるわけではありません。有効性を検証する **TruffleHog** や **Secretlint** による補完層と組み合わせて多層的に防御しています（各ツールにもそれぞれ検知の限界があります）。

**マージ前後の確認チェックリスト**:

- [ ] GitHub リポジトリ設定 → Code security and analysis（コードのセキュリティと分析）→ Push protection（プッシュ保護）が有効になっていることを確認する。
- [ ] 開発チーム全体へ、新しいプロバイダの API キーをコミットしないよう周知する。
- [ ] マージ後、次の push / PR で Gitleaks workflow が green になることを確認する。
- [ ] マージ後、ローカルで Gitleaks のフックが新しいルールで動作することを確認する。

### 追加のカスタム漏洩検知・抑止対策 (Gitleaks 強化 - フロントエンド クライアントサイド露出防止)

特定プレフィックスの環境変数は、クライアントサイドのビルド成果物にそのまま公開される仕様となっています。たとえば Vite では `VITE_`、Next.js では `NEXT_PUBLIC_` が該当します。開発者が誤ってバックエンド用のシークレット（例: `NEXT_PUBLIC_OPENAI_API_KEY`、`VITE_DATABASE_PASSWORD` など）を定義すると、フロントエンドに秘密情報が露出してしまいます。このリスクを防ぐため、リポジトリ直下の `.gitleaks.toml` カスタムルール (`monopo-frontend-exposed-secret`) を追加しました。
これにより、秘匿すべきキーワードを含む公開プレフィックス付き変数への代入が、ローカルおよび CI の双方で早期に検知・ブロックされます。公開プレフィックスは次のとおりです。`VITE_` `NEXT_PUBLIC_` `EXPO_PUBLIC_` `NUXT_PUBLIC_` `GATSBY_` `REACT_APP_` `VUE_APP_` `NG_APP_` `PUBLIC_`。

> [!IMPORTANT]
> **パブリックプレフィックス変数には機密値を設定しないでください。** これらのプレフィックスの値はビルド成果物に平文で埋め込まれ、ブラウザから誰でも閲覧できます。本ルールは「うっかり」を減らすための**補助的な検知層**であり、露出を防ぐ保証にはなりません。バックエンド用のシークレットはサーバーサイド（GitHub Actions Secrets 等）にのみ保持してください。

**検知範囲と限界**: `monopo-frontend-exposed-secret` の検知対象は、各プレフィックス配下の機密キーワードを含む変数へ代入し、かつ値の条件を満たす場合のみです。機密キーワードは次の一覧とプロバイダ名です。一覧は `SECRET` / `PRIVATE` / `PASSWORD` / `CREDENTIAL` / `AUTH`（`AUTH_` または変数名末尾の `AUTH` のみ。`AUTHOR` / `AUTH0` には一致しません）/ `TOKEN` / `API_KEY`。プロバイダ名は `OPENAI` / `ANTHROPIC` / `COHERE` / `MISTRAL` / `GEMINI` / `TAVILY` / `GROQ` / `DEEPSEEK` / `SERVICE_ROLE` です。**代入形式**には `KEY=value` / `KEY: value` を含みます。`vercel.json` や `app.json`（Expo）、`.vscode/settings.json` のようにキーが引用符で囲まれる JSON 形式 `"KEY": "value"` も対象です。値の条件は**10文字以上・限定文字集合（英数字・`._-+/=`）**です。したがって以下は**検知対象外**です。

- 上記キーワードを含まない変数名（例: `VITE_MY_KEYSTORE`）への機密値の代入
- `!` や `@` などの**記号を含む値**（例: `VITE_DATABASE_PASSWORD="p@ssw0rd!123"`）。他の変数名ベースルール（`monopo-ai-token-assignment-extended` 等）と検知範囲を揃えるため、意図的に文字集合を限定している <!-- pragma: allowlist secret -->
- 10文字未満の値、代入形式でない生のトークン文字列
- `${...}` のような環境変数参照、`<REDACTED>`、およびプレースホルダー語だけを区切り文字（`-` / `_` / `.`）で連結した値（例: `your_token_here` / `my-api-key` / `CHANGE_ME_PLEASE` / `dummy-password`）。`x` を8文字以上連続する値（`.env.example` の定番プレースホルダー）も同様に、allowlist により除外する。プレースホルダー語は次のとおり。`your` / `my` / `change-me` / `placeholder` / `sample` / `example` / `todo` / `dummy`。`test` / `foo` / `bar` / `here` / `please` / `api` / `key` / `token` / `secret` / `value` / `password`。プレースホルダー語で始まっても、その先にプレースホルダー語以外が続く値（例: `mySuperSecretValue123` / `my-real-production-token-a1b2c3d4` <!-- pragma: allowlist secret -->）は**実在シークレットとみなして検知対象のまま**とする。この allowlist は `monopo-ai-token-assignment-extended` / `monopo-cloudflare-token-assignment` / `monopo-frontend-exposed-secret` の3ルールで**同一内容に同期**している。これは、同じ値がルールによって検知されたりされなかったりしないようにするためである。`scripts/test-gitleaks-rules.sh` が regex 行の出現回数を assert しているため、語を1つ増減して片方だけ更新すると CI で失敗する
- `VITE_FIREBASE_AUTH_DOMAIN` / `NEXT_PUBLIC_FIREBASE_API_KEY` のように、Firebase Web の `authDomain`・`apiKey` など**仕様上ブラウザに公開される値**を保持する変数名。どの公開プレフィックスでも allowlist により除外される。ただし除外後も、値の形状次第では gitleaks 既定の `generic-api-key` ルールで引き続き検知され得る
- `NEXT_PUBLIC_AUTH0_DOMAIN` / `NEXT_PUBLIC_AUTH0_CLIENT_ID` / `NEXT_PUBLIC_AUTH0_AUDIENCE` のような `AUTH0_` 系の変数名。`AUTH` キーワードは `AUTH(?:_|\b)` と終端を限定しており、直後が数字（`AUTH0`）の場合は一致しない。Auth0 SPA の domain・clientId・audience はブラウザに公開される設定値であり、変数名を allowlist へ足し続ける運用を避けるための設計である（機密値である `AUTH0_CLIENT_SECRET` は `SECRET` キーワードで引き続き検知される）
- `PUBLIC_AUTHOR_ID` / `NEXT_PUBLIC_AUTHOR_HANDLE` のように `AUTHOR` を含むだけの変数名。上記と同じ `AUTH(?:_|\b)` の境界により、`AUTH` の部分一致では検知しない（`GATSBY_BASIC_AUTH` や `VITE_AUTH_SERVER_DOMAIN` は引き続き検知対象）

また、**リポジトリ外に設定された環境変数は Gitleaks のスキャン対象外**です。GitHub Actions の Secrets / Variables や、Vercel などホスティングサービスの環境変数設定にパブリックプレフィックスの機密値が登録されていないかは、**マージ前に人手で確認**してください。

**マージ前後の確認チェックリスト（フロントエンド露出防止）**:

- [ ] `.env` / `.env.*` および CI 設定に、機密値を持つ公開プレフィックス付き変数が存在しないことを確認する。対象はすべての公開プレフィックス（`VITE_`・`NEXT_PUBLIC_`・`EXPO_PUBLIC_`・`NUXT_PUBLIC_`・`GATSBY_`・`REACT_APP_`・`VUE_APP_`・`NG_APP_`・`PUBLIC_`）。
- [ ] GitHub Actions の Secrets / Variables に上記すべての公開プレフィックスの機密値が登録されていないことを確認する。
- [ ] Vercel などホスティングサービスを利用する場合、その環境変数設定にも上記すべての公開プレフィックスの機密値が無いことを確認する。
- [ ] `bash scripts/test-gitleaks-rules.sh` を実行し、キーワードごとの回帰テストが green になることを確認する。
  - **Zizmor の定期監査**: `push` や `pull_request` 時の検査に加え、週次（毎週火曜 09:00 JST）の `schedule` トリガーにより定期監査している。これにより、既存のワークフローファイルに変更がない場合でも、Zizmor のルール更新に伴う新たな脆弱性を継続的に検知する。
  - **pre-commit および actionlint の定期監査**: 週次（毎週火曜 09:07 JST）の `schedule` トリガーにより、全ファイルおよび全ワークフローを定期監査している。目的は、ワークフローファイルやソースコードが長期間変更されなくても、外部状態の変化による検知漏れを確認することである。外部状態の変化とは、apt で導入される shellcheck / pyflakes の更新、`trufflehog` の外部検証結果の変化、ベースイメージの変化などを指す。pre-commit・各 hook・actionlint はいずれもバージョンや digest を固定している。そのため、ルールやツールの更新への追従は Renovate の更新 PR 経由で行い、定期実行では新ルールの検知は行わない。

### CI 実行時のネットワークエグレス監視 (Harden Runner)

悪意のあるサードパーティ Action や npm 依存パッケージによる不正な外部ネットワーク通信を検知・記録するため、`step-security/harden-runner` を導入しています。対象とする通信の例は、シークレットの外部送信などのサプライチェーン攻撃です。
現在の導入先は次のとおりです。`deploy.yml`・`ci.yml`・`secretlint.yml`・`trufflehog.yml`・`osv-scanner.yml`・`pre-commit.yml`。`codeql.yml`・`dependency-review.yml`・`sbom.yml`・`license-compliance.yml`・`scorecard.yml`・`checkov.yml`・`bearer.yml`。いずれも `audit` モードで動作させて予期せぬエンドポイントへの通信を監視・記録しています。通信ログが安定した後に `block` モードへの移行を検討します。

### 追加の漏洩防止対策 (コミット前検知のファイル拡張)

特定の強力なクレデンシャルファイルや、開発者ローカルのクラウドCLI認証ディレクトリが誤ってコミットされないように、対象を拡張しました。対象のファイルは `.p8`・`.ovpn`・`.kdbx`・`.publishsettings`、ディレクトリは `.aws/`・`.kube/`・`.docker/` です。拡張した設定は次のとおりです。`.gitignore`・`.gitattributes`・`.vscode/settings.json`・`.pre-commit-config.yaml` (`forbid-sensitive-files`)。これにより機密ファイルのコミット前検知が強化されます。

また、Bolt や Lovable 等の最新の AI エージェントが生成する一時ファイルや作業ディレクトリ（`.bolt/`、`.lovable/`）による意図せぬコンテキストの漏洩や、誤コミットを防止するため、同様に対象リストを拡張しています。

### CI 検知強化 (TruffleHog)

CI 上で動作する TruffleHog（`trufflehog.yml`）では、PR 実行時に `base` を空、`head` を PR の head SHA に指定し、PR の head に至る全履歴を走査します。
`base` と `head` の両方を空にすると、action（v3.97.9）が `pull_request` の base / head SHA を補完して `--since-commit` に渡すため、PR のコミット範囲に限った差分スキャンになります。
このため PR では `base` を空のまま、`head` のみを明示しています。
PR 以外のイベントは action 既定の挙動です。`push` は `github.event.before` からの差分、週次の `schedule` と `workflow_dispatch` は全履歴を走査します。
これにより、base より前の履歴に混入した有効なシークレットも PR の段階で検知できます。
TruffleHog は `--only-verified` により、実際に外部プロバイダで有効と判定されたシークレットのみを検知するため、全履歴スキャン化しても過剰検知（ノイズ）は発生しません。

### 追加のカスタム漏洩検知・抑止対策 (コミット前検知の Secretlint 拡張)

これまで CI（GitHub Actions）のみで実行されていた Secretlint を、`pre-commit` のローカルフックとしても実行するように設定を追加しました。
これにより、開発者が誤ってシークレットをコミットしようとした際、Gitleaks や TruffleHog に加えて、Secretlint の多層的なルール（API トークンや秘密鍵の包括的なパターンマッチ）によって、より確実にローカルで検知・ブロックされます。

### CI 検知強化 (detect-secrets CI ワークフロー導入)

`Yelp/detect-secrets` の検査を単独で実行する CI ワークフロー（`audit-secrets.yml`）を新設しました。
検査内容は `.pre-commit-config.yaml` の `detect-secrets` フックと同じ（`.secrets.baseline` との差分検査、同じ除外パターン、同じバージョン `1.5.0`）で、検知範囲は増えません。`pre-commit.yml` は `pre-commit run --all-files` で全フックをまとめて実行するため、`bun install` や他フックの結果と混ざらずに detect-secrets の失敗だけを切り分けられるよう、独立したジョブとして残しています。

- 実行契機: PR・push・週次の `schedule`・手動実行
- バージョン: `pip install detect-secrets==1.5.0` で固定し、`.pre-commit-config.yaml` の `rev` と揃える。更新するときは両方を同時に変更すること
