# 📱 Mobile Spare Parts POS | Offline-First POS & Inventory

> **An offline-first desktop and mobile Point of Sale and inventory control system engineered specifically for mobile phone repair shops and spare-parts wholesalers.**

---

## 📌 Project Overview
**POS_MOBILE** is a specialized Point of Sale and stock management system tailored for the smartphone repair and spare parts industry. Built with an offline-first architecture, it enables parts distributors and repair technicians to process sales of screens, batteries, charging ICs, and flex cables even during network outages. It tracks technician assignments, repair tickets, customer credit balances, and automated reorder thresholds.

---

## ✨ Key Features
- **⚡ Offline-First Architecture:** Built with an initialization gate (`InitializationGate.tsx`, `AppInitProvider.tsx`) and database health badge (`DatabaseStatusBadge.tsx`) ensuring continuous operation without internet dependency.
- **🔍 Specialized Spare Parts Catalog:** Rapid search and filter by smartphone brand (Apple, Samsung, Xiaomi, etc.), exact model, and component tier (OLED, OEM, Original, Aftermarket).
- **💳 Customer Credit & Ledger Tracking:** Dedicated credit management module (`phase-5b-customer-credit`) for managing wholesale customer account balances, repayment history, and aging debts.
- **📦 Stock Forecasting & Low-Inventory Alerts:** Integrated inventory forecasting widgets (`ForecastWidget.tsx`, `InventoryChart.tsx`) with automated low-stock warnings (`AlertsPanel.tsx`).
- **🖥️ Native Cross-Platform Ready:** Configured with Tauri (`@tauri-apps/api`) for lightweight, secure native desktop performance.

---

## 🛠️ Tech Stack
- **Frontend:** React 18, Vite, TypeScript
- **Cross-Platform:** Tauri API (`@tauri-apps/api`)
- **Styling:** Tailwind CSS, PostCSS, clsx, tailwind-merge
- **Data Visualization & Analytics:** Recharts, Lucide React
- **Architecture:** Offline-First Data Layer with Route Error Boundaries

---

## 📂 Project Structure
```text
src/
├── app/
│   ├── AppInitProvider.tsx      # Offline storage initialization provider
│   ├── InitializationGate.tsx   # Splash loading screen during database sync
│   └── RouteErrorBoundary.tsx   # Resilient component error boundaries
├── components/
│   ├── AlertsPanel.tsx          # Critical low-stock & payment due notifications
│   ├── DatabaseStatusBadge.tsx  # Live local database connection indicator
│   ├── ForecastWidget.tsx       # Parts demand forecasting widget
│   ├── Header.tsx               # Quick search, register status & cashier profile
│   ├── InventoryChart.tsx       # Real-time inventory turnover visualization
│   ├── MetricCard.tsx           # Quick financial & sales stat tiles
│   ├── QuickActions.tsx         # Fast barcode scan, refund & credit payment buttons
│   ├── Sidebar.tsx              # Application route navigation
│   └── ui/                      # Accessible UI primitives
├── routes/
│   └── routes.ts                # Application route definitions & access control
├── types.ts                     # Parts, repair ticket, customer credit types
├── App.tsx                      # Root application frame & view router
└── main.tsx                     # Application entry point
```

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+)
- [npm](https://www.npmjs.com/)

### Installation
```bash
git clone git@github.com:xxsoloxxleveling-sketch/POS_MOBILE.git
cd POS_MOBILE
npm install
```

### Running Locally
```bash
npm run dev
```

---

## 👤 Author
- **xxsoloxxleveling** ([GitHub](https://github.com/xxsoloxxleveling-sketch))\n