import React, { useEffect, useState } from 'react';
import { FileText, Plus, Power, Settings2 } from 'lucide-react';
import { LoadingState, ErrorState, EmptyState, Button, ConfirmDialog } from '../components/ui';
import {
  createExpensesClient,
  Expense,
  ExpenseCategory,
  RecurringExpenseRule,
} from '../lib/expensesClient';
import { ExpenseFormDialog } from '../components/expenses/ExpenseFormDialog';
import { RecurringRuleDialog } from '../components/expenses/RecurringRuleDialog';

export function Expenses() {
  const [activeTab, setActiveTab] = useState<'list' | 'recurring'>('list');
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringExpenseRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Dialogs
  const [expenseFormOpen, setExpenseFormOpen] = useState(false);
  const [recurringRuleFormOpen, setRecurringRuleFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringExpenseRule | null>(null);
  const [disablingRule, setDisablingRule] = useState<RecurringExpenseRule | null>(null);

  const client = React.useMemo(() => createExpensesClient(), []);

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      setLoading(true);
      setError(null);
      const [result, fetchedCategories, fetchedRules] = await Promise.all([
        client.listExpenses({ limit: 100, offset: 0 }),
        client.getExpenseCategories(),
        client.listRecurringRules(),
      ]);
      setExpenses(result.items);
      setCategories(fetchedCategories);
      setRecurringRules(fetchedRules);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to load expenses'));
    } finally {
      setLoading(false);
    }
  }

  const handleRecordExpenseClick = () => {
    setExpenseFormOpen(true);
  };

  const handleCreateRuleClick = () => {
    setEditingRule(null);
    setRecurringRuleFormOpen(true);
  };

  const handleEditRuleClick = (rule: RecurringExpenseRule) => {
    setEditingRule(rule);
    setRecurringRuleFormOpen(true);
  };

  const handleDisableRule = async () => {
    if (!disablingRule) return;
    try {
      setActionError(null);
      await client.updateRecurringRule(disablingRule.id, {
        categoryId: disablingRule.categoryId,
        amountMinor: disablingRule.amountMinor,
        paymentMethod: disablingRule.paymentMethod,
        vendor: disablingRule.vendor,
        notes: disablingRule.notes,
        frequency: disablingRule.frequency,
        startDate: disablingRule.startDate,
        isActive: false,
      });
      await loadData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to disable the recurring rule.');
    } finally {
      setDisablingRule(null);
    }
  };

  if (loading && expenses.length === 0) return <LoadingState label="Loading expenses..." />;
  if (error) return <ErrorState title="Error" message={error.message} />;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Expenses</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Manage operating costs and recurring bills.
          </p>
        </div>
        <div className="flex gap-2">
          {activeTab === 'list' ? (
            <Button variant="primary" icon={<Plus size={18} />} onClick={handleRecordExpenseClick}>
              Record Expense
            </Button>
          ) : (
            <Button variant="primary" icon={<Plus size={18} />} onClick={handleCreateRuleClick}>
              Create Rule
            </Button>
          )}
        </div>
      </div>

      <div className="flex gap-1 border-b border-pos-border" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'list'}
          onClick={() => setActiveTab('list')}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus ${
            activeTab === 'list'
              ? 'border-pos-accent text-pos-text'
              : 'border-transparent text-pos-muted hover:text-pos-text'
          }`}
        >
          Recent Expenses
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'recurring'}
          onClick={() => setActiveTab('recurring')}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus ${
            activeTab === 'recurring'
              ? 'border-pos-accent text-pos-text'
              : 'border-transparent text-pos-muted hover:text-pos-text'
          }`}
        >
          Recurring Rules
        </button>
      </div>

      {actionError && (
        <div role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-text">
          {actionError}
        </div>
      )}

      <div className="flex-1 overflow-auto rounded-lg border border-pos-border bg-pos-surface">
        {activeTab === 'list' && (
          <div className="min-w-full">
            {expenses.length === 0 ? (
              <EmptyState
                icon={<FileText size={22} />}
                title="No expenses found"
                description="Record an expense to see it listed here."
                action={
                  <Button variant="primary" onClick={handleRecordExpenseClick}>
                    Record Expense
                  </Button>
                }
                className="py-16"
              />
            ) : (
              <table className="min-w-full divide-y divide-pos-divider text-sm text-pos-text">
                <thead className="bg-pos-surface-hover">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Date</th>
                    <th className="px-4 py-3 text-left font-medium">Category</th>
                    <th className="px-4 py-3 text-left font-medium">Vendor</th>
                    <th className="px-4 py-3 text-right font-medium">Amount</th>
                    <th className="px-4 py-3 text-left font-medium">Payment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-divider">
                  {expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-pos-surface-hover/50">
                      <td className="px-4 py-3">{exp.expenseDate}</td>
                      <td className="px-4 py-3">{exp.categoryName}</td>
                      <td className="px-4 py-3">{exp.vendor || '-'}</td>
                      <td className="px-4 py-3 text-right text-pos-accent">
                        {(exp.amountMinor / 100).toFixed(2)}
                      </td>
                      <td className="px-4 py-3 capitalize">{exp.paymentMethod.replace('_', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'recurring' && (
          <div className="min-w-full">
            {recurringRules.length === 0 ? (
              <EmptyState
                icon={<Settings2 size={22} />}
                title="No recurring rules"
                description="Automate monthly or weekly expenses by creating a rule."
                action={
                  <Button variant="primary" onClick={handleCreateRuleClick}>
                    Create Rule
                  </Button>
                }
                className="py-16"
              />
            ) : (
              <table className="min-w-full divide-y divide-pos-divider text-sm text-pos-text">
                <thead className="bg-pos-surface-hover">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Category</th>
                    <th className="px-4 py-3 text-left font-medium">Frequency</th>
                    <th className="px-4 py-3 text-left font-medium">Next Due</th>
                    <th className="px-4 py-3 text-right font-medium">Amount</th>
                    <th className="px-4 py-3 text-left font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-divider">
                  {recurringRules.map((rule) => (
                    <tr key={rule.id} className="hover:bg-pos-surface-hover/50">
                      <td className="px-4 py-3">{rule.categoryName}</td>
                      <td className="px-4 py-3 capitalize">{rule.frequency}</td>
                      <td className="px-4 py-3">{rule.nextDueDate}</td>
                      <td className="px-4 py-3 text-right text-pos-accent">
                        {(rule.amountMinor / 100).toFixed(2)}
                      </td>
                      <td className="px-4 py-3">
                        {rule.isActive ? (
                          <span className="rounded-full bg-green-500/10 px-2 py-1 text-xs text-green-500">
                            Active
                          </span>
                        ) : (
                          <span className="rounded-full bg-red-500/10 px-2 py-1 text-xs text-red-500">
                            Disabled
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <Button variant="ghost" onClick={() => handleEditRuleClick(rule)}>
                          Edit
                        </Button>
                        {rule.isActive && (
                          <Button
                            variant="danger"
                            icon={<Power size={14} />}
                            onClick={() => setDisablingRule(rule)}
                          >
                            Disable
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      <ExpenseFormDialog
        open={expenseFormOpen}
        categories={categories}
        client={client}
        onClose={() => setExpenseFormOpen(false)}
        onSaved={() => {
          setExpenseFormOpen(false);
          loadData();
        }}
      />

      <RecurringRuleDialog
        open={recurringRuleFormOpen}
        categories={categories}
        rule={editingRule}
        client={client}
        onClose={() => setRecurringRuleFormOpen(false)}
        onSaved={() => {
          setRecurringRuleFormOpen(false);
          loadData();
        }}
      />

      <ConfirmDialog
        open={disablingRule !== null}
        title="Disable Rule"
        message={`Are you sure you want to disable the ${disablingRule?.categoryName} recurring rule? It will no longer generate future expenses.`}
        confirmLabel="Disable Rule"
        onConfirm={handleDisableRule}
        onClose={() => setDisablingRule(null)}
      />
    </div>
  );
}
