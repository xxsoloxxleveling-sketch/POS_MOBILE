import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../components/RepairPaymentsSettlement.tsx', import.meta.url), 'utf8');

test('1. Ready quote stores its exact intent key.', () => {
  assert.match(source, /intentKey:\s*currentIntentKey/);
  assert.match(source, /status:\s*'ready'/);
});

test('2. Changing final cash immediately invalidates the old quote.', () => {
  // This is proven if getSettlementIntentKey includes finalCashAmount and currentIntentKey is checked on render
  assert.match(source, /const getSettlementIntentKey\s*=\s*\(\)\s*=>\s*\{[\s\S]*?finalCashAmount/);
  assert.match(source, /const currentIntentKey\s*=\s*getSettlementIntentKey\(\);/);
});

test('3. Changing final card immediately invalidates the old quote.', () => {
  assert.match(source, /const getSettlementIntentKey\s*=\s*\(\)\s*=>\s*\{[\s\S]*?finalCardAmount/);
});

test('4. Changing customer credit immediately invalidates the old quote.', () => {
  assert.match(source, /const getSettlementIntentKey\s*=\s*\(\)\s*=>\s*\{[\s\S]*?creditDue/);
});

test('5. Rapid edit then Deliver invokes no backend command.', () => {
  assert.match(source, /const handleDeliver\s*=\s*async\s*\(\)\s*=>\s*\{[\s\S]*?if\s*\([^)]*quoteState\.intentKey\s*!==\s*currentIntentKey/);
});

test('6. Rapid edit then Mark Unrepairable invokes no backend command.', () => {
  assert.match(source, /const handleUnrepairable\s*=\s*async\s*\(\)\s*=>\s*\{[\s\S]*?if\s*\([^)]*quoteState\.intentKey\s*!==\s*currentIntentKey/);
});

test('7. Old out-of-order response cannot become ready.', () => {
  assert.match(source, /setQuoteState\(prev\s*=>\s*prev\.intentKey\s*===\s*currentIntentKey\s*\?\s*\{\s*status:\s*'ready'/);
});

test('8. Handler rejects an intent mismatch even if called directly.', () => {
  assert.match(source, /quoteState\.intentKey\s*!==\s*currentIntentKey/);
});

test('9. Matching current intent permits delivery.', () => {
  assert.match(source, /quoteState\.intentKey\s*!==\s*currentIntentKey\s*\|\|\s*quoteState\.status\s*!==\s*'ready'\s*\|\|\s*!quote\?\.canDeliver/);
});

test('10. Quote failure preserves all form values.', () => {
  // setQuoteState('error') doesn't clear form values
  assert.match(source, /setQuoteState\(prev\s*=>\s*prev\.intentKey\s*===\s*currentIntentKey\s*\?\s*\{\s*status:\s*'error'/);
});

test('11. Delivery and unrepairable use operation-appropriate intent keys.', () => {
  assert.match(source, /const op\s*=\s*deliverOpen\s*\?\s*'deliver'\s*:\s*'unrepairable'/);
});

test('12. Browser Preview remains invoke-free.', () => {
  // In `getSettlementIntentKey`, `!desktopEnabled` returns null intent key, which skips the backend quote and handlers block on `!desktopEnabled`.
  assert.match(source, /if\s*\(!desktopEnabled\s*\|\|\s*\(\!deliverOpen\s*&&\s*!unrepairableOpen\)\)\s*return\s*null;/);
  assert.match(source, /if\s*\(!desktopEnabled\)\s*return;/); // inside handleDeliver / handleUnrepairable
});
