import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createRepairsClient } from './repairsClientCore.mjs';
import type { Page } from './inventoryClient';

export type RepairStatus =
  | 'received'
  | 'diagnosing'
  | 'awaiting_approval'
  | 'approved'
  | 'in_progress'
  | 'awaiting_part'
  | 'ready'
  | 'delivered'
  | 'unrepairable'
  | 'cancelled'
  | 'estimate_rejected';

export type RepairAccessState =
  | 'device_supplied_unlocked'
  | 'customer_will_unlock'
  | 'access_unavailable'
  | 'not_required';

export interface RepairJob {
  id: number;
  repairNumber: string;
  customerId: number;
  customerNameSnapshot: string;
  customerPhoneSnapshot: string | null;
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  deviceColor: string | null;
  imeiSerial: string | null;
  reportedFault: string;
  intakeCondition: string | null;
  accessoriesReceived: string | null;
  accessState: RepairAccessState;
  technicianLabelSnapshot: string | null;
  cashierLabelSnapshot: string | null;
  diagnosis: string | null;
  internalNotes: string | null;
  customerVisibleNotes: string | null;
  estimatedCompletionDate: string | null;
  currentEstimateRevision: number | null;
  approvedEstimateRevision: number | null;
  status: RepairStatus;
  finalGrandTotalMinor: number | null;
  finalCashCardPaidMinor: number | null;
  finalCreditDueMinor: number | null;
  currencyCodeSnapshot: string | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  unrepairableAt: string | null;
  estimateRejectedAt: string | null;
}

export interface RepairEstimateRevision {
  id: number;
  repairId: number;
  revisionNumber: number;
  status: string;
  repairDiscountMinor: number;
  laborSubtotalMinor: number;
  partsSubtotalMinor: number;
  taxableAmountMinor: number;
  taxEnabled: boolean;
  taxRateBasisPoints: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
  createdAt: string;
  approvedAt: string | null;
}

export interface RepairStatusHistory {
  id: number;
  repairId: number;
  previousStatus: RepairStatus | null;
  newStatus: RepairStatus;
  reasonNote: string | null;
  actorLabel: string | null;
  changedAt: string;
}

