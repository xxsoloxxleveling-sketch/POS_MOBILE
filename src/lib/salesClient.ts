import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createSalesClient } from './salesClientCore.mjs';
import type { Page } from './inventoryClient';

export interface PosItem {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  brandName: string | null;
  compatibleModels: string | null;
  salePriceMinor: number;
  onHandQuantity: number;
  trackStock: boolean;
  isService: boolean;
}

export interface SaleCustomer {
  id: number;
  name: string;
  phone: string | null;
  creditLimitMinor: number | null;
  creditBalanceMinor: number;
}

export interface OutstandingCreditRow {
  customerId: number;
  customerName: string;
  phone: string | null;
  outstandingBalanceMinor: number;
  lastPaymentDate: string | null;
  totalCreditIssuedMinor: number;
}

export interface CreditAgingRow {
  customerId: number;
  customerName: string;
  phone: string | null;
  totalOutstandingMinor: number;
  days30Minor: number;
  days60Minor: number;
  days90Minor: number;
  days90PlusMinor: number;
}

export interface CreditSummaryReport {
  totalOutstandingMinor: number;
  customersWithBalance: number;
  averageOutstandingMinor: number;
  largestOutstandingMinor: number;
  lastPaymentActivityDate: string | null;
}

export interface CreditStatementResponse {
  customerId: number;
  customerName: string;
  currentBalanceMinor: number;
  pageNewestBalanceMinor: number;
  pageOldestOpeningBalanceMinor: number;
  totalCount: number;
  limit: number;
  offset: number;
  rows: CreditStatementRow[];
}

export interface CreditStatementRow {
  id: number;
  sourceType: string;
  sourceId: number;
  direction: 'increase' | 'decrease';
  amountMinor: number;
  balanceAfterMinor: number;
  note: string | null;
  createdAt: string;
  referenceCode: string | null;
}

export interface RecordCustomerCreditPaymentRequest {
  customerId: number;
  idempotencyKey: string;
  cashReceivedMinor: number;
  cardReceivedMinor: number;
  cardReference: string | null;
  cashierLabel: string;
  note: string | null;
}

export interface CustomerCreditPaymentReceiptSnapshotV1 {
  version: number;
  paymentId: number;
  paymentNumber: string;
  storeName: string;
  currencyCode: string;
  receiptFooter: string | null;
  customerId: number;
  customerName: string;
  customerPhone: string | null;
  openingBalanceMinor: number;
  cashReceivedMinor: number;
  cardReceivedMinor: number;
  cashAppliedMinor: number;
  cardAppliedMinor: number;
  amountAppliedMinor: number;
  changeReturnedMinor: number;
  closingBalanceMinor: number;
  cardReference: string | null;
  cashierLabel: string;
  note: string | null;
  createdAt: string;
}

export interface CustomerCreditSummary {
  customerId: number;
  customerName: string;
  currentBalanceMinor: number;
  lastActivityDate: string | null;
  totalCreditMinor: number;
  totalRepaymentsMinor: number;
  entryCount: number;
}

export interface CreateCustomerRequest {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}

export interface SaleCartLineRequest {
  itemId: number;
  quantity: number;
  lineDiscountMinor?: number;
}

export interface HeldSaleRequest {
  customerId: number | null;
  saleDiscountMinor: number;
  notes: string | null;
  lines: SaleCartLineRequest[];
}

export type CheckoutPaymentMethod = 'cash' | 'card';

export interface CheckoutPaymentRequest {
  method: CheckoutPaymentMethod;
  amountMinor: number;
  reference: string | null;
}

export interface CheckoutSaleRequest extends HeldSaleRequest {
  heldSaleId: number | null;
  creditMinor: number;
  idempotencyKey: string | null;
  cashierLabel: string | null;
  payments: CheckoutPaymentRequest[];
}

export interface QuoteSaleRequest {
  saleDiscountMinor: number;
  lines: SaleCartLineRequest[];
}

export interface QuoteSaleLine {
  itemId: number;
  quantity: number;
  unitPriceMinor: number;
  lineDiscountMinor: number;
  saleDiscountAllocatedMinor: number;
  lineSubtotalMinor: number;
  lineTaxableMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
}

export interface SaleQuote {
  lines: QuoteSaleLine[];
  subtotalMinor: number;
  lineDiscountTotalMinor: number;
  saleDiscountMinor: number;
  taxableAmountMinor: number;
  taxEnabled: boolean;
  taxRateBasisPoints: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
  previewUnavailable?: boolean;
}

