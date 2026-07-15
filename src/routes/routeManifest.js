export const routeManifest = [
  {
    id: 'dashboard',
    path: '/',
    label: 'Dashboard',
    title: 'Dashboard',
    breadcrumb: ['POS', 'Dashboard'],
  },
  {
    id: 'pos',
    path: '/pos',
    label: 'POS',
    title: 'Point of Sale',
    breadcrumb: ['POS', 'Point of Sale'],
  },
  {
    id: 'inventory',
    path: '/inventory',
    label: 'Inventory',
    title: 'Inventory',
    breadcrumb: ['POS', 'Inventory'],
  },
  {
    id: 'purchasing',
    path: '/purchasing',
    label: 'Purchasing',
    title: 'Purchasing',
    breadcrumb: ['POS', 'Purchasing'],
  },
  {
    id: 'repairs',
    path: '/repairs',
    label: 'Repairs',
    title: 'Repairs',
    breadcrumb: ['POS', 'Repairs'],
  },
  {
    id: 'udhaar',
    path: '/udhaar',
    label: 'Udhaar',
    title: 'Customer Credit',
    breadcrumb: ['POS', 'Udhaar'],
  },
  {
    id: 'reports',
    path: '/reports',
    label: 'Reports',
    title: 'Reports',
    breadcrumb: ['POS', 'Reports'],
  },
  {
    id: 'settings',
    path: '/settings',
    label: 'Settings',
    title: 'Settings',
    breadcrumb: ['POS', 'Settings'],
  },
  {
    id: 'expenses',
    path: '/expenses',
    label: 'Expenses',
    title: 'Expenses',
    breadcrumb: ['POS', 'Expenses'],
  },
];

export const getRouteMetaByPath = (pathname) => {
  return routeManifest.find((route) => route.path === pathname) ?? routeManifest[0];
};
