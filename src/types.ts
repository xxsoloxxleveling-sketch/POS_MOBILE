export type TransactionType = 'sale' | 'repair' | 'udhaar';

export interface Transaction {
  id: string;
  time: string;
  type: TransactionType;
  customer: string;
  amount: number;
}

export interface Alert {
  id: string;
  type: 'out-of-stock' | 'low-stock' | 'overdue';
  message: string;
}
