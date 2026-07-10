import { useState, useRef, useEffect } from 'react';
import { Button, Dialog, Input, Select, Badge, ErrorState } from './ui';
import {
  formatMinorToInput,
  parseOptionalMoneyToMinor,
  validateAdvancePaymentForm,
  validateRefundAdvanceForm,
  validateDeliverRepairForm,
  validateCancelRepairForm,
  authoritativeTotalMinor,
  hasUnresolvedAdvances,
  hasUnrestoredParts,
  nextIdempotencyKey,
  statusLabel,
} from '../lib/repairsClientCore.mjs';
import {
  repairsClient,
  type RepairDetail,
  type RepairDocument,
  type RepairPaymentEvent,
  type RepairSettlementQuoteResponse,
  type RepairReceiptSnapshotV1,
} from '../lib/repairsClient';


function SafeReceiptView({ document }: { document: RepairDocument }) {
  if (!document || !document.snapshotJson) return <p className="text-pos-muted">No receipt data available.</p>;

  let snapshot: unknown;
  try {
    snapshot = JSON.parse(document.snapshotJson);
  } catch {
    return <p className="text-pos-error">Receipt snapshot is malformed.</p>;
  }

  if (!snapshot || typeof snapshot !== 'object') {
    return <p className="text-pos-error">Receipt snapshot is invalid.</p>;
  }

  const formatMoney = (minor: number | null | undefined) => {
    if (minor == null) return '';
    return (minor / 100).toFixed(2);
  };

  const isV1 = 'version' in snapshot && (snapshot as any).version === 1;
  const typedV1 = isV1 ? snapshot as RepairReceiptSnapshotV1 : null;
  const typedLegacy = !isV1 ? snapshot as any : null;

  if (typedV1) {
    return (
      <div className="space-y-6 text-sm text-pos-text">
        <div className="grid grid-cols-2 gap-4 border-b border-pos-border pb-4">
          <div>
            <h4 className="font-semibold">{typedV1.storeSnapshot?.storeName || 'Store'}</h4>
            <p className="text-pos-muted">Receipt for Repair {typedV1.repairNumber}</p>
          </div>
          <div className="text-right text-pos-muted">
            <p>{typedV1.deliveredAt ? new Date(typedV1.deliveredAt).toLocaleString() : 'Not delivered'}</p>
            <p>Cashier: {typedV1.cashierLabel || 'Unknown'}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <h5 className="font-medium text-pos-muted mb-1">Customer</h5>
            <p>{typedV1.customerSnapshot?.fullName || 'Walk-in'}</p>
            {typedV1.customerSnapshot?.phone && <p>{typedV1.customerSnapshot.phone}</p>}
          </div>
          <div>
            <h5 className="font-medium text-pos-muted mb-1">Device</h5>
            <p>{typedV1.deviceSnapshot?.brand} {typedV1.deviceSnapshot?.model}</p>
            {typedV1.deviceSnapshot?.imeiSerial && <p>IMEI/SN: {typedV1.deviceSnapshot.imeiSerial}</p>}
          </div>
        </div>

        <div>
          <h5 className="font-medium text-pos-muted mb-1">Reported Fault</h5>
          <p>{typedV1.reportedFault || 'N/A'}</p>
        </div>

        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-pos-border">
              <th className="py-2">Description</th>
              <th className="py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {(typedV1.approvedLaborLines || []).map((line: any) => (
              <tr key={`labor-${line.lineNumber}`} className="border-b border-pos-border/50">
                <td className="py-2">{line.description} (Labor)</td>
                <td className="py-2 text-right">{formatMoney(line.lineTotalMinor)}</td>
              </tr>
            ))}
            {(typedV1.approvedPartLines || []).map((line: any) => (
              <tr key={`part-${line.lineNumber}`} className="border-b border-pos-border/50">
                <td className="py-2">{line.itemNameSnapshot}</td>
                <td className="py-2 text-right">{formatMoney(line.lineTotalMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="space-y-1 text-right border-b border-pos-border pb-4">
          <p className="text-pos-muted">Subtotal: {formatMoney((typedV1.totals.laborSubtotalMinor || 0) + (typedV1.totals.partsSubtotalMinor || 0))}</p>
          {typedV1.totals.repairDiscountMinor > 0 && (
            <p className="text-pos-warning">Discount: -{formatMoney(typedV1.totals.repairDiscountMinor)}</p>
          )}
          {typedV1.totals.taxEnabled && (
            <p className="text-pos-muted">Tax: {formatMoney(typedV1.totals.taxTotalMinor)}</p>
          )}
          <p className="text-lg font-bold">Total: {formatMoney(typedV1.totals.grandTotalMinor)}</p>
        </div>

        <div className="space-y-1 text-right">
          {typedV1.paymentBreakdown.grossCashAdvanceMinor > 0 && <p className="text-pos-muted">Gross Cash Advance: {formatMoney(typedV1.paymentBreakdown.grossCashAdvanceMinor)}</p>}
          {typedV1.paymentBreakdown.grossCardAdvanceMinor > 0 && <p className="text-pos-muted">Gross Card Advance: {formatMoney(typedV1.paymentBreakdown.grossCardAdvanceMinor)}</p>}
          {typedV1.paymentBreakdown.cashAdvanceRefundMinor > 0 && <p className="text-pos-warning">Cash Advance Refund: -{formatMoney(typedV1.paymentBreakdown.cashAdvanceRefundMinor)}</p>}
          {typedV1.paymentBreakdown.cardAdvanceRefundMinor > 0 && <p className="text-pos-warning">Card Advance Refund: -{formatMoney(typedV1.paymentBreakdown.cardAdvanceRefundMinor)}</p>}
          {typedV1.paymentBreakdown.netCashAdvanceMinor > 0 && <p className="text-pos-muted">Net Cash Advance: {formatMoney(typedV1.paymentBreakdown.netCashAdvanceMinor)}</p>}
          {typedV1.paymentBreakdown.netCardAdvanceMinor > 0 && <p className="text-pos-muted">Net Card Advance: {formatMoney(typedV1.paymentBreakdown.netCardAdvanceMinor)}</p>}
        </div>
      </div>
    );
  }

  // Legacy snapshot rendering
  return (
    <div className="space-y-6 text-sm text-pos-text">
      <div className="grid grid-cols-2 gap-4 border-b border-pos-border pb-4">
        <div>
          <h4 className="font-semibold">{typedLegacy.storeSnapshot?.storeName || 'Store'}</h4>
          <p className="text-pos-muted">Receipt for Repair {typedLegacy.repairNumber}</p>
        </div>
        <div className="text-right text-pos-muted">
          <p>{typedLegacy.deliveredAt ? new Date(typedLegacy.deliveredAt).toLocaleString() : 'Not delivered'}</p>
          <p>Cashier: {typedLegacy.cashierLabelSnapshot || 'Unknown'}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <h5 className="font-medium text-pos-muted mb-1">Customer</h5>
          <p>{typedLegacy.customerSnapshot?.name || 'Walk-in'}</p>
          {typedLegacy.customerSnapshot?.phone && <p>{typedLegacy.customerSnapshot.phone}</p>}
        </div>
        <div>
          <h5 className="font-medium text-pos-muted mb-1">Device</h5>
          <p>{typedLegacy.deviceSnapshot?.brand} {typedLegacy.deviceSnapshot?.model}</p>
          {typedLegacy.deviceSnapshot?.imeiSerial && <p>IMEI/SN: {typedLegacy.deviceSnapshot.imeiSerial}</p>}
        </div>
      </div>

      <div>
        <h5 className="font-medium text-pos-muted mb-1">Reported Fault</h5>
        <p>{typedLegacy.reportedFault || 'N/A'}</p>
      </div>

      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-pos-border">
            <th className="py-2">Description</th>
            <th className="py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {(typedLegacy.labor || []).map((line: any) => (
            <tr key={`labor-${line.lineNumber}`} className="border-b border-pos-border/50">
              <td className="py-2">{line.description} (Labor)</td>
              <td className="py-2 text-right">{formatMoney(line.lineTotalMinor)}</td>
            </tr>
          ))}
          {(typedLegacy.parts || []).map((line: any) => (
            <tr key={`part-${line.lineNumber}`} className="border-b border-pos-border/50">
              <td className="py-2">{line.itemNameSnapshot}</td>
              <td className="py-2 text-right">{formatMoney(line.lineTotalMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="space-y-1 text-right border-b border-pos-border pb-4">
        <p className="text-pos-muted">Subtotal: {formatMoney((typedLegacy.laborSubtotalMinor || 0) + (typedLegacy.partsSubtotalMinor || 0))}</p>
        {typedLegacy.repairDiscountMinor > 0 && (
          <p className="text-pos-warning">Discount: -{formatMoney(typedLegacy.repairDiscountMinor)}</p>
        )}
        {typedLegacy.taxEnabled && (
          <p className="text-pos-muted">Tax: {formatMoney(typedLegacy.taxTotalMinor)}</p>
        )}
        <p className="text-lg font-bold">Total: {formatMoney(typedLegacy.grandTotalMinor)}</p>
      </div>

      <div className="space-y-1 text-right">
        {typedLegacy.netCashAdvanceMinor > 0 && <p className="text-pos-muted">Net Cash Advance: {formatMoney(typedLegacy.netCashAdvanceMinor)}</p>}
        {typedLegacy.netCardAdvanceMinor > 0 && <p className="text-pos-muted">Net Card Advance: {formatMoney(typedLegacy.netCardAdvanceMinor)}</p>}
        {typedLegacy.finalCashAmountMinor > 0 && <p className="text-pos-muted">Final Cash: {formatMoney(typedLegacy.finalCashAmountMinor)}</p>}
        {typedLegacy.finalCardAmountMinor > 0 && <p className="text-pos-muted">Final Card: {formatMoney(typedLegacy.finalCardAmountMinor)}</p>}
        {typedLegacy.creditDueMinor > 0 && <p className="text-pos-warning">Customer Credit: {formatMoney(typedLegacy.creditDueMinor)}</p>}
        {typedLegacy.cashChangeMinor > 0 && <p className="font-medium">Change Due: {formatMoney(typedLegacy.cashChangeMinor)}</p>}
      </div>
    </div>
  );
}

export function RepairPaymentsSettlementView({
  detail,
  desktopEnabled,
  onReloadDetail,
  onSuccess,
  onErrorMessage,
}: {
  detail: RepairDetail;
  desktopEnabled: boolean;
  onReloadDetail: () => Promise<RepairDetail | null>;
  onSuccess: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
}) {
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [unrepairableOpen, setUnrepairableOpen] = useState(false);
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptDoc, setReceiptDoc] = useState<RepairDocument | null>(null);


  const [busy, setBusy] = useState(false);
  const [quoteState, setQuoteState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error', intentKey: string | null }>({ status: 'idle', intentKey: null });
  const [quote, setQuote] = useState<RepairSettlementQuoteResponse | null>(null);
  const quoteSequenceRef = useRef(0);

  const [uuidCache, setUuidCache] = useState<{ scope: string; key: string } | null>(null);

  const advanceCashRef = useRef<HTMLInputElement>(null);
  const refundCashRef = useRef<HTMLInputElement>(null);
  const cancelNoteRef = useRef<HTMLInputElement>(null);
  const deliverCashRef = useRef<HTMLInputElement>(null);
  const unrepairableCashRef = useRef<HTMLInputElement>(null);

  // Forms
  const [advanceForm, setAdvanceForm] = useState({ cashAmount: '', cardAmount: '', cardReference: '', reason: '' });
  const [advanceErrors, setAdvanceErrors] = useState<any>({});

  const [refundForm, setRefundForm] = useState({ cashAmount: '', cardAmount: '', cardReference: '', reason: '' });
  const [refundErrors, setRefundErrors] = useState<any>({});

  const [cancelForm, setCancelForm] = useState({ note: '' });
  const [cancelErrors, setCancelErrors] = useState<any>({});

  const [deliverForm, setDeliverForm] = useState({ finalCashAmount: '', finalCardAmount: '', finalCardReference: '', creditDue: '', note: '' });
  const [deliverErrors, setDeliverErrors] = useState<any>({});

  const getSettlementIntentKey = () => {
    if (!desktopEnabled || (!deliverOpen && !unrepairableOpen)) return null;
    const op = deliverOpen ? 'deliver' : 'unrepairable';
    const cash = parseOptionalMoneyToMinor(deliverForm.finalCashAmount).value || 0;
    const card = parseOptionalMoneyToMinor(deliverForm.finalCardAmount).value || 0;
    const credit = parseOptionalMoneyToMinor(deliverForm.creditDue).value || 0;
    return `${op}:${detail.id}:${cash}:${card}:${credit}`;
  };
  const currentIntentKey = getSettlementIntentKey();

  useEffect(() => {
    if (!currentIntentKey) {
      setQuoteState({ status: 'idle', intentKey: null });
      setQuote(null);
      return;
    }

    const cash = parseOptionalMoneyToMinor(deliverForm.finalCashAmount).value;
    const card = parseOptionalMoneyToMinor(deliverForm.finalCardAmount).value;
    const credit = parseOptionalMoneyToMinor(deliverForm.creditDue).value;

    const seq = ++quoteSequenceRef.current;

    setQuoteState(prev => prev.intentKey === currentIntentKey ? prev : { status: 'loading', intentKey: currentIntentKey });

    repairsClient.quoteRepairSettlement({
      repairId: detail.id,
      finalCashAmountMinor: cash || null,
      finalCardAmountMinor: card || null,
      creditDueMinor: credit || null,
    }).then(q => {
      if (seq === quoteSequenceRef.current) {
        setQuote(q);
        setQuoteState(prev => prev.intentKey === currentIntentKey ? { status: 'ready', intentKey: currentIntentKey } : prev);
      }
    }).catch(e => {
      if (seq === quoteSequenceRef.current) {
        setQuoteState(prev => prev.intentKey === currentIntentKey ? { status: 'error', intentKey: currentIntentKey } : prev);
        setQuote(null);
      }
    });
  }, [currentIntentKey, detail.id, deliverForm.finalCashAmount, deliverForm.finalCardAmount, deliverForm.creditDue]);

  const authTotal = authoritativeTotalMinor(detail);
  const netCash = detail.netCashAdvanceMinor ?? 0;
  const netCard = detail.netCardAdvanceMinor ?? 0;
  const totalAdvances = netCash + netCard;
  const missingAuthTotal = authTotal == null;

  const handleGenerateUuid = (scope: string) => {
    const { key, cache } = nextIdempotencyKey(uuidCache, scope, () => crypto.randomUUID());
    if (cache !== uuidCache) setUuidCache(cache);
    return key;
  };

  const clearUuid = () => setUuidCache(null);

  const handleRecordAdvance = async () => {
    setAdvanceErrors({});
    const result = validateAdvancePaymentForm(advanceForm);
    if (!result.valid) {
      setAdvanceErrors(result.errors);
      return;
    }
    const signature = `adv:${result.request.cashAmountMinor}:${result.request.cardAmountMinor}:${result.request.cardReference}:${result.request.reason}`;
    const idempotencyKey = handleGenerateUuid(signature);

    setBusy(true);
    try {
      await repairsClient.recordAdvance({
        repairId: detail.id,
        idempotencyKey,
        ...result.request,
      });
      clearUuid();
      setAdvanceOpen(false);
      setAdvanceForm({ cashAmount: '', cardAmount: '', cardReference: '', reason: '' });
      onSuccess('Advance payment recorded successfully.');
      await onReloadDetail();
    } catch (err: any) {
      onErrorMessage(err.message || 'Failed to record advance payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefundAdvance = async () => {
    setRefundErrors({});
    const result = validateRefundAdvanceForm(refundForm, detail);
    if (!result.valid) {
      setRefundErrors(result.errors);
      return;
    }
    const signature = `ref:${result.request.cashAmountMinor}:${result.request.cardAmountMinor}:${result.request.cardReference}:${result.request.reason}`;
    const idempotencyKey = handleGenerateUuid(signature);

    setBusy(true);
    try {
      await repairsClient.refundAdvance({
        repairId: detail.id,
        idempotencyKey,
        ...result.request,
      });
      clearUuid();
      setRefundOpen(false);
      setRefundForm({ cashAmount: '', cardAmount: '', cardReference: '', reason: '' });
      onSuccess('Advance payment refunded successfully.');
      await onReloadDetail();
    } catch (err: any) {
      onErrorMessage(err.message || 'Failed to refund advance payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRepair = async () => {
    setCancelErrors({});
    const result = validateCancelRepairForm(cancelForm);
    const signature = `can:${result.request.note}`;
    const idempotencyKey = handleGenerateUuid(signature);

    setBusy(true);
    try {
      await repairsClient.cancelRepair({
        repairId: detail.id,
        idempotencyKey,
        actorLabel: null,
        note: result.request.note,
      });
      clearUuid();
      setCancelOpen(false);
      onSuccess('Repair cancelled successfully.');
      await onReloadDetail();
    } catch (err: any) {
      onErrorMessage(err.message || 'Failed to cancel repair.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnrepairable = async () => {
    if (!desktopEnabled) return;
    setDeliverErrors({});

    if (quoteState.intentKey !== currentIntentKey || quoteState.status !== 'ready') {
      setDeliverErrors({ submit: 'Payment values changed. Wait for the updated settlement quote.' });
      return;
    }

    const result = validateDeliverRepairForm(deliverForm);
    if (!result.valid) {
      setDeliverErrors(result.errors);
      return;
    }
    const signature = `unr:${result.request.finalCashAmountMinor}:${result.request.finalCardAmountMinor}:${result.request.finalCardReference}:${result.request.creditDueMinor}:${result.request.note}`;
    const idempotencyKey = handleGenerateUuid(signature);

    setBusy(true);
    try {
      await repairsClient.markUnrepairable({
        repairId: detail.id,
        idempotencyKey,
        cashierLabel: 'Cashier', // Assuming a label if needed
        actorLabel: null,
        ...result.request,
      });
      clearUuid();
      setUnrepairableOpen(false);
      onSuccess('Repair marked as unrepairable and settled.');
      await onReloadDetail();
    } catch (err: any) {
      if (err.message) setDeliverErrors({ submit: err.message });
      else onErrorMessage('Failed to settle unrepairable repair.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeliver = async () => {
    if (!desktopEnabled) return;
    setDeliverErrors({});

    if (quoteState.intentKey !== currentIntentKey || quoteState.status !== 'ready' || !quote?.canDeliver) {
      setDeliverErrors({ submit: 'Payment values changed. Wait for the updated settlement quote.' });
      return;
    }

    const result = validateDeliverRepairForm(deliverForm);
    if (!result.valid) {
      setDeliverErrors(result.errors);
      return;
    }
    const signature = `del:${result.request.finalCashAmountMinor}:${result.request.finalCardAmountMinor}:${result.request.finalCardReference}:${result.request.creditDueMinor}:${result.request.note}`;
    const idempotencyKey = handleGenerateUuid(signature);

    setBusy(true);
    try {
      await repairsClient.deliverRepair({
        repairId: detail.id,
        idempotencyKey,
        cashierLabel: 'Cashier',
        actorLabel: null,
        ...result.request,
      });
      clearUuid();
      setDeliverOpen(false);
      onSuccess('Repair delivered successfully.');
      const newDetail = await onReloadDetail();

      // Load receipt
      try {
        const doc = await repairsClient.getReceipt(detail.id);
        if (doc) {
          setReceiptDoc(doc);
          setReceiptOpen(true);
        }
      } catch (err) {
        onErrorMessage('Delivered, but failed to load receipt.');
      }
    } catch (err: any) {
      if (err.message) setDeliverErrors({ submit: err.message });
      else onErrorMessage('Failed to deliver repair.');
    } finally {
      setBusy(false);
    }
  };

  const renderPaymentEvents = () => {
    if (!detail.payments || detail.payments.length === 0) {
      return <p className="text-sm text-pos-muted italic">No payment history.</p>;
    }
    return (
      <div className="space-y-2 mt-4">
        {detail.payments.map((evt) => (
          <div key={evt.id} className="border border-pos-border rounded p-3 text-sm flex justify-between items-center bg-pos-surface">
            <div>
              <p className="font-medium text-pos-text capitalize">{evt.eventType} ({evt.stage})</p>
              <p className="text-xs text-pos-muted">{new Date(evt.createdAt).toLocaleString()}</p>
              {evt.reason && <p className="text-xs text-pos-muted mt-1 italic">"{evt.reason}"</p>}
            </div>
            <div className="text-right">
              {evt.cashAmountMinor > 0 && <p>Cash: {(evt.cashAmountMinor / 100).toFixed(2)}</p>}
              {evt.cardAmountMinor > 0 && <p>Card: {(evt.cardAmountMinor / 100).toFixed(2)}{evt.cardReference ? ` (${evt.cardReference})` : ''}</p>}
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-8 animate-in fade-in">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="border border-pos-border rounded-lg p-5 bg-pos-surface">
          <h3 className="text-lg font-semibold text-pos-text mb-4">Financial Summary</h3>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="text-pos-muted">Status</span>
              <Badge>{statusLabel(detail.status)}</Badge>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-pos-muted">Authoritative Total</span>
              <span className="font-medium">
                {missingAuthTotal ? 'Unavailable' : (authTotal / 100).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-pos-muted">Net Cash Advance</span>
              <span>{(netCash / 100).toFixed(2)}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-pos-muted">Net Card Advance</span>
              <span>{(netCard / 100).toFixed(2)}</span>
            </div>
            {detail.finalCashCardPaidMinor != null && (
              <div className="flex justify-between items-center">
                <span className="text-pos-muted">Final Cash/Card Paid</span>
                <span>{(detail.finalCashCardPaidMinor / 100).toFixed(2)}</span>
              </div>
            )}
            {detail.finalCreditDueMinor != null && (
              <div className="flex justify-between items-center text-pos-warning">
                <span className="text-pos-muted">Customer Credit Ledger</span>
                <span>{(detail.finalCreditDueMinor / 100).toFixed(2)}</span>
              </div>
            )}
            {!missingAuthTotal && detail.finalGrandTotalMinor == null && (
              <div className="flex justify-between items-center pt-3 border-t border-pos-border font-semibold">
                <span>Remaining Balance Due</span>
                <span>{((authTotal - totalAdvances) / 100).toFixed(2)}</span>
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            {!missingAuthTotal && ['approved', 'in_progress', 'awaiting_part', 'ready'].includes(detail.status) && (
              <Button disabled={!desktopEnabled} onClick={() => { setAdvanceForm({ cashAmount: '', cardAmount: '', cardReference: '', reason: '' }); setAdvanceErrors({}); setAdvanceOpen(true); clearUuid(); }}>Record Advance</Button>
            )}
            {totalAdvances > 0 && !['delivered', 'unrepairable', 'cancelled'].includes(detail.status) && (
              <Button disabled={!desktopEnabled} variant="secondary" onClick={() => { setRefundForm({ cashAmount: '', cardAmount: '', cardReference: '', reason: '' }); setRefundErrors({}); setRefundOpen(true); clearUuid(); }}>Refund Advance</Button>
            )}
            {detail.status === 'ready' && (
              <Button disabled={!desktopEnabled || missingAuthTotal} variant="primary" onClick={() => { setDeliverForm({ finalCashAmount: '', finalCardAmount: '', finalCardReference: '', creditDue: '', note: '' }); setDeliverErrors({}); setDeliverOpen(true); clearUuid(); }}>Deliver Repair</Button>
            )}
            {['received', 'diagnosing', 'awaiting_approval', 'approved', 'in_progress', 'awaiting_part'].includes(detail.status) && (
              <Button disabled={!desktopEnabled} variant="danger" onClick={() => { setCancelForm({ note: '' }); setCancelErrors({}); setCancelOpen(true); clearUuid(); }}>Cancel Repair</Button>
            )}
            {!missingAuthTotal && !['delivered', 'unrepairable', 'cancelled'].includes(detail.status) && (
              <Button disabled={!desktopEnabled} variant="secondary" onClick={() => { setDeliverForm({ finalCashAmount: '', finalCardAmount: '', finalCardReference: '', creditDue: '', note: '' }); setDeliverErrors({}); setUnrepairableOpen(true); clearUuid(); }}>Mark Unrepairable</Button>
            )}
          </div>
          {!desktopEnabled && <p className="text-xs text-pos-error mt-3">Browser Preview: Financial actions require the desktop app.</p>}
        </div>

        <div className="border border-pos-border rounded-lg p-5 bg-pos-surface">
          <h3 className="text-lg font-semibold text-pos-text mb-4">Payment Events</h3>
          <div className="max-h-[300px] overflow-y-auto pr-2">
            {renderPaymentEvents()}
          </div>
        </div>
      </div>

      {/* Advance Dialog */}
      <Dialog open={advanceOpen} onClose={() => { if (!busy) setAdvanceOpen(false); }} title="Record Advance Payment" initialFocusRef={advanceCashRef}>
        <div className="space-y-4">
          <div>
            <Input ref={advanceCashRef} label="Cash Amount" type="number" step="0.01" value={advanceForm.cashAmount} onChange={(e) => setAdvanceForm({ ...advanceForm, cashAmount: e.target.value })} />
            {advanceErrors.cashAmount && <p className="text-xs text-pos-error mt-1">{advanceErrors.cashAmount}</p>}
          </div>
          <div>
            <Input label="Card Amount" type="number" step="0.01" value={advanceForm.cardAmount} onChange={(e) => setAdvanceForm({ ...advanceForm, cardAmount: e.target.value })} />
            {advanceErrors.cardAmount && <p className="text-xs text-pos-error mt-1">{advanceErrors.cardAmount}</p>}
          </div>
          <div>
            <Input label="Card Reference" value={advanceForm.cardReference} onChange={(e) => setAdvanceForm({ ...advanceForm, cardReference: e.target.value })} />
            {advanceErrors.cardReference && <p className="text-xs text-pos-error mt-1">{advanceErrors.cardReference}</p>}
          </div>
          <div>
            <Input label="Note / Reason" value={advanceForm.reason} onChange={(e) => setAdvanceForm({ ...advanceForm, reason: e.target.value })} />
            {advanceErrors.reason && <p className="text-xs text-pos-error mt-1">{advanceErrors.reason}</p>}
          </div>
          {advanceErrors.amount && <p className="text-sm text-pos-error">{advanceErrors.amount}</p>}
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setAdvanceOpen(false)} disabled={busy}>Close</Button>
            <Button variant="primary" onClick={handleRecordAdvance} disabled={busy}>Record Advance</Button>
          </div>
        </div>
      </Dialog>

      {/* Refund Dialog */}
      <Dialog open={refundOpen} onClose={() => { if (!busy) setRefundOpen(false); }} title="Refund Advance" initialFocusRef={refundCashRef}>
        <div className="space-y-4">
          <div className="p-3 bg-pos-bg/50 rounded border border-pos-border text-sm mb-4">
            <p>Available Cash Advance: {(netCash / 100).toFixed(2)}</p>
            <p>Available Card Advance: {(netCard / 100).toFixed(2)}</p>
          </div>
          <div>
            <Input ref={refundCashRef} label="Cash Refund" type="number" step="0.01" value={refundForm.cashAmount} onChange={(e) => setRefundForm({ ...refundForm, cashAmount: e.target.value })} />
            {refundErrors.cashAmount && <p className="text-xs text-pos-error mt-1">{refundErrors.cashAmount}</p>}
          </div>
          <div>
            <Input label="Card Refund" type="number" step="0.01" value={refundForm.cardAmount} onChange={(e) => setRefundForm({ ...refundForm, cardAmount: e.target.value })} />
            {refundErrors.cardAmount && <p className="text-xs text-pos-error mt-1">{refundErrors.cardAmount}</p>}
          </div>
          <div>
            <Input label="Card Reference" value={refundForm.cardReference} onChange={(e) => setRefundForm({ ...refundForm, cardReference: e.target.value })} />
            {refundErrors.cardReference && <p className="text-xs text-pos-error mt-1">{refundErrors.cardReference}</p>}
          </div>
          <div>
            <Input label="Reason" value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} />
            {refundErrors.reason && <p className="text-xs text-pos-error mt-1">{refundErrors.reason}</p>}
          </div>
          {refundErrors.amount && <p className="text-sm text-pos-error">{refundErrors.amount}</p>}
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setRefundOpen(false)} disabled={busy}>Close</Button>
            <Button variant="danger" onClick={handleRefundAdvance} disabled={busy}>Confirm Refund</Button>
          </div>
        </div>
      </Dialog>

      {/* Cancel Dialog */}
      <Dialog open={cancelOpen} onClose={() => { if (!busy) setCancelOpen(false); }} title="Cancel Repair" initialFocusRef={cancelNoteRef}>
        <div className="space-y-4">
          {hasUnresolvedAdvances(detail) && (
            <ErrorState title="Unresolved Advances" message="Please refund all deposits before cancelling." />
          )}
          {hasUnrestoredParts(detail) && (
            <ErrorState title="Unrestored Parts" message="Please restore all consumed inventory parts before cancelling." />
          )}
          <p className="text-sm text-pos-muted">Are you sure you want to cancel this repair? This action is permanent and will move the repair to terminal history.</p>
          <div>
            <Input ref={cancelNoteRef} label="Cancellation Note" value={cancelForm.note} onChange={(e) => setCancelForm({ ...cancelForm, note: e.target.value })} />
            {cancelErrors.note && <p className="text-xs text-pos-error mt-1">{cancelErrors.note}</p>}
          </div>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setCancelOpen(false)} disabled={busy}>Keep Active</Button>
            <Button variant="danger" onClick={handleCancelRepair} disabled={busy || hasUnresolvedAdvances(detail) || hasUnrestoredParts(detail)}>Confirm Cancellation</Button>
          </div>
        </div>
      </Dialog>

      {/* Deliver Dialog */}
      <Dialog open={deliverOpen} onClose={() => { if (!busy) setDeliverOpen(false); }} title="Deliver Repair" initialFocusRef={deliverCashRef}>
        <div className="space-y-4">
          <div className="p-3 bg-pos-bg/50 rounded border border-pos-border text-sm mb-4 space-y-1">
            <p>Approved Total: {(authTotal! / 100).toFixed(2)}</p>
            <p className="text-pos-muted">Net Cash Advance: {(netCash / 100).toFixed(2)}</p>
            <p className="text-pos-muted">Net Card Advance: {(netCard / 100).toFixed(2)}</p>
            {quote && quote.remainingMinor > 0 && <p className="font-bold text-pos-warning border-t border-pos-border pt-1 mt-1">Remaining: {(quote.remainingMinor / 100).toFixed(2)}</p>}
            {quote && quote.changeDueMinor > 0 && <p className="font-bold text-pos-success border-t border-pos-border pt-1 mt-1">Change Due: {(quote.changeDueMinor / 100).toFixed(2)}</p>}
            {quote && quote.remainingMinor === 0 && quote.changeDueMinor === 0 && <p className="font-bold text-pos-success border-t border-pos-border pt-1 mt-1">Fully paid by advance</p>}
          </div>

          {quote && quote.requiredAdvanceCardRefundMinor > 0 && (
            <div className="p-3 bg-pos-error/20 text-pos-error rounded border border-pos-error text-sm mb-4">
              <p className="font-bold">Card Refund Required</p>
              <p>Refund Rs {(quote.requiredAdvanceCardRefundMinor / 100).toFixed(2)} to card before delivery.</p>
            </div>
          )}
          {quote && quote.finalCardExcessMinor > 0 && (
            <div className="p-3 bg-pos-warning/20 text-pos-warning rounded border border-pos-warning text-sm mb-4">
              <p>Final Card tender exceeds allowed amount by Rs {(quote.finalCardExcessMinor / 100).toFixed(2)}.</p>
            </div>
          )}

          <div>
            <Input ref={deliverCashRef} label="Final Cash Payment" type="number" step="0.01" value={deliverForm.finalCashAmount} onChange={(e) => setDeliverForm({ ...deliverForm, finalCashAmount: e.target.value })} />
            {deliverErrors.finalCashAmount && <p className="text-xs text-pos-error mt-1">{deliverErrors.finalCashAmount}</p>}
          </div>
          <div>
            <Input label="Final Card Payment" type="number" step="0.01" value={deliverForm.finalCardAmount} onChange={(e) => setDeliverForm({ ...deliverForm, finalCardAmount: e.target.value })} />
            {deliverErrors.finalCardAmount && <p className="text-xs text-pos-error mt-1">{deliverErrors.finalCardAmount}</p>}
          </div>
          <div>
            <Input label="Card Reference" value={deliverForm.finalCardReference} onChange={(e) => setDeliverForm({ ...deliverForm, finalCardReference: e.target.value })} />
            {deliverErrors.finalCardReference && <p className="text-xs text-pos-error mt-1">{deliverErrors.finalCardReference}</p>}
          </div>

          {detail.customerId && (
            <div>
              <Input label="Customer Credit Amount" type="number" step="0.01" value={deliverForm.creditDue} onChange={(e) => setDeliverForm({ ...deliverForm, creditDue: e.target.value })} />
              {deliverErrors.creditDue && <p className="text-xs text-pos-error mt-1">{deliverErrors.creditDue}</p>}
            </div>
          )}

          <div>
            <Input label="Customer Visible Note" value={deliverForm.note} onChange={(e) => setDeliverForm({ ...deliverForm, note: e.target.value })} />
            {deliverErrors.note && <p className="text-xs text-pos-error mt-1">{deliverErrors.note}</p>}
          </div>

          {deliverErrors.amount && <p className="text-sm text-pos-error">{deliverErrors.amount}</p>}
          {deliverErrors.submit && <p className="text-sm text-pos-error font-semibold">{deliverErrors.submit}</p>}

          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setDeliverOpen(false)} disabled={busy}>Close</Button>
            <Button variant="primary" onClick={handleDeliver} disabled={!desktopEnabled || busy || quoteState.status === 'loading' || quoteState.status === 'error' || quoteState.intentKey !== currentIntentKey || !quote?.canDeliver}>Confirm Delivery</Button>
          </div>
        </div>
      </Dialog>

      {/* Unrepairable Dialog */}
      <Dialog open={unrepairableOpen} onClose={() => { if (!busy) setUnrepairableOpen(false); }} title="Mark Unrepairable & Settle" initialFocusRef={unrepairableCashRef}>
        <div className="space-y-4">
          <p className="text-sm text-pos-muted">Only approved diagnostic labor may be billed. Enter final payments or credit if applicable. Backend rules determine final reconciliation.</p>
          <div className="p-3 bg-pos-bg/50 rounded border border-pos-border text-sm mb-4 space-y-1">
            <p>Authoritative Total: {(authTotal! / 100).toFixed(2)}</p>
            <p className="text-pos-muted">Advances Paid: {(totalAdvances / 100).toFixed(2)}</p>
          </div>

          <div>
            <Input ref={unrepairableCashRef} label="Final Cash Settlement" type="number" step="0.01" value={deliverForm.finalCashAmount} onChange={(e) => setDeliverForm({ ...deliverForm, finalCashAmount: e.target.value })} />
            {deliverErrors.finalCashAmount && <p className="text-xs text-pos-error mt-1">{deliverErrors.finalCashAmount}</p>}
          </div>
          <div>
            <Input label="Final Card Settlement" type="number" step="0.01" value={deliverForm.finalCardAmount} onChange={(e) => setDeliverForm({ ...deliverForm, finalCardAmount: e.target.value })} />
            {deliverErrors.finalCardAmount && <p className="text-xs text-pos-error mt-1">{deliverErrors.finalCardAmount}</p>}
          </div>
          <div>
            <Input label="Card Reference" value={deliverForm.finalCardReference} onChange={(e) => setDeliverForm({ ...deliverForm, finalCardReference: e.target.value })} />
            {deliverErrors.finalCardReference && <p className="text-xs text-pos-error mt-1">{deliverErrors.finalCardReference}</p>}
          </div>

          {detail.customerId && (
            <div>
              <Input label="Customer Credit Amount" type="number" step="0.01" value={deliverForm.creditDue} onChange={(e) => setDeliverForm({ ...deliverForm, creditDue: e.target.value })} />
              {deliverErrors.creditDue && <p className="text-xs text-pos-error mt-1">{deliverErrors.creditDue}</p>}
            </div>
          )}

          <div>
            <Input label="Technical Outcome / Reason" value={deliverForm.note} onChange={(e) => setDeliverForm({ ...deliverForm, note: e.target.value })} />
            {deliverErrors.note && <p className="text-xs text-pos-error mt-1">{deliverErrors.note}</p>}
          </div>

          {deliverErrors.amount && <p className="text-sm text-pos-error">{deliverErrors.amount}</p>}
          {deliverErrors.submit && <p className="text-sm text-pos-error font-semibold">{deliverErrors.submit}</p>}

          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setUnrepairableOpen(false)} disabled={busy}>Close</Button>
            <Button variant="danger" onClick={handleUnrepairable} disabled={!desktopEnabled || busy || quoteState.status === 'loading' || quoteState.status === 'error' || quoteState.intentKey !== currentIntentKey}>Confirm Unrepairable</Button>
          </div>
        </div>
      </Dialog>

      {/* Receipt Dialog */}
      <Dialog open={receiptOpen} onClose={() => setReceiptOpen(false)} title="Final Repair Receipt" panelClassName="max-w-2xl">
        <div className="space-y-4">
          {receiptDoc && <SafeReceiptView document={receiptDoc} />}
          <div className="flex justify-end gap-2 pt-4 border-t border-pos-border">
            <Button variant="secondary" onClick={() => setReceiptOpen(false)}>Close</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
