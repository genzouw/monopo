#!/usr/bin/env bash
# scripts/textlint-changed-lines.sh の判定を固定するための回帰テスト。
#
# 一時ディレクトリに git リポジトリを作り、main ブランチとの差分ごとに
# 期待する終了コードと出力になるかを確かめる。textlint はリポジトリの
# node_modules にあるものを使うため、先に bun install を済ませておく。
#
# 指摘の例には、行単位で判定される no-exclamation-question-mark（「！」）を使う。
# 複数行にまたがる指摘の例には、折り返した文全体を範囲とする sentence-length を使う。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_SCRIPT="$REPO_ROOT/scripts/textlint-changed-lines.sh"
export TEXTLINT="$REPO_ROOT/node_modules/.bin/textlint"

if [ ! -x "$TARGET_SCRIPT" ]; then
  echo "❌ $TARGET_SCRIPT が見つからないか実行権限がありません。" >&2
  exit 1
fi
if [ ! -x "$TEXTLINT" ]; then
  echo "❌ $TEXTLINT が見つかりません。bun install を実行してください。" >&2
  exit 1
fi

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# 利用者の git 設定（署名・フック・既定ブランチ）に左右されないようにする
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
# GitHub Actions 上でも、アノテーションの検査以外では出力を揃える
unset GITHUB_ACTIONS

CLEAN_LINE="これは問題のない文です。"
BAD_LINE="これは感嘆符のある文です！"
# 2 行に折り返した 1 文。WRAPPED_TAIL では上限（150 文字）以内、WRAPPED_LONG_TAIL では上限を超える
WRAPPED_HEAD="この文は複数行に折り返した長い文が変更した行の範囲と重なるかを確かめるための例として用意したもので、開始行から終了行までをひとつの指摘として報告するかどうかを確かめるために、文字数の上限に近い長さになるよう語句を足して"
WRAPPED_TAIL="書いています。"
WRAPPED_LONG_TAIL="書いていますが、二行目だけに語句を書き足して文字数の上限を大きく超えるようにしています。"

# main に「既存の指摘が 1 件ある文書」を置いたリポジトリを作り、feature ブランチへ移る
setup_repo() {
  local dir="$1"
  mkdir -p "$dir"
  git -C "$dir" init -q -b main
  cp "$REPO_ROOT/.textlintrc.json" "$dir/.textlintrc.json"
  printf 'ignored.md\n' >"$dir/.textlintignore"
  printf 'node_modules\n' >"$dir/.gitignore"
  ln -s "$REPO_ROOT/node_modules" "$dir/node_modules"
  printf '# 見出し\n\n%s\n\n%s\n\n%s\n' "$CLEAN_LINE" "$BAD_LINE" "$CLEAN_LINE" >"$dir/doc.md"
  printf '# 見出し\n\n%s\n' "$CLEAN_LINE" >"$dir/ignored.md"
  git -C "$dir" add -A
  git -C "$dir" commit -q -m base
  git -C "$dir" checkout -q -b feature
}

commit_all() {
  git -C "$1" add -A
  git -C "$1" commit -q -m change
}

exit_code=0
case_no=0

# 新しいリポジトリで準備の関数を実行し、スクリプトの終了コードと出力を検査する
assert_case() {
  local label="$1"
  local prepare="$2"
  local expected_status="$3"
  local expected_pattern="$4"
  local base_ref="${5:-main}"

  case_no=$((case_no + 1))
  local dir="$WORKDIR/case-$case_no"
  setup_repo "$dir"
  "$prepare" "$dir"

  local output
  local status=0
  output="$(cd "$dir" && "$TARGET_SCRIPT" "$base_ref" 2>&1)" || status=$?

  if [ "$status" -ne "$expected_status" ]; then
    echo "❌ ${label}: 終了コードが期待と異なります（実際: ${status} / 期待: ${expected_status}）"
    echo "   出力: ${output}"
    exit_code=1
    return
  fi
  if [[ "$output" != *"$expected_pattern"* ]]; then
    echo "❌ ${label}: 出力に期待するメッセージが含まれていません（期待: 「${expected_pattern}」）"
    echo "   出力: ${output}"
    exit_code=1
    return
  fi
  echo "✅ ${label}: 終了コード ${status}、期待するメッセージを含む出力"
}

