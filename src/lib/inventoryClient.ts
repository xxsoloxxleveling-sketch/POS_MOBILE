// Centralized, typed Tauri client for the inventory feature. Together with
// `tauriClient.ts` this is the only place inventory `invoke` calls happen; every
// command name, request, and response type is declared here or in the pure
// `inventoryClientCore.mjs` it delegates to. Components go through this boundary
// rather than importing `@tauri-apps/api` directly.

import { invoke } from '@tauri-apps/api/core';
import { isRunningInsideTauri, toClientError, type ClientError } from './tauriClient';
import { createInventoryClient } from './inventoryClientCore.mjs';

// ---- Shared shapes --------------------------------------------------------

/** A page envelope returned by every list command. */
export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

/** Optional search/filter/pagination controls shared by simple list endpoints. */
export interface ListParams {
  search?: string;
  activeOnly?: boolean;
  limit?: number;
  offset?: number;
}

// ---- Reference data -------------------------------------------------------

export interface ReferenceRecord {
  id: number;
  name: string;
  normalizedName: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReferenceNameRequest {
  name: string;
}

export interface DeviceModel {
  id: number;
  brandId: number;
  name: string;
  normalizedName: string;
  modelCode: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceModelListParams extends ListParams {
  brandId?: number;
}

export interface DeviceModelRequest {
  brandId: number;
  name: string;
  modelCode: string | null;
}

export interface Supplier {
  id: number;
  name: string;
  normalizedName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierRequest {
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
}

// ---- Items ----------------------------------------------------------------

export type StockStatus = 'healthy' | 'low' | 'out_of_stock' | 'non_stock';
export type ItemStatusFilter = 'active' | 'archived' | 'all';
export type StockStatusFilter = 'healthy' | 'low' | 'out_of_stock';

/** Full persisted item master record. */
export interface Item {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  normalizedName: string;
  brandId: number | null;
  categoryId: number;
  partTypeId: number | null;
  primarySupplierId: number | null;
  description: string | null;
  imagePath: string | null;
  salePriceMinor: number;
  averageCostMinor: number;
  onHandQuantity: number;
  reorderThreshold: number;
  trackStock: boolean;
  isService: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

/** An item plus its compatible device-model ids. */
export interface ItemDetail {
  item: Item;
  compatibleDeviceModelIds: number[];
}

/** A row in the inventory list: essentials plus resolved names and status. */
export interface ItemListRow {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  brandId: number | null;
  brandName: string | null;
  categoryId: number;
  categoryName: string;
  partTypeId: number | null;
  partTypeName: string | null;
  primarySupplierId: number | null;
  salePriceMinor: number;
  averageCostMinor: number;
  onHandQuantity: number;
  reorderThreshold: number;
  trackStock: boolean;
  isService: boolean;
  isActive: boolean;
  archivedAt: string | null;
  stockStatus: StockStatus;
}

export interface ItemListParams {
  search?: string;
  brandId?: number;
  categoryId?: number;
  partTypeId?: number;
  supplierId?: number;
  status?: ItemStatusFilter;
  stockStatus?: StockStatusFilter;
  limit?: number;
  offset?: number;
}

export interface CreateItemRequest {
  sku: string;
  barcode: string | null;
  name: string;
  brandId: number | null;
  categoryId: number;
  partTypeId: number | null;
  primarySupplierId: number | null;
  description: string | null;
  imagePath: string | null;
  salePriceMinor: number;
  averageCostMinor: number;
  reorderThreshold: number;
  trackStock: boolean;
  isService: boolean;
  openingStock: number;
  compatibleDeviceModelIds: number[];
}

export type UpdateItemRequest = Omit<CreateItemRequest, 'openingStock'>;

export type AdjustmentReasonValue =
  | 'manual_increase'
  | 'manual_decrease'
  | 'correction'
  | 'damage'
  | 'internal_use';

export interface AdjustStockRequest {
  itemId: number;
  quantityDelta: number;
  reason: AdjustmentReasonValue;
  note: string | null;
}

export interface StockMovement {
  id: number;
  itemId: number;
  quantityDelta: number;
  movementType: string;
  sourceType: string | null;
  sourceId: number | null;
  unitCostMinor: number | null;
  note: string | null;
  actorId: number | null;
  createdAt: string;
}

export interface StockAdjustmentResult {
  itemId: number;
  onHandQuantity: number;
  movement: StockMovement;
}

export interface MovementHistoryParams {
  movementType?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface InventorySummary {
  totalSkus: number;
  activeSkus: number;
  archivedSkus: number;
  totalTrackedUnits: number;
  inventoryValueCostMinor: number;
  inventoryValueSaleMinor: number;
  lowStockCount: number;
  outOfStockCount: number;
}

// ---- Client surface -------------------------------------------------------

interface ReferenceFamilyClient {
  list: (params: ListParams) => Promise<Page<ReferenceRecord>>;
  get: (id: number) => Promise<ReferenceRecord>;
  create: (request: ReferenceNameRequest) => Promise<ReferenceRecord>;
  update: (id: number, request: ReferenceNameRequest) => Promise<ReferenceRecord>;
  deactivate: (id: number) => Promise<ReferenceRecord>;
  reactivate: (id: number) => Promise<ReferenceRecord>;
}

interface DeviceModelClient {
  list: (params: DeviceModelListParams) => Promise<Page<DeviceModel>>;
  get: (id: number) => Promise<DeviceModel>;
  create: (request: DeviceModelRequest) => Promise<DeviceModel>;
  update: (id: number, request: DeviceModelRequest) => Promise<DeviceModel>;
  deactivate: (id: number) => Promise<DeviceModel>;
  reactivate: (id: number) => Promise<DeviceModel>;
}

interface SupplierClient {
  list: (params: ListParams) => Promise<Page<Supplier>>;
  get: (id: number) => Promise<Supplier>;
  create: (request: SupplierRequest) => Promise<Supplier>;
  update: (id: number, request: SupplierRequest) => Promise<Supplier>;
  deactivate: (id: number) => Promise<Supplier>;
  reactivate: (id: number) => Promise<Supplier>;
}

interface ItemsClient {
  list: (params: ItemListParams) => Promise<Page<ItemListRow>>;
  get: (id: number) => Promise<ItemDetail>;
  create: (request: CreateItemRequest) => Promise<ItemDetail>;
  update: (id: number, request: UpdateItemRequest) => Promise<ItemDetail>;
  archive: (id: number) => Promise<ItemDetail>;
  reactivate: (id: number) => Promise<ItemDetail>;
  adjustStock: (request: AdjustStockRequest) => Promise<StockAdjustmentResult>;
  listMovements: (itemId: number | null, params: MovementHistoryParams) => Promise<Page<StockMovement>>;
  summary: () => Promise<InventorySummary>;
}

export interface InventoryClient {
  brands: ReferenceFamilyClient;
  categories: ReferenceFamilyClient;
  partTypes: ReferenceFamilyClient;
  deviceModels: DeviceModelClient;
  suppliers: SupplierClient;
  items: ItemsClient;
}

/**
 * The concrete inventory client. Browser preview short-circuits inside the core
 * (no invoke), and every rejection is sanitized to a {@link ClientError} before
 * it can reach the UI. The core is untyped `.mjs`; this asserts the typed shape.
 */
export const inventoryClient: InventoryClient = createInventoryClient({
  invoke: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  runningInsideTauri: isRunningInsideTauri(),
  toClientError: (error: unknown) => toClientError(error) as ClientError,
}) as InventoryClient;

export { INVENTORY_COMMANDS } from './inventoryClientCore.mjs';
