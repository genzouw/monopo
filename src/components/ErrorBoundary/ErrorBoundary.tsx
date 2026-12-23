import { Component } from 'react';
import type { ReactNode } from 'react';
import Button from '../common/Button';
import { buildReportUrl } from './reportUrl';

type Props = { children: ReactNode };
type State = { failure: { error: unknown } | null };

/** 描画中の例外を受け止め、白画面の代わりに再読み込みと不具合報告の案内を表示する。 */
export default class ErrorBoundary extends Component<Props, State> {
  override state: State = { failure: null };

  /**
   * 例外を受け取り、エラー画面を表示する状態へ切り替える。
   * `null` が投げられた場合も区別できるよう、値をオブジェクトで包んで持つ。
   *
   * @param error - 描画中に投げられた値
   * @returns 次の状態
   */
  static getDerivedStateFromError(error: unknown): State {
    return { failure: { error } };
  }

  /**
   * 例外が無ければ子要素を、あればエラー画面を描画する。
   *
   * @returns 描画する要素
   */
  override render() {
    const { failure } = this.state;
    if (failure === null) return this.props.children;
    // index.css が body 側のスクロールを止めているため、main でスクロールさせる
    return (
      <main
        style={{
          height: '100%',
          overflowY: 'auto',
          padding: 24,
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 24,
        }}
      >
        <div role="alert">
          <h1>エラーがおきました</h1>
          <p>
            ゲームのとちゅうだったときは、よみこみなおしてから「つづきからあそぶ」をえらんでください。
          </p>
        </div>
        <Button size="large" onClick={() => window.location.reload()}>
          よみこみなおす
        </Button>
        <p>
          <a
            href={buildReportUrl(failure.error)}
            target="_blank"
            rel="noreferrer"
          >
            GitHub で不具合を報告する（公開されます）
          </a>
        </p>
      </main>
    );
  }
}