prepare_no_md_change() {
  printf 'x\n' >"$1/other.txt"
  commit_all "$1"
}
prepare_edit_clean_line() {
  # 既存の指摘がある行（5 行目）は触らず、3 行目だけを変える
  sed -i.bak '3s/.*/これも問題のない文です。/' "$1/doc.md" && rm "$1/doc.md.bak"
  commit_all "$1"
}
prepare_add_bad_line() {
  printf '\n%s\n' "$BAD_LINE" >>"$1/doc.md"
  commit_all "$1"
}
prepare_fix_one_add_one() {
  # 既存の指摘を 1 件直し、別の行に 1 件足す（件数は変わらない）
  sed -i.bak "5s/.*/${CLEAN_LINE}/" "$1/doc.md" && rm "$1/doc.md.bak"
  printf '\n%s\n' "$BAD_LINE" >>"$1/doc.md"
  commit_all "$1"
}
prepare_fix_only() {
  sed -i.bak "5s/.*/${CLEAN_LINE}/" "$1/doc.md" && rm "$1/doc.md.bak"
  commit_all "$1"
}
prepare_touch_bad_line() {
  # 既存の指摘がある行を、指摘を残したまま編集する
  sed -i.bak '5s/.*/これも感嘆符のある文です！/' "$1/doc.md" && rm "$1/doc.md.bak"
  commit_all "$1"
}
prepare_new_bad_file() {
  printf '# 新規\n\n%s\n' "$BAD_LINE" >"$1/new.md"
  commit_all "$1"
}
prepare_new_clean_file() {
  printf '# 新規\n\n%s\n' "$CLEAN_LINE" >"$1/new.md"
  commit_all "$1"
}
prepare_ignored_bad_line() {
  printf '\n%s\n' "$BAD_LINE" >>"$1/ignored.md"
  commit_all "$1"
}
prepare_rename_only() {
  git -C "$1" mv doc.md renamed.md
  commit_all "$1"
}
prepare_rename_and_add_bad_line() {
  git -C "$1" mv doc.md renamed.md
  printf '\n%s\n' "$BAD_LINE" >>"$1/renamed.md"
  commit_all "$1"
}
prepare_space_in_name() {
  printf '# 新規\n\n%s\n' "$BAD_LINE" >"$1/with space.md"
  commit_all "$1"
}
prepare_extend_wrapped_sentence_tail() {
  # main に折り返した文を足し、feature では 2 行目（4 行目）だけを書き足して上限を超えさせる。
  # 指摘は文の開始行（3 行目）に付くため、指摘の終了行まで見ないと変更行と重ならない
  git -C "$1" checkout -q main
  printf '# 見出し\n\n%s\n%s\n' "$WRAPPED_HEAD" "$WRAPPED_TAIL" >"$1/long.md"
  commit_all "$1"
  git -C "$1" checkout -q -B feature
  printf '# 見出し\n\n%s\n%s\n' "$WRAPPED_HEAD" "$WRAPPED_LONG_TAIL" >"$1/long.md"
  commit_all "$1"
}
prepare_broken_config() {
  # 設定が JSON として壊れていると、textlint は「No rules found」と出して終了コード 0 か 1 で終わる
  printf '{"rules": \n' >"$1/.textlintrc.json"
  printf '\n%s\n' "$CLEAN_LINE" >>"$1/doc.md"
  commit_all "$1"
}
prepare_nothing() {
  :
}

echo "── 1. .md を変更していない ──"
assert_case ".md の変更なし" prepare_no_md_change 0 "変更した .md の行はありません"

