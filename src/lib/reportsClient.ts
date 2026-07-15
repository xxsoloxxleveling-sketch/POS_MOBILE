import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createReportsClient } from './reportsClientCore.mjs';

export interface ReportDateRange {
  startDate: string;
  endDate: string;
}

export interface ExpenseCategoryTotal {
  categoryId: number;
  categoryName: string;
  amountMinor: number;
}

export interface ProfitLossReport {
  range: ReportDateRange;
  currencyCode: string;
  saleRevenueMinor: number;
  repairRevenueMinor: number;
  grossSalesMinor: number;
  returnDeductionsMinor: number;
  netSalesMinor: number;
  saleCogsMinor: number;
  repairCogsMinor: number;
  returnedCogsMinor: number;
  cogsMinor: number;
  grossProfitMinor: number;
  expenseTotalMinor: number;
  netProfitMinor: number;
  expenseCategories: ExpenseCategoryTotal[];
}

export interface PaymentReconciliationRow {
  method: string;
  saleIncomingMinor: number;
  repairIncomingMinor: number;
  creditCollectionIncomingMinor: number;
  creditIssuedMinor: number;
  saleRefundOutgoingMinor: number;
  repairRefundOutgoingMinor: number;
  changeOutgoingMinor: number;
  expenseOutgoingMinor: number;
  creditAdjustmentOutgoingMinor: number;
  totalIncomingMinor: number;
  totalOutgoingMinor: number;
  netMinor: number;
}

export interface PaymentReconciliationReport {
  range: ReportDateRange;
  currencyCode: string;
  rows: PaymentReconciliationRow[];
}

export interface InventoryValuationReport {
  currencyCode: string;
  includedItemCount: number;
  positiveQuantityUnits: number;
  inventoryValueMinor: number;
  zeroQuantityItemCount: number;
  negativeQuantityItemCount: number;
  negativeQuantityUnits: number;
  excludedInactiveItemCount: number;
}

interface ReportsClient {
  getProfitLoss: (range: ReportDateRange) => Promise<ProfitLossReport>;
  getPaymentReconciliation: (range: ReportDateRange) => Promise<PaymentReconciliationReport>;
  getInventoryValuation: () => Promise<InventoryValuationReport>;
}

export const reportsClient: ReportsClient = createReportsClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as ReportsClient;

export { REPORT_COMMANDS } from './reportsClientCore.mjs';
