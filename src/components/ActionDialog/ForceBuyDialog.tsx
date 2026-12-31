import { useId } from 'react';
import type { BoardSpace, Player } from '../../game/types';
import Dialog from '../common/Dialog';
import Button from '../common/Button';
import styles from './ActionDialog.module.css';

type ForceBuyDialogProps = {
  space: BoardSpace;
  currentPlayer: Player;
  owner: Player;
  houses: number;
  /** 買い取りの金額。reducer が請求する金額と同じ値を渡す */
  cost: number;
  onBuy: () => void;
  onDecline: () => void;
};

/**
 * 買い取り確認ダイアログ。
 * 他プレイヤー所有の土地を `cost` の金額で強制的に買い取るアクションを表示し、
 * 所持金が不足している場合は購入ボタンを無効化したうえで
 * `aria-describedby` で結び付けた補助メッセージから理由を伝える。
 * カスタムボタンは `disabled` ではなく `aria-disabled` でクリックを抑止しているため、
 * ネイティブの `disabled` が持つツールチップ表示が失われる。そのため `title` にも
 * 同じ理由文言を設定し、マウスユーザーへもホバーで無効理由を伝えられるようにしている。
 */
export default function ForceBuyDialog({
  space,
  currentPlayer,
  owner,
  houses,
  cost,
  onBuy,
  onDecline,
}: ForceBuyDialogProps) {
  const noMoneyHintId = useId();
  const canAfford = currentPlayer.money >= cost;
  const toOwner = Math.floor(cost * 0.6);
  const houseSellBack =
    houses > 0 && space.houseCost !== undefined
      ? Math.floor(space.houseCost * houses * 0.5)
      : 0;

  return (
    <Dialog
      title="かいとる？"
      onClose={onDecline}
      actions={
        <>
          <Button
            onClick={onBuy}
            aria-disabled={!canAfford}
            aria-describedby={!canAfford ? noMoneyHintId : undefined}
            title={!canAfford ? 'おかねがたりないよ' : undefined}
          >
            ${cost.toLocaleString()}で買いとる！
          </Button>
          <Button variant="secondary" onClick={onDecline}>
            やめておく
          </Button>
        </>
      }
    >
      <div className={styles.propertyInfo}>
        <div className={styles.propertyName}>{space.name}</div>
        <div className={styles.propertyPrice}>もちぬし: {owner.name}</div>
        <div className={styles.propertyPrice}>
          かいとりの金がく: ${cost.toLocaleString()}
        </div>
        <div
          className={styles.propertyPrice}
          style={{ fontSize: 12, opacity: 0.7 }}
        >
          （{owner.name}に${toOwner.toLocaleString()}
          {houseSellBack > 0 && ` + おうち分$${houseSellBack.toLocaleString()}`}
          、のこりは銀行へ）
        </div>
        {houses > 0 && (
          <div style={{ fontSize: 12, opacity: 0.7 }}>
            ※ おうち({houses}けん)はとりこわされるよ
          </div>
        )}
        <div className={styles.propertyPrice} style={{ marginTop: 8 }}>
          もってるおかね: ${currentPlayer.money.toLocaleString()}
        </div>
        {!canAfford && (
          <div
            id={noMoneyHintId}
            style={{ color: 'var(--color-danger)', fontSize: 13, marginTop: 4 }}
          >
            おかねがたりないよ
          </div>
        )}
      </div>
    </Dialog>
  );
}
