import type { View } from '../types';

export interface ViewTab {
  id: View;
  no: string;
  label: string;
}

export const VIEWS: ViewTab[] = [
  { id: 'briefing', no: '01', label: 'Briefing' },
  { id: 'grounds', no: '02', label: 'Grounds' },
  { id: 'map', no: '03', label: 'Map' },
  { id: 'trends', no: '04', label: 'Trends' },
  { id: 'method', no: '05', label: 'Method' },
];

export function isView(value: string): value is View {
  return VIEWS.some((view) => view.id === value);
}
