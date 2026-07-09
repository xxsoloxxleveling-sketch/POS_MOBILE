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

export interface RepairDocument {
  id: number;
  repairId: number;
  documentType: string;
  revisionNumber: number;
  operationId: number | null;
  snapshotJson: string;
  createdAt: string;
}

export interface RepairDetail extends RepairJob {
  estimates: RepairEstimateRevision[];
  labor: unknown[];
  parts: unknown[];
  payments: unknown[];
  partEvents: unknown[];
  statusHistory: RepairStatusHistory[];
  documents: RepairDocument[];
  netCashAdvanceMinor: number;
  netCardAdvanceMinor: number;
}

export interface RepairListParams {
  search?: string;
  status?: RepairStatus;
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

interface RepairsClient {
  list: (params: RepairListParams) => Promise<Page<RepairJob> & { previewUnavailable?: boolean }>;
  get: (id: number) => Promise<RepairDetail | null>;
  create: (request: CreateRepairRequest) => Promise<RepairDetail>;
  updateIntake: (id: number, request: UpdateRepairIntakeRequest) => Promise<RepairDetail>;
  updateDiagnosis: (id: number, request: UpdateRepairDiagnosisRequest) => Promise<RepairDetail>;
  changeProgressStatus: (request: ProgressStatusRequest) => Promise<RepairDetail>;
  getJobSheet: (id: number) => Promise<RepairDocument | null>;
}

export const repairsClient: RepairsClient = createRepairsClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as RepairsClient;

export { REPAIR_COMMANDS } from './repairsClientCore.mjs';
