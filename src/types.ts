export type Status = 'OK' | 'ORDER NOW' | 'CRITICAL' | 'STOCKOUT';

export interface Item {
  id: string;
  sno: string;
  line: string;
  station: string;
  description: string;
  type: string;
  minQty: number;
  availQty: number;
  monthlyConsumption: number;
  leadMonths: number;
  qtyOnOrder: number;
  prNumber: string;
  prDate: string;
  poNumber: string;
  poDate: string;
  expectedDate: string;
  notes: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Movement {
  id: string;
  itemId: string;
  itemName: string;
  line: string;
  oldQty: number;
  newQty: number;
  reporter: string;
  remark: string;
  kind: 'entry' | 'receipt' | 'correction';
  createdAt: string;
}

export interface Settings {
  lastReview: string;
  nextReview: string;
}
