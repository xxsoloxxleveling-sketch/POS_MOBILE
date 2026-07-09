export const estimatedLineTotal = (line) =>
  Math.max(0, line.quantity * line.item.salePriceMinor - line.lineDiscountMinor);

export const estimateCart = (cart, saleDiscountMinor = 0, cashMinor = 0, cardMinor = 0, creditMinor = 0) => {
  const subtotal = cart.reduce((sum, line) => sum + line.quantity * line.item.salePriceMinor, 0);
  const lineDiscount = cart.reduce((sum, line) => sum + line.lineDiscountMinor, 0);
  const beforeSaleDiscount = cart.reduce((sum, line) => sum + estimatedLineTotal(line), 0);
  const saleDiscount = Math.min(saleDiscountMinor, beforeSaleDiscount);
  const total = Math.max(0, beforeSaleDiscount - saleDiscount);
  const paid = cashMinor + cardMinor + creditMinor;
  return { subtotal, lineDiscount, saleDiscount, total, paid, remaining: Math.max(0, total - paid) };
};

export const shouldShowEmptyCart = (cart) => cart.length === 0;

export const addItemToCart = (cart, item) => {
  const existing = cart.find((line) => line.item.id === item.id);
  if (existing) {
    return cart.map((line) =>
      line.item.id === item.id ? { ...line, quantity: line.quantity + 1 } : line,
    );
  }
  return [...cart, { item, quantity: 1, lineDiscountMinor: 0 }];
};

export const setLineQuantity = (cart, itemId, quantity) =>
  cart.map((line) =>
    line.item.id === itemId ? { ...line, quantity: Math.max(1, Number(quantity || 1)) } : line,
  );

export const adjustLineQuantity = (cart, itemId, delta) =>
  cart.map((line) =>
    line.item.id === itemId ? { ...line, quantity: Math.max(1, line.quantity + delta) } : line,
  );

export const removeCartLine = (cart, itemId) => cart.filter((line) => line.item.id !== itemId);

export const buildCheckoutLineRequests = (cart) =>
  cart.map((line) => ({
    itemId: line.item.id,
    quantity: line.quantity,
    lineDiscountMinor: line.lineDiscountMinor,
  }));
