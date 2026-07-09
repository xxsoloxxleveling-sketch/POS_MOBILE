import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { POS_LAYOUT, posDesktopOrderShare, posLayoutMode } from '../lib/posLayoutCore.mjs';

const source = await readFile(new URL('../pages/POS.tsx', import.meta.url), 'utf8');

const between = (start, end) => {
  const startIndex = source.indexOf(start);
  assert.notEqual(startIndex, -1, `Missing start marker: ${start}`);
  const endIndex = source.indexOf(end, startIndex);
  assert.notEqual(endIndex, -1, `Missing end marker: ${end}`);
  return source.slice(startIndex, endIndex);
};

const paymentBranchMarker = "        ) : (\n          <>";
const reviewStepSource = between("checkoutStep === 'review' ? (", paymentBranchMarker);
const paymentStepSource = between(paymentBranchMarker, "<Drawer");

test('POS uses a protected balanced desktop layout and moves held sales to a drawer', () => {
  assert.equal(POS_LAYOUT.desktopBreakpointPx, 1280);
  assert.equal(POS_LAYOUT.orderMinWidthPx, 420);
  assert.equal(POS_LAYOUT.desktopGridClass, 'xl:grid-cols-[minmax(0,1.1fr)_minmax(420px,0.9fr)]');
  assert.ok(posDesktopOrderShare() >= 0.45);
  assert.ok(posDesktopOrderShare() <= 0.48);
  assert.equal(posLayoutMode(1920), 'balanced-two-column');
  assert.equal(posLayoutMode(1600), 'balanced-two-column');
  assert.equal(posLayoutMode(1366), 'balanced-two-column');
  assert.equal(posLayoutMode(1280), 'balanced-two-column');
  assert.equal(posLayoutMode(1024), 'stacked');
  assert.match(source, /<Drawer\s+open=\{heldDrawerOpen\}/);
  assert.doesNotMatch(source, /lg:grid-cols-\[minmax\(0,1fr\)_300px\]/);
  assert.doesNotMatch(source, /minmax\(420px,0\.58fr\)/);
});

test('POS defaults to Review step and exposes an accessible two-step indicator', () => {
  assert.match(source, /type CheckoutStep = 'review' \| 'payment'/);
  assert.match(source, /useState<CheckoutStep>\('review'\)/);
  assert.match(source, /aria-label="Checkout progress"/);
  assert.match(source, /1 Review/);
  assert.match(source, /2 Payment/);
  assert.match(source, /reviewHeadingRef/);
  assert.match(source, /paymentHeadingRef/);
});

test('Review step shows cart, discounts, totals, and empty-cart guidance', () => {
  assert.match(source, /checkoutStep === 'review' \? 'Current order' : 'Payment'/);
  assert.match(reviewStepSource, /shouldShowEmptyCart\(cart\)/);
  assert.match(reviewStepSource, /No items selected/);
  assert.match(reviewStepSource, /Add items from search or barcode lookup\./);
  assert.match(reviewStepSource, /Decrease \$\{line\.item\.name\} quantity/);
  assert.match(reviewStepSource, /Increase \$\{line\.item\.name\} quantity/);
  assert.match(reviewStepSource, /Line discount/);
  assert.match(reviewStepSource, /Sale discount/);
  assert.match(reviewStepSource, /Subtotal/);
  assert.match(reviewStepSource, /Total discounts/);
  assert.match(reviewStepSource, /Tax/);
  assert.match(reviewStepSource, /Grand total/);
});

test('Review step does not render payment fields or checkout controls', () => {
  assert.doesNotMatch(reviewStepSource, /aria-label="Customer"/);
  assert.doesNotMatch(reviewStepSource, /Add customer/);
  assert.doesNotMatch(reviewStepSource, /label="Cash"/);
  assert.doesNotMatch(reviewStepSource, /label="Card"/);
  assert.doesNotMatch(reviewStepSource, /label="Credit"/);
  assert.doesNotMatch(reviewStepSource, /Card reference/);
  assert.doesNotMatch(reviewStepSource, /Checkout/);
});

