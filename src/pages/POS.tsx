import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Banknote, Pause, Play, ReceiptText, RotateCcw, ScanBarcode, Trash2, UserPlus } from 'lucide-react';
import { Badge, Button, Dialog, Drawer, EmptyState, Input, SearchInput } from '../components/ui';
import {
  addItemToCart,
  adjustLineQuantity,
  buildCheckoutLineRequests,
  estimateCart,
  estimatedLineTotal,
  removeCartLine,
  setLineQuantity,
  shouldShowEmptyCart,
} from '../lib/posCartCore.mjs';
import { POS_LAYOUT } from '../lib/posLayoutCore.mjs';
import { isRunningInsideTauri, type ClientError } from '../lib/tauriClient';
import {
  salesClient,
  type CheckoutPaymentRequest,
  type PosItem,
  type SaleCustomer,
  type SaleDetail,
  type SaleQuote,
  type SaleReceipt,
} from '../lib/salesClient';

interface CartLine {
  item: PosItem;
  quantity: number;
  lineDiscountMinor: number;
}

interface CustomerForm {
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
}

const emptyCustomerForm: CustomerForm = { name: '', phone: '', email: '', address: '', notes: '' };
type CheckoutStep = 'review' | 'payment';

const formatMoney = (amount: number, currency = 'PKR') =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount / 100);

const toMinor = (value: string) => Math.max(0, Math.round(Number(value || '0') * 100));

const makeIdempotencyKey = () => crypto.randomUUID();

const makeQuoteIntentKey = (saleDiscountMinor: number, lines: ReturnType<typeof buildCheckoutLineRequests>) =>
  JSON.stringify({ saleDiscountMinor, lines });

