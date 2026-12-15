import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { Button } from './Button.tsx'
import { StateDot } from './StateDot.tsx'
import css from './ContentState.module.css'

/** State of a content region before it has anything to display. */
export function ContentState({ kind, label, action, list, skeleton, centered }: {
  kind: 'empty' | 'loading' | 'error'
  label: string
  action?: ReactNode
  list?: boolean
  skeleton?: ReactNode
  centered?: boolean
}) {
  const listLoading = list || skeleton !== undefined
  return <div className={css.content} data-content-state={kind} data-centered={centered || undefined}
    data-structured-loading={kind === 'loading' && skeleton !== undefined || undefined}>
    {kind === 'loading'
      ? <div className={listLoading ? css.skeleton : css.loading} role="status" aria-label={label} aria-busy="true">
        {skeleton !== undefined ? <div aria-hidden="true">{skeleton}</div>
          : list ? <div className={css.skeletonText} aria-hidden="true"><SkeletonLine /><SkeletonLine /><SkeletonLine /></div>
            : <StateDot state="ongoing" size={18} />}
      </div>
      : kind === 'error' ? <p role="alert">{label}</p> : <div role="status"><h2>{label}</h2></div>}
    {action}
  </div>
}

/** A text-shaped placeholder. Its owner sizes and positions it in the content's layout. */
export function SkeletonLine({ className }: { className?: string | undefined }) {
  return <span className={className ? `${css.skeletonLine} ${className}` : css.skeletonLine} aria-hidden="true" />
}

/** Feedback next to existing content or a control. The owner supplies any recovery action. */
export function InlineFeedback({ kind = 'status', children, action, id }: {
  kind?: 'status' | 'error'
  children: ReactNode
  action?: ReactNode
  id?: string
}) {
  return <div className={css.feedback} data-inline-feedback={kind}>
    <p id={id} role={kind === 'error' ? 'alert' : 'status'}>{children}</p>
    {action}
  </div>
}

/** Compact recovery action with the same pending and keyboard behavior as Button. */
export const RetryButton = forwardRef<HTMLButtonElement, Omit<ComponentPropsWithoutRef<typeof Button>, 'variant' | 'size'>>(
  function RetryButton(props, ref) {
    return <Button {...props} ref={ref} variant="outline" size="sm" />
  },
)
