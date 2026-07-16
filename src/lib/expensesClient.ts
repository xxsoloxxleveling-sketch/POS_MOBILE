import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createExpensesClient as createExpensesClientCore } from './expensesClientCore.mjs';

export type ExpensePaymentMethod = 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet';
export type ExpenseFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface ExpenseCategory {
  id: number;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Expense {
  id: number;
  categoryId: number;
  categoryName: string;
  expenseDate: string;
  amountMinor: number;
  paymentMethod: ExpensePaymentMethod;
  vendor: string | null;
  notes: string | null;
  recurringRuleId: number | null;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringExpenseRule {
  id: number;
  categoryId: number;
  categoryName: string;
  amountMinor: number;
  paymentMethod: ExpensePaymentMethod;
  vendor: string | null;
  notes: string | null;
  frequency: ExpenseFrequency;
  startDate: string;
  nextDueDate: string;
  lastGeneratedDate: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateExpenseRequest {
  categoryId: number;
  expenseDate: string;
  amountMinor: number;
  paymentMethod: ExpensePaymentMethod;
  vendor: string | null;
  notes: string | null;
  idempotencyKey: string;
}

export interface CreateRecurringExpenseRuleRequest {
  categoryId: number;
  amountMinor: number;
  paymentMethod: ExpensePaymentMethod;
  vendor: string | null;
  notes: string | null;
  frequency: ExpenseFrequency;
  startDate: string;
}

export interface UpdateRecurringExpenseRuleRequest {
  categoryId: number;
  amountMinor: number;
  paymentMethod: ExpensePaymentMethod;
  vendor: string | null;
  notes: string | null;
  frequency: ExpenseFrequency;
  startDate: string;
  isActive: boolean;
}

export interface ExpenseListParams {
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface ExpensePage {
  items: Expense[];
  total: number;
  limit: number;
  offset: number;
}

export interface ExpensesClient {
  getExpenseCategories(): Promise<ExpenseCategory[]>;
  listExpenses(params: ExpenseListParams): Promise<ExpensePage>;
  recordExpense(req: CreateExpenseRequest): Promise<Expense>;
  listRecurringRules(): Promise<RecurringExpenseRule[]>;
  createRecurringRule(req: CreateRecurringExpenseRuleRequest): Promise<RecurringExpenseRule>;
  updateRecurringRule(id: number, req: UpdateRecurringExpenseRuleRequest): Promise<RecurringExpenseRule>;
  generateDueRecurringExpenses(): Promise<number>;
}

export function createExpensesClient(): ExpensesClient {
  return createExpensesClientCore({
    invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
    runningInsideTauri: isRunningInsideTauri(),
    toClientError: (error: unknown) => toClientError(error) as ClientError,
  }) as ExpensesClient;
}

export { EXPENSE_COMMANDS, parseExpenseMoneyToMinor } from './expensesClientCore.mjs';