echo ""
echo "── 2. 既存の指摘があるファイルで、指摘の無い行だけを変更 ──"
assert_case "指摘の無い行の変更" prepare_edit_clean_line 0 "変更した行に textlint の指摘はありません"

echo ""
echo "── 3. 指摘のある行を追加 ──"
assert_case "指摘の追加" prepare_add_bad_line 1 "doc.md:9:"

echo ""
echo "── 4. 既存の指摘を 1 件直し、別の行に 1 件足す ──"
assert_case "件数が同じでも新しい指摘は失敗" prepare_fix_one_add_one 1 "doc.md:9:"

echo ""
echo "── 5. 既存の指摘を直すだけ ──"
assert_case "指摘の修正のみ" prepare_fix_only 0 "変更した行に textlint の指摘はありません"

echo ""
echo "── 6. 既存の指摘がある行を、指摘を残したまま編集 ──"
assert_case "触った行の既存の指摘" prepare_touch_bad_line 1 "doc.md:5:"

echo ""
echo "── 7. 新しいファイル ──"
assert_case "新規ファイルに指摘あり" prepare_new_bad_file 1 "new.md:3:"
assert_case "新規ファイルに指摘なし" prepare_new_clean_file 0 "変更した行に textlint の指摘はありません"

echo ""
echo "── 8. .textlintignore の対象 ──"
assert_case "ignore 対象への指摘の追加" prepare_ignored_bad_line 0 "変更した行に textlint の指摘はありません"

echo ""
echo "── 9. リネーム ──"
assert_case "リネームのみ" prepare_rename_only 0 "変更した .md の行はありません"
assert_case "リネームと指摘の追加" prepare_rename_and_add_bad_line 1 "renamed.md:9:"

echo ""
echo "── 10. 空白を含むファイル名 ──"
assert_case "空白を含むファイル名" prepare_space_in_name 1 "with space.md:3:"

echo ""
echo "── 11. 複数行にまたがる指摘 ──"
assert_case "折り返した文の 2 行目だけの変更" prepare_extend_wrapped_sentence_tail 1 "long.md:3:"

echo ""
echo "── 12. 異常系（0 件と区別して終了コード 2 にする） ──"
assert_case "壊れた設定" prepare_broken_config 2 "textlint の出力を JSON として読めません"
assert_case "解決できないベース" prepare_nothing 2 "ベースの ref を解決できません" "no-such-branch"
# 終了コード 2 以上は、textlint の実体を差し替えて確かめる
printf '#!/usr/bin/env bash\necho "[]"\nexit 2\n' >"$WORKDIR/textlint-exit-2"
chmod +x "$WORKDIR/textlint-exit-2"
TEXTLINT="$WORKDIR/textlint-exit-2" assert_case "textlint の異常終了" prepare_add_bad_line 2 "textlint が異常終了しました（終了コード: 2）"

echo ""
echo "── 13. GitHub Actions のアノテーション ──"
case_no=$((case_no + 1))
annotation_dir="$WORKDIR/case-$case_no"
setup_repo "$annotation_dir"
prepare_add_bad_line "$annotation_dir"
annotation_status=0
annotation_output="$(cd "$annotation_dir" && GITHUB_ACTIONS=true "$TARGET_SCRIPT" main 2>&1)" || annotation_status=$?
if [ "$annotation_status" -eq 1 ] &&
  [[ "$annotation_output" == *"::error file=doc.md,line=9,col="* ]] &&
  [[ "$annotation_output" == *"title=ja-technical-writing/no-exclamation-question-mark::"* ]]; then
  echo "✅ アノテーション: 指摘の位置とルールを含む ::error を出力"
else
  echo "❌ アノテーション: 期待する ::error 行がありません（終了コード: ${annotation_status}）"
  echo "   出力: ${annotation_output}"
  exit_code=1
fi

echo ""
if [ "$exit_code" -eq 0 ]; then
  echo "✅ すべての回帰テストが成功しました"
else
  echo "❌ 回帰テストに失敗しました" >&2
fi

exit "$exit_code"
