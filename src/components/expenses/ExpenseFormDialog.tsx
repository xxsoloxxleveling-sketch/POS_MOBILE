import { useEffect, useState } from 'react';
import { Button, Dialog, Input, Select, Field } from '../ui';
import {
  parseExpenseMoneyToMinor,
  type CreateExpenseRequest,
  type ExpenseCategory,
  type ExpensesClient,
  type ExpensePaymentMethod,
} from '../../lib/expensesClient';

interface ExpenseFormDialogProps {
  open: boolean;
  categories: ExpenseCategory[];
  onClose: () => void;
  onSaved: () => void;
  client: ExpensesClient;
}

type FieldErrors = Partial<Record<keyof CreateExpenseRequest | 'general', string>>;

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'mobile_wallet', label: 'Mobile Wallet' },
];

export function ExpenseFormDialog({ open, categories, onClose, onSaved, client }: ExpenseFormDialogProps) {
  const [expenseDate, setExpenseDate] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>('cash');
  const [vendor, setVendor] = useState('');
  const [notes, setNotes] = useState('');

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setExpenseDate(new Date().toISOString().split('T')[0]);
      setCategoryId(categories.length > 0 ? String(categories[0].id) : '');
      setAmount('');
      setPaymentMethod('cash');
      setVendor('');
      setNotes('');
      setFieldErrors({});
      setBanner(null);
      setSaving(false);
    }
  }, [open, categories]);

  const validate = () => {
    const errors: FieldErrors = {};
    if (!expenseDate) {
      errors.expenseDate = 'Date is required';
    }
    if (!categoryId) {
      errors.categoryId = 'Category is required';
    }
    const parsedAmount = parseExpenseMoneyToMinor(amount);
    if ('error' in parsedAmount) {
      errors.amountMinor = parsedAmount.error;
    }
    return errors;
  };

  const handleSave = async () => {
    setBanner(null);
    const errors = validate();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setSaving(true);
    try {
      const parsedAmount = parseExpenseMoneyToMinor(amount);
      if ('error' in parsedAmount) {
        setFieldErrors({ amountMinor: parsedAmount.error });
        return;
      }

      const req: CreateExpenseRequest = {
        categoryId: parseInt(categoryId, 10),
        expenseDate,
        amountMinor: parsedAmount.value,
        paymentMethod,
        vendor: vendor.trim() || null,
        notes: notes.trim() || null,
        idempotencyKey: crypto.randomUUID(),
      };

      await client.recordExpense(req);
      onSaved();
    } catch (error: unknown) {
      setBanner(error instanceof Error ? error.message : 'Failed to record expense');
    } finally {
      setSaving(false);
    }
  };

  const categoryOptions = categories.map((c) => ({
    value: String(c.id),
    label: c.name,
  }));

  const errorId = (field: string) => (fieldErrors[field as keyof FieldErrors] ? `expense-${field}-error` : undefined);

  return (
    <Dialog
      open={open}
      title="Record Expense"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Record Expense'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {banner && (
          <div role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-text">
            {banner}
          </div>
        )}

        <fieldset disabled={saving} className="contents">
          <Field error={fieldErrors.expenseDate} errorId={errorId('expenseDate')}>
            <Input
              label="Date"
              type="date"
              value={expenseDate}
              onChange={(e) => {
                setExpenseDate(e.target.value);
                setFieldErrors((curr) => ({ ...curr, expenseDate: undefined }));
              }}
              aria-invalid={Boolean(fieldErrors.expenseDate)}
            />
          </Field>

          <Field error={fieldErrors.categoryId} errorId={errorId('categoryId')}>
            <Select
              label="Category"
              value={categoryId}
              options={categoryOptions}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setFieldErrors((curr) => ({ ...curr, categoryId: undefined }));
              }}
              aria-invalid={Boolean(fieldErrors.categoryId)}
            />
          </Field>

          <Field error={fieldErrors.amountMinor} errorId={errorId('amountMinor')}>
            <Input
              label="Amount"
              type="number"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setFieldErrors((curr) => ({ ...curr, amountMinor: undefined }));
              }}
              aria-invalid={Boolean(fieldErrors.amountMinor)}
            />
          </Field>

          <Field error={fieldErrors.paymentMethod} errorId={errorId('paymentMethod')}>
            <Select
              label="Payment Method"
              value={paymentMethod}
              options={PAYMENT_METHODS}
              onChange={(e) => {
                setPaymentMethod(e.target.value as ExpensePaymentMethod);
                setFieldErrors((curr) => ({ ...curr, paymentMethod: undefined }));
              }}
            />
          </Field>

          <Field error={fieldErrors.vendor} errorId={errorId('vendor')}>
            <Input
              label="Vendor / Reference (optional)"
              value={vendor}
              onChange={(e) => {
                setVendor(e.target.value);
                setFieldErrors((curr) => ({ ...curr, vendor: undefined }));
              }}
            />
          </Field>

          <Field>
            <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
              <span>Notes (optional)</span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className="min-h-16 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:cursor-not-allowed disabled:opacity-55"
              />
            </label>
          </Field>
        </fieldset>
      </div>
    </Dialog>
  );
}
