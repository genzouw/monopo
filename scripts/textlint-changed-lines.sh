#!/usr/bin/env bash
#
# ベースとの差分で追加・変更した行に掛かる textlint の指摘だけを報告し、1 件でもあれば失敗する。
#
# 使い方: scripts/textlint-changed-lines.sh <ベースの ref>
#   差分は "<ベースの ref>...HEAD"（マージベースとの差分）で取る。
#
# 背景:
#   textlint は main の必須チェックではないため、指摘が main に残ることがある。依存の更新で指摘が増えることもある。
#   その状態で全体やファイル単位の検査を判定に使うと、指摘を持ち込んでいない PR も失敗する。
#   そこで、変更した行と位置が重なる指摘だけを PR が持ち込んだ指摘とみなす。
#   指摘がある行を編集した場合は、その行の指摘も直す必要がある。
#
# 判定:
#   - 対象は追加・変更・リネームした .md（git diff --diff-filter=AMR）。リネームだけの行は変更行に数えない
#   - 変更行は git diff -U0 のハンクの新しい側の行範囲
#   - 指摘の行範囲は textlint の JSON 出力の loc.start.line〜loc.end.line
#   - HEAD の実ファイルを textlint に渡すため、.textlintignore はそのまま効く
#
# 検出しないもの（指摘の位置に変更行が無いため）:
#   - 行の削除だけで前後の文がつながり、残った行に指摘が出る場合
#   - 指摘が後ろの文に付くルール（no-doubled-conjunction など）で、追加・変更した行の影響で
#     未変更の行に指摘が出る場合
#
# 終了コード:
#   0: 変更行に掛かる指摘なし / 1: 変更行に掛かる指摘あり / 2: 引数・git・textlint の異常
#
# 環境変数:
#   TEXTLINT: textlint の実行ファイル（既定: リポジトリの node_modules/.bin/textlint）
#   GITHUB_ACTIONS: true のとき、指摘を GitHub Actions のアノテーションとしても出力する

set -euo pipefail

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
  echo "使い方: $0 <ベースの ref>" >&2
  exit 2
fi
BASE="$1"

# textlint の JSON の filePath は絶対パスのため、シンボリックリンクを解決したパスで揃える
TOP="$(cd "$(git rev-parse --show-toplevel)" && pwd -P)"
cd "$TOP"
TEXTLINT="${TEXTLINT:-$TOP/node_modules/.bin/textlint}"

if ! git rev-parse --verify --quiet "${BASE}^{commit}" >/dev/null; then
  echo "❌ ベースの ref を解決できません: $BASE" >&2
  exit 2
fi

# 変更行の範囲を「パス<TAB>開始行<TAB>終了行」で得る。
# 利用者の git 設定に左右されないよう、接頭辞・リネーム検出・外部 diff を明示する。
if ! diff_output="$(git -c core.quotepath=false diff -U0 --no-color --no-ext-diff --find-renames \
  --src-prefix=a/ --dst-prefix=b/ --diff-filter=AMR "${BASE}...HEAD" -- '*.md')"; then
  echo "❌ ベースとの差分を取得できません: ${BASE}...HEAD" >&2
  exit 2
fi

ranges="$(printf '%s\n' "$diff_output" | awk '
  # 空白を含むパスでは、git が行末にタブを付ける
  /^\+\+\+ b\// { path = substr($0, 7); sub(/\t$/, "", path); next }
  /^@@ / {
    # @@ -a[,b] +c[,d] @@ の +c[,d] を取り出す。d を省略したときは 1 行
    split($3, new_side, ",")
    start = substr(new_side[1], 2) + 0
    count = (2 in new_side) ? new_side[2] + 0 : 1
    if (count > 0) printf "%s\t%d\t%d\n", path, start, start + count - 1
  }
')"

if [ -z "$ranges" ]; then
  echo "✅ 変更した .md の行はありません"
  exit 0
fi

# macOS 標準の bash 3.2 でも動くよう、mapfile を使わずに配列へ読み込む
files=()
while IFS= read -r file; do
  files+=("$file")
done < <(printf '%s\n' "$ranges" | cut -f1 | sort -u)
# 先頭が - のパスをオプションと解釈させないため、./ を付けて渡す
textlint_args=()
for file in "${files[@]}"; do
  textlint_args+=("./$file")
done

status=0
result="$("$TEXTLINT" --format json "${textlint_args[@]}")" || status=$?
# textlint は指摘なしで 0、指摘ありで 1 を返す。それ以外は設定や実行の異常
if [ "$status" -ne 0 ] && [ "$status" -ne 1 ]; then
  echo "❌ textlint が異常終了しました（終了コード: $status）" >&2
  exit 2
fi
if ! printf '%s' "$result" | jq -e 'type == "array"' >/dev/null 2>&1; then
  echo "❌ textlint の出力を JSON として読めません" >&2
  printf '%s\n' "$result" >&2
  exit 2
fi

# 変更行と行範囲が重なる指摘を「パス<TAB>行<TAB>列<TAB>ルール<TAB>メッセージ」で得る。
# no-mix-dearu-desumasu のメッセージ末尾にある文書全体の集計（Total:）は除く
findings="$(printf '%s' "$result" | jq -r \
  --arg top "$TOP/" \
  --arg ranges "$ranges" '
  ($ranges | split("\n") | map(select(. != "") | split("\t")
    | {path: .[0], start: (.[1] | tonumber), end: (.[2] | tonumber)})) as $changed
  | .[]
  | (.filePath | ltrimstr($top)) as $path
  | .messages[]
  | (.loc.start.line // .line) as $s
  | (.loc.end.line // .line) as $e
  | select(any($changed[]; .path == $path and .start <= $e and .end >= $s))
  | [$path, .line, .column, .ruleId,
     (.message | sub("\\s*Total:[\\s\\S]*$"; "") | gsub("\\s*\n\\s*"; " "))]
  | @tsv
')"

if [ -z "$findings" ]; then
  echo "✅ 変更した行に textlint の指摘はありません（対象: ${#files[@]} ファイル）"
  exit 0
fi

# ワークフローコマンドに含められない文字をエスケープする。プロパティの値は , と : も対象
escape_data() {
  local value="${1//%/%25}"
  value="${value//$'\r'/%0D}"
  printf '%s' "${value//$'\n'/%0A}"
}
escape_property() {
  local value
  value="$(escape_data "$1")"
  value="${value//:/%3A}"
  printf '%s' "${value//,/%2C}"
}

count="$(printf '%s\n' "$findings" | wc -l | tr -d ' ')"
echo "❌ 変更した行に textlint の指摘が ${count} 件あります"
while IFS=$'\t' read -r path line column rule message; do
  echo "${path}:${line}:${column} ${rule} ${message}"
  if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
    echo "::error file=$(escape_property "$path"),line=${line},col=${column},title=$(escape_property "$rule")::$(escape_data "$message")"
  fi
done < <(printf '%s\n' "$findings")
exit 1