test('Empty cart disables Next and Hold appears only in Review step', () => {
  assert.match(reviewStepSource, /onClick=\{goToPayment\} disabled=\{loading \|\| reviewInvalid\}/);
  assert.match(reviewStepSource, /Hold sale/);
  assert.match(reviewStepSource, /onClick=\{holdSale\} disabled=\{persistentDisabled \|\| !desktopEnabled\}/);
  assert.doesNotMatch(paymentStepSource, /Hold sale/);
});

test('Next validates order state, preserves state, and performs no checkout invoke', () => {
  assert.match(source, /const validateReviewStep = \(\) =>/);
  assert.match(source, /const goToPayment = \(\) =>/);
  assert.match(source, /setCheckoutStep\('payment'\)/);
  assert.doesNotMatch(between('const goToPayment = () => {', 'const goToReview = () => {'), /salesClient\.checkout/);
  assert.doesNotMatch(between('const goToPayment = () => {', 'const goToReview = () => {'), /setCart\(\[\]\)/);
  assert.doesNotMatch(between('const goToPayment = () => {', 'const goToReview = () => {'), /setSaleDiscountMinor\(0\)/);
});

test('Payment step shows customer, payment fields, compact summary, and Back', () => {
  assert.match(paymentStepSource, /aria-label="Customer"/);
  assert.match(paymentStepSource, /Add customer/);
  assert.match(paymentStepSource, /label="Cash"/);
  assert.match(paymentStepSource, /label="Card"/);
  assert.match(paymentStepSource, /label="Credit"/);
  assert.match(paymentStepSource, /label="Card reference"/);
  assert.match(paymentStepSource, /Items/);
  assert.match(paymentStepSource, /Subtotal/);
  assert.match(paymentStepSource, /Discount/);
  assert.match(paymentStepSource, /Tax/);
  assert.match(paymentStepSource, /Grand total/);
  assert.match(paymentStepSource, /Paid amount/);
  assert.match(paymentStepSource, /Back to review order/);
});

test('Back preserves cart, discounts, customer, and payment values', () => {
  const backHandlerSource = between('const goToReview = () => {', 'const paymentInvalid =');
  assert.match(backHandlerSource, /setCheckoutStep\('review'\)/);
  assert.doesNotMatch(backHandlerSource, /setCart/);
  assert.doesNotMatch(backHandlerSource, /setCustomerId/);
  assert.doesNotMatch(backHandlerSource, /setSaleDiscountMinor/);
  assert.doesNotMatch(backHandlerSource, /setCashMinor/);
  assert.doesNotMatch(backHandlerSource, /setCardMinor/);
  assert.doesNotMatch(backHandlerSource, /setCreditMinor/);
  assert.doesNotMatch(backHandlerSource, /setCardReference/);
});

test('Checkout appears only in Payment step and browser preview cannot invoke checkout', () => {
  assert.match(paymentStepSource, /onClick=\{checkout\} disabled=\{!desktopEnabled \|\| loading \|\| paymentInvalid\}/);
  assert.match(paymentStepSource, /loading \? 'Checking out\.\.\.' : 'Checkout'/);
  assert.doesNotMatch(reviewStepSource, /onClick=\{checkout\}/);
  assert.match(source, /if \(!currentQuote\) \{\s*setError\(quoteError \? 'Unable to calculate total\. Retry\.' : 'Calculating total\.\.\.'\);\s*return;\s*\}/);
});

test('Credit checkout still requires a persisted customer before submission', () => {
  assert.match(source, /quoteTotal === null/);
  assert.match(source, /creditMinor > 0\s+\? customerId === null \|\| cashMinor \+ cardMinor \+ creditMinor !== quoteTotal/);
  assert.match(paymentStepSource, /Select a saved customer before using credit\./);
});

test('Resumed held sales and successful checkout return the next sale to Review step', () => {
  assert.match(between('const resumeHeld = (sale: SaleDetail) => {', 'const cancelHeld = async'), /setCheckoutStep\('review'\)/);
  assert.match(between('const resetSale = () => {', 'const refreshHeldSales = async'), /setCheckoutStep\('review'\)/);
  assert.match(between('const checkout = async \(\) => {', 'const submitCustomer = async'), /resetSale\(\)/);
});

