import { CheckCircle2, Circle, CircleDashed, CircleDot, CircleSlash } from 'lucide-react';
import type { StatusCategory } from '../../domain/requirements/workflow';

/**
 * The mark for a status, by its category: a team's own statuses have names
 * the editor cannot read, but each says which category it is in.
 */
export function StatusIcon({ category, size }: { category: StatusCategory; size: number }) {
  switch (category) {
    case 'done':
      return <CheckCircle2 size={size} />;
    case 'dropped':
      return <CircleSlash size={size} />;
    case 'in-verification':
      return <CircleDashed size={size} />;
    case 'in-progress':
      return <CircleDot size={size} />;
    default:
      return <Circle size={size} />;
  }
}
