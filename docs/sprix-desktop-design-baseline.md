# Sprix Desktop design baseline

English | [中文](sprix-desktop-design-baseline.zh.md)

Status: the upstream reference and implementation have been checked; Figma calibration and business-page acceptance are in progress. This page is not a release marker and does not supersede the existing Harness design standards. [DESIGN.md](../DESIGN.md) is the common entry point.

## Pinned upstream reference

The baseline is the official DeepSeek Harness tag `dsh-v0.2.2-rc.5`. The Sprix import does not preserve an upstream parent, so a merge base cannot establish the fork point. The official tag, initial package versions, and installed official macOS version match. The import tree contains 19,145 files with the same path and blob as the tag. Keep the upstream checkout separate from Sprix. The tag is a reproducible design reference, not proof of a unique upstream parent.

Native macOS comparison starts at 1280 × 820 logical pixels. The upstream new session and sidebar collapse and restore, and a normal conversation in the local Sprix build, were inspected. Right-pane dragging, continuous resizing, Windows, dark theme, and complete signed-in actions still require independent verification. A screenshot or Figma prototype does not prove that a backend capability is live.

## Inherited and extended patterns

| Use | Inherited code and usage | Figma mapping |
| --- | --- | --- |
| Desktop shell | [AppFrame](../packages/client/ui-layout/src/client/AppFrame.tsx) and [column configuration](../packages/client/ui-layout/src/client/columns.ts) own layout. The sidebar defaults to 280 and can be dragged from 264 to 420; the compact rail and drawer are distinct, not scaled copies. | Use the shell in expanded, collapsed, and narrow states. Approximate native window materials rather than treating them as CSS values. |
| Navigation and workspace | [SidebarRoot](../packages/client/ui-sidebar/src/client/SidebarRoot.tsx) owns branding, the separate New Chat action, global entry points, and the account at the bottom. The project and session tree belongs to [ui-workspace](../packages/client/ui-workspace/README.md), not a second global navigation. | Reuse the same sidebar instance and fill its branding and navigation slots instead of redrawing the sidebar on each page. |
| Theme and icons | The [theme](../packages/client/ui-theme/src/styles/design-platform.css) defines primitive values and semantic aliases. [Visual rules](web-styling.md) and [corner radii](ui-radius.md) govern implementation. Use semantic variables for state colors and hairlines for ordinary boundaries. Do not add a border to an already outlined shadow. Use the [shared icon set](../packages/client/ui-primitives/src/icons/index.tsx). | Match variable names to code semantics, keep theme and brand variables distinct, and use shared icon instances. |
| Actions and overlays | [Button](../packages/client/ui-primitives/src/Button.module.css) is 36 high in regular size and 28 in compact size. The upstream [Modal](../packages/client/ui-primitives/src/Modal.tsx) handles decisions. Prefer Menu or Popover for local choices; do not put required recovery actions in a Toast. | Use instances by size, variant, and state. Do not redraw controls to represent focus or disabled behavior. |
| Conversation composer | See [InputBar](../packages/client/ui-conversation/src/client/skeleton/InputBar.tsx) and its [styles](../packages/client/ui-conversation/src/client/skeleton/InputBar.module.css). Center the composer for a new conversation and dock it at the bottom of an active one. Send is a separate circular action on its right, not a regular text button. | Insert the same composer in the empty and active shells, using slots for permissions, model selection, and Sprix actions. |
| Multi-pane workspace | AppFrame columns and minimum content sizes allocate space. Details and artifacts use the real right pane. Preserve task context and usable width rather than forcing three adjacent columns. | Show the real sidebar, body, and details at wide sizes. At narrow sizes verify the return target and focus without jumping back to the wide layout or dropping filters. |

The normal hard window minimum is 520 × 600. Harness account onboarding can temporarily raise it to 960 × 600. Check around 1024 and 768 for auto-collapse and drawer behavior, plus 520, 1280, and wide windows. If Sprix keeps an entry visible at narrow sizes, document and verify it as a product extension rather than claiming it is upstream macOS behavior. Compare the same content and window state; canvas scaling is not a test of usable layout width.

## Product boundaries and review

- [Sprix slots](../packages/client/ui-brand-official/src/client/index.ts) retain branding, business navigation, chat actions, and right-pane entry points. Task Hall and the Discover Agents directory are not currently open for accepting tasks or searching the directory. Delegating from a conversation is a separate flow.
- My Agents can always include the built-in Sprix Bot. “No external Bot connected” does not mean “No Bot available.” Match the real connection, status check, failure, and retry behavior before designing onboarding branches.
- Current code includes a read-only Office preview and withdrawal result checks. Do not treat the old download limitation as the current contract or source code as proof of production acceptance. Track the account-scoped getting-started guide separately from independent Figma welcome explorations.
- Project and session context in an active conversation is separate from the generic breadcrumb in an empty one. Removing the latter must not discard the former or remove business entry points.
- Review global tokens, public components, and business pages separately. A local change does not alter shared values by default. If it must, separate that work and compare affected real screens. Record design, native checks, and backend checks as separate evidence.

