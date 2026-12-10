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

<a id="desktop-v11"></a>

## Sprix desktop v1.1

The current desktop design uses [Page 24 for tokens and components](https://www.figma.com/design/5B5k7lYMFSInG4vm88IVHd?node-id=2372-2019) and [Page 25 for assembled screens](https://www.figma.com/design/5B5k7lYMFSInG4vm88IVHd?node-id=2372-2020). The [Sprix token sheet](../packages/client/ui-theme/src/styles/sprix-tokens.css) preserves the supplied WEB names, connects them to the live theme, and maps them to the existing Harness primitives. Desktop-specific rules apply in the native application renderer.

The frame starts with a 248 px sidebar and collapses below 1080 px. macOS keeps a 52 px rail and places its toggle below the native window controls. Windows keeps its reopen control in the caption and collapses the sidebar to zero width. Global entries stay fixed while the workspace sessions scroll. At the 520 × 600 minimum, details open in the main workspace and return restores the list. The 40 px toolbar stays above scrolling page content and aligns with the inspector. The inspector starts at 360 px and resizes up to 440 px.

Screen examples provide layout and hierarchy. The client uses live account, task, skill, and application states. Tool approval appears after the current view and above the editor in Chat and Trajectory. Enter on the approval card grants the existing one-time decision. Below, the Harness mapping records the inherited baseline.

## Single source for tokens and components

Runtime theme code owns numeric values, not Figma or this page. Primitives are source colors or reusable scales; semantic variables point to primitives, and pages consume purposeful semantics. Define component tokens only for independent variants or sizing contracts. Semantic modes express light and dark without inventing a second color for the same purpose. Document native materials, computed CSS, and motion that Figma cannot reproduce faithfully as runtime rules, not separate design constants.

| Layer | Code source | Figma mapping |
| --- | --- | --- |
| Primitive | `--dsw-static-*` in [theme CSS](../packages/client/ui-theme/src/styles/design-platform.css); implementation and owning standards define dimensions. | `Harness rc.5 / Primitive`. Record source values and hide primitives from page-level consumption. |
| Semantic | `--dsw-alias-*` and `--dsw-specific-*` with explicit cross-context use, such as `--dsw-alias-label-primary`. | `Harness rc.5 / Semantic`. Keep code suffixes and alias by Light and Dark mode. |
| Component | Local geometry owned by Button, InputBar, AppFrame, and peers. Add tokens only for a real independent requirement. | `Harness rc.5 / Component`, such as Button/regular-height and Sidebar/expanded-width. |
| Composition | Button, InputBar, and shared icons → in-page selection, list rows, feedback → AppFrame slots → business pages. | Prefer matching public components and properties. Wrap or collapse long copy without detaching ordinary variants. |

Synchronize in the same change: locate the source and consumers, update Figma aliases and variants to match, verify actual instances inherit variables, text styles, and layout, and compare with the same data, window, and theme. Identify uncovered semantics and consumers. Do not publish a separate palette from an exploratory file. Figma migration is gradual; old collections support archived work without becoming the authority for new designs. Traceability to code does not mean every Figma variant has been checked.

<a id="desktop-spacing"></a>

## Desktop spacing

Choose spacing by what belongs together. Icons, titles, descriptions, rows, and independent groups use distinct levels. Check rendered glyphs, line boxes, component padding, and dividers so headings sit closer to their content. See the [Harness spacing guidelines](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/skills/dsh-client-ui-ux/references/spacing.md).

| Role | Defaults |
| --- | --- |
| Inline elements and dense controls | Use 2, 4, or 6 px. Use 4 px (`--dsw-gap-label`) for a label and its input or a title and a short description. |
| Related actions, group heading and first row | Use 8 px through `--dsw-gap-actions` and `--dsw-gap-section-heading`. |
| Row, card, and form density | Use 12 px for row inline padding (`--dsw-inset-row`), 12 or 16 px inside ordinary cards and fields, and 20 px for roomier component interiors. |
| Independent groups, pages, and panels | Use 24 px between groups (`--dsw-gap-section`) and inside panels and dialogs (`--dsw-inset-panel`). Keep at least 32 px at wide page edges and 24 px at narrow edges. Use 40 or 48 px for large independent sections such as onboarding. |

[ui-theme's base.css](../packages/client/ui-theme/src/styles/base.css) defines the shared scale and aliases. Figma stores the scale under `Harness rc.5 / Primitive → space` and role aliases in `Sprix / 桌面业务布局`. Use a semantic alias where one exists. Component internals can consume `--dsw-space-*` for a local relationship. Native window clearance, control height, optical alignment, and document typography follow their owning components. Allow rows and containers to grow when text wraps.

Change repeated relationships in shared components. The business stylesheet check rejects raw spacing, with native window clearance exceptions scoped to their selectors. Review actual layouts at 1280 × 820 and 520 × 600 for spacing within and between groups, horizontal alignment, long text, and overflowing actions.

The shared Modal owns the inset from the window edge. Size feature dialogs against the available Modal content area and allow them to fill it in narrow windows.

<a id="desktop-typography"></a>

## Desktop typography

The official DeepSeek chat app uses subdued section labels in history and settings and gives the answer more visual weight than tool status. Sprix follows that reading order with values suited to desktop controls and content density. See the [official DeepSeek app](https://www.deepseek.com/download/).

| Role | Size / line height, weight | Text color |
| --- | --- | --- |
| Empty conversation heading, business page heading | 28 / 36, 500; 24 / 32, 500 for narrow headings and business pages | Primary |
| Detail object name, file name | 20 / 28, 500 | Primary |
| Dialog and panel title | 16 / 24, 500 | Primary |
| Actionable row title, detail section title | 14 / 22, 500 | Primary |
| Ordinary labels, instructions, and body text for actions | 14 / 22, 400 | Primary |
| List group label, supporting copy | 13 / 20; use 500 for group labels and 400 for supporting copy | Secondary |
| Counts, timestamps, and other metadata | 12 / 18, 400 | Secondary |

Use [ui-theme font tokens](../packages/client/ui-theme/src/styles/gradient-shadow-text.css) for the size, line height, and weight together. Use existing aliases for primary text, secondary text, and status. Figma pairs local text styles with bound semantic colors. File preview content, conversation Markdown, code, and the terminal use their own treatment, and conversation reading text follows the user's setting. Allow long names and field labels to wrap. Check grouping, action alignment, and overflow at narrow widths.

<a id="desktop-actions"></a>

## Buttons and feedback

The official DeepSeek chat app places send, mode selection, and response tools in their respective action areas. Sprix applies that priority through the shared [Button](../packages/client/ui-primitives/src/Button.tsx) and existing theme materials, type, and sizing. See the [official DeepSeek app](https://www.deepseek.com/download/).

| Role | Usage |
| --- | --- |
| Primary | Give the main next step in a group a filled `primary` button. Examples include creating an Agent, signing in, connecting an app, and confirming submission. Use 36 px for regular desktop controls. |
| Secondary | Use `outline` for a peer alternative such as requesting a code, viewing records, or recovery. Use `ghost` for cancel, back, and lightweight toolbar actions where appropriate. Use 28 px for compact controls. |
| Icon action | Put familiar actions such as copy, refresh, and download beside their clear target. Give each an accessible name and a tooltip. Keep visible labels for first scans, permission decisions, and consequential actions. |
| Loading | Show the shared indicator in the original control, retain its dimensions and accessible name, and block another activation. Explain an extended wait near its source. Use a skeleton or region state for an initial load and retain existing content during refresh. |
| Disabled, pressed, and focused | Use disabled styling for unmet preconditions. Use existing color tokens for pressed feedback and the theme ring for keyboard focus. Show a static loading indicator for reduced motion. |
| Success and failure | A copy can finish with a short checkmark. Communicate actual submission and connection outcomes. On failure, keep existing input or list contents and provide the relevant reason and retry next to the action. |

Figma reuses the existing button family and its size, variant, and state options. Check regular and narrow windows for default, loading, failure recovery, keyboard activation, and layout stability around submit and refresh actions.

<a id="desktop-selection"></a>

## Selection states

| Scenario | Usage |
| --- | --- |
| Current destination or open detail row | Use the neutral `--dsw-alias-selection-bg` surface and primary ink for the sidebar, current session and file, and the Agent or task row whose detail is open. Use the lighter hover treatment on neighboring rows. |
| Single and multiple choices, and menus | Show radio or checkbox state with its dot or check. Use `--dsw-alias-selection-indicator` on the external Agent radio controls and keep both options on the same border and surface. Prefer a trailing check in menus. A navigation menu can use the neutral fill for the current destination. Visual preview cards such as Appearance retain their component selection border. |
| Tabs, filters, and modes | Use the indicator and selected label from the shared segmented component when it has a track. Use compact Buttons and `--dsw-alias-selection-bg` for inline categories in Task Records and the wallet. Open file tabs in the editor use the same selection fill and a consistent control style. |

Derive persistent selection from the component state. Apply hover while the pointer is over the control and pressed feedback during activation. Keep the keyboard focus ring independent and match the text, dot, or check to the accessible state. Bind `alias/selection-bg` and `alias/selection-indicator` in the Figma `Harness rc.5 / Semantic` collection. In light and dark themes, check selection when the pointer leaves, adjacent unselected options, and keyboard focus.

<a id="workbench-layout"></a>

## Business page layout and controls

My Agents, Discover Agents, Task Hall, Task Records, External Skills, and App Management use [MarketWorkspace](../packages/client/ui-brand-official/src/client/MarketWorkspace.tsx) headers and the content column, shared spacing, and row sizing in the [business page styles](../packages/client/ui-brand-official/src/client/MarketPages.module.css). The Figma collection `Sprix / 桌面业务布局` maps to these values. Use the same entry points for new pages of this type and make cross-page changes in the shared implementation.

| Role | Implementation |
| --- | --- |
| Content column | Center within the available main column, up to 760 px. Keep at least 32 px of space on each side at wide sizes and 24 px at narrow sizes. Align the header, list, and page actions to the column and preserve the system window controls and drag area. |
| Type hierarchy | Use [desktop typography](#desktop-typography) for business pages, lists, details, and dialogs. Long titles, descriptions, and statuses can wrap and grow their rows. |
| Lists and cards | Use a 36 px minimum for single-line rows, 52 px for two-line rows, and 24 px between groups. Agents, records, and skills use flat lists and shared hairline dividers. Use a background for selection or interaction feedback. Use shared card materials for independent groups such as the wallet summary or account settings. An empty directory shows its current state and one available action. |
| Controls | Choose action priority using [Buttons and feedback](#desktop-actions). Use Input for text fields, Menu for menus, and Modal for dialogs. Use the component's shared radius and semantic materials for light and dark mode. |
| UI copy | Give each piece of information once, where it is most relevant. Titles identify the current location, grouping and alignment show relationships, and familiar icons and clear control names identify actions. Give icons accessible names. Use descriptions, placeholders, and empty states to add information needed to decide or act, such as input format, data scope, a failure reason, or an available next step. |
| Windows | The shared panel toolbar is 48 px high, with a return action on the left and a close control when docked. If the right column is unavailable, details open in the main column. Returning restores list position, filters, and focus. The macOS frame uses its existing navigation drawer at 520 × 600. The same Harness InputBar serves empty and active conversations, with placement owned by the conversation layout. |

Review at 1280 × 820 and 520 × 600 from the page entry point. Use the same data for the default view, open and return, long text, and one failure state. Verify Figma Button instances and semantic color bindings and check that code consumes the shared layout, primitives, and theme variables.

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
- The body shrinks with the available main column and follows the [shared content column](#workbench-layout). An unavailable directory aligns its explanation and available action under the page title.
- Task details and artifact tabs remain in their right workspace. Artifacts have a clear Back to Task Details action and preserve open artifacts. When there is no room for side-by-side panes, task details use the current main area; returning does not reset the category and selection. Credentials, file-read, and download rules are unchanged.

Coverage is measured across the ten business areas above, not by the number of Figma boards. Whole-page gaps include the external-skills directory, General Settings, and Agent Presets. Missing flows and states within a page, such as app-read failure, unavailable directory, permission recovery, and withdrawal QR expiration, count separately. This section records implementation rules, not a claim that Figma reflects them.

### External skills and native settings boundaries

- External skills are a read-only directory on this device. Group Codex and WorkBuddy and retain the count and scan action. Refresh preserves the list and search. On failure, label previously read information, and distinguish first-load failure, no skills, and no matches. A listed skill is not enabled for the active conversation. Use semantic theme variables and public Input, Button, and Tag without adding global tokens.
- Native macOS Settings exposes Account, General Settings, and Agent Presets. Model and plugin code in Harness does not imply separate Sprix sections in this version. Verify formal design scope against native entry points. In narrow windows, keep the same settings window, move section navigation to the top, and give the form full width.
- Task Records uses real right-pane availability, not a window breakpoint alone. Without a right pane, details occupy the current main area and the list cannot receive focus. Back preserves category and prior details. Resizing moves the same workspace without re-reading open files or clearing Bot skill search, its connection form, or in-flight app authorization. Closing the pane or switching accounts retains the original cleanup. My Agents also displays single-column details if there is no room. Artifact tabs can scroll horizontally, the back button stays fixed, and the current tab remains visible on selection and resize.
