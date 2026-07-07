---
name: pos-financial-safety
description: Ensure financial and stock safety for the Mobile Spare Parts POS app. Use for sales, purchases, returns, refunds, payments, customer credit, repair billing, expenses, profit reporting, and any stock-affecting operation.
---

# POS Financial Safety

Use this skill before changing workflows that affect money, stock, customer credit, repairs, purchasing, expenses, or profit reporting.

## Required Process

1. Identify the financial and stock invariants before editing.
2. Define the backend transaction boundary before implementing writes.
3. Store all money as integer minor units; never use floating-point values for authoritative money.
4. Preserve historical cost and price snapshots for sale lines, repair part lines, purchase lines, returns, refunds, and reportable adjustments.
5. Keep React components out of authoritative financial and stock calculations.
6. Prevent direct stock mutation from React. Every stock change must create an auditable stock movement.
7. Treat customer-credit collection as receivable reduction, not new revenue.
8. Prevent duplicate submissions for sales, payments, refunds, purchases, repairs, expenses, and credit payments.
9. Require full rollback on failure. Do not allow partial money, ledger, stock, or audit records.
10. Reconcile totals, payments, stock movements, customer-credit ledger entries, and audit entries.

## Test Requirements

Add or update tests for both success and rollback paths. Cover totals, payment reconciliation, stock movement reconciliation, cost snapshots, price snapshots, credit ledger effects, and duplicate-submission prevention for the changed workflow.

Do not report financial or stock work complete until the authoritative backend path and reconciliation behavior are verified.
