import { useEffect, useRef, useState } from 'react'
import { ContentState, InlineFeedback, RetryButton, Button, IconCopyOutlineRegular, IconEditOutlineRegular, IconUserOutlineMedium, Input, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { sprixMarket, type SprixProfile } from './SprixWallet.tsx'
import { SprixReceivingAccount, type ReceivingAccount } from './SprixReceivingAccount.tsx'
import { SprixPhoneChange } from './SprixPhoneChange.tsx'
import { SprixJobEligibility, type JobEligibility } from './SprixJobEligibility.tsx'
import type { AccountTranslate } from './locales.ts'
import css from './AccountSection.module.css'

export function SprixAvatar({ url }: { url: string | undefined }) {
  const [failedUrl, setFailedUrl] = useState<string>()
  if (!url || url === failedUrl) return <IconUserOutlineMedium size={16} />
  return <img src={url} alt="" className={css.sprixAvatar} onError={() => setFailedUrl(url)} />
}

function errorText(error: unknown) {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method 'sprix:market': (?:Error: )?/, '')
    : '请求未完成，请重试。'
}

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('无法读取头像文件'))
    reader.readAsDataURL(file)
  })
}

type AccountLookup<T> = { accountId: string; result: T | null }

export function SprixAccountSection({ t }: { t: AccountTranslate }) {
  const [profile, setProfile] = useState<SprixProfile | null>()
  const [revision, reload] = useState(0)
  const [draft, setDraft] = useState<string>()
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [receiving, setReceiving] = useState<AccountLookup<ReceivingAccount>>()
  const [receivingRevision, retryReceiving] = useState(0)
  const [manageReceiving, setManageReceiving] = useState(false)
  const [jobEligibility, setJobEligibility] = useState<AccountLookup<JobEligibility>>()
  const [eligibilityRevision, retryEligibility] = useState(0)
  const [openingEligibility, setOpeningEligibility] = useState(false)
  const [changingPhone, setChangingPhone] = useState(false)
  const pending = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const market = sprixMarket()
  const accountId = profile?.id
  const receivingAccount = receiving && receiving.accountId === accountId ? receiving.result : undefined
  const eligibility = jobEligibility && jobEligibility.accountId === accountId ? jobEligibility.result : undefined

  useEffect(() => {
    if (!market) return
    let active = true
    void market.call<SprixProfile | null>('accountProfile').then((value) => {
      if (active) setProfile(value)
    }).catch((error) => {
      if (active) setError(errorText(error))
    })
    return () => { active = false }
  }, [market, revision])

  useEffect(() => {
    if (!market || !accountId) return
    let active = true
    void market.call<ReceivingAccount>('receivingAccount').then((value) => {
      if (active) setReceiving({ accountId, result: value })
    }, () => { if (active) setReceiving({ accountId, result: null }) })
    return () => { active = false }
  }, [market, accountId, receivingRevision])

  useEffect(() => {
    if (!market || !accountId) return
    let request = 0
    const refresh = () => {
      const current = ++request
      void market.call<JobEligibility>('receivingEligibility', { accountId }).then((value) => {
        if (request === current) setJobEligibility({ accountId, result: value })
      }, () => { if (request === current) setJobEligibility({ accountId, result: null }) })
    }
    refresh()
    window.addEventListener('sprix:eligibility-changed', refresh)
    return () => {
      request++
      window.removeEventListener('sprix:eligibility-changed', refresh)
    }
  }, [market, accountId, eligibilityRevision])

  async function saveNickname() {
    if (draft === undefined || !profile || !market || pending.current) return
    const nickname = draft.trim()
    if (nickname === profile.nickname) { setDraft(undefined); return }
    if (!nickname || !/^[\p{Script=Han}A-Za-z0-9 _.·-]+$/u.test(nickname) || [...nickname].length > 20) {
      setError(nickname ? '昵称须为 1–20 个字符，仅支持中文、英文、数字、空格及 _ - . ·' : '请输入昵称')
      return
    }
    pending.current = true
    setBusy(true)
    setFeedback('')
    setError('')
    try {
      setProfile(await market.call<SprixProfile>('updateNickname', { nickname }))
      setDraft(undefined)
      setFeedback('昵称已更新')
      window.dispatchEvent(new Event('sprix:session-changed'))
    } catch (error) { setError(errorText(error)) }
    finally { pending.current = false; setBusy(false) }
  }

  async function upload(file: File) {
    if (!market || pending.current) return
    setFeedback('')
    setError('')
    if (!['image/png', 'image/jpeg'].includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) {
      setError('请选择 2 MB 以内的 PNG 或 JPEG 头像')
      return
    }
    pending.current = true
    setBusy(true)
    try {
      const change = await market.call<{ avatarUrl?: string }>('uploadAvatar', {
        mediaType: file.type, data: await encodeFile(file),
      })
      setProfile(current => current && { ...current, ...change })
      setFeedback('头像已更新')
      window.dispatchEvent(new Event('sprix:session-changed'))
    } catch (error) { setError(errorText(error)) }
    finally { pending.current = false; setBusy(false) }
  }

  async function copyId(id: string) {
    setError('')
    try {
      await navigator.clipboard.writeText(id)
      setFeedback('User ID 已复制')
    } catch { setError('无法复制 User ID，可选中文本手动复制') }
  }

  async function logout(accountId: string) {
    if (!market || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await market.call<boolean>('logout', { accountId }) }
    catch (cause) { setError(errorText(cause)) }
    finally { pending.current = false; setBusy(false) }
  }

  if (!profile) return <section className={css.section} aria-label="闪电AI 账户资料">
    {error ? <ContentState kind="error" label={error} action={<RetryButton onClick={() => {
      setError('')
      reload(value => value + 1)
    }}>重试</RetryButton>} />
      : <ContentState kind={profile === null ? 'empty' : 'loading'} label={profile === null ? '请先登录 闪电AI 账户。' : '正在读取账户资料…'} />}
  </section>
  return <section className={`${css.section} ${css.sprixSection}`} aria-label="闪电AI 账户资料">
    <div className={css.card}>
      <div className={css.identity}>
        <span className={css.avatar}><SprixAvatar url={profile.avatarUrl} /></span>
        <span className={css.name}>头像</span>
      </div>
      <input ref={picker} type="file" accept="image/png,image/jpeg" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void upload(file)
      }} />
      <Button variant="outline" size="sm" disabled={busy} onClick={() => picker.current?.click()}>更换头像</Button>
    </div>
    <div className={css.balanceCard}>
      <div className={css.row}>
        <span>昵称</span>
        {draft === undefined
          ? <span className={css.actions}>
            <strong>{profile.nickname}</strong>
            <Tooltip label={t('sprixEditNickname')} side="top" portal>
              <Button size="sm" className={css.sprixRowIcon} disabled={busy} aria-label={t('sprixEditNickname')}
                icon={<IconEditOutlineRegular aria-hidden="true" />}
                onClick={() => { setFeedback(''); setError(''); setDraft(profile.nickname) }} />
            </Tooltip>
          </span>
          : <Input className={css.sprixNickname ?? ''} aria-label="昵称" autoFocus value={draft} disabled={busy}
            onChange={(event) => { setDraft([...event.currentTarget.value].slice(0, 20).join('')); setError('') }}
            onBlur={() => void saveNickname()}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') { event.preventDefault(); void saveNickname() }
              if (event.key === 'Escape') { event.stopPropagation(); setDraft(undefined); setError('') }
            }} />}
      </div>
      <div className={css.divider} />
      <div className={css.row}>
        <span>User ID</span>
        <span className={css.actions}>
          <strong className={css.sprixUserId}>{profile.id}</strong>
          <Tooltip label={t('sprixCopyUserId')} side="top" portal>
            <Button size="sm" className={css.sprixRowIcon} icon={<IconCopyOutlineRegular aria-hidden="true" />}
              aria-label={t('sprixCopyUserId')} onClick={() => void copyId(profile.id)} />
          </Tooltip>
        </span>
      </div>
      <div className={css.divider} />
      <div className={css.row}><span>绑定手机号</span><span className={css.actions}>
        <strong>{profile.maskedPhone || '暂不可用'}</strong>
        <Button variant="outline" size="sm" disabled={busy || !profile.maskedPhone} onClick={() => setChangingPhone(true)}>换绑手机号</Button>
      </span></div>
      <div className={css.divider} />
      <div className={css.row}><span>接单资格</span>
        {eligibility?.open ? <strong>已开通</strong>
          : eligibility ? <span className={css.actions}><strong>未开通</strong>
            <Button variant="outline" size="sm" onClick={() => setOpeningEligibility(true)}>开通接单资格</Button></span>
            : eligibility === null ? <InlineFeedback kind="error" action={<RetryButton onClick={() => { setJobEligibility(undefined); retryEligibility(value => value + 1) }}>
              重试读取接单资格
            </RetryButton>}>接单资格读取失败</InlineFeedback>
              : <ContentState kind="loading" label={t('sprixEligibilityLoading')} />}
      </div>
      <div className={css.divider} />
      <div className={css.row}><span>支付宝收款账户</span>
        {receivingAccount ? <span className={css.actions}>
          <strong>{receivingAccount.bound ? receivingAccount.accountMasked || '已绑定' : '未绑定'}</strong>
          <Button variant="outline" size="sm" onClick={() => setManageReceiving(true)}>
            {receivingAccount.bound ? '换绑提现账户' : '绑定提现账户'}
          </Button>
        </span> : receivingAccount === null ? <InlineFeedback kind="error" action={<RetryButton onClick={() => { setReceiving(undefined); retryReceiving(value => value + 1) }}>
          重试读取提现账户
        </RetryButton>}>提现账户读取失败</InlineFeedback>
          : <ContentState kind="loading" label={t('sprixReceivingLoading')} />}
      </div>
    </div>
    {market && changingPhone &&
      <SprixPhoneChange key={profile.id} profile={profile} market={market} onClose={() => setChangingPhone(false)} />}
    {market && openingEligibility &&
      <SprixJobEligibility t={t} key={profile.id} accountId={profile.id} market={market}
        onClose={() => setOpeningEligibility(false)}
        onOpened={(value) => {
          setJobEligibility({ accountId: profile.id, result: value })
          setFeedback('接单资格已开通')
          setOpeningEligibility(false)
          window.dispatchEvent(new Event('sprix:eligibility-changed'))
        }} />}
    {market && manageReceiving && receivingAccount &&
      <SprixReceivingAccount t={t} key={profile.id} accountId={profile.id} current={receivingAccount} market={market}
        onClose={() => { setManageReceiving(false); retryReceiving(value => value + 1) }}
        onBound={(value) => {
          setFeedback(receivingAccount.bound ? '支付宝收款账户已换绑' : '支付宝收款账户已绑定')
          setReceiving({ accountId: profile.id, result: value })
          setManageReceiving(false)
        }} />}
    {feedback && <InlineFeedback>{feedback}</InlineFeedback>}
    {error && <InlineFeedback kind="error">{error}</InlineFeedback>}
    <div><Button size="sm" disabled={busy} onClick={() => void logout(profile.id)}>退出登录</Button></div>
  </section>
}