export interface RepairLaborLine {
  id: number;
  repairId: number;
  estimateRevision: number;
  lineNumber: number;
  description: string;
  quantityUnits: number;
  unitPriceMinor: number;
  lineDiscountMinor: number;
  lineSubtotalMinor: number;
  lineTaxableMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RepairPartLine {
  id: number;
  repairId: number;
  estimateRevision: number;
  itemId: number | null;
  lineNumber: number;
  itemNameSnapshot: string;
  itemSkuSnapshot: string | null;
  barcodeSnapshot: string | null;
  trackStockSnapshot: boolean;
  isServiceSnapshot: boolean;
  requestedQuantity: number;
  consumedQuantity: number;
  restoredQuantity: number;
  unitSellingPriceMinor: number;
  lineDiscountMinor: number;
  lineSubtotalMinor: number;
  lineTaxableMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RepairPartEvent {
  id: number;
  repairId: number;
  repairPartId: number;
  operationId: number;
  eventType: string;
  quantity: number;
  unitCostMinor: number;
  totalCostMinor: number;
  originalConsumeEventId: number | null;
  createdAt: string;
}

export interface RepairPaymentEvent {
  id: number;
  repairId: number;
  operationId: number;
  eventType: string;
  stage: string;
  cashAmountMinor: number;
  cardAmountMinor: number;
  cardReference: string | null;
  reason: string | null;
  createdAt: string;
}

export interface RepairQuote {
  repairId: number;
  revisionNumber: number;
  repairDiscountMinor: number;
  laborSubtotalMinor: number;
  partsSubtotalMinor: number;
  taxableAmountMinor: number;
  taxEnabled: boolean;
  taxRateBasisPoints: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
}

export interface RepairDocument {
  id: number;
  repairId: number;
  documentType: string;
  revisionNumber: number;
  operationId: number | null;
  snapshotJson: string;
  createdAt: string;
}

export interface StoreSnapshot {
  storeName: string;
  storeAddress: string | null;
  storePhone: string | null;
  storeEmail: string | null;
  storeWebsite: string | null;
  taxRegistrationNumber: string | null;
  receiptHeader: string | null;
  receiptFooter: string | null;
}

export interface CustomerSnapshot {
  id: number;
  fullName: string;
  phone: string | null;
  email: string | null;
  companyName: string | null;
}

export interface DeviceSnapshot {
  brand: string;
  model: string;
  color: string | null;
  imeiSerial: string | null;
}

export interface RepairPaymentBreakdown {
  grossCashAdvanceMinor: number;
  grossCardAdvanceMinor: number;
  cashAdvanceRefundMinor: number;
  cardAdvanceRefundMinor: number;
  netCashAdvanceMinor: number;
  netCardAdvanceMinor: number;
}

export interface RepairReceiptSnapshotV1 {
  version: number;
  documentKind: string;
  repairId: number;
  repairNumber: string;
  terminalStatus: string;
  approvedRevisionId: number;
  storeSnapshot: StoreSnapshot | null;
  customerSnapshot: CustomerSnapshot | null;
  deviceSnapshot: DeviceSnapshot;
  reportedFault: string;
  technicalOutcome: string | null;
  approvedLaborLines: RepairLaborLine[];
  approvedPartLines: RepairPartLine[];
  totals: RepairQuote;
  paymentBreakdown: RepairPaymentBreakdown;
  cashierLabel: string | null;
  technicianLabel: string | null;
  createdAt: string;
  deliveredAt: string | null;
  finalizedAt: string;
}

export interface RepairDetail extends RepairJob {
  estimates: RepairEstimateRevision[];
  labor: RepairLaborLine[];
  parts: RepairPartLine[];
  payments: RepairPaymentEvent[];
  partEvents: RepairPartEvent[];
  statusHistory: RepairStatusHistory[];
  documents: RepairDocument[];
  netCashAdvanceMinor: number;
  netCardAdvanceMinor: number;
}

export interface RepairListParams {
  search?: string;
  status?: RepairStatus;
  statuses?: RepairStatus[];
  customerId?: number;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface CreateRepairRequest {
  idempotencyKey: string;
  customerId: number;
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  deviceColor: string | null;
  imeiSerial: string | null;
  reportedFault: string;
  intakeCondition: string | null;
  accessoriesReceived: string | null;
  accessState: RepairAccessState;
  technicianLabel: string | null;
  cashierLabel: string | null;
  internalNotes: string | null;
  customerVisibleNotes: string | null;
  estimatedCompletionDate: string | null;
}

export type UpdateRepairIntakeRequest = Omit<CreateRepairRequest, 'idempotencyKey'> & {
  customerId: number | null;
};

export interface UpdateRepairDiagnosisRequest {
  diagnosis: string | null;
  internalNotes: string | null;
  customerVisibleNotes: string | null;
}

export interface ProgressStatusRequest {
  repairId: number;
  status: RepairStatus;
  actorLabel: string | null;
  note: string | null;
}

export interface QuoteRepairEstimateRequest {
  repairId: number;
  repairDiscountMinor: number | null;
}

export interface RepairOperationRequest {
  repairId: number;
  idempotencyKey: string;
  actorLabel: string | null;
  note: string | null;
}

export interface UpsertRepairLaborLineRequest {
  repairId: number;
  lineId: number | null;
  lineNumber: number;
  description: string;
  quantityUnits: number;
  unitPriceMinor: number;
  lineDiscountMinor: number | null;
}

export interface RemoveRepairLineRequest {
  repairId: number;
  lineId: number;
}

export interface UpsertRepairPartRequest {
  repairId: number;
  lineId: number | null;
  lineNumber: number;
  itemId: number | null;
  itemName: string | null;
  requestedQuantity: number;
  unitSellingPriceMinor: number | null;
  lineDiscountMinor: number | null;
}

export interface ConsumeRepairPartRequest {
  repairId: number;
  repairPartId: number;
  quantity: number;
  idempotencyKey: string;
}

export interface RestoreRepairPartRequest {
  repairId: number;
  repairPartId: number;
  originalConsumeEventId: number;
  quantity: number;
  idempotencyKey: string;
}

export interface RepairMoneyEventRequest {
  repairId: number;
  idempotencyKey: string;
  cashAmountMinor: number | null;
  cardAmountMinor: number | null;
  cardReference: string | null;
  reason: string | null;
}

export interface RepairSettlementQuoteRequest {
  repairId: number;
  finalCashAmountMinor: number | null;
  finalCardAmountMinor: number | null;
  creditDueMinor: number | null;
}

export interface RepairSettlementQuoteResponse {
  finalGrandTotalMinor: number;
  grossCashAdvanceMinor: number;
  grossCardAdvanceMinor: number;
  cashAdvanceRefundMinor: number;
  cardAdvanceRefundMinor: number;
  netCashAdvanceMinor: number;
  netCardAdvanceMinor: number;
  netAdvanceMinor: number;
  finalCashMinor: number;
  finalCardMinor: number;
  creditDueMinor: number;
  requiredAdvanceCardRefundMinor: number;
  finalCardExcessMinor: number;
  changeDueMinor: number;
  remainingMinor: number;
  isReconciled: boolean;
  canDeliver: boolean;
}

export interface DeliverRepairRequest {
  repairId: number;
  idempotencyKey: string;
  finalCashAmountMinor: number | null;
  finalCardAmountMinor: number | null;
  finalCardReference: string | null;
  creditDueMinor: number | null;
  cashierLabel: string | null;
  actorLabel: string | null;
  note: string | null;
}

export type RecordRepairAdvanceRequest = RepairMoneyEventRequest;
export type RefundRepairAdvanceRequest = RepairMoneyEventRequest;
export type CancelRepairRequest = RepairOperationRequest;
export type DeliverRepairCommandRequest = DeliverRepairRequest;
export type MarkRepairUnrepairableRequest = DeliverRepairRequest;

interface RepairsClient {
  list: (params: RepairListParams) => Promise<Page<RepairJob> & { previewUnavailable?: boolean }>;
  get: (id: number) => Promise<RepairDetail | null>;
  create: (request: CreateRepairRequest) => Promise<RepairDetail>;
  updateIntake: (id: number, request: UpdateRepairIntakeRequest) => Promise<RepairDetail>;
  updateDiagnosis: (id: number, request: UpdateRepairDiagnosisRequest) => Promise<RepairDetail>;
  changeProgressStatus: (request: ProgressStatusRequest) => Promise<RepairDetail>;
  getJobSheet: (id: number) => Promise<RepairDocument | null>;
  getEstimate: (id: number, revisionNumber?: number | null) => Promise<RepairDocument | null>;
  quoteEstimate: (request: QuoteRepairEstimateRequest) => Promise<RepairQuote>;
  approveEstimate: (request: RepairOperationRequest) => Promise<RepairDetail>;
  rejectEstimate: (request: RepairOperationRequest) => Promise<RepairDetail>;
  upsertLaborLine: (request: UpsertRepairLaborLineRequest) => Promise<RepairDetail>;
  removeLaborLine: (request: RemoveRepairLineRequest) => Promise<RepairDetail>;
  upsertPart: (request: UpsertRepairPartRequest) => Promise<RepairDetail>;
  removeUnconsumedPart: (request: RemoveRepairLineRequest) => Promise<RepairDetail>;
  consumePart: (request: ConsumeRepairPartRequest) => Promise<RepairDetail>;
  restorePart: (request: RestoreRepairPartRequest) => Promise<RepairDetail>;
  recordAdvance: (request: RecordRepairAdvanceRequest) => Promise<RepairDetail>;
  refundAdvance: (request: RefundRepairAdvanceRequest) => Promise<RepairDetail>;
  cancelRepair: (request: CancelRepairRequest) => Promise<RepairDetail>;
  markUnrepairable: (request: MarkRepairUnrepairableRequest) => Promise<RepairDetail>;
  quoteRepairSettlement: (request: RepairSettlementQuoteRequest) => Promise<RepairSettlementQuoteResponse>;
  deliverRepair: (request: DeliverRepairCommandRequest) => Promise<RepairDetail>;
  getReceipt: (id: number) => Promise<RepairDocument | null>;
}

export const repairsClient: RepairsClient = createRepairsClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as RepairsClient;

export { REPAIR_COMMANDS } from './repairsClientCore.mjs';
