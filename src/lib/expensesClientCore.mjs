export const EXPENSE_COMMANDS = Object.freeze({
  getExpenseCategories: 'get_expense_categories',
  listExpenses: 'list_expenses',
  recordExpense: 'record_expense',
  listRecurringRules: 'list_recurring_rules',
  createRecurringRule: 'create_recurring_rule',
  updateRecurringRule: 'update_recurring_rule',
  generateDueRecurringExpenses: 'generate_due_recurring_expenses',
});

const browserPreviewError = Object.freeze({
  code: 'browser_preview_disabled',
  message: 'Expense records are available in the desktop app.',
});

const invokeOrPreview = async (deps, command, args, fallback, write = false) => {
  if (!deps.runningInsideTauri) {
    if (write) throw browserPreviewError;
    return fallback;
  }
  try {
    return await deps.invoke(command, args);
  } catch (error) {
    throw deps.toClientError(error);
  }
};

export const createExpensesClient = (deps) => ({
  getExpenseCategories: () =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.getExpenseCategories, undefined, []),
  listExpenses: (params) =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.listExpenses, { params }, { items: [], total: 0, limit: params?.limit ?? 100, offset: params?.offset ?? 0 }),
  recordExpense: (req) =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.recordExpense, { req }, null, true),
  listRecurringRules: () =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.listRecurringRules, undefined, []),
  createRecurringRule: (req) =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.createRecurringRule, { req }, null, true),
  updateRecurringRule: (id, req) =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.updateRecurringRule, { id, req }, null, true),
  generateDueRecurringExpenses: () =>
    invokeOrPreview(deps, EXPENSE_COMMANDS.generateDueRecurringExpenses, undefined, 0, true),
});

export const parseExpenseMoneyToMinor = (value) => {
  const raw = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    return { error: 'Enter a valid amount with up to two decimals.' };
  }
  const [whole, fraction = ''] = raw.split('.');
  const minor = Number(whole) * 100 + Number(`${fraction}00`.slice(0, 2));
  if (!Number.isSafeInteger(minor) || minor <= 0) {
    return { error: minor <= 0 ? 'Amount must be greater than 0.' : 'Amount is too large.' };
  }
  return { value: minor };
};
