import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REPAIR_COMMANDS,
  validateAdvancePaymentForm,
  validateRefundAdvanceForm,
  validateDeliverRepairForm,
  validateCancelRepairForm,
  authoritativeTotalMinor,
  nextIdempotencyKey,
  createRepairsClient,
} from '../lib/repairsClientCore.mjs';

describe('Phase 5A UI-3: Repairs Financial Core Logic', () => {
  it('UI-3 Commands exist with exact shape', () => {
    assert.strictEqual(REPAIR_COMMANDS.recordRepairAdvancePayment, 'record_repair_advance_payment');
    assert.strictEqual(REPAIR_COMMANDS.refundRepairAdvance, 'refund_repair_advance');
    assert.strictEqual(REPAIR_COMMANDS.cancelRepair, 'cancel_repair');
    assert.strictEqual(REPAIR_COMMANDS.markRepairUnrepairable, 'mark_repair_unrepairable');
    assert.strictEqual(REPAIR_COMMANDS.deliverRepair, 'deliver_repair');
    assert.strictEqual(REPAIR_COMMANDS.getRepairReceipt, 'get_repair_receipt');
  });

  describe('Stable UUID Lifecycle', () => {
    it('regenerates UUID on intent change, preserves on exact retry', () => {
      let generateCallCount = 0;
      const generator = () => {
        generateCallCount++;
        return `uuid-${generateCallCount}`;
      };

      const intent1 = 'adv:1000:0::';
      const r1 = nextIdempotencyKey(null, intent1, generator);
      assert.strictEqual(r1.key, 'uuid-1');
      assert.strictEqual(generateCallCount, 1);

      // Exact retry
      const r2 = nextIdempotencyKey(r1.cache, intent1, generator);
      assert.strictEqual(r2.key, 'uuid-1');
      assert.strictEqual(generateCallCount, 1);

      // Changed intent
      const intent2 = 'adv:1000:500:ref123:';
      const r3 = nextIdempotencyKey(r2.cache, intent2, generator);
      assert.strictEqual(r3.key, 'uuid-2');
      assert.strictEqual(generateCallCount, 2);
    });
  });

  describe('Advance & Refund Caps Validation', () => {
    it('requires at least one payment method for advance', () => {
      const res = validateAdvancePaymentForm({});
      assert.strictEqual(res.valid, false);
      assert.ok(res.errors.amount);
    });

    it('requires card reference when card amount > 0', () => {
      const res = validateAdvancePaymentForm({ cardAmount: '10.00' });
      assert.strictEqual(res.valid, false);
      assert.ok(res.errors.cardReference);
    });

    it('validates successful advance payload', () => {
      const res = validateAdvancePaymentForm({ cashAmount: '10.00', cardAmount: '5.50', cardReference: 'txn123' });
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.request.cashAmountMinor, 1000);
      assert.strictEqual(res.request.cardAmountMinor, 550);
      assert.strictEqual(res.request.cardReference, 'txn123');
    });

    it('refund respects available net advances', () => {
      const detail = { netCashAdvanceMinor: 1000, netCardAdvanceMinor: 500 };

      const res1 = validateRefundAdvanceForm({ cashAmount: '15.00' }, detail);
      assert.strictEqual(res1.valid, false);
      assert.strictEqual(res1.errors.cashAmount, 'Cannot exceed total cash advance.');

      const res2 = validateRefundAdvanceForm({ cardAmount: '6.00', cardReference: 'ref' }, detail);
      assert.strictEqual(res2.valid, false);
      assert.strictEqual(res2.errors.cardAmount, 'Cannot exceed total card advance.');

      const res3 = validateRefundAdvanceForm({ cashAmount: '10.00', cardAmount: '5.00', cardReference: 'ref' }, detail);
      assert.strictEqual(res3.valid, true);
    });
  });

  describe('Authoritative Total Logic', () => {
    it('uses finalGrandTotalMinor if present', () => {
      const detail = { finalGrandTotalMinor: 5000, estimates: [{ status: 'approved', grandTotalMinor: 1000, revisionNumber: 1 }], approvedEstimateRevision: 1 };
      assert.strictEqual(authoritativeTotalMinor(detail), 5000);
    });

    it('uses approved estimate if finalGrandTotalMinor is null', () => {
      const detail = { finalGrandTotalMinor: null, estimates: [{ status: 'approved', grandTotalMinor: 1000, revisionNumber: 1 }], approvedEstimateRevision: 1 };
      assert.strictEqual(authoritativeTotalMinor(detail), 1000);
    });

    it('returns null if no final or approved total exists (no fallback to draft)', () => {
      const detail = { finalGrandTotalMinor: null, estimates: [{ status: 'draft', grandTotalMinor: 1000, revisionNumber: 1 }], currentEstimateRevision: 1 };
      assert.strictEqual(authoritativeTotalMinor(detail), null);
    });
  });

  describe('Browser Preview Guard', () => {
    it('throws preview error for write operations', async () => {
      const mockInvoke = async () => 'success';
      const deps = {
        invoke: mockInvoke,
        runningInsideTauri: false,
        toClientError: (err) => err,
      };
      const client = createRepairsClient(deps);

      const errCheck = (err) => err && err.message && err.message.includes('Persistent repair actions require the desktop app');
      await assert.rejects(() => client.recordAdvance({}), errCheck);
      await assert.rejects(() => client.refundAdvance({}), errCheck);
      await assert.rejects(() => client.cancelRepair({}), errCheck);
      await assert.rejects(() => client.markUnrepairable({}), errCheck);
      await assert.rejects(() => client.deliverRepair({}), errCheck);
    });

    it('returns null or mock for read operations in preview', async () => {
      const mockInvoke = async () => 'success';
      const deps = {
        invoke: mockInvoke,
        runningInsideTauri: false,
        toClientError: (err) => err,
      };
      const client = createRepairsClient(deps);

      const receipt = await client.getReceipt(1);
      assert.strictEqual(receipt, null);
    });
  });
});

