import { Bug, Package } from 'lucide-react';
import type { Milestone } from '../../domain/timeline/milestones';
import { NO_RELEASE, releaseLabel } from '../../domain/timeline/releases';
import { releaseOptions } from './releaseMenu';
import type { MenuOption } from './MenuPicker';
import { ValuePicker } from './ValuePicker';

const CLEAR = '__clear';

interface ReleasePickerProps {
  markers: readonly Milestone[];
  /** The item's own `releaseId`: a release, `none`, or nothing. */
  value: string | undefined;
  /** The release it takes from its epic when it names none. */
  inherited?: Milestone;
  /** `target` on an epic; `found-in` for the release work was found in. */
  kind?: 'release' | 'target' | 'found-in';
  onChange: (releaseId: string | undefined) => void;
}

/** Chooses the release an item ships in, or was found in. */
export function ReleasePicker({
  markers,
  value,
  inherited,
  kind = 'release',
  onChange,
}: ReleasePickerProps) {
  const options = releaseOptions(markers);
  const known = value === NO_RELEASE || options.some((option) => option.id === value);
  const foundIn = kind === 'found-in';
  const placeholder = foundIn
    ? 'Found in'
    : kind === 'target'
      ? 'Target release'
      : inherited
        ? `${releaseLabel(inherited)} (epic)`
        : 'Release';
  const none: MenuOption[] = foundIn
    ? []
    : [{ id: NO_RELEASE, label: kind === 'target' ? 'No target' : 'No release' }];
  return (
    <ValuePicker
      labeled={inherited !== undefined}
      label={
        foundIn
          ? 'Release this was found in'
          : kind === 'target'
            ? 'Target release'
            : 'Release this ships in'
      }
      value={known && !(kind === 'target' && value === NO_RELEASE) ? (value ?? '') : ''}
      placeholder={placeholder}
      icon={foundIn ? <Bug size={11} /> : <Package size={11} />}
      width={230}
      options={[
        ...(value !== undefined
          ? [
              {
                id: CLEAR,
                label: foundIn
                  ? 'Not said'
                  : inherited
                    ? `Epic's: ${releaseLabel(inherited)}`
                    : 'Not chosen',
              },
            ]
          : []),
        ...(kind === 'target' ? [] : none),
        ...options,
      ]}
      onChange={(id) => onChange(id === CLEAR ? undefined : id)}
    />
  );
}
