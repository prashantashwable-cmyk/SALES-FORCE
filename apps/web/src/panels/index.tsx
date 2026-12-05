import type { ComponentType, ReactNode } from 'react';
import type { PanelProps } from '../pages/RecordPage';

/** Specialised workflow panels shown as a tab on a record page. */
export const PANELS: Record<string, { label: string; Component: ComponentType<PanelProps> }> = {};
/** Extra header buttons for workflow steps that have dedicated API endpoints. */
export const HEADER_ACTIONS: Record<string, (p: PanelProps) => ReactNode> = {};
/** Replace a generic transition button: a function opens a dedicated dialog; null hides it. */
export const TRANSITION_OVERRIDES: Record<string, Record<string, ((p: PanelProps) => void) | null>> = {};
