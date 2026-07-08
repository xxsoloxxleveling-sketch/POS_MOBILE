import {
  QUICK_CREATE_OPTION_VALUE,
  buildReferenceSelectOptions,
  isQuickCreateSelection,
} from './quickCreateReferenceCore.mjs';

export const NO_SUPPLIERS_PLACEHOLDER = 'No suppliers yet';
export const SELECT_SUPPLIER_PLACEHOLDER = 'Select supplier';
export const EMPTY_PURCHASE_ITEM_MESSAGE = 'No active stocked items exist. Create an item in Inventory first.';

export const supplierPlaceholder = (supplierOptions) =>
  Array.isArray(supplierOptions) && supplierOptions.length > 0
    ? SELECT_SUPPLIER_PLACEHOLDER
    : NO_SUPPLIERS_PLACEHOLDER;

export const buildPurchaseSupplierOptions = (supplierOptions) =>
  buildReferenceSelectOptions(supplierOptions, 'suppliers');

export const isCreateSupplierSelection = (value) => isQuickCreateSelection(value);

export const applyCreatedSupplierToPurchaseForm = (form, record) => {
  if (!record || record.id === null || record.id === undefined) {
    return form;
  }
  return { ...form, supplierId: String(record.id) };
};

export const purchaseItemPlaceholder = (itemOptions) =>
  Array.isArray(itemOptions) && itemOptions.length > 0
    ? 'Select item'
    : EMPTY_PURCHASE_ITEM_MESSAGE;

export { QUICK_CREATE_OPTION_VALUE };
