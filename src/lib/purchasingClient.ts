import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createPurchasingClient } from './purchasingClientCore.mjs';
import type { Page } from './inventoryClient';

export type PurchaseStatus = 'draft' | 'received' | 'cancelled';

export interface PurchaseLineRequest {
  itemId: number;
  quantity: number;
  unitCostMinor: number;
  notes: string | null;
}

export interface PurchaseRequest {
  supplierId: number;
  invoiceReference: string | null;
  purchaseDate: string;
  notes: string | null;
  lines: PurchaseLineRequest[];
}

export interface PurchaseRow {
  id: number;
  supplierId: number;
  supplierName: string;
  status: PurchaseStatus;
  invoiceReference: string | null;
  normalizedReference: string | null;
  purchaseDate: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  receivedAt: string | null;
  cancelledAt: string | null;
}

export interface PurchaseLine {
  id: number;
  purchaseId: number;
  itemId: number;
  itemSku: string;
  itemName: string;
  lineNumber: number;
  quantity: number;
  unitCostMinor: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  lineTotalMinor: number;
}

export interface PurchaseSummary extends PurchaseRow {
  lineCount: number;
  totalQuantity: number;
  totalMinor: number;
}

export interface PurchaseDetail extends PurchaseRow {
  lines: PurchaseLine[];
  totalQuantity: number;
  totalMinor: number;
}

export interface PurchaseListParams {
  search?: string;
  supplierId?: number;
  status?: PurchaseStatus;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface ReceivePurchaseResult {
  purchase: PurchaseDetail;
  movementCount: number;
}

interface PurchasingClient {
  list: (params: PurchaseListParams) => Promise<Page<PurchaseSummary>>;
  get: (id: number) => Promise<PurchaseDetail>;
  create: (request: PurchaseRequest) => Promise<PurchaseDetail>;
  update: (id: number, request: PurchaseRequest) => Promise<PurchaseDetail>;
  cancel: (id: number) => Promise<PurchaseDetail>;
  receive: (id: number) => Promise<ReceivePurchaseResult>;
}

export const purchasingClient: PurchasingClient = createPurchasingClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as PurchasingClient;

export { PURCHASING_COMMANDS } from './purchasingClientCore.mjs';
