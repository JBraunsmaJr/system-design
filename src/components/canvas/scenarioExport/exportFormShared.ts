import { FileImage, FileText, Film, Images } from 'lucide-react';
import type {
  ScenarioExportFormat,
  ScenarioExportOptions,
} from '../../../domain/scenarioExport/scenarioExportPlan';

/** What the scenario and demo export dialogs have in common. */

export const FORMATS: {
  id: ScenarioExportFormat;
  label: string;
  detail: string;
  icon: typeof FileText;
}[] = [
  { id: 'pdf', label: 'PDF slides', detail: 'One slide per step', icon: FileText },
  { id: 'png', label: 'PNG images', detail: 'One image per step, zipped', icon: Images },
  { id: 'gif', label: 'Animated GIF', detail: 'Plays inline in docs and wikis', icon: FileImage },
  { id: 'mp4', label: 'MP4 video', detail: 'For slides and sharing', icon: Film },
];

export const PACE_CHOICES: { value: ScenarioExportOptions['secondsPerStep']; label: string }[] = [
  { value: 'auto', label: 'Auto (by narration length)' },
  { value: 3, label: '3 seconds' },
  { value: 5, label: '5 seconds' },
  { value: 8, label: '8 seconds' },
];

export type ExportStatus =
  | { kind: 'idle' }
  | { kind: 'working'; phase: string; done: number; total: number }
  | { kind: 'done'; fileName: string; note?: string }
  | { kind: 'error'; message: string };

export function canEncodeVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
