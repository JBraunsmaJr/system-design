import { lazy, Suspense, useMemo, useState } from 'react';
import { Check, Copy, MessageSquare, Play, Plus } from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import { type ReleaseStop, releaseStops } from '../../domain/demos/demoBeats';
import {
  releaseNextChoice,
  releaseNextFrom,
  releaseNextOptions,
} from '../../domain/demos/demoEditing';
import {
  nextReleaseOf,
  type ReleaseNext,
  type ReleaseSecurityChoice,
  releaseSecurityMarkdown,
  releaseViewOf,
  withoutSecurityWork,
} from '../../domain/demos/planViews';
import type { Milestone } from '../../domain/timeline/milestones';
import {
  buildReleaseIndex,
  MAX_DEMO_NOTE,
  releaseLabel,
  releaseOutline,
  releaseOutlineMarkdown,
  SECURITY_WORK,
  withDemoNote,
} from '../../domain/timeline/releases';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { useDocumentDemos } from '../requirements/documentDemosContext';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';
import { useSecurity } from '../security/securityContext';
import { AutoResizeTextarea } from '../srd/AutoResizeTextarea';

// The stage and its styles come with the Demos tab otherwise.
const ReleasePreview = lazy(() => import('../demos/stage/ReleasePreviewEntry'));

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
 * A release as a demo shows it: its stops on the left, the one chosen drawn
 * as the audience will see it, and what is said about an epic beneath. Made
 * from the plan each time; from here it goes into one of the demos.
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
  const record = useSecurity()?.security;
  const [ownSecurity, setOwnSecurity] = useState<ReleaseSecurityChoice>({});
  const [ownNext, setOwnNext] = useState<ReleaseNext>({ next: true });
  const [stopKey, setStopKey] = useState('');
  const [copied, setCopied] = useState(false);

  // In a demo already: what is shown here is what that demo shows, and
  // changing it changes the demo.
  const shownIn = demos?.demos.flatMap((demo) =>
    demo.releases
      .filter((shown) => shown.releaseId === release.id)
      .map((shown) => ({
        ...demo,
        segmentId: shown.segmentId,
        next: shown.next,
        security: shown.security,
      })),
  )[0];
  const { next: hasNext, nextReleaseId } = shownIn?.next ?? ownNext;
  const next = useMemo<ReleaseNext>(
    () => ({ ...(hasNext ? { next: true } : {}), ...(nextReleaseId ? { nextReleaseId } : {}) }),
    [hasNext, nextReleaseId],
  );
  const setNext = (to: ReleaseNext) =>
    shownIn ? demos?.setReleaseNext?.(shownIn.id, shownIn.segmentId, to) : setOwnNext(to);
  const { security: securityShown, resolved } = shownIn?.security ?? ownSecurity;
  const showsSecurity = securityShown !== false;
  const security = useMemo<ReleaseSecurityChoice>(
    () => ({
      ...(showsSecurity ? {} : { security: false }),
      ...(resolved ? { resolved } : {}),
    }),
    [showsSecurity, resolved],
  );
  const canSetSecurity = !shownIn || demos?.setReleaseSecurity !== undefined;
  const setSecurity = (to: ReleaseSecurityChoice) =>
    shownIn ? demos?.setReleaseSecurity?.(shownIn.id, shownIn.segmentId, to) : setOwnSecurity(to);
  const nextOptions = releaseNextOptions(markers, release.id);

  const plan = useMemo(
    () =>
      releaseViewOf(
        doc,
        markers,
        workflow,
        { releaseId: release.id, ...next, ...security },
        record,
      ),
    [doc, markers, workflow, release.id, next, security, record],
  );
  const stops = useMemo(() => (plan.view === null ? [] : releaseStops(plan, plan.heading)), [plan]);
  // A stop can go while it is shown: its work moved, or what is next left out.
  const index = Math.max(
    0,
    stops.findIndex((stop) => stop.key === stopKey),
  );
  const stop = stops[index] as ReleaseStop | undefined;
  if (plan.view === null || !stop) return null;

  const epic =
    stop.focus.type === 'epic' ? plan.epics.find((e) => e.key === stop.focus.id) : undefined;
  /** What a note can be written for: an epic, or the part about security. */
  const noted =
    epic ??
    (stop.focus.type === 'security' && plan.security
      ? { ...plan.security, key: SECURITY_WORK }
      : undefined);
  const linked = demos?.demos.find((demo) => demo.id === noted?.demoId);
  const setNote = (patch: { note?: string; demoId?: string }) =>
    noted &&
    onUpdateMilestone?.(release.id, {
      demoNotes: withDemoNote(release.demoNotes, noted.key, patch),
    });

  const title = `${releaseLabel(release)} demo`;
  const others = demos?.demos.filter((demo) => demo.id !== shownIn?.id) ?? [];
  const add = (demoId?: string) =>
    demos?.addRelease?.({
      releaseId: release.id,
      next,
      security,
      demoId,
      title,
    });

  const goTo = (to: number) => setStopKey(stops[to].key);
  const stopButton = (
    target: Pick<ReleaseStop, 'key' | 'focus'>,
    label: string,
    detail: string,
  ) => (
    <button
      type="button"
      className="release-demo__stop"
      data-release-stop={target.key || 'overview'}
      aria-current={
        stop.focus.type === target.focus.type && stop.focus.id === target.focus.id
          ? 'step'
          : undefined
      }
      onClick={() => setStopKey(target.key)}
    >
      <span className="release-demo__stop-title">{label}</span>
      <span className="release-demo__stop-detail">{detail}</span>
    </button>
  );
  const nextStop = stops.find((s) => s.focus.type === 'next');

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={`Demo of ${releaseLabel(release)}`}
      ariaLabel={`Demo of ${releaseLabel(release)}`}
      className="release-demo"
      width="min(1120px, calc(100vw - 40px))"
      closeOnEscape={false}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            className="release-demo__copy"
            onClick={() => {
              // As the demo has it: security tickets in their own part, or not
              // at all.
              const listed = plan.security || !showsSecurity ? withoutSecurityWork(doc) : doc;
              const planned = showsSecurity ? doc : listed;
              const outlineOf = (one: Milestone) => {
                const from = one.id === release.id ? listed : planned;
                return releaseOutline(from, buildReleaseIndex(planned, markers), workflow, one);
              };
              const following = nextReleaseOf(markers, release, next);
              const text = releaseOutlineMarkdown(
                outlineOf(release),
                following && outlineOf(following),
                plan.security && releaseSecurityMarkdown(plan.security),
              );
              void navigator.clipboard?.writeText(text).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}{' '}
            {copied ? 'Copied' : 'Copy as Markdown'}
          </Button>
          {demos?.addRelease && others.length > 0 && (
            <MenuPicker
              label="Add this release to a demo"
              value=""
              placeholder="Add to a demo"
              icon={<Plus size={11} />}
              width={240}
              options={others.map((demo) => ({ id: demo.id, label: demo.title || 'Untitled' }))}
              onChange={add}
            />
          )}
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          {shownIn ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => demos?.open(shownIn.id, shownIn.segmentId)}
            >
              <Play size={12} /> Open {shownIn.title || 'the demo'}
            </Button>
          ) : (
            demos?.addRelease && (
              <Button variant="primary" size="sm" onClick={() => add()}>
                <Plus size={12} /> Create demo
              </Button>
            )
          )}
        </>
      }
    >
      <div className="release-demo__layout">
        <nav className="release-demo__stops" aria-label="What the demo shows">
          <ol>
            <li>{stopButton(stops[0], 'Overview', plan.detail)}</li>
            {plan.epics.map((one) => {
              const plays = demos?.demos.find((demo) => demo.id === one.demoId);
              return (
                <li key={one.key}>
                  {stopButton(
                    { key: `epic:${one.key}`, focus: { type: 'epic', id: one.key } },
                    one.title,
                    [one.id, one.count].filter(Boolean).join(' · '),
                  )}
                  <span className="release-demo__stop-marks">
                    {one.note && <MessageSquare size={11} aria-label="Has a note" />}
                    {plays && <Play size={11} aria-label={`Then plays ${plays.title}`} />}
                  </span>
                </li>
              );
            })}
            {plan.security && (
              <li>
                {stopButton(
                  { key: 'security', focus: { type: 'security', id: stop.focus.id } },
                  'Security',
                  plan.security.detail,
                )}
              </li>
            )}
            {nextStop && plan.next && (
              <li>
                {stopButton(nextStop, 'What’s next', `${plan.next.heading} · ${plan.next.count}`)}
              </li>
            )}
          </ol>
          {(plan.security || !showsSecurity) && (
            <label className="release-demo__next release-demo__next--switch">
              <input
                type="checkbox"
                checked={showsSecurity}
                disabled={!canSetSecurity}
                onChange={(event) =>
                  setSecurity({
                    ...(event.target.checked ? {} : { security: false }),
                    ...(resolved ? { resolved } : {}),
                  })
                }
              />
              <span>Show security</span>
            </label>
          )}
          {plan.security && (resolved || plan.security.resolvedCount > 0) && (
            <label className="release-demo__next release-demo__next--switch">
              <input
                type="checkbox"
                checked={resolved === true}
                disabled={!canSetSecurity}
                onChange={(event) => {
                  setSecurity(event.target.checked ? { resolved: true } : {});
                  // To what was just asked for.
                  setStopKey(event.target.checked ? 'security:resolved' : 'security');
                }}
              />
              <span>List what was resolved ({plan.security.resolvedCount})</span>
            </label>
          )}
          <div className="release-demo__next">
            <span>What’s next</span>
            <MenuPicker
              label="What the demo ends on"
              value={releaseNextChoice(next, nextOptions)}
              placeholder="Nothing"
              width={260}
              readOnly={shownIn !== undefined && !demos?.setReleaseNext}
              options={nextOptions}
              onChange={(id) => setNext(releaseNextFrom(id))}
            />
          </div>
        </nav>
        <div className="release-demo__shown">
          <Suspense fallback={<div className="release-demo__stage" />}>
            <ReleasePreview plan={plan} stops={stops} index={index} onGoTo={goTo} />
          </Suspense>
          {noted ? (
            <div className="release-demo__said">
              {onUpdateMilestone ? (
                <AutoResizeTextarea
                  key={noted.key}
                  className="release-demo__note"
                  // As it was typed: what is shown has its ends trimmed.
                  value={release.demoNotes?.[noted.key]?.note ?? ''}
                  placeholder="A note, shown under this slide while you present it"
                  onChange={(note) => setNote({ note: note.slice(0, MAX_DEMO_NOTE) })}
                />
              ) : (
                noted.note && <p className="release-demo__note-text">{noted.note}</p>
              )}
              {demos && (others.length > 0 || linked) && (onUpdateMilestone || linked) && (
                <div className="release-demo__link">
                  <span>Then play</span>
                  <MenuPicker
                    label="Demo to play after this"
                    value={linked?.id ?? ''}
                    placeholder="No demo"
                    icon={<Play size={11} />}
                    width={240}
                    readOnly={!onUpdateMilestone}
                    options={[
                      ...(linked ? [{ id: NO_DEMO, label: 'No demo' }] : []),
                      ...others.map((demo) => ({ id: demo.id, label: demo.title || 'Untitled' })),
                    ]}
                    onChange={(id) => setNote({ demoId: id === NO_DEMO ? '' : id })}
                  />
                </div>
              )}
            </div>
          ) : (
            <p className="release-demo__hint">
              Made from the plan, so it’s up to date whenever you present it.
            </p>
          )}
        </div>
      </div>
    </BaseModal>
  );
}