test('Customer quick-create remains payment-scoped and preserves checkout step', () => {
  assert.match(paymentStepSource, /setCustomerDialogOpen\(true\)/);
  assert.match(source, /setCustomerId\(created\.id\)/);
  assert.doesNotMatch(between('const submitCustomer = async () => {', 'const validateReviewStep = () => {'), /setCheckoutStep/);
});

test('Existing checkout request shape is unchanged', () => {
  const checkoutSource = between('const checkout = async () => {', 'const submitCustomer = async');
  assert.match(source, /const makeIdempotencyKey = \(\) => crypto\.randomUUID\(\)/);
  assert.match(checkoutSource, /const idempotencyKey = checkoutKey \?\? makeIdempotencyKey\(\)/);
  assert.match(checkoutSource, /idempotencyKey,/);
});

test('POS quote total is null when no current backend quote exists', () => {
  assert.match(source, /salesClient\s+\.quote\(\{ saleDiscountMinor, lines: lineRequests \}\)/);
  assert.match(source, /const currentQuote =\s+quote && !quote\.previewUnavailable && quoteIntentKey === quoteCurrentIntentKey && !quoteLoading && !quoteError\s+\? quote\s+: null;/);
  assert.match(source, /const quoteTotal = currentQuote \? currentQuote\.grandTotalMinor : null;/);
  assert.doesNotMatch(source, /quote && !quote\.previewUnavailable \? quote\.grandTotalMinor : estimate\.total/);
  assert.doesNotMatch(source, /const quoteTotal = .*estimate\.total/);
  assert.doesNotMatch(source, /<span>Tax<\/span><span>\{formatMoney\(0\)\}<\/span>/);
});

test('Frontend estimate cannot make payment valid', () => {
  const paymentInvalidSource = between('const paymentInvalid =', 'const changeDueMinor =');
  assert.match(paymentInvalidSource, /quoteTotal === null/);
  assert.match(paymentInvalidSource, /quoteLoading/);
  assert.match(paymentInvalidSource, /quoteStale/);
  assert.match(paymentInvalidSource, /!!quoteError/);
  assert.match(paymentInvalidSource, /cashMinor \+ cardMinor < quoteTotal/);
  assert.doesNotMatch(paymentInvalidSource, /estimate\.total/);
  assert.match(source, /const quoteGrandTotalLabel = quoteTotal === null \? quoteStatusText : formatMoney\(quoteTotal\);/);
});

test('Next is disabled during the debounce window and quote failures', () => {
  const reviewInvalidSource = between('const reviewInvalid =', 'const persistentDisabled =');
  assert.match(source, /setQuoteLoading\(true\);\s+setQuoteError\(null\);\s+const handle = window\.setTimeout/);
  assert.match(reviewInvalidSource, /cart\.length === 0/);
  assert.match(reviewInvalidSource, /!currentQuote/);
  assert.match(reviewInvalidSource, /quoteLoading/);
  assert.match(reviewInvalidSource, /quoteStale/);
  assert.match(reviewInvalidSource, /!!quoteError/);
  assert.match(reviewStepSource, /disabled=\{loading \|\| reviewInvalid\}/);
  assert.match(source, /Unable to calculate total\. Retry\./);
  assert.match(source, /Calculating total\.\.\./);
});

test('Checkout is disabled during the debounce window and quote failures', () => {
  const paymentInvalidSource = between('const paymentInvalid =', 'const changeDueMinor =');
  assert.match(paymentInvalidSource, /quoteTotal === null/);
  assert.match(paymentInvalidSource, /quoteLoading/);
  assert.match(paymentInvalidSource, /quoteStale/);
  assert.match(paymentInvalidSource, /!!quoteError/);
  assert.match(paymentStepSource, /disabled=\{!desktopEnabled \|\| loading \|\| paymentInvalid\}/);
});

