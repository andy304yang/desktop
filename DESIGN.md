# Sprix AI 桌面设计入口

[Sprix 桌面设计基线](docs/sprix-desktop-design-baseline.zh.md) 是 Figma 到代码的对应说明；[Harness Web styling](docs/web-styling.md)、[圆角规范](docs/ui-radius.md) 与主题源码仍是实现规则的权威。本入口不维护另一套参数。

Sprix 桌面 v1.1 以 [Page 24 · 变量与组件](https://www.figma.com/design/5B5k7lYMFSInG4vm88IVHd?node-id=2372-2019) 和 [Page 25 · 业务母版](https://www.figma.com/design/5B5k7lYMFSInG4vm88IVHd?node-id=2372-2020) 为设计入口。[桌面 v1.1 接入说明](docs/sprix-desktop-design-baseline.zh.md#desktop-v11) 指向当前 Token、桌面外壳和已有业务。

桌面 v1.1 优先使用 Page 24 定义的 Token 和尺寸。下方的 Harness 通用规则适用于未覆盖的组件与场景。

- 设计或改整页：先看同窗口尺寸下的 Harness 原版和实际 Sprix 页面，再选组件及布局。
- 实现：从 [仓库 UI Skill](.agents/skills/dsh-client-ui-ux/SKILL.md) 进入；优先复用已有组件、主题语义变量和布局插槽。
- 桌面全局共用[间距系统](docs/sprix-desktop-design-baseline.zh.md#desktop-spacing)和[文字层级](docs/sprix-desktop-design-baseline.zh.md#desktop-typography)。业务页继续遵循[版式与控件规则](docs/sprix-desktop-design-baseline.zh.md#workbench-layout)。涉及多个页面时，从共享实现调整。
- 按操作优先级选择[按钮与反馈](docs/sprix-desktop-design-baseline.zh.md#desktop-actions)，提交和刷新使用公共 Button 的等待状态。
- 按[选中状态规范](docs/sprix-desktop-design-baseline.zh.md#desktop-selection)区分当前项、单选或多选、页签与筛选，并使用对应的主题 Token 和公共控件。
- 交付：同时提供 Figma 实例及绑定核对、实际页面宽窄和关键状态证据。未核对的场景仍为待验收。
