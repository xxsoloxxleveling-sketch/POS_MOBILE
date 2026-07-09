import assert from 'node:assert/strict';
import test from 'node:test';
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

const screen = {
  id: 1,
  sku: 'SKU-SCREEN',
  name: 'Samsung A11 Screen',
  salePriceMinor: 1000000,
};

const battery = {
  id: 2,
  sku: 'SKU-BATTERY',
  name: 'Samsung A11 Battery',
  salePriceMinor: 320000,
};

test('empty and non-empty cart render decisions are mutually exclusive', () => {
  assert.equal(shouldShowEmptyCart([]), true);
  assert.equal(shouldShowEmptyCart([{ item: screen, quantity: 1, lineDiscountMinor: 0 }]), false);
});

test('one cart item exposes the same state used by totals and checkout lines', () => {
  const cart = [{ item: screen, quantity: 2, lineDiscountMinor: 10000 }];

  assert.equal(cart[0].item.name, 'Samsung A11 Screen');
  assert.equal(cart[0].item.sku, 'SKU-SCREEN');
  assert.equal(cart[0].quantity, 2);
  assert.equal(cart[0].item.salePriceMinor, 1000000);
  assert.equal(estimatedLineTotal(cart[0]), 1990000);
  assert.deepEqual(estimateCart(cart), {
    subtotal: 2000000,
    lineDiscount: 10000,
    saleDiscount: 0,
    total: 1990000,
    paid: 0,
    remaining: 1990000,
  });
  assert.deepEqual(buildCheckoutLineRequests(cart), [
    { itemId: 1, quantity: 2, lineDiscountMinor: 10000 },
  ]);
});

test('multiple cart items all remain represented in totals and checkout request order', () => {
  const cart = [
    { item: screen, quantity: 1, lineDiscountMinor: 0 },
    { item: battery, quantity: 3, lineDiscountMinor: 20000 },
  ];

  assert.equal(estimateCart(cart).total, 1940000);
  assert.deepEqual(buildCheckoutLineRequests(cart), [
    { itemId: 1, quantity: 1, lineDiscountMinor: 0 },
    { itemId: 2, quantity: 3, lineDiscountMinor: 20000 },
  ]);
});

test('quantity increase and decrease update visible line data and totals', () => {
  let cart = addItemToCart([], screen);
  cart = adjustLineQuantity(cart, screen.id, 1);
  assert.equal(cart[0].quantity, 2);
  assert.equal(estimateCart(cart).total, 2000000);

  cart = adjustLineQuantity(cart, screen.id, -1);
  assert.equal(cart[0].quantity, 1);
  assert.equal(estimateCart(cart).total, 1000000);

  cart = adjustLineQuantity(cart, screen.id, -1);
  assert.equal(cart[0].quantity, 1);
});

test('manual quantity editing is clamped and remove deletes only the requested line', () => {
  let cart = [
    { item: screen, quantity: 1, lineDiscountMinor: 0 },
    { item: battery, quantity: 1, lineDiscountMinor: 0 },
  ];

  cart = setLineQuantity(cart, battery.id, 0);
  assert.equal(cart[1].quantity, 1);

  cart = setLineQuantity(cart, battery.id, 4);
  assert.equal(cart[1].quantity, 4);

  cart = removeCartLine(cart, screen.id);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].item.id, battery.id);
});