test('Changing quantity or line discount immediately makes the prior quote stale', () => {
  assert.match(source, /const lineRequests = useMemo\(\(\) => buildCheckoutLineRequests\(cart\), \[cart\]\);/);
  assert.match(source, /const quoteCurrentIntentKey = useMemo\(/);
  assert.match(source, /const quoteStale = cart\.length > 0 && quoteIntentKey !== quoteCurrentIntentKey;/);
  assert.match(source, /adjustLineQuantity\(current, line\.item\.id, -1\)/);
  assert.match(source, /setLineQuantity\(current, line\.item\.id, event\.target\.value\)/);
  assert.match(source, /lineDiscountMinor: toMinor\(event\.target\.value\)/);
});

test('Changing sale discount immediately makes the prior quote stale', () => {
  assert.match(source, /makeQuoteIntentKey\(saleDiscountMinor, lineRequests\)/);
  assert.match(source, /onChange=\{\(event\) => setSaleDiscountMinor\(toMinor\(event\.target\.value\)\)\}/);
  assert.match(source, /\[lineRequests, saleDiscountMinor\]/);
});

test('Older quote responses cannot overwrite a newer quote', () => {
  assert.match(source, /const quoteRequestIdRef = useRef\(0\);/);
  assert.match(source, /const requestId = quoteRequestIdRef\.current \+ 1;\s+quoteRequestIdRef\.current = requestId;/);
  assert.match(source, /const requestIntentKey = quoteCurrentIntentKey;/);
  assert.match(source, /if \(!cancelled && quoteRequestIdRef\.current === requestId && requestIntentKey === quoteCurrentIntentKey\) \{\s+setQuote\(nextQuote\);\s+setQuoteIntentKey\(requestIntentKey\);/);
  assert.match(source, /if \(!cancelled && quoteRequestIdRef\.current === requestId && requestIntentKey === quoteCurrentIntentKey\) \{\s+setQuoteLoading\(false\);/);
});

test('Current quote grand total enables correct reconciliation and incorrect reconciliation remains invalid', () => {
  const paymentInvalidSource = between('const paymentInvalid =', 'const changeDueMinor =');
  assert.match(source, /const quoteTotal = currentQuote \? currentQuote\.grandTotalMinor : null;/);
  assert.match(paymentInvalidSource, /cashMinor \+ cardMinor \+ creditMinor !== quoteTotal/);
  assert.match(paymentInvalidSource, /cashMinor \+ cardMinor < quoteTotal/);
  assert.match(paymentInvalidSource, /cardMinor > quoteTotal/);
});

test('Returning from Payment, editing the cart, and going forward requires a new quote', () => {
  const backHandlerSource = between('const goToReview = () => {', 'const paymentInvalid =');
  assert.doesNotMatch(backHandlerSource, /setQuote/);
  assert.match(source, /const currentQuote =\s+quote && !quote\.previewUnavailable && quoteIntentKey === quoteCurrentIntentKey && !quoteLoading && !quoteError\s+\? quote\s+: null;/);
  assert.match(source, /if \(!currentQuote\) \{\s+setError\(quoteError \? 'Unable to calculate total\. Retry\.' : 'Calculating total\.\.\.'\);\s+return;\s*\}/);
});

test('Browser preview performs no quote or checkout invoke and exposes unavailable authoritative quote', () => {
  assert.match(source, /const desktopEnabled = isRunningInsideTauri\(\);/);
  assert.match(source, /quote\?\.previewUnavailable/);
  assert.match(source, /Authoritative desktop quote unavailable in browser preview\./);
  assert.match(source, /quote && !quote\.previewUnavailable/);
  assert.match(source, /disabled=\{!desktopEnabled \|\| loading \|\| paymentInvalid\}/);
});

test('Existing two-step state preservation remains intact while quote freshness is enforced', () => {
  const backHandlerSource = between('const goToReview = () => {', 'const paymentInvalid =');
  assert.doesNotMatch(backHandlerSource, /setCart/);
  assert.doesNotMatch(backHandlerSource, /setCashMinor/);
  assert.doesNotMatch(backHandlerSource, /setCardMinor/);
  assert.doesNotMatch(backHandlerSource, /setCreditMinor/);
  assert.match(source, /setCheckoutStep\('payment'\)/);
  assert.match(source, /setCheckoutKey\(\(current\) => current \?\? makeIdempotencyKey\(\)\)/);
});
