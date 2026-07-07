---
name: ui-ux-verification
description: Verify UI and UX quality for the Mobile Spare Parts POS frontend. Use for UI changes, layout work, forms, navigation, POS screens, dashboards, tables, dialogs, responsive behavior, accessibility, and visual interaction checks.
---

# UI/UX Verification

Use this skill for frontend UI work and before declaring UI changes complete.

## Required Verification

Verify:

1. 1280x720 desktop layout.
2. Tablet layout.
3. Navigation and active states.
4. Keyboard-only operation.
5. Visible focus states.
6. Accessible names for controls, fields, dialogs, navigation, and icon buttons.
7. Touch-target sizes.
8. Loading states.
9. Empty states.
10. Error states.
11. Offline states when relevant.
12. Disabled states.
13. Busy/submitting states.
14. Form validation.
15. Responsive behavior and overflow handling.
16. Reduced-motion behavior.
17. Browser-console errors.
18. Screenshots for changed screens.
19. Playwright interaction checks when available.

Do not declare UI work complete after only inspecting source code. Run the app and verify the changed experience when tooling is available. If tooling is unavailable, report that limitation honestly.