export interface SaleLine {
  id: number;
  saleId: number;
  itemId: number;
  lineNumber: number;
  itemNameSnapshot: string;
  itemSkuSnapshot: string;
  barcodeSnapshot: string | null;
  quantity: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  lineDiscountMinor: number;
  saleDiscountAllocatedMinor: number;
  taxRateBasisPoints: number;
  lineSubtotalMinor: number;
  lineTaxableMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
  trackStockSnapshot: boolean;
  isServiceSnapshot: boolean;
  returnedQuantity: number;
  createdAt: string;
}

export interface SalePayment {
  id: number;
  saleId: number;
  method: CheckoutPaymentMethod;
  amountMinor: number;
  reference: string | null;
  createdAt: string;
}

export interface SaleReturnSummary {
  id: number;
  saleId: number;
  returnNumber: string;
  refundTotalMinor: number;
  refundPaidMinor: number;
  creditAdjustedMinor: number;
  createdAt: string;
}

export interface SaleDetail {
  id: number;
  receiptNumber: string | null;
  status: 'held' | 'completed' | 'partially_returned' | 'returned' | 'cancelled';
  customerId: number | null;
  customerName: string | null;
  storeNameSnapshot: string;
  currencyCodeSnapshot: string;
  receiptFooterSnapshot: string | null;
  cashierLabelSnapshot: string;
  saleDiscountMinor: number;
  taxEnabled: boolean;
  taxRateBasisPoints: number;
  subtotalMinor: number;
  lineDiscountTotalMinor: number;
  taxableAmountMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
  amountPaidMinor: number;
  creditDueMinor: number;
  changeDueMinor: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  heldAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  returnedAt: string | null;
  lines: SaleLine[];
  payments: SalePayment[];
  returns: SaleReturnSummary[];
  paymentSummary: string;
}

export interface SaleReceipt {
  sale: SaleDetail;
}

export interface SaleListParams {
  search?: string;
  customerId?: number;
  paymentMethod?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface ReturnLineRequest {
  saleLineId: number;
  quantity: number;
}

export interface RefundRequest {
  method: 'cash' | 'card' | 'credit_adjustment';
  amountMinor: number;
  reference: string | null;
}

export interface RecordReturnRequest {
  saleId: number;
  idempotencyKey: string | null;
  notes: string | null;
  lines: ReturnLineRequest[];
  refunds: RefundRequest[];
}

interface SalesClient {
  searchItems: (params: { search?: string; limit?: number; offset?: number }) => Promise<Page<PosItem>>;
  lookupBarcode: (barcode: string) => Promise<PosItem | null>;
  searchCustomers: (params: { search?: string; limit?: number; offset?: number }) => Promise<Page<SaleCustomer>>;
  createCustomer: (request: CreateCustomerRequest) => Promise<SaleCustomer>;
  listHeld: () => Promise<SaleDetail[]>;
  createHeld: (request: HeldSaleRequest) => Promise<SaleDetail>;
  updateHeld: (id: number, request: HeldSaleRequest) => Promise<SaleDetail>;
  cancelHeld: (id: number) => Promise<SaleDetail>;
  quote: (request: QuoteSaleRequest) => Promise<SaleQuote>;
  checkout: (request: CheckoutSaleRequest) => Promise<SaleReceipt>;
  listSales: (params: SaleListParams) => Promise<Page<SaleDetail>>;
  getSale: (id: number) => Promise<SaleDetail | null>;
  getReceipt: (id: number) => Promise<SaleReceipt | null>;
  recordReturn: (request: RecordReturnRequest) => Promise<{ sale: SaleDetail; returnId: number; refundTotalMinor: number }>;
  recordCustomerCreditPayment: (request: RecordCustomerCreditPaymentRequest) => Promise<CustomerCreditPaymentReceiptSnapshotV1>;
  getCustomerCreditStatement: (customerId: number, page: number, limit: number) => Promise<CreditStatementResponse>;
  getCustomerCreditSummary: (customerId: number) => Promise<CustomerCreditSummary>;
  getCustomerCreditPaymentReceipt: (paymentId: number) => Promise<CustomerCreditPaymentReceiptSnapshotV1>;
  getOutstandingCreditReport: () => Promise<OutstandingCreditRow[]>;
  getCreditAgingReport: () => Promise<CreditAgingRow[]>;
  getCustomerCreditSummaryReport: () => Promise<CreditSummaryReport>;
}

export const salesClient: SalesClient = createSalesClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as SalesClient;

export { SALES_COMMANDS } from './salesClientCore.mjs';