export function POS() {
  const desktopEnabled = isRunningInsideTauri();
  const [search, setSearch] = useState('');
  const [barcode, setBarcode] = useState('');
  const [items, setItems] = useState<PosItem[]>([]);
  const [customers, setCustomers] = useState<SaleCustomer[]>([]);
  const [heldSales, setHeldSales] = useState<SaleDetail[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [saleDiscountMinor, setSaleDiscountMinor] = useState(0);
  const [cashMinor, setCashMinor] = useState(0);
  const [cardMinor, setCardMinor] = useState(0);
  const [creditMinor, setCreditMinor] = useState(0);
  const [cardReference, setCardReference] = useState('');
  const [heldSaleId, setHeldSaleId] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<SaleReceipt | null>(null);
  const [quote, setQuote] = useState<SaleQuote | null>(null);
  const [quoteIntentKey, setQuoteIntentKey] = useState<string | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [checkoutKey, setCheckoutKey] = useState<string | null>(null);
  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>('review');
  const [loading, setLoading] = useState(false);
  const [heldDrawerOpen, setHeldDrawerOpen] = useState(false);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [customerSaving, setCustomerSaving] = useState(false);
  const [customerForm, setCustomerForm] = useState<CustomerForm>(emptyCustomerForm);
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const paymentHeadingRef = useRef<HTMLHeadingElement>(null);
  const quoteRequestIdRef = useRef(0);

  const estimate = useMemo(
    () => estimateCart(cart, saleDiscountMinor, cashMinor, cardMinor, creditMinor),
    [cart, saleDiscountMinor, cashMinor, cardMinor, creditMinor],
  );

  useEffect(() => {
    let cancelled = false;
    salesClient
      .searchItems({ search, limit: 12, offset: 0 })
      .then((page) => {
        if (!cancelled) setItems(page.items);
      })
      .catch((err: ClientError) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [search]);

  useEffect(() => {
    salesClient.searchCustomers({ limit: 20, offset: 0 }).then((page) => setCustomers(page.items)).catch(() => undefined);
    salesClient.listHeld().then(setHeldSales).catch(() => undefined);
  }, []);

  useEffect(() => {
    const heading = checkoutStep === 'review' ? reviewHeadingRef.current : paymentHeadingRef.current;
    heading?.focus();
  }, [checkoutStep]);

  const addItem = (item: PosItem) => {
    setReceipt(null);
    setCheckoutKey(null);
    setCart((current) => addItemToCart(current, item));
  };

  const lookupBarcode = async () => {
    if (!barcode.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const item = await salesClient.lookupBarcode(barcode.trim());
      if (item) {
        addItem(item);
        setBarcode('');
      } else {
        setError('No active item found for that barcode.');
      }
    } catch (err) {
      setError((err as ClientError).message);
    } finally {
      setLoading(false);
    }
  };

  const lineRequests = useMemo(() => buildCheckoutLineRequests(cart), [cart]);
  const quoteCurrentIntentKey = useMemo(
    () => makeQuoteIntentKey(saleDiscountMinor, lineRequests),
    [lineRequests, saleDiscountMinor],
  );
  const quoteStale = cart.length > 0 && quoteIntentKey !== quoteCurrentIntentKey;
  const currentQuote =
    quote && !quote.previewUnavailable && quoteIntentKey === quoteCurrentIntentKey && !quoteLoading && !quoteError
      ? quote
      : null;
  const quoteTotal = currentQuote ? currentQuote.grandTotalMinor : null;
  const quoteSubtotal = currentQuote ? currentQuote.subtotalMinor : estimate.subtotal;
  const quoteDiscount =
    currentQuote
      ? currentQuote.lineDiscountTotalMinor + currentQuote.saleDiscountMinor
      : estimate.lineDiscount + estimate.saleDiscount;
  const quoteTax = currentQuote ? currentQuote.taxTotalMinor : null;
  const quoteRemaining = quoteTotal === null ? null : Math.max(0, quoteTotal - cashMinor - cardMinor - creditMinor);
  const quoteStatusText = quoteError
    ? 'Unable to calculate total. Retry.'
    : quote?.previewUnavailable && quoteIntentKey === quoteCurrentIntentKey
      ? 'Authoritative desktop quote unavailable.'
      : quoteLoading || quoteStale
        ? 'Calculating total...'
        : 'Calculating total...';
  const quoteGrandTotalLabel = quoteTotal === null ? quoteStatusText : formatMoney(quoteTotal);
  const quoteTaxLabel = quoteTax === null ? quoteStatusText : formatMoney(quoteTax);

  useEffect(() => {
    if (cart.length === 0) {
      setQuote(null);
      setQuoteIntentKey(null);
      setQuoteError(null);
      setQuoteLoading(false);
      return;
    }
    const requestId = quoteRequestIdRef.current + 1;
    quoteRequestIdRef.current = requestId;
    const requestIntentKey = quoteCurrentIntentKey;
    let cancelled = false;
    setQuoteLoading(true);
    setQuoteError(null);
    const handle = window.setTimeout(() => {
      salesClient
        .quote({ saleDiscountMinor, lines: lineRequests })
        .then((nextQuote) => {
          if (!cancelled && quoteRequestIdRef.current === requestId && requestIntentKey === quoteCurrentIntentKey) {
            setQuote(nextQuote);
            setQuoteIntentKey(requestIntentKey);
          }
        })
        .catch((err: ClientError) => {
          if (!cancelled && quoteRequestIdRef.current === requestId && requestIntentKey === quoteCurrentIntentKey) {
            setQuote(null);
            setQuoteIntentKey(requestIntentKey);
            setQuoteError(err.message);
          }
        })
        .finally(() => {
          if (!cancelled && quoteRequestIdRef.current === requestId && requestIntentKey === quoteCurrentIntentKey) {
            setQuoteLoading(false);
          }
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [cart.length, lineRequests, quoteCurrentIntentKey, saleDiscountMinor]);

  useEffect(() => {
    setCheckoutKey(null);
  }, [heldSaleId, customerId, lineRequests, saleDiscountMinor, cashMinor, cardMinor, creditMinor, cardReference]);

  const resetSale = () => {
    setCart([]);
    setHeldSaleId(null);
    setCustomerId(null);
    setSaleDiscountMinor(0);
    setCashMinor(0);
    setCardMinor(0);
    setCreditMinor(0);
    setCardReference('');
    setCheckoutKey(null);
    setCheckoutStep('review');
  };

  const refreshHeldSales = async () => {
    try {
      setHeldSales(await salesClient.listHeld());
    } catch (err) {
      setError((err as ClientError).message);
    }
  };

  const holdSale = async () => {
    setLoading(true);
    setError(null);
    try {
      const request = { customerId, saleDiscountMinor, notes: null, lines: lineRequests };
      const held = heldSaleId
        ? await salesClient.updateHeld(heldSaleId, request)
        : await salesClient.createHeld(request);
      setHeldSaleId(held.id);
      setHeldSales(await salesClient.listHeld());
      setError('Sale held safely without stock movement.');
    } catch (err) {
      setError((err as ClientError).message);
    } finally {
      setLoading(false);
    }
  };

  const resumeHeld = (sale: SaleDetail) => {
    setHeldSaleId(sale.id);
    setCustomerId(sale.customerId);
    setSaleDiscountMinor(sale.saleDiscountMinor);
    setCashMinor(0);
    setCardMinor(0);
    setCreditMinor(sale.creditDueMinor);
    setReceipt(null);
    setCheckoutKey(null);
    setCart(
      sale.lines.map((line) => ({
        item: {
          id: line.itemId,
          sku: line.itemSkuSnapshot,
          barcode: line.barcodeSnapshot,
          name: line.itemNameSnapshot,
          brandName: null,
          compatibleModels: null,
          salePriceMinor: line.unitPriceMinor,
          onHandQuantity: 0,
          trackStock: line.trackStockSnapshot,
          isService: line.isServiceSnapshot,
        },
        quantity: line.quantity,
        lineDiscountMinor: line.lineDiscountMinor,
      })),
    );
    setHeldDrawerOpen(false);
    setCheckoutStep('review');
  };

  const cancelHeld = async (id: number) => {
    setLoading(true);
    try {
      await salesClient.cancelHeld(id);
      if (heldSaleId === id) resetSale();
      setHeldSales(await salesClient.listHeld());
    } catch (err) {
      setError((err as ClientError).message);
    } finally {
      setLoading(false);
    }
  };

  const checkout = async () => {
    if (!currentQuote) {
      setError(quoteError ? 'Unable to calculate total. Retry.' : 'Calculating total...');
      return;
    }
    const payments: CheckoutPaymentRequest[] = [];
    if (cashMinor > 0) payments.push({ method: 'cash', amountMinor: cashMinor, reference: null });
    if (cardMinor > 0) payments.push({ method: 'card', amountMinor: cardMinor, reference: cardReference || null });
    setLoading(true);
    setError(null);
    try {
      const idempotencyKey = checkoutKey ?? makeIdempotencyKey();
      setCheckoutKey(idempotencyKey);
      const result = await salesClient.checkout({
        heldSaleId,
        customerId,
        saleDiscountMinor,
        creditMinor,
        idempotencyKey,
        cashierLabel: 'Counter',
        notes: null,
        lines: lineRequests,
        payments,
      });
      setReceipt(result);
      setCheckoutKey(null);
      resetSale();
      setHeldSales(await salesClient.listHeld());
    } catch (err) {
      setError((err as ClientError).message);
    } finally {
      setLoading(false);
    }
  };

  const submitCustomer = async () => {
    if (!desktopEnabled) {
      setCustomerError('Customer persistence requires the desktop app.');
      return;
    }
    if (!customerForm.name.trim()) {
      setCustomerError('Customer name is required.');
      return;
    }
    setCustomerSaving(true);
    setCustomerError(null);
    try {
      const created = await salesClient.createCustomer({
        name: customerForm.name,
        phone: customerForm.phone || null,
        email: customerForm.email || null,
        address: customerForm.address || null,
        notes: customerForm.notes || null,
      });
      const page = await salesClient.searchCustomers({ limit: 20, offset: 0 });
      setCustomers(page.items.some((customer) => customer.id === created.id) ? page.items : [created, ...page.items]);
      setCustomerId(created.id);
      setCustomerForm(emptyCustomerForm);
      setCustomerDialogOpen(false);
    } catch (err) {
      setCustomerError((err as ClientError).message);
    } finally {
      setCustomerSaving(false);
    }
  };

  const validateReviewStep = () => {
    if (cart.length === 0) return 'Add at least one item before payment.';
    if (cart.some((line) => !Number.isFinite(line.quantity) || line.quantity <= 0)) {
      return 'Each cart line needs a valid quantity.';
    }
    if (cart.some((line) => line.lineDiscountMinor < 0 || line.lineDiscountMinor > line.quantity * line.item.salePriceMinor)) {
      return 'Line discounts cannot exceed the line total.';
    }
    const beforeSaleDiscount = estimate.subtotal - estimate.lineDiscount;
    if (saleDiscountMinor < 0 || saleDiscountMinor > beforeSaleDiscount) {
      return 'Sale discount cannot exceed the order total.';
    }
    return null;
  };

  const goToPayment = () => {
    const validationError = validateReviewStep();
    if (validationError) {
      setError(validationError);
      return;
    }
    if (!currentQuote) {
      setError(quoteError ? 'Unable to calculate total. Retry.' : 'Calculating total...');
      return;
    }
    setError(null);
    setCheckoutKey((current) => current ?? makeIdempotencyKey());
    setCheckoutStep('payment');
  };

  const goToReview = () => {
    setError(null);
    setCheckoutStep('review');
  };

  const paymentInvalid =
    cart.length === 0 ||
    quoteTotal === null ||
    quoteLoading ||
    quoteStale ||
    !!quoteError ||
    (creditMinor > 0
      ? customerId === null || cashMinor + cardMinor + creditMinor !== quoteTotal
      : cashMinor + cardMinor < quoteTotal || cardMinor > quoteTotal);
  const changeDueMinor = quoteTotal === null || creditMinor > 0 ? 0 : Math.max(0, cashMinor + cardMinor - quoteTotal);
  const reviewInvalid = cart.length === 0 || !currentQuote || quoteLoading || quoteStale || !!quoteError;

  const persistentDisabled = !desktopEnabled || loading || cart.length === 0;

  return (
    <div className={`mx-auto grid h-full w-full max-w-[1600px] gap-4 overflow-x-hidden ${POS_LAYOUT.desktopGridClass}`}>
      <section className="flex min-h-[620px] flex-col rounded-lg border border-pos-border bg-pos-surface">
        <div className="border-b border-pos-border p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <Badge tone={desktopEnabled ? 'success' : 'warning'}>
                {desktopEnabled ? 'Backend checkout ready' : 'Browser preview'}
              </Badge>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <h2 className="text-2xl font-semibold text-pos-text">Point of sale</h2>
                <Button
                  className="min-h-9 px-3"
                  icon={<RotateCcw size={16} />}
                  onClick={() => {
                    setHeldDrawerOpen(true);
                    void refreshHeldSales();
                  }}
                >
                  Held sales
                </Button>
              </div>
            </div>
            <div className="flex min-w-[280px] flex-1 gap-2 sm:max-w-md">
              <Input
                aria-label="Barcode"
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void lookupBarcode();
                }}
                placeholder="Scan barcode"
              />
              <Button
                aria-label="Lookup barcode"
                icon={<ScanBarcode size={18} />}
                onClick={lookupBarcode}
                disabled={loading}
              />
            </div>
          </div>
          <SearchInput
            label="Search products"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, SKU, barcode, brand, or device model"
          />
        </div>

        <div className="flex-1 overflow-hidden p-4">
          <div className="h-full min-h-[300px] overflow-auto rounded-lg border border-pos-border">
            {items.length === 0 ? (
              <EmptyState title="No active items found" description="Search inventory or scan an exact barcode." />
            ) : (
              <div className="divide-y divide-pos-border">
                {items.map((item) => {
                  const stockBlocked = item.trackStock && !item.isService && item.onHandQuantity <= 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => addItem(item)}
                      disabled={stockBlocked}
                      className="flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-pos-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block text-base font-semibold text-pos-text">{item.name}</span>
                        <span className="text-xs text-pos-muted">
                          {item.sku} {item.brandName ? `- ${item.brandName}` : ''} {item.compatibleModels ? `- ${item.compatibleModels}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-base font-semibold text-pos-accent">{formatMoney(item.salePriceMinor)}</span>
                        <span className="text-xs text-pos-muted">
                          {item.isService || !item.trackStock ? 'Non-stock' : `${item.onHandQuantity} in stock`}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      <aside className="grid min-h-[620px] grid-rows-[auto_minmax(180px,auto)_auto] overflow-visible rounded-lg border border-pos-border bg-pos-surface 2xl:max-h-[calc(100vh-6rem)] 2xl:grid-rows-[auto_minmax(180px,1fr)_auto] 2xl:overflow-hidden">
        <div className="border-b border-pos-border p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                ref={checkoutStep === 'review' ? reviewHeadingRef : paymentHeadingRef}
                tabIndex={-1}
                className="text-xl font-semibold text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
              >
                {checkoutStep === 'review' ? 'Current order' : 'Payment'}
              </h2>
              <p className="mt-1 text-sm text-pos-muted">
                {heldSaleId ? `Resumed held sale #${heldSaleId}` : 'New sale'} - {cart.length} {cart.length === 1 ? 'item' : 'items'}
              </p>
            </div>
            <div aria-label="Checkout progress" className="flex shrink-0 items-center gap-2 text-xs font-semibold">
              <span className={`rounded-lg border px-2 py-1 ${checkoutStep === 'review' ? 'border-pos-accent bg-pos-accent text-pos-bg' : 'border-pos-border text-pos-muted'}`}>
                1 Review
              </span>
              <span className="h-px w-6 bg-pos-border" aria-hidden="true" />
              <span className={`rounded-lg border px-2 py-1 ${checkoutStep === 'payment' ? 'border-pos-accent bg-pos-accent text-pos-bg' : 'border-pos-border text-pos-muted'}`}>
                2 Payment
              </span>
            </div>
          </div>
        </div>

        {checkoutStep === 'review' ? (
          <>
            <div className="min-h-[180px] overflow-y-auto p-4">
              {shouldShowEmptyCart(cart) ? (
                <EmptyState
                  title="No items selected"
                  description="Add items from search or barcode lookup."
                  className="min-h-[120px] p-4"
                />
              ) : (
                <div className="space-y-3">
                  {cart.map((line) => (
                    <div key={line.item.id} className="rounded-lg border border-pos-border bg-pos-ink p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-base font-semibold text-pos-text">{line.item.name}</p>
                          <p className="text-xs text-pos-muted">{line.item.sku}</p>
                        </div>
                        <Button
                          aria-label={`Remove ${line.item.name}`}
                          variant="ghost"
                          icon={<Trash2 size={16} />}
                          onClick={() => setCart((current) => removeCartLine(current, line.item.id))}
                        />
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[150px_1fr_120px_120px]">
                        <div className="flex flex-col justify-end text-sm">
                          <span className="mb-2 text-pos-muted">Qty</span>
                          <div className="grid min-h-10 grid-cols-[40px_1fr_40px] overflow-hidden rounded-lg border border-pos-border bg-pos-surface">
                            <button
                              type="button"
                              aria-label={`Decrease ${line.item.name} quantity`}
                              className="border-r border-pos-border text-pos-text hover:bg-pos-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus disabled:cursor-not-allowed disabled:opacity-50"
                              onClick={() => setCart((current) => adjustLineQuantity(current, line.item.id, -1))}
                              disabled={line.quantity <= 1}
                            >
                              -
                            </button>
                            <input
                              aria-label={`${line.item.name} quantity`}
                              type="number"
                              min={1}
                              value={line.quantity}
                              onChange={(event) => setCart((current) => setLineQuantity(current, line.item.id, event.target.value))}
                              className="min-w-0 bg-pos-surface px-2 text-center font-semibold text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                            />
                            <button
                              type="button"
                              aria-label={`Increase ${line.item.name} quantity`}
                              className="border-l border-pos-border text-pos-text hover:bg-pos-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                              onClick={() => setCart((current) => adjustLineQuantity(current, line.item.id, 1))}
                            >
                              +
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-col justify-end text-sm">
                          <span className="mb-2 text-pos-muted">Unit price</span>
                          <span className="min-h-10 rounded-lg border border-pos-border bg-pos-surface px-3 py-2 font-semibold text-pos-text">
                            {formatMoney(line.item.salePriceMinor)}
                          </span>
                        </div>
                        <Input
                          label="Line discount"
                          type="number"
                          min={0}
                          value={line.lineDiscountMinor / 100}
                          onChange={(event) =>
                            setCart((current) =>
                              current.map((item) =>
                                item.item.id === line.item.id
                                  ? { ...item, lineDiscountMinor: toMinor(event.target.value) }
                                  : item,
                              ),
                            )
                          }
                        />
                        <div className="flex flex-col justify-end text-right text-sm">
                          <span className="mb-2 text-pos-muted">Line total</span>
                          <span className="min-h-10 rounded-lg border border-pos-border bg-pos-surface px-3 py-2 font-semibold text-pos-text">
                            {formatMoney(estimatedLineTotal(line))}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {receipt && (
                <div className="mt-4 rounded-lg border border-pos-success/40 bg-pos-success/10 p-4">
                  <div className="mb-3 flex items-center gap-2 text-pos-success">
                    <ReceiptText size={18} />
                    <h3 className="font-semibold">Receipt {receipt.sale.receiptNumber}</h3>
                  </div>
                  <div className="space-y-1 text-sm text-pos-text">
                    <div className="flex justify-between"><span>Total</span><span>{formatMoney(receipt.sale.grandTotalMinor, receipt.sale.currencyCodeSnapshot)}</span></div>
                    <div className="flex justify-between"><span>Paid</span><span>{formatMoney(receipt.sale.amountPaidMinor, receipt.sale.currencyCodeSnapshot)}</span></div>
                    <div className="flex justify-between"><span>Due</span><span>{formatMoney(receipt.sale.creditDueMinor, receipt.sale.currencyCodeSnapshot)}</span></div>
                    <div className="flex justify-between"><span>Change</span><span>{formatMoney(receipt.sale.changeDueMinor, receipt.sale.currencyCodeSnapshot)}</span></div>
                  </div>
                  {receipt.sale.receiptFooterSnapshot && (
                    <p className="mt-3 text-center text-xs text-pos-muted">{receipt.sale.receiptFooterSnapshot}</p>
                  )}
                </div>
              )}
            </div>

            <div className="border-t border-pos-border bg-pos-ink p-4">
              {error && <p role="alert" aria-live="assertive" className="mb-3 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">{error}</p>}
              <div className="mb-4 rounded-lg border border-pos-border bg-pos-surface p-3">
                <h3 className="mb-2 text-base font-semibold text-pos-text">Discounts</h3>
                <Input
                  label="Sale discount"
                  type="number"
                  min={0}
                  value={saleDiscountMinor / 100}
                  onChange={(event) => setSaleDiscountMinor(toMinor(event.target.value))}
                />
              </div>
              <div className="my-4 rounded-lg border border-pos-border bg-pos-surface p-3 text-sm">
                <div className="flex justify-between text-pos-muted"><span>Subtotal</span><span>{formatMoney(quoteSubtotal)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Total discounts</span><span>{formatMoney(quoteDiscount)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Tax</span><span>{quoteTaxLabel}</span></div>
                {quoteError && <p role="alert" className="mt-2 text-xs text-pos-warning">{quoteError}</p>}
                {quote?.previewUnavailable && quoteIntentKey === quoteCurrentIntentKey && <p className="mt-2 text-xs text-pos-muted">Authoritative desktop quote unavailable in browser preview.</p>}
                <div className="mt-2 flex justify-between border-t border-pos-border pt-2 text-xl text-pos-text"><span>Grand total</span><span className="font-bold text-pos-accent">{quoteGrandTotalLabel}</span></div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Button icon={<Pause size={18} />} onClick={holdSale} disabled={persistentDisabled || !desktopEnabled}>
                  Hold sale
                </Button>
                <Button aria-label="Next to payment" variant="primary" icon={<ArrowRight size={18} />} onClick={goToPayment} disabled={loading || reviewInvalid}>
                  Next
                </Button>
                <Button variant="ghost" onClick={resetSale} disabled={loading || cart.length === 0}>
                  Clear
                </Button>
              </div>
              {!desktopEnabled && (
                <p className="mt-3 text-xs text-pos-muted">Persistent hold and checkout actions are disabled in browser preview.</p>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="min-h-[180px] overflow-y-auto p-4">
              <div className="rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                <div className="flex justify-between text-pos-muted"><span>Items</span><span>{cart.length}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Subtotal</span><span>{formatMoney(quoteSubtotal)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Discount</span><span>{formatMoney(quoteDiscount)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Tax</span><span>{quoteTaxLabel}</span></div>
                {quoteError && <p role="alert" className="mt-2 text-xs text-pos-warning">{quoteError}</p>}
                {quote?.previewUnavailable && quoteIntentKey === quoteCurrentIntentKey && <p className="mt-2 text-xs text-pos-muted">Authoritative desktop quote unavailable in browser preview.</p>}
                <div className="mt-2 flex justify-between border-t border-pos-border pt-2 text-lg text-pos-text"><span>Grand total</span><span className="font-bold text-pos-accent">{quoteGrandTotalLabel}</span></div>
              </div>

              <div className="mt-4 space-y-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-base font-semibold text-pos-text">Customer</span>
                    <Button
                      aria-label="Add customer"
                      className="min-h-11 shrink-0 px-3"
                      icon={<UserPlus size={15} />}
                      onClick={() => {
                        setCustomerError(desktopEnabled ? null : 'Customer persistence requires the desktop app.');
                        setCustomerDialogOpen(true);
                      }}
                    >
                      Add customer
                    </Button>
                  </div>
                  <select
                    aria-label="Customer"
                    value={customerId ?? ''}
                    onChange={(event) => setCustomerId(event.target.value ? Number(event.target.value) : null)}
                    className="min-h-10 rounded-lg border border-pos-border bg-pos-surface px-3 text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                  >
                    <option value="">Walk-in</option>
                    {customers.length === 0 && <option disabled>No customers yet</option>}
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>{customer.name}</option>
                    ))}
                  </select>
                </div>

                <div className="rounded-lg border border-pos-border bg-pos-surface p-3">
                  <h3 className="mb-3 text-base font-semibold text-pos-text">Payments</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Cash" type="number" min={0} value={cashMinor / 100} onChange={(event) => setCashMinor(toMinor(event.target.value))} />
                    <Input label="Card" type="number" min={0} value={cardMinor / 100} onChange={(event) => setCardMinor(toMinor(event.target.value))} />
                    <Input label="Credit" type="number" min={0} value={creditMinor / 100} onChange={(event) => setCreditMinor(toMinor(event.target.value))} />
                    <Input label="Card reference" value={cardReference} onChange={(event) => setCardReference(event.target.value)} placeholder="Optional approval/reference" />
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-pos-border bg-pos-ink p-4">
              {error && <p role="alert" aria-live="assertive" className="mb-3 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">{error}</p>}
              {creditMinor > 0 && customerId === null && (
                <p role="alert" aria-live="assertive" className="mb-3 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">
                  Select a saved customer before using credit.
                </p>
              )}
              <div className="my-4 rounded-lg border border-pos-border bg-pos-surface p-3 text-sm">
                <div className="flex justify-between text-pos-muted"><span>Paid amount</span><span>{formatMoney(cashMinor + cardMinor)}</span></div>
                <div className="flex justify-between text-pos-muted"><span>Credit</span><span>{formatMoney(creditMinor)}</span></div>
                <div className="mt-2 flex justify-between border-t border-pos-border pt-2 text-lg text-pos-text">
                  <span>{changeDueMinor > 0 ? 'Change' : 'Remaining'}</span>
                  <span className="font-bold text-pos-accent">
                    {quoteRemaining === null ? quoteStatusText : formatMoney(changeDueMinor > 0 ? changeDueMinor : quoteRemaining)}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button aria-label="Back to review order" icon={<ArrowLeft size={18} />} onClick={goToReview} disabled={loading}>
                  Back
                </Button>
                <Button variant="primary" icon={<Banknote size={18} />} onClick={checkout} disabled={!desktopEnabled || loading || paymentInvalid}>
                  {loading ? 'Checking out...' : 'Checkout'}
                </Button>
              </div>
              {!desktopEnabled && (
                <p className="mt-3 text-xs text-pos-muted">Persistent checkout, hold, cancel, and customer creation actions are disabled in browser preview.</p>
              )}
            </div>
          </>
        )}
      </aside>

      <Drawer
        open={heldDrawerOpen}
        title="Held sales"
        description="Resume or cancel held sale records without narrowing the active order."
        onClose={() => setHeldDrawerOpen(false)}
        footer={
          <Button icon={<RotateCcw size={16} />} onClick={refreshHeldSales}>
            Refresh held sales
          </Button>
        }
      >
        {heldSales.length === 0 ? (
          <p className="text-sm text-pos-muted">No held sales.</p>
        ) : (
          <div className="space-y-3">
            {heldSales.map((sale) => (
              <div key={sale.id} className="rounded-lg border border-pos-border bg-pos-ink p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="text-base font-semibold text-pos-text">Held #{sale.id}</span>
                    <p className="text-sm text-pos-muted">{sale.customerName ?? 'Walk-in'}</p>
                  </div>
                  <span className="font-semibold text-pos-accent">{formatMoney(sale.grandTotalMinor, sale.currencyCodeSnapshot)}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Button icon={<Play size={16} />} onClick={() => resumeHeld(sale)} disabled={loading}>
                    Resume
                  </Button>
                  <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => cancelHeld(sale.id)} disabled={loading || !desktopEnabled}>
                    Cancel
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Drawer>

      <Dialog
        open={customerDialogOpen}
        title="Add customer"
        onClose={() => setCustomerDialogOpen(false)}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setCustomerDialogOpen(false)} disabled={customerSaving}>
              Cancel
            </Button>
            <Button variant="primary" icon={<UserPlus size={16} />} onClick={submitCustomer} disabled={customerSaving || !desktopEnabled}>
              {customerSaving ? 'Saving...' : 'Create customer'}
            </Button>
          </div>
        }
      >
        {!desktopEnabled && (
          <p className="mb-4 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">
            Customer persistence requires the desktop app.
          </p>
        )}
        {customerError && (
          <p role="alert" aria-live="assertive" className="mb-4 rounded-lg border border-pos-danger/40 bg-pos-danger/10 p-3 text-sm text-pos-danger">
            {customerError}
          </p>
        )}
        <div className="space-y-3" aria-busy={customerSaving}>
          <Input label="Name" value={customerForm.name} onChange={(event) => setCustomerForm((form) => ({ ...form, name: event.target.value }))} required />
          <Input label="Phone" value={customerForm.phone} onChange={(event) => setCustomerForm((form) => ({ ...form, phone: event.target.value }))} />
          <Input label="Email" type="email" value={customerForm.email} onChange={(event) => setCustomerForm((form) => ({ ...form, email: event.target.value }))} />
          <Input label="Address" value={customerForm.address} onChange={(event) => setCustomerForm((form) => ({ ...form, address: event.target.value }))} />
          <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
            <span>Notes</span>
            <textarea
              value={customerForm.notes}
              onChange={(event) => setCustomerForm((form) => ({ ...form, notes: event.target.value }))}
              className="min-h-24 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg disabled:cursor-not-allowed disabled:opacity-55"
            />
          </label>
        </div>
      </Dialog>
    </div>
  );
}
