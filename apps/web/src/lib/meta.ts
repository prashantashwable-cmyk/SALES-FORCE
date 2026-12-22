import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { tr } from '../i18n';

export interface Meta {
  picklists: Record<string, { value: string; label: string }[]>;
  settings: Record<string, any>;
  objects: { key: string; label: string; plural: string; statusField: string | null; machine: string | null; dateField: string | null }[];
  refFields: Record<string, string>;
  roles: { key: string; label: string; kind: string }[];
}

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: 10 * 60_000 });
}

export function picklistLabel(meta: Meta | undefined, list: string, value: string | null | undefined) {
  if (!value) return '';
  return tr(meta?.picklists[list]?.find((p) => p.value === value)?.label ?? humanize(value));
}

export function humanize(s: string | null | undefined) {
  if (!s) return '';
  return s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}
