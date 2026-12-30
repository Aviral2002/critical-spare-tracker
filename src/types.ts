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
  /** Estimated price per SET (per piece when piecesPerSet=1). */
  estPrice: number;
  /** Pieces in one orderable set; stock/min/consumption stay in pieces. */
  piecesPerSet: number;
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

export type RequestUrgency = 'Normal' | 'Urgent' | 'Line stop risk';
export type RequestStatus = 'pending' | 'approved' | 'rejected';

export interface MaterialRequest {
  id: string;
  description: string;
  line: string;
  qtyNeeded: number;
  /** Approx usage per month; null for requests sent before update6. */
  monthlyConsumption: number | null;
  urgency: RequestUrgency;
  reporter: string;
  remark: string;
  status: RequestStatus;
  adminNote: string;
  createdItemId: string;
  createdAt: string;
}

export interface NewMaterialRequest {
  description: string;
  line: string;
  qtyNeeded: number;
  monthlyConsumption: number;
  urgency: RequestUrgency;
  reporter: string;
  remark: string;
}
