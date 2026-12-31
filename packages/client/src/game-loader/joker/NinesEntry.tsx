import { useEffect, useRef, useState } from 'react'
import { PRIVATE_TOURNAMENT_MAX_ENTRY_COINS, type JokerEnter, type PublicUser } from '@derasarium/shared'
import { apiFetch } from '../../lib/api'

function coins(n: number) {
  return n.toLocaleString('en-US') + (n === 1 ? ' Coin' : ' Coins')
}

type Review = {
  fee: number
  close: () => void
  locked: boolean
  confirm: () => void
  host?: boolean
  isPublic?: boolean
}

export function ReviewEntry({ fee, close, locked, confirm, host, isPublic }: Review) {
  const ref = useRef<HTMLDialogElement>(null)
  const [user, setUser] = useState<PublicUser | null>()
  useEffect(() => {
    const sheet = ref.current!
    sheet.showModal()
    const controller = new AbortController()
    void apiFetch<{ user: PublicUser }>('/api/auth/me', { signal: controller.signal })
      .then((data) => setUser(data.user))
      .catch(() => {
        if (!controller.signal.aborted) setUser(null)
      })
    return () => {
      controller.abort()
      sheet.close()
    }
  }, [])
  return (
    <dialog ref={ref} className="gj-sheet gj-confirm" aria-labelledby="gj-confirm-title" onCancel={close}>
      <header>
        <span className="gj-kicker">{isPublic ? 'Public' : 'Private'} · Four players</span>
        <button aria-label="Close" onClick={close}>
          ×
        </button>
      </header>
      <h2 id="gj-confirm-title">Nines tournament</h2>
      <div className="gj-terms">
        <span>
          Your entry <b>{coins(fee)}</b>
        </span>
        <span>
          Winner receives <b>{coins(4 * fee)}</b>
        </span>
      </div>
      <p>
        Four hands of nine cards. All four entries are charged together when the table fills. Cancel before then for
        free.
      </p>
      <p>
        Highest eligible score wins. A tie for first returns all entries. Leaving during play forfeits your chance to
        win.
      </p>
      {user === undefined ? (
        <p role="status">Checking balance…</p>
      ) : user === null ? (
        <a className="gj-resume" href="/login">
          Sign in to enter with Coins
        </a>
      ) : (
        <>
          <p>
            {user.username} · {coins(user.balances.coins)} available
          </p>
          {user.balances.coins < fee ? (
            <p role="alert">You need {coins(fee - user.balances.coins)} more to enter.</p>
          ) : (
            <button className="gj-primary" disabled={locked} onClick={confirm}>
              {host ? 'Host' : 'Enter'} for {coins(fee)}
            </button>
          )}
        </>
      )}
      <button className="gj-outline gj-full" onClick={close}>
        Cancel
      </button>
    </dialog>
  )
}

export function NinesEntry({
  publicFee,
  send,
  locked,
}: {
  publicFee: number
  send: (request: JokerEnter) => void
  locked: boolean
}) {
  const [amount, setAmount] = useState(String(publicFee))
  const [review, setReview] = useState<'public' | 'create'>()
  const fee = Number(amount)
  const valid = /^[1-9]\d{0,4}$/.test(amount) && fee <= PRIVATE_TOURNAMENT_MAX_ENTRY_COINS
  const selected = review === 'public' ? publicFee : fee
  return (
    <div className="gj-cup">
      <strong>Nines · Four hands of nine</strong>
      <p>Four players. The winner takes the full pot.</p>
      <button className="gj-primary" disabled={locked} onClick={() => setReview('public')}>
        Public · {coins(publicFee)} entry · {coins(publicFee * 4)} prize
      </button>
      <label className="gj-fee">
        Private entry per player
        <input inputMode="numeric" value={amount} maxLength={5} onChange={(e) => setAmount(e.target.value)} /> Coins
      </label>
      <button className="gj-outline gj-full" disabled={locked || !valid} onClick={() => setReview('create')}>
        {valid ? 'Host private · ' + coins(fee * 4) + ' prize' : 'Enter 1–10,000 whole Coins'}
      </button>
      {review && (
        <ReviewEntry
          fee={selected}
          host={review === 'create'}
          isPublic={review === 'public'}
          locked={locked}
          close={() => setReview(undefined)}
          confirm={() => {
            setReview(undefined)
            send({ kind: review, format: 'tournament', fee: selected })
          }}
        />
      )}
    </div>
  )
}
