import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createReportsClient } from './reportsClientCore.mjs';

export interface ReportDateRange {
  startDate: string;
  endDate: string;
}

export interface DashboardPaymentSummary {
  method: string;
  totalIncomingMinor: number;
  totalOutgoingMinor: number;
  netMinor: number;
}

export interface DashboardSummary {
  period: ReportDateRange;
  generatedAt: string;
  currencyCode: string;
  netSalesMinor: number;
  grossProfitMinor: number;
  expenseTotalMinor: number;
  netProfitMinor: number;
  payments: DashboardPaymentSummary[];
  credit: import('./salesClient').CreditSummaryReport;
  highRiskAgingMinor: number;
  inventoryValueMinor: number;
  lowStockCount: number;
  outOfStockCount: number;
  slowOrNoDemandCount: number;
  outstandingAttention: import('./salesClient').OutstandingCreditRow[];
  slowMovingAttention: SlowMovingInventoryRow[];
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
export interface InventoryReportRequest { range: ReportDateRange; search?: string; limit?: number; offset?: number }
export interface InventoryMovementRow { itemId:number; sku:string; itemName:string; currentQuantity:number; openingQuantity:number; purchaseReceipts:number; customerReturns:number; repairRestorations:number; positiveAdjustments:number; saleQuantity:number; repairConsumption:number; negativeAdjustments:number; closingQuantity:number; reconciliationDifference:number }
export interface InventoryMovementReport { range:ReportDateRange; rows:InventoryMovementRow[]; total:number; limit:number; offset:number }
export interface SlowMovingInventoryRow { itemId:number; sku:string; itemName:string; currentQuantity:number; averageCostMinor:number; currentValueMinor:number; lastStockInDate:string|null; lastDemandDate:string|null; daysSinceLastDemand:number|null; netUnitsConsumed:number; averageDailyDemandNumerator:number; averageDailyDemandDenominator:number; daysOfSupplyNumerator:number|null; daysOfSupplyDenominator:number|null; movementClassification:string }
export interface SlowMovingInventoryReport { range:ReportDateRange; rows:SlowMovingInventoryRow[]; total:number; limit:number; offset:number }
export interface InventoryTurnoverRow { itemId:number; sku:string; itemName:string; openingQuantity:number; unitsReceived:number; netUnitsConsumed:number; closingQuantity:number; sellThroughNumerator:number; sellThroughDenominator:number; sellThroughBasisPoints:number; averageDailyDemandNumerator:number; averageDailyDemandDenominator:number; daysOfSupplyNumerator:number|null; daysOfSupplyDenominator:number|null }
export interface InventoryTurnoverReport { range:ReportDateRange; rows:InventoryTurnoverRow[]; total:number; limit:number; offset:number }

export type ExportReport =
  | 'profit_loss'
  | 'payment_reconciliation'
  | 'inventory_valuation'
  | 'customer_credit_summary'
  | 'customer_credit_outstanding'
  | 'customer_credit_aging'
  | 'inventory_movement_reconciliation'
  | 'slow_moving_inventory'
  | 'inventory_turnover'
  | 'purchases'
  | 'repairs'
  | 'expenses'
  | 'stock_movements';
export type ExportFormat = 'csv' | 'pdf';
export interface ExportRequest { report: ExportReport; format: ExportFormat; range?: ReportDateRange }
export interface ExportResponse { status: 'saved' | 'cancelled'; fileName: string | null }

interface ReportsClient {
  getDashboardSummary: (range: ReportDateRange) => Promise<DashboardSummary | null>;
  getProfitLoss: (range: ReportDateRange) => Promise<ProfitLossReport>;
  getPaymentReconciliation: (range: ReportDateRange) => Promise<PaymentReconciliationReport>;
  getInventoryValuation: () => Promise<InventoryValuationReport>;
  getInventoryMovementReconciliation: (request: InventoryReportRequest) => Promise<InventoryMovementReport>;
  getSlowMovingInventory: (request: InventoryReportRequest) => Promise<SlowMovingInventoryReport>;
  getInventoryTurnover: (request: InventoryReportRequest) => Promise<InventoryTurnoverReport>;
  exportReport: (request: ExportRequest) => Promise<ExportResponse>;
}

export const reportsClient: ReportsClient = createReportsClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as ReportsClient;

export { REPORT_COMMANDS } from './reportsClientCore.mjs';
