// Input: single-line text input atom (search boxes, inline forms). Multi-line
// inline edits use InlineEditor; the composer is owned by the conversation package.

import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconSearchOutlineRegular } from './icons/index.tsx'
import css from './Input.module.css'

/**
 * Render a text input with an optional leading icon.
 * @param props.icon - optional leading icon. Search inputs default to a search icon. Pass null to omit it.
 * @param ref - the native input, cleared when it unmounts.
 * @returns wrapper span containing the native input; input attributes pass through.
 */
export const Input = forwardRef<HTMLInputElement, {
  icon?: ReactNode
  className?: string
} & InputHTMLAttributes<HTMLInputElement>>(function Input({ icon, className, ...rest }, ref) {
  const leadingIcon = icon === undefined && rest.type === 'search' ? <IconSearchOutlineRegular aria-hidden="true" /> : icon
  return (
    <span className={clsx(css.wrap, className)}>
      {leadingIcon != null && <span className={css.icon}>{leadingIcon}</span>}
      <input ref={ref} className={css.input} {...rest} />
    </span>
  )
})
