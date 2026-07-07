# UI Guidelines

## Visual Direction

Preserve a premium dark retail-terminal identity. The interface should feel professional, fast, and trustworthy for a spare-parts counter, not like a decorative gaming dashboard.

Use near-black app backgrounds, charcoal or dark green surfaces, gold primary accents, green success, amber warning, and red destructive or out-of-stock states. Keep decoration restrained.

## Theme Tokens

Recommended token categories:

* Background: near-black app canvas and slightly lighter page bands.
* Surface: charcoal and dark green panels.
* Border: low-contrast neutral borders with stronger focus borders.
* Primary: gold for primary actions and key highlights.
* Success: green for completed, paid, in-stock, and healthy states.
* Warning: amber for low stock, due soon, pending, and partial states.
* Danger: red for destructive actions, failed payments, out-of-stock, and overdue states.
* Text: high-contrast primary text, muted secondary text, and disabled text.

## Typography

Use a clear hierarchy: page titles, section headings, table labels, body text, helper text, and numeric emphasis. Keep dashboard and terminal text compact enough for dense work without sacrificing legibility.

Do not use hero-scale type inside operational panels, tables, forms, or sidebars.

## Spacing, Borders, and Radius

Use a predictable spacing system based on small increments such as 4, 8, 12, 16, 24, and 32 px. Keep cards and controls tight but readable.

Cards and panels should generally use an 8 px radius or less unless the design system later defines another standard. Avoid nesting cards inside cards.

## Glow, Blur, and Motion

Use glow and blur sparingly. Avoid large animated page transitions and decorative effects that slow counter operation or distract from data.

Respect `prefers-reduced-motion` and provide stable layouts without motion-dependent meaning.

## Sidebar Behavior

The sidebar should provide persistent top-level navigation, clear active state, accessible labels, and keyboard focus. It should remain usable at 1280x720 and adapt to tablet widths without hiding essential navigation behind unclear controls.

## Header Behavior

The header should expose global search or command access, offline/backup status when implemented, and high-value actions. It should not become visually heavier than the working screen.

## Command Palette

A command palette should support keyboard-first navigation to common actions such as new sale, search inventory, create repair, record expense, find customer, and open reports. Commands must perform real actions or be hidden until implemented.

## Dashboard Hierarchy

The dashboard should prioritize operational health: sales, profit, low stock, customer credit, repairs, expenses, alerts, and recent activity. Do not show fake production data. Empty states should explain that real data will appear after transactions exist.

## POS Layout

The POS screen should optimize for speed:

* Search/scan input is easy to focus.
* Cart lines are readable and editable.
* Totals are always visible.
* Payment methods are clear.
* Split payment and credit sale flows prevent invalid totals.
* Disabled and busy states prevent duplicate submission.

## Inventory Tables

Inventory tables should support search, filtering, sorting, low-stock visibility, compact density, keyboard row navigation, clear empty states, and horizontal overflow handling at tablet widths.

Stock quantities and cost values must be read-only unless a real audited adjustment workflow exists.

## Repair Board and Repair List

Repair views should support status, customer, device, fault, due date, payment state, assigned technician when implemented, and parts consumed. Status changes that affect billing or stock must go through backend workflows.

## Form Patterns

Forms should use clear labels, field-level validation, grouped sections, keyboard submit/cancel behavior, and accessible error text. Do not rely on placeholder text as the only label.

Actions that create financial or stock records need busy states, duplicate-submission protection, and clear success/failure messages.

## Drawers and Dialogs

Use dialogs for focused decisions and drawers for contextual create/edit flows. Destructive and financial actions need explicit confirmation with meaningful consequences.

Do not leave controls enabled if their action is not implemented.

## Required UI States

Every data screen should handle:

* Loading.
* Empty.
* Error.
* Offline.
* Success.
* Disabled.
* Busy/submitting.

States must be visible, understandable, and accessible to keyboard and screen-reader users.

## Keyboard Navigation

Core POS, search, tables, dialogs, and forms must work with keyboard only. Maintain visible focus order, escape behavior for dialogs, enter behavior for primary form actions, and shortcuts only where they do not conflict with text entry.

## Touch Targets

Interactive controls should generally be at least 40 px high, with 44 px preferred for tablet-heavy controls. Dense tables may use smaller rows only when row actions remain usable.

## Focus and Accessibility

Use accessible names for buttons, icon controls, form fields, dialogs, and navigation items. Maintain visible focus styles with enough contrast. Preserve semantic headings and landmarks.

Color cannot be the only way to communicate status.

## Responsive Breakpoints

Target 1280x720 desktop counters first, then common tablet widths. Check that sidebars, tables, dialogs, totals panels, and payment controls do not overlap or become unusable.

Recommended verification widths include 1280, 1024, 900, and 768 px.

## Density Modes

Support compact and comfortable density where practical. Compact mode should improve scanning and table throughput; comfortable mode should improve touch use. Both must preserve readable text and accessible controls.

## Playwright Visual and Interaction Checks

UI work is not complete after source inspection only. When Playwright is available, verify key screens with screenshots and interaction checks for:

* 1280x720 desktop layout.
* Tablet layout.
* Navigation.
* Keyboard-only operation.
* Visible focus.
* Accessible names.
* Loading, empty, error, offline, disabled, busy, and success states.
* Form validation.
* Reduced-motion behavior.
* Browser-console errors.
