/** Sidebar account launcher and locally authoritative sign-out action. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Toast, Menu, IconEllipsisOutlineMedium, IconFolderOpenOutlineMedium, IconQuestionOutlineMedium,
  IconPaperPlaneOutlineMedium, IconSettingsOutlineMedium, IconUserOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountSectionInjected } from './AccountSection.tsx'
import { SignOutDialog } from './SignOutDialog.tsx'
import { SignInDialog } from './SignInDialog.tsx'
import { LogoutIcon } from './LogoutIcon.tsx'
import { AccountAvatar } from './AccountAvatar.tsx'
import type {} from './account-ui.ts'
import css from './AccountMenu.module.css'
import { SprixHelp } from './SprixHelp.tsx'
import { SprixAvatar } from './SprixAccountSection.tsx'
import { SprixWallet, sprixMarket } from './SprixWallet.tsx'
import type { SprixProfile } from './SprixWallet.tsx'

/** Account launcher composed by the settings shell. */
export type AccountMenuProps = PropsRuntime<'settings.launcher'> & PropsRenderSlots<'settings.launcher.notifications'> & PropsLocale<'settings.account'> & InjectFace<AccountSectionInjected>

/** The signed-in label stays empty while the profile loads.
 * @param props - sidebar geometry, settings navigation and account operations.
 * @returns account menu launcher.
 */