## Single source for tokens and components

Runtime theme code owns numeric values, not Figma or this page. Primitives are source colors or reusable scales; semantic variables point to primitives, and pages consume purposeful semantics. Define component tokens only for independent variants or sizing contracts. Semantic modes express light and dark without inventing a second color for the same purpose. Document native materials, computed CSS, and motion that Figma cannot reproduce faithfully as runtime rules, not separate design constants.

| Layer | Code source | Figma mapping |
| --- | --- | --- |
| Primitive | `--dsw-static-*` in [theme CSS](../packages/client/ui-theme/src/styles/design-platform.css); implementation and owning standards define dimensions. | `Harness rc.5 / Primitive`. Record source values and hide primitives from page-level consumption. |
| Semantic | `--dsw-alias-*` and `--dsw-specific-*` with explicit cross-context use, such as `--dsw-alias-label-primary`. | `Harness rc.5 / Semantic`. Keep code suffixes and alias by Light and Dark mode. |
| Component | Local geometry owned by Button, InputBar, AppFrame, and peers. Add tokens only for a real independent requirement. | `Harness rc.5 / Component`, such as Button/regular-height and Sidebar/expanded-width. |
| Composition | Button, InputBar, and shared icons → in-page selection, list rows, feedback → AppFrame slots → business pages. | Prefer matching public components and properties. Wrap or collapse long copy without detaching ordinary variants. |

Synchronize in the same change: locate the source and consumers, update Figma aliases and variants to match, verify actual instances inherit variables, text styles, and layout, and compare with the same data, window, and theme. Identify uncovered semantics and consumers. Do not publish a separate palette from an exploratory file. Figma migration is gradual; old collections support archived work without becoming the authority for new designs. Traceability to code does not mean every Figma variant has been checked.

## Local migration record (2026-12-07)

This record describes work during desktop development on the date above. It is not verification of an installer, a release, or full Figma acceptance.

| Area | Implemented | Not yet verified |
| --- | --- | --- |
| New and existing conversations | One heading and lightweight shortcuts for a new conversation; both views use the real composer. Shortcuts only fill the draft. | Complete execution, permissions, and artifact flow for active discussions, and independent Bot switching. |
| Getting started and help | The real guide message and help reuse one public-button-based component with progress; login and conversation creation are unchanged. | Display timing for a brand-new account, skipping, and cross-device state. |
| Wallet | Neutral balance area and shared actions and inputs. The pending check explicitly keeps the same request. The native app was checked only on read-only transitions; the original amount and idempotency key were checked with test data. | Installer, real withdrawal, and callback. No real transfer was made. |
| Settings | Retains the native settings structure and existing capabilities, uses Button for close, and reserves content width in narrow windows. | Each settings subsection, dark theme, and continuous resizing. |
| Public directory and Task Hall | Clearly unavailable, with real routes to My Agents and Task Records respectively. Design examples are not available product states. | Add filters and lists when the backend exposes the real contract. |

Continue comparing the same data, window, and theme. Do not claim Figma alignment for functionality whose view did not change.

## Figma page 20 coverage review (2026-12-07)

The comparison uses actual nodes from the formal review canvas, entry points in that desktop development build, and the native scenes that were opened. A gap means that review page does not deliver the scene; it does not establish that no historical canvas ever contained it. A frame does not prove native, error-state, narrow-window, or per-screen visual acceptance.

