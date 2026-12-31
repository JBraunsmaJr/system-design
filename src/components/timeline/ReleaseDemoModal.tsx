import { formatPlanDateInFull } from '../../domain/timeline/planDates';
import { useMemo, useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import type { Milestone } from '../../domain/timeline/milestones';
import {
  buildReleaseIndex,
  MAX_DEMO_NOTE,
  releaseLabel,
  releaseOutline,
  releaseOutlineMarkdown,
  type ReleaseOutlineSection,
  withDemoNote,
} from '../../domain/timeline/releases';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { useDocumentDemos } from '../requirements/documentDemosContext';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';
import { AutoResizeTextarea } from '../srd/AutoResizeTextarea';

interface ReleaseDemoModalProps {
  release: Milestone;
  markers: readonly Milestone[];
  doc: RequirementsDocument;
  /** Left out, the notes are shown and cannot be changed. */
  onUpdateMilestone?: (id: string, patch: Partial<Omit<Milestone, 'id'>>) => void;
  onClose: () => void;
}

const NO_DEMO = '__none';

/**
 * The outline of a release's demo: per epic, what shipped, what slipped and
 * what is next, generated from the plan; with a note and a demo of the
 * document for each epic, written by hand.
 */
export function ReleaseDemoModal({
  release,
  markers,
  doc,
  onUpdateMilestone,
  onClose,
}: ReleaseDemoModalProps) {
  const workflow = useWorkflow();
  const demos = useDocumentDemos();
  const outline = useMemo(
    () => releaseOutline(doc, buildReleaseIndex(doc, markers), workflow, release),
    [doc, markers, workflow, release],
  );
  const [copied, setCopied] = useState(false);
  const setNote = (key: string, patch: { note?: string; demoId?: string }) =>
    onUpdateMilestone?.(release.id, { demoNotes: withDemoNote(release.demoNotes, key, patch) });

  const list = (title: string, kind: string, items: RequirementItem[]) =>
    items.length > 0 && (
      <div className="release-demo__list" data-release-demo-list={kind}>
        <h4>
          {title} <span>{items.length}</span>
        </h4>
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <span className="release-demo__id">{item.id}</span>
              {item.title || 'Untitled'}
            </li>
          ))}
        </ul>
      </div>
    );

  const section = (part: ReleaseOutlineSection) => {
    const linked = demos?.demos.find((demo) => demo.id === part.note?.demoId);
    return (
      <section key={part.key} className="release-demo__section" data-release-demo-epic={part.key}>
        <header>
          <h3>
            {part.epic && <span className="release-demo__id">{part.epic.id}</span>}
            {part.epic ? part.epic.title || 'Untitled' : 'Other work'}
          </h3>
          {part.delivery && part.delivery.releasing > 0 && (
            <span className="release-demo__progress">
              {part.delivery.isDelivered
                ? 'Delivered'
                : `${part.delivery.delivered} of ${part.delivery.releasing} shipped`}
            </span>
          )}
        </header>
        {onUpdateMilestone ? (
          <AutoResizeTextarea
            className="release-demo__note"
            value={part.note?.note ?? ''}
            placeholder="A note for the demo: what to show, who it is for…"
            onChange={(note) => setNote(part.key, { note: note.slice(0, MAX_DEMO_NOTE) })}
          />
        ) : (
          part.note?.note && <p className="release-demo__note-text">{part.note.note}</p>
        )}
        {demos && (demos.demos.length > 0 || linked) && (
          <div className="release-demo__link">
            {onUpdateMilestone && (
              <MenuPicker
                label="Demo to show for this"
                value={linked?.id ?? ''}
                placeholder="Link a demo"
                icon={<Play size={11} />}
                width={240}
                options={[
                  ...(linked ? [{ id: NO_DEMO, label: 'No demo' }] : []),
                  ...demos.demos.map((demo) => ({ id: demo.id, label: demo.title || 'Untitled' })),
                ]}
                onChange={(id) => setNote(part.key, { demoId: id === NO_DEMO ? '' : id })}
              />
            )}
            {linked && (
              <Button variant="secondary" size="sm" onClick={() => demos.open(linked.id)}>
                <Play size={12} /> Open {linked.title || 'the demo'}
              </Button>
            )}
          </div>
        )}
        {list(outline.shipped ? 'Shipped' : 'Done', 'shipped', part.shipped)}
        {list(outline.shipped ? 'Slipped' : 'Still open', 'slipped', part.slipped)}
        {list('Next', 'next', part.next)}
      </section>
    );
  };

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={`Demo outline: ${releaseLabel(release)}`}
      className="release-demo"
      maxWidth={760}
      closeOnEscape={false}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void navigator.clipboard?.writeText(releaseOutlineMarkdown(outline)).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}{' '}
            {copied ? 'Copied' : 'Copy as Markdown'}
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <p className="release-demo__summary">
        {outline.shipped
          ? `Shipped ${formatPlanDateInFull(release.shippedAt!)}.`
          : `Planned for ${formatPlanDateInFull(release.scheduledAt)}. Not shipped yet.`}{' '}
        {outline.shippedCount} {outline.shipped ? 'shipped' : 'done'}
        {outline.slippedCount > 0 &&
          `, ${outline.slippedCount} ${outline.shipped ? 'slipped' : 'still open'}`}
        . Generated from the plan; only the notes are yours.
      </p>
      {outline.sections.length === 0 ? (
        <p className="release-demo__summary">No work ships in this release yet.</p>
      ) : (
        outline.sections.map(section)
      )}
    </BaseModal>
  );
}