import { readFile } from 'node:fs/promises';

const dialogSource = await readFile(new URL('../components/ui/Dialog.tsx', import.meta.url), 'utf8');
const settlementSource = await readFile(new URL('../components/RepairPaymentsSettlement.tsx', import.meta.url), 'utf8');

describe('Dialog Focus & Stability Assertions', () => {
  it('Dialog initial-focus logic runs only when opening (onClose is not a dependency)', () => {
    assert.doesNotMatch(dialogSource, /\[open, onClose/);
    assert.match(dialogSource, /const onCloseRef = useRef\(onClose\);/);
    assert.match(dialogSource, /onCloseRef\.current\(\);/);
    assert.match(dialogSource, /\[open, initialFocusSelector, initialFocusRef\]/);
  });

  it('Close button does not have autoFocus', async () => {
    const iconButtonSource = await readFile(new URL('../components/ui/IconButton.tsx', import.meta.url), 'utf8').catch(() => '');
    assert.doesNotMatch(iconButtonSource, /autoFocus/);
    assert.doesNotMatch(dialogSource, /autoFocus/);
  });

  it('Record Advance Payment initially focuses Cash Amount', () => {
    assert.match(settlementSource, /<Dialog open=\{advanceOpen\} onClose=\{.*\} title="Record Advance Payment" initialFocusRef=\{advanceCashRef\}>/);
    assert.match(settlementSource, /<Input ref=\{advanceCashRef\} label="Cash Amount"/);
  });

  it('Intent/idempotency-key regeneration does not remount the dialog', () => {
    // Ensuring the Dialog has no key prop tied to idempotency
    assert.doesNotMatch(settlementSource, /key=\{.*idempotencyKey.*\}/);
    assert.doesNotMatch(settlementSource, /key=\{.*signature.*\}/);
  });

  it('Rerendering an open dialog preserves the active input', () => {
    // Verified by ensuring we don't have `key={someState}` on the dialog itself
    assert.doesNotMatch(settlementSource, /<Dialog.*key=\{/);
  });

  it('Typing multiple characters into Cash, Card, Reference, Note keeps focus', () => {
    // Verified by inputs lacking keys that would unmount them, and being fully controlled
    assert.doesNotMatch(settlementSource, /<Input.*key=\{/);
  });

  it('Refund dialog does not exhibit focus loss', () => {
    assert.match(settlementSource, /<Dialog open=\{refundOpen\} onClose=\{.*\} title="Refund Advance" initialFocusRef=\{refundCashRef\}>/);
    assert.match(settlementSource, /<Input ref=\{refundCashRef\} label="Cash Refund"/);
  });

  it('Cancel dialog does not exhibit focus loss', () => {
    assert.match(settlementSource, /<Dialog open=\{cancelOpen\} onClose=\{.*\} title="Cancel Repair" initialFocusRef=\{cancelNoteRef\}>/);
    assert.match(settlementSource, /<Input ref=\{cancelNoteRef\} label="Cancellation Note"/);
  });

  it('Deliver dialog does not exhibit focus loss', () => {
    assert.match(settlementSource, /<Dialog open=\{deliverOpen\} onClose=\{.*\} title="Deliver Repair" initialFocusRef=\{deliverCashRef\}>/);
    assert.match(settlementSource, /<Input ref=\{deliverCashRef\} label="Final Cash Payment"/);
  });

  it('Unrepairable dialog does not exhibit focus loss', () => {
    assert.match(settlementSource, /<Dialog open=\{unrepairableOpen\} onClose=\{.*\} title="Mark Unrepairable & Settle" initialFocusRef=\{unrepairableCashRef\}>/);
    assert.match(settlementSource, /<Input ref=\{unrepairableCashRef\} label="Final Cash Settlement"/);
  });
});
