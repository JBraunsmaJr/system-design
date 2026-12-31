import type { ReactNode } from 'react';
import { ListTodo, Spade, Users } from 'lucide-react';
import type { PlanningPoker } from './poker/usePlanningPoker';
import { MenuPicker } from '../requirements/MenuPicker';

interface MeetingsMenuProps {
  /** Each is left out where there is no such thing to open. */
  onWhatsNext?: () => void;
  poker: Pick<PlanningPoker, 'state'> | null;
  onPoker: () => void;
  onScrum?: () => void;
}

interface Meeting {
  id: 'next' | 'poker' | 'scrum';
  label: string;
  description: string;
  icon: ReactNode;
  isLive?: boolean;
  open: () => void;
}

/**
 * What a team does together above its plan. One menu, except that a menu of
 * one is just its button, and that planning poker under way is a button of
 * its own: it is how the others find out about it.
 */
export function MeetingsMenu({ onWhatsNext, poker, onPoker, onScrum }: MeetingsMenuProps) {
  const meetings: Meeting[] = [];
  if (onWhatsNext) {
    meetings.push({
      id: 'next',
      label: "What's next",
      description:
        'What to pick up next: unstarted work in the sprint, then what the backlog offers that there is room for',
      icon: <ListTodo size={12} />,
      open: onWhatsNext,
    });
  }
  if (poker) {
    const { live, joined, people } = poker.state;
    meetings.push({
      id: 'poker',
      label: live && !joined ? `Join planning poker (${people.length})` : 'Planning poker',
      description: live
        ? `${people.map((person) => person.name).join(', ')} ${people.length === 1 ? 'is' : 'are'} estimating`
        : 'Estimate work items together, with votes hidden until everyone has voted',
      icon: <Spade size={12} />,
      isLive: live,
      open: onPoker,
    });
  }
  if (onScrum) {
    meetings.push({
      id: 'scrum',
      label: 'Scrum',
      description: 'Go through the team one person at a time, full screen',
      icon: <Users size={12} />,
      open: onScrum,
    });
  }

  const quiet = meetings.filter((meeting) => !meeting.isLive);
  const isMenu = quiet.length > 1;
  const buttons = isMenu ? meetings.filter((meeting) => meeting.isLive) : meetings;
  return (
    <>
      {isMenu && (
        <div className="timeline-view__meetings">
          <MenuPicker
            label="Do together"
            value=""
            placeholder="Meetings"
            icon={<Users size={12} />}
            width={170}
            options={quiet}
            onChange={(id) => quiet.find((meeting) => meeting.id === id)?.open()}
          />
        </div>
      )}
      {buttons.map((meeting) => (
        <button
          key={meeting.id}
          type="button"
          className={`timeline-view__${meeting.id}${meeting.isLive ? ' is-active' : ''}`}
          onClick={meeting.open}
          title={meeting.description}
        >
          {meeting.icon}
          {meeting.label}
        </button>
      ))}
    </>
  );
}
