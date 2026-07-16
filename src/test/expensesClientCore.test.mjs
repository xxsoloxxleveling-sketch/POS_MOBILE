import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createExpensesClient,
  EXPENSE_COMMANDS,
  parseExpenseMoneyToMinor,
} from '../lib/expensesClientCore.mjs';

test('expense command names stay aligned with the backend', () => {
  assert.deepEqual(EXPENSE_COMMANDS, {
    getExpenseCategories: 'get_expense_categories',
    listExpenses: 'list_expenses',
    recordExpense: 'record_expense',
    listRecurringRules: 'list_recurring_rules',
    createRecurringRule: 'create_recurring_rule',
    updateRecurringRule: 'update_recurring_rule',
    generateDueRecurringExpenses: 'generate_due_recurring_expenses',
  });
});

test('desktop expense client sends the expected argument shapes', async () => {
  const calls = [];
  const client = createExpensesClient({
    runningInsideTauri: true,
    toClientError: (error) => error,
    invoke: async (command, args) => {
      calls.push([command, args]);
      return command === EXPENSE_COMMANDS.generateDueRecurringExpenses ? 2 : [];
    },
  });
  const request = { idempotencyKey: 'key-1', amountMinor: 1250 };

  await client.listExpenses({ limit: 100, offset: 0 });
  await client.recordExpense(request);
  await client.updateRecurringRule(4, request);
  assert.equal(await client.generateDueRecurringExpenses(), 2);

  assert.deepEqual(calls, [
    [EXPENSE_COMMANDS.listExpenses, { params: { limit: 100, offset: 0 } }],
    [EXPENSE_COMMANDS.recordExpense, { req: request }],
    [EXPENSE_COMMANDS.updateRecurringRule, { id: 4, req: request }],
    [EXPENSE_COMMANDS.generateDueRecurringExpenses, undefined],
  ]);
});

test('browser preview returns empty reads and rejects writes without invoking', async () => {
  const calls = [];
  const client = createExpensesClient({
    runningInsideTauri: false,
    toClientError: (error) => error,
    invoke: async (...args) => calls.push(args),
  });

  assert.deepEqual(await client.getExpenseCategories(), []);
  assert.deepEqual(await client.listExpenses({ limit: 20, offset: 0 }), {
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  await assert.rejects(
    () => client.recordExpense({}),
    (error) => error.code === 'browser_preview_disabled',
  );
  assert.deepEqual(calls, []);
});

test('expense money parsing preserves exact integer minor units', () => {
  assert.deepEqual(parseExpenseMoneyToMinor('12.50'), { value: 1250 });
  assert.deepEqual(parseExpenseMoneyToMinor('7'), { value: 700 });
  assert.ok(parseExpenseMoneyToMinor('0').error);
  assert.ok(parseExpenseMoneyToMinor('1.234').error);
  assert.ok(parseExpenseMoneyToMinor('-1').error);
});
