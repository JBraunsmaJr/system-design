import { Panel } from '@xyflow/react';
import { Unplug } from 'lucide-react';

/** The inputs and outputs of the sub-diagram on screen that nothing inside
 * it is wired to, and whether they are drawn (canvasPrefs.ts). */
export interface UnwiredPortsToggle {
  count: number;
  shown: boolean;
  onToggle: () => void;
}

interface BreadcrumbProps {
  labels: string[];
  onNavigateToRoot: () => void;
  onNavigateToIndex: (index: number) => void;
  unwiredPorts?: UnwiredPortsToggle;
}

export function Breadcrumb({
  labels,
  onNavigateToRoot,
  onNavigateToIndex,
  unwiredPorts,
}: BreadcrumbProps) {
  if (labels.length === 0) return null;

  return (
    <Panel position="top-left" className="breadcrumb">
      <button type="button" onClick={onNavigateToRoot}>
        Top level
      </button>
      {labels.map((label, index) => (
        <span className="breadcrumb__segment" key={index}>
          <span className="breadcrumb__sep">›</span>
          {index === labels.length - 1 ? (
            <span className="breadcrumb__current">{label}</span>
          ) : (
            <button type="button" onClick={() => onNavigateToIndex(index)}>
              {label}
            </button>
          )}
        </span>
      ))}
      {/* Only when there is something to show or hide: a sub-diagram whose
          inputs and outputs are all wired has no use for the control. */}
      {unwiredPorts && unwiredPorts.count > 0 && (
        <button
          type="button"
          className={`breadcrumb__ports${unwiredPorts.shown ? ' is-on' : ''}`}
          aria-pressed={unwiredPorts.shown}
          onClick={unwiredPorts.onToggle}
          title={
            unwiredPorts.shown
              ? 'Hide the inputs and outputs nothing here is wired to. Wired ones stay.'
              : `${unwiredPorts.count} input${unwiredPorts.count === 1 ? '' : 's'}/output${
                  unwiredPorts.count === 1 ? '' : 's'
                } of this node ${
                  unwiredPorts.count === 1 ? "isn't" : "aren't"
                } wired to anything here. Show ${
                  unwiredPorts.count === 1 ? 'it' : 'them'
                } to wire ${unwiredPorts.count === 1 ? 'it' : 'them'} up.`
          }
        >
          <Unplug size={11} aria-hidden="true" />
          {unwiredPorts.shown ? 'Hide' : 'Show'} unwired ({unwiredPorts.count})
        </button>
      )}
    </Panel>
  );
}