export function AccountMenu({
  subscribeSessionExpired, subscribeModelSignInRequired, wide, settingsShortcut, openSettings, settingsOpen,
  useAccount, useTheme, signOut, hasRunningAccountTasks, refreshAccount, renderSlot,
  contactUs, showLogin, start, cancel, avatarFailed, t,
}: AccountMenuProps) {
  // The launcher outlives the panel, so a false-to-true edge is one Settings entry:
  // re-renders, section switches and tab switches inside one open must not read again.
  const settingsWasOpen = useRef(false)
  useEffect(() => {
    if (settingsOpen && !settingsWasOpen.current) void refreshAccount()
    settingsWasOpen.current = settingsOpen
  }, [refreshAccount, settingsOpen])
  const account = useAccount(state => state)
  const colorScheme = useTheme(snapshot => snapshot.active.colorScheme)
  const market = sprixMarket()
  const [sprixProfile, setSprixProfile] = useState<SprixProfile | null>()
  const walletOrigin = useRef<HTMLButtonElement | null>(null)
  const [walletTab, setWalletTab] = useState<'points' | 'earnings'>()
  const [helpOpen, setHelpOpen] = useState(false)
  const signedIn = market ? Boolean(sprixProfile) : account.view?.status === 'credential-stored'
  const [signInNotice, setSignInNotice] = useState(0)
  useEffect(() => subscribeModelSignInRequired?.(() => { setSignInNotice(value => value + 1) }), [subscribeModelSignInRequired])
  const [expiryNotice, setExpiryNotice] = useState(false)
  useEffect(() => subscribeSessionExpired?.(() => { setExpiryNotice(true) }), [subscribeSessionExpired])
  const profile = account.details?.profile
  const label = market ? sprixProfile?.nickname : profile === undefined ? null : profile.status === 'ready'
    ? profile.value.name ?? profile.value.contact ?? t('signedIn') : t('signedIn')
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!market) return
    let revision = 0
    function refresh() {
      const current = ++revision
      void market?.call<SprixProfile | null>('accountProfile').then((value) => {
        if (current !== revision) return
        setSprixProfile(value)
        if (value === null) setWalletTab(undefined)
      }).catch(() => { /* A failed profile check does not confirm logout. */ })
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('sprix:session-changed', refresh)
    return () => {
      revision++
      window.removeEventListener('focus', refresh)
      window.removeEventListener('sprix:session-changed', refresh)
    }
  }, [market])
  const [busy, setBusy] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [signOutImpact, setSignOutImpact] = useState<boolean | 'unknown'>()
  const requestSignOut = async () => {
    setBusy(true)
    try { setSignOutImpact(await hasRunningAccountTasks()); setOpen(false) }
    catch (_error) { setSignOutImpact('unknown'); setOpen(false) }
    finally { setBusy(false) }
  }
  async function requestSprixSignOut() {
    if (!market || !sprixProfile || busy) return
    setBusy(true)
    setOpen(false)
    setLogoutError('')
    try {
      const completed = await market.call<boolean>('logout', { accountId: sprixProfile.id })
      if (!completed) trigger.current?.focus()
    } catch (error) {
      setLogoutError(error instanceof Error
        ? error.message.replace(/^Error invoking remote method 'sprix:market': (?:Error: )?/, '')
        : '退出登录未完成，请重试。')
    } finally { setBusy(false) }
  }
  // The plugin's start publishes `loginFailed` before it rejects, so the dialog owns the report.
  const beginSignIn = (): void => { setOpen(false); void start().catch(() => undefined) }
  const openAccount = useCallback(() => { openSettings('account') }, [openSettings])
  return <div className={css.root} data-inset={signedIn && wide}>
    {signInNotice > 0 && <Toast key={signInNotice} text={t('modelSignInRequired')} onDone={() => { setSignInNotice(0) }} />}
    {expiryNotice && <Toast text={t('sessionExpired')} onDone={() => { setExpiryNotice(false) }} />}
    {logoutError && <Toast text={logoutError} onDone={() => { setLogoutError('') }} />}
    <div className={css.notifications} hidden={!wide}>{renderSlot('settings.launcher.notifications', {
      active: signedIn && !account.desktopOnboardingVisible && !account.onboarding, openAccount,
    })}</div>
    <Menu open={open} side="top" portal autoFocus className={css.anchor} listClassName={signedIn ? (market ? css.sprixMenu : undefined) : css.signedOutMenu}
      returnFocus={() => trigger.current}
      anchor={<button ref={trigger} type="button" className={css.trigger} data-collapsed={!wide} data-signed-out={!signedIn} aria-label={t('menu')}
        aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>
        {signedIn
          ? <span className={css.avatar} data-avatar-status={account.avatar?.status}>
            {market ? <SprixAvatar url={sprixProfile?.avatarUrl} /> : <AccountAvatar avatar={account.avatar} avatarFailed={avatarFailed} />}
          </span>
          : <IconEllipsisOutlineMedium size={14} />}
        {wide && <span className={css.label}>{signedIn ? label : t('more')}</span>}
      </button>}
      items={[
        ...(market && sprixProfile ? [
          { id: 'wallet', label: t('sprixWallet'), icon: <IconFolderOpenOutlineMedium size={16} /> },
        ] : []),
        { id: 'settings', label: market ? '账户与设置' : t('settings'), icon: <IconSettingsOutlineMedium size={16} />,
          ...(market || settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }) },
        ...(market ? [{ id: 'help', label: t('sprixHelpTitle'), icon: <IconQuestionOutlineMedium size={16} /> }] : []),
        ...(market || 'dshDesktop' in globalThis ? []
          : [{ id: 'contact', label: t('contactUs'), icon: <IconPaperPlaneOutlineMedium size={16} /> }]),
        ...(market ? (sprixProfile ? [
          { type: 'separator' as const, id: 'sprix-signout-divider' },
          { id: 'sprix-signout', label: '退出登录', icon: <LogoutIcon />, disabled: busy },
        ] : [])
          : signedIn ? [{ id: 'signout', label: t('signOut'), icon: <LogoutIcon />, disabled: busy }]
            : [{ id: 'signin', label: t('signIn'), icon: <IconUserOutlineMedium size={16} /> }]),
      ]}
      onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        if (id === 'settings') { setOpen(false); trigger.current?.focus(); if (market) openAccount(); else openSettings() }
        else if (id === 'help') { setOpen(false); setHelpOpen(true) }
        else if (id === 'wallet') { walletOrigin.current = trigger.current; setOpen(false); setWalletTab('points') }
        else if (id === 'contact') { setOpen(false); contactUs() }
        else if (id === 'sprix-signout') void requestSprixSignOut()
        else if (id === 'signin') beginSignIn()
        else void requestSignOut()
      }} />
    {wide && market && sprixProfile && <button type="button" className={css.walletShortcut}
      onClick={(event) => { walletOrigin.current = event.currentTarget; setWalletTab('earnings') }}>{t('sprixWallet')}</button>}
    {helpOpen && <SprixHelp t={t} close={() => { setHelpOpen(false); trigger.current?.focus() }} />}
    {walletTab && sprixProfile && <SprixWallet t={t} initialTab={walletTab} key={sprixProfile.id} accountId={sprixProfile.id}
      onTaskOpened={() => { setWalletTab(undefined) }}
      close={() => { setWalletTab(undefined); (walletOrigin.current?.isConnected ? walletOrigin.current : trigger.current)?.focus() }} />}
    {!market && account.loginVisible && !account.onboarding && <SignInDialog account={account} colorScheme={colorScheme}
      start={start} cancel={cancel} t={t}
      close={() => { showLogin(false) }} />}
    {!market && signedIn && signOutImpact !== undefined && <SignOutDialog running={signOutImpact} signOut={signOut}
      close={() => { setSignOutImpact(undefined) }} t={t} />}
  </div>
}
