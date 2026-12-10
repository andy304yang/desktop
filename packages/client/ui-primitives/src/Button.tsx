// Button: token-styled button atom. Variants map to the --dsw-alias-button-*
// fill families; no framework imports, all behavior via props.

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import css from './Button.module.css'
import { IconLoadingOutlineRegular } from './icons/index.tsx'

/** Visual variant, each backed by its --dsw-alias-button-* token family. */
export type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'toolbar'

type ButtonProps = {
  variant?: ButtonVariant
  size?: 'md' | 'sm'
  icon?: ReactNode
  loading?: boolean
  className?: string | undefined
  children?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>

/**
 * Render a button.
 * @param props.variant - visual family (default 'ghost'); outlined buttons use a DPR-aware inset stroke.
 * @param props.size - 'md' 36px control with 12px corners or 'sm' 28px control with 8px corners.
 * @param props.icon - optional leading 16px icon node.
 * @param props.loading - show pending feedback at the same size and block activation while preserving focus when enabled.
 * @param ref - native button for focus management and overlay anchors.
 * @returns the button element; native button attributes pass through.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = 'ghost', size = 'md', icon, loading, className, children, onClick, ...rest
}, ref) {
  const content = <>{icon != null && <span className={css.icon}>{icon}</span>}{children}</>
  return (
    <button ref={ref} type="button" className={clsx(css.button, css[variant], css[size], className)} {...rest}
      data-loading={loading || undefined}
      aria-busy={loading || rest['aria-busy']}
      aria-disabled={loading || rest['aria-disabled']}
      onClick={loading ? (event) => { event.preventDefault(); event.stopPropagation() } : onClick}>
      {loading === undefined ? content : <span className={css.loadingSlot}>
        <span className={css.loadingLabel}>{content}</span>
        {loading && <IconLoadingOutlineRegular className={css.spinner} size={16} aria-hidden="true" />}
      </span>}
    </button>
  )
})
