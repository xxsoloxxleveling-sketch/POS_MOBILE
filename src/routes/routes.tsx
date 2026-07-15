import type { ComponentType, LazyExoticComponent } from 'react';
import { lazy } from 'react';
import {
  CreditCard,
  HandCoins,
  FileText,
  LayoutDashboard,
  Package,
  PackageCheck,
  Settings,
  ShoppingCart,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { getRouteMetaByPath, routeManifest } from './routeManifest';

const Dashboard = lazy(() => import('../pages/Dashboard').then((module) => ({ default: module.Dashboard })));
const POS = lazy(() => import('../pages/POS').then((module) => ({ default: module.POS })));
const Inventory = lazy(() => import('../pages/Inventory').then((module) => ({ default: module.Inventory })));
const Purchasing = lazy(() => import('../pages/Purchasing').then((module) => ({ default: module.Purchasing })));
const Repairs = lazy(() => import('../pages/Repairs').then((module) => ({ default: module.Repairs })));
const Udhaar = lazy(() => import('../pages/Udhaar').then((module) => ({ default: module.Udhaar })));
const Reports = lazy(() => import('../pages/Reports').then((module) => ({ default: module.Reports })));
const SettingsPage = lazy(() => import('../pages/Settings').then((module) => ({ default: module.Settings })));
const Expenses = lazy(() => import('../pages/Expenses').then((module) => ({ default: module.Expenses })));

const icons: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  pos: ShoppingCart,
  inventory: Package,
  purchasing: PackageCheck,
  repairs: Wrench,
  udhaar: CreditCard,
  reports: FileText,
  settings: Settings,
  expenses: HandCoins,
};

const elements: Record<string, LazyExoticComponent<ComponentType>> = {
  dashboard: Dashboard,
  pos: POS,
  inventory: Inventory,
  purchasing: Purchasing,
  repairs: Repairs,
  udhaar: Udhaar,
  reports: Reports,
  settings: SettingsPage,
  expenses: Expenses,
};

export interface AppRoute {
  id: string;
  path: string;
  label: string;
  title: string;
  breadcrumb: string[];
  icon: LucideIcon;
  element: LazyExoticComponent<ComponentType>;
}

export const APP_ROUTES: AppRoute[] = routeManifest.map((route) => ({
  ...route,
  icon: icons[route.id],
  element: elements[route.id],
}));

export const getRouteByPath = (pathname: string) => {
  const route = getRouteMetaByPath(pathname);

  return APP_ROUTES.find((item) => item.id === route.id) ?? APP_ROUTES[0];
};