| Entry and actual hierarchy | Existing design | Missing or needs correction |
| --- | --- | --- |
| Sign-in, verification, activation, devices | 1280 sign-in, SMS, activation, takeover, blocked state, and account switching; some 520 frames. | Walk through 520 sign-in → verification → activation or takeover. Add resend, expiration, invalid credentials, and offline retry. |
| New chat, welcome, guide, active conversation | Wide and narrow starts and welcome branches for external Bot present or absent. Help has wide and narrow frames. | Actual first use still uses a guide message and shared help. The standalone welcome is not live. Cover exit and resume, repeated opening, long-conversation scroll restore, and Bot identity switching. |
| Projects and local files | Projects, directory binding, and original-device-only state. | Add creation and renaming, invalid or revoked directory, permission recovery, and narrow interactions. Check the existing picker without redrawing navigation. |
| My Agents and details | List, empty, offline, connect, external loading, and detail states; wide and narrow examples. | Details use the actual right workspace, not a new top-level page. Check disconnected, connected with no Bot, and connection error or retry. Mark Bot creation as planned in this snapshot. |
| Apps, skills, external skills | Populated app/skill examples, custom MCP, authorization and sharing relationships, with some wide and narrow frames. | Complete no apps/skills, no matches, read failure, unavailable directory, expired authorization and retry. There is no dedicated design for the local external-skills directory. The code first aligns back, title, and status; an empty list does not complete the page. |
| Permissions, runs, and artifacts | Representative permission, full access, artifact preview, failure/retry, and Office designs. | Add running → stopping → stopped, interruption recovery, and re-selection after denied access. Verify back, retry, and position preservation from both conversation and Task Records. |
| Discover Agents, delegation, Task Hall | Discover and empty views, service details, draft, quote, confirmation, insufficient credits, waiting, and a Task Hall placeholder. | The public directory and Task Hall are unavailable. Do not present designed features as live. Verify conversation delegation separately from market placeholders. |
| Accepting tasks and Task Records | Acceptance state and eligibility, records, delivery, and artifact error examples. | Add loading, empty, pagination, failure, published vs. accepted task details, closed eligibility, verification expiration and failure, and verify the fallback for older results. |
| Wallet, receiving, account, settings | Wallet, withdrawal, pending check, history, account binding, account and settings shell. | Current Wallet is a modal; some designs use a top-level page. Identify the intended model. Add Alipay code expiration, rebinding and failure, withdrawal failure and actual receipt, and final designs and acceptance for General Settings and Agent Presets. |
| Updates and lifecycle | Wide-window update and recovery frames. | Add download progress, failure and retry, mandatory updates, exiting with tasks in flight, post-recovery behavior, and narrow windows. |

Top-level pages, right-pane pages, and brief decision dialogs have distinct jobs. A right-pane shell names the object, such as Sprix Bot, and the inner title names the current location, such as Apps. An empty state has one available primary action; show filters when there is data. Review task details and artifact navigation with the same pattern rather than moving one button at a time.

### Task Records and business-page width

- Compare wide and narrow Task Records frames with real data. The prior design existed, but its width and density did not fit the real list: each row repeated ornaments, borders, separators, and bright tags, crowding dates and settlement next to status.
- Group Task Records by month, with title as the main reading axis and time, Bot, and settlement as secondary content. Keep only task status and a navigation hint on the right. Completed tasks use a low-emphasis public Tag; other statuses can use a soft background with readable theme text rather than bright state-colored text. Refund status comes from confirmed backend data, not the visual style.
- Replace the fixed left-aligned 702px body with a layout that follows available main-column width. On wide windows, center within a 960px reading width; at narrow widths, shrink the body. Applies to My Agents, Discover Agents, Task Hall, Task Records, and external skills, not to the composer or Settings. For unavailable directories, use the page title axis for the explanation and one real route instead of decorative placeholder cards.
- Task details and artifact tabs remain in their right workspace. Artifacts have a clear Back to Task Details action and preserve open artifacts. When there is no room for side-by-side panes, task details use the current main area; returning does not reset the category and selection. Credentials, file-read, and download rules are unchanged.

Coverage is measured across the ten business areas above, not by the number of Figma boards. Whole-page gaps include the external-skills directory, General Settings, and Agent Presets. Missing flows and states within a page, such as app-read failure, unavailable directory, permission recovery, and withdrawal QR expiration, count separately. This section records implementation rules, not a claim that Figma reflects them.

### External skills and native settings boundaries

- External skills are a read-only directory on this device. Group Codex and WorkBuddy and retain the count and scan action. Refresh preserves the list and search. On failure, label previously read information, and distinguish first-load failure, no skills, and no matches. A listed skill is not enabled for the active conversation. Use semantic theme variables and public Input, Button, and Tag without adding global tokens.
- Native macOS Settings exposes Account, General Settings, and Agent Presets. Model and plugin code in Harness does not imply separate Sprix sections in this version. Verify formal design scope against native entry points. In narrow windows, keep the same settings window, move section navigation to the top, and give the form full width.
- Task Records uses real right-pane availability, not a window breakpoint alone. Without a right pane, details occupy the current main area and the list cannot receive focus. Back preserves category and prior details. Resizing moves the same workspace without re-reading open files or clearing Bot skill search, its connection form, or in-flight app authorization. Closing the pane or switching accounts retains the original cleanup. My Agents also displays single-column details if there is no room. Artifact tabs can scroll horizontally, the back button stays fixed, and the current tab remains visible on selection and resize.
