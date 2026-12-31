import { formatIfPlanDate } from '../timeline/planDates';
import type { SrdDataContext, SrdMarkdownDiagramFormat, SrdTemplateConfig } from './srdTypes';
import { mermaidFlowchart } from './srdMermaid';
import { markingFilePrefix } from '../classification/marking';
import { sanitizeFileName } from '../../common/utils/string';
import {
  type ChooseMarkdownImages,
  type FillMarkdownImages,
  downloadMarkdown,
} from '../../common/utils/markdownBundle';

export function interpolateTokens(
  text: string,
  data: SrdDataContext,
  pageContext?: { pageNumber?: number | string; totalPages?: number | string },
): string {
  if (!text) return '';
  const currentYear = new Date().getFullYear().toString();
  return text
    .replace(/\{\{metadata\.title\}\}/g, data.metadata.title)
    .replace(/\{\{title\}\}/g, data.metadata.title)
    .replace(/\{\{metadata\.version\}\}/g, data.metadata.version)
    .replace(/\{\{version\}\}/g, data.metadata.version)
    .replace(/\{\{metadata\.generatedAt\}\}/g, formatIfPlanDate(data.metadata.generatedAt))
    .replace(/\{\{generatedAt\}\}/g, formatIfPlanDate(data.metadata.generatedAt))
    .replace(/\{\{metadata\.organization\}\}/g, data.metadata.organization || '')
    .replace(/\{\{organization\}\}/g, data.metadata.organization || '')
    .replace(/\{\{year\}\}/g, currentYear)
    .replace(/\{\{pageNumber\}\}/g, String(pageContext?.pageNumber ?? 1))
    .replace(/\{\{totalPages\}\}/g, String(pageContext?.totalPages ?? 1));
}

function escapeTableCol(text?: string): string {
  if (!text) return '-';
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '-';
}

export type { SrdMarkdownDiagramFormat };

export const SRD_MARKDOWN_DIAGRAM_FORMATS: ReadonlyArray<{
  id: SrdMarkdownDiagramFormat;
  label: string;
}> = [
  { id: 'image', label: 'Images' },
  { id: 'mermaid', label: 'Mermaid' },
];

export interface SrdMarkdownOptions {
  /** Overrides the document's own choice (`config.markdownDiagramFormat`),
   * which itself defaults to `image`: what the export has always written. */
  diagramFormat?: SrdMarkdownDiagramFormat;
}

export function generateSrdMarkdown(
  data: SrdDataContext,
  config: SrdTemplateConfig,
  options: SrdMarkdownOptions = {},
): string {
  const lines: string[] = [];
  const asMermaid = (options.diagramFormat ?? config.markdownDiagramFormat) === 'mermaid';

  // 1. Classification Banner / Header
  if (config.headersAndFooters.classificationBanner) {
    const banner = interpolateTokens(config.headersAndFooters.classificationBanner, data);
    lines.push(`> **${banner}**`, '');
  }

  // 2. Document Title & Metadata
  lines.push(`# ${data.metadata.title}`);
  lines.push('');
  lines.push('| Document Property | Value |');
  lines.push('| ----------------- | ----- |');
  lines.push(`| **Document Version** | ${escapeTableCol(data.metadata.version)} |`);
  lines.push(
    `| **Generated Date** | ${escapeTableCol(formatIfPlanDate(data.metadata.generatedAt))} |`,
  );
  if (data.metadata.organization) {
    lines.push(`| **Organization** | ${escapeTableCol(data.metadata.organization)} |`);
  }
  if (data.metadata.authors && data.metadata.authors.length > 0) {
    const authorsStr = data.metadata.authors
      .map((a) => (a.role ? `${a.name} (${a.role})` : a.name))
      .join(', ');
    lines.push(`| **Authors / Contributors** | ${escapeTableCol(authorsStr)} |`);
  }
  lines.push(`| **Template Profile** | ${escapeTableCol(config.name)} |`);
  lines.push('');
  lines.push('---');
  lines.push('');

  // 3. Render Sections by configured order
  const activeSections = config.sections.filter((s) => s.enabled).sort((a, b) => a.order - b.order);

  for (const section of activeSections) {
    const sectionTitle = interpolateTokens(section.title, data);
    lines.push(`## ${sectionTitle}`, '');

    if (section.customIntroText) {
      lines.push(interpolateTokens(section.customIntroText, data), '');
    }

    switch (section.id) {
      case 'executive_summary': {
        if (data.metadata.description) {
          lines.push(`### Scope & Objectives`, '', data.metadata.description, '');
        }

        const stats = data.requirements.summaryStats;

        lines.push('### Scope & Architecture Metrics', '');
        lines.push('| Metric | Value |');
        lines.push('| ------ | ----- |');
        lines.push(`| Total Requirements & Scope Items | ${stats.total} |`);
        lines.push(`| Requirement Categories Defined | ${data.requirements.categories.length} |`);
        lines.push(
          `| Total Estimated Scope / Effort | ${stats.totalPoints > 0 ? `${stats.totalPoints} pts` : 'Unestimated'} |`,
        );
        lines.push(`| Architecture Components Defined | ${data.architecture.components.length} |`);
        lines.push(
          `| Component Interfaces & Data Flows | ${data.architecture.connections.length} |`,
        );
        lines.push(`| Target Delivery Milestones | ${data.roadmap.milestones.length} |`);
        lines.push(`| Planned Delivery Sprints | ${data.roadmap.sprints.length} |`);
        lines.push('');
        break;
      }

      case 'architecture': {
        if (asMermaid) {
          const chart = mermaidFlowchart(data.architecture);
          if (chart) lines.push('### Architecture Diagram', '', '```mermaid', chart, '```', '');
        } else if (data.architecture.diagramImageBase64) {
          lines.push('### Architecture Diagram', '');
          lines.push(`![System Architecture Diagram](${data.architecture.diagramImageBase64})`, '');
        }

        if (config.includeComponentTable) {
          lines.push('### Component Inventory', '');
          if (data.architecture.components.length === 0) {
            lines.push('*No architectural components defined in diagram.*', '');
          } else {
            lines.push(
              '| ID | Component Name | Type | Description | Status | Linked Requirements |',
            );
            lines.push(
              '| -- | -------------- | ---- | ----------- | ------ | ------------------- |',
            );
            for (const c of data.architecture.components) {
              const reqs =
                c.linkedRequirementIds && c.linkedRequirementIds.length > 0
                  ? c.linkedRequirementIds.join(', ')
                  : '-';
              lines.push(
                `| \`${escapeTableCol(c.id)}\` | **${escapeTableCol(c.name)}** | \`${escapeTableCol(c.type)}\` | ${escapeTableCol(c.description)} | ${escapeTableCol(c.status)} | ${escapeTableCol(reqs)} |`,
              );
            }
            lines.push('');
          }
        }

        if (config.includeConnectionsTable) {
          lines.push('### Connections & Protocols', '');
          if (data.architecture.connections.length === 0) {
            lines.push('*No connections defined between components.*', '');
          } else {
            lines.push('| Source | Target | Label / Flow | Protocol / Edge Type | Direction |');
            lines.push('| ------ | ------ | ------------ | -------------------- | --------- |');
            for (const conn of data.architecture.connections) {
              lines.push(
                `| **${escapeTableCol(conn.fromName || conn.from)}** | **${escapeTableCol(conn.toName || conn.to)}** | ${escapeTableCol(conn.label)} | \`${escapeTableCol(conn.protocol || conn.edgeType)}\` | ${escapeTableCol(conn.direction || 'forward')} |`,
              );
            }
            lines.push('');
          }
        }
        break;
      }

      case 'requirements': {
        const stats = data.requirements.summaryStats;
        lines.push(
          `*Summary: ${stats.total} total requirements across ${data.requirements.categories.length} categories | ${stats.totalPoints} estimated story points*`,
          '',
        );

        const isListLayout = config.requirementsLayout === 'list';

        for (const cat of data.requirements.categories) {
          const items = data.requirements.itemsByCategory[cat.id] || [];
          if (items.length === 0) continue;

          lines.push(`### Category: ${cat.label}`, '');

          if (!isListLayout) {
            // High-density Table format
            lines.push('| ID | Title | Type | Priority | Status | Points | Sprint | Assignee |');
            lines.push('| -- | ----- | ---- | -------- | ------ | ------ | ------ | -------- |');
            for (const item of items) {
              lines.push(
                `| \`${escapeTableCol(item.id)}\` | **${escapeTableCol(item.title)}** | ${escapeTableCol(item.typeLabel)} | ${escapeTableCol(item.priorityLabel)} | ${escapeTableCol(item.status)} | ${item.points != null ? `${item.points} pts` : '-'} | ${escapeTableCol(item.sprintName)} | ${escapeTableCol(item.assigneeName)} |`,
              );
            }
            lines.push('');
          } else {
            // Detailed List / Card format with embedded snapshots and links
            for (const item of items) {
              lines.push(`#### ${item.id}: ${item.title || '(Untitled)'}`, '');
              const metaParts: string[] = [];
              metaParts.push(`**Type:** ${item.typeLabel}`);
              if (item.priorityLabel) metaParts.push(`**Priority:** ${item.priorityLabel}`);
              if (item.status) metaParts.push(`**Status:** ${item.statusLabel ?? item.status}`);
              if (item.points != null) metaParts.push(`**Points:** ${item.points}`);
              if (item.sprintName) metaParts.push(`**Sprint:** ${item.sprintName}`);
              if (item.assigneeName) metaParts.push(`**Assignee:** ${item.assigneeName}`);
              lines.push(metaParts.join(' | '), '');

              if (asMermaid) {
                const chart = mermaidFlowchart(data.architecture, item.linkedNodeIds ?? []);
                if (chart) lines.push('```mermaid', chart, '```', '');
              } else if (item.contextSnapshotBase64) {
                lines.push(
                  `![Architecture Context for ${item.id}](${item.contextSnapshotBase64})`,
                  '',
                );
              }

              if (item.linkedNodeLabels && item.linkedNodeLabels.length > 0) {
                lines.push(
                  `*Linked Architecture Components:* ${item.linkedNodeLabels.join(', ')}`,
                  '',
                );
              }

              if (item.body && item.body.trim()) {
                lines.push(item.body.trim(), '');
              }

              const itemLinks = data.traceability.filter(
                (t) => t.sourceId === item.id || t.targetId === item.id,
              );
              if (itemLinks.length > 0) {
                const linkStrs = itemLinks.map((l) =>
                  l.sourceId === item.id
                    ? `${l.relation} \`${l.targetId}\` (${l.targetTitle})`
                    : `Linked from \`${l.sourceId}\` (${l.sourceTitle}) via ${l.relation}`,
                );
                lines.push(`*Dependencies & Links:* ${linkStrs.join('; ')}`, '');
              }
            }
          }
        }
        break;
      }

      case 'traceability': {
        if (data.traceability.length === 0) {
          lines.push('*No relationships or architecture linkages established.*', '');
        } else {
          lines.push('| Source Entity | Relationship | Target Entity |');
          lines.push('| ------------- | ------------ | ------------- |');
          for (const link of data.traceability) {
            lines.push(
              `| \`${escapeTableCol(link.sourceId)}\` (${escapeTableCol(link.sourceTitle)}) | **${escapeTableCol(link.relation)}** | \`${escapeTableCol(link.targetId)}\` (${escapeTableCol(link.targetTitle)}) |`,
            );
          }
          lines.push('');
        }
        break;
      }

      case 'roadmap': {
        lines.push('### Key Milestones', '');
        if (data.roadmap.milestones.length === 0) {
          lines.push('*No milestones scheduled.*', '');
        } else {
          lines.push('| Milestone | Type | Target Date | Description | Related Items |');
          lines.push('| --------- | ---- | ----------- | ----------- | ------------- |');
          for (const m of data.roadmap.milestones) {
            const relItems =
              m.relatedItemIds && m.relatedItemIds.length > 0 ? m.relatedItemIds.join(', ') : '-';
            lines.push(
              `| **${escapeTableCol(m.title)}** | \`${escapeTableCol(m.type)}\` | ${escapeTableCol(formatIfPlanDate(m.targetDate))} | ${escapeTableCol(m.description)} | ${escapeTableCol(relItems)} |`,
            );
          }
          lines.push('');
        }

        lines.push('### Program Increments & Sprints', '');
        // PI goals are listed once, above the table, rather than repeated on
        // every sprint row of that PI - and for every PI, including one with
        // no sprints planned yet. Keyed by the PI's id, not its name: two PIs
        // may share a name, and each still shows its own goal.
        const piGoals = new Map<string, { name: string; goal: string }>();
        for (const pi of data.roadmap.programIncrements) {
          if (pi.goal?.trim() && !piGoals.has(pi.id))
            piGoals.set(pi.id, { name: pi.name, goal: pi.goal });
        }
        for (const { name, goal } of piGoals.values()) {
          lines.push(`- **${name} goal:** ${goal.replace(/\r?\n/g, ' ').trim()}`);
        }
        if (piGoals.size > 0) lines.push('');

        if (data.roadmap.sprints.length === 0) {
          lines.push('*No sprint iterations planned.*', '');
        } else {
          lines.push(
            '| Program Increment | Sprint | Goal | Start Date | End Date | Effort | Work Items |',
          );
          lines.push(
            '| ----------------- | ------ | ---- | ---------- | -------- | ------ | ---------- |',
          );
          for (const s of data.roadmap.sprints) {
            const itemsStr =
              s.assignedItems.length > 0
                ? `${s.assignedItems.length} items (${s.assignedItems.join(', ')})`
                : '-';
            lines.push(
              `| **${escapeTableCol(s.piName)}** | ${escapeTableCol(s.name)} | ${escapeTableCol(s.goal ?? '-')} | ${escapeTableCol(formatIfPlanDate(s.startDate))} | ${escapeTableCol(formatIfPlanDate(s.endDate))} | ${s.totalPoints} pts | ${escapeTableCol(itemsStr)} |`,
            );
          }
          lines.push('');
        }

        if (data.roadmap.objectives.length > 0) {
          lines.push('### PI Objectives & Business Value', '');
          lines.push(
            '| Program Increment | Objective | Commitment | Business Value | Realized | Notes |',
          );
          lines.push(
            '| ----------------- | --------- | ---------- | -------------- | -------- | ----- |',
          );
          for (const row of data.roadmap.objectives) {
            const bold = (text: string) => (row.kind === 'total' ? `**${text}**` : text);
            lines.push(
              `| ${bold(escapeTableCol(row.piName))} | ${bold(escapeTableCol(row.label))} | ${escapeTableCol(row.commitment)} | ${row.businessValue ?? '-'} | ${row.realizedValue ?? '-'} | ${escapeTableCol(row.note)} |`,
            );
          }
          lines.push(
            '',
            '*Planned value counts committed objectives; realized value counts every objective, stretch included.*',
            '',
          );
        }

        if (data.roadmap.epicSchedules.length > 0) {
          lines.push('### Inferred Epic Schedules', '');
          lines.push('| Epic | Start Date | Inferred End | Status | Workable Items | Points |');
          lines.push('| ---- | ---------- | ------------ | ------ | -------------- | ------ |');
          for (const epic of data.roadmap.epicSchedules) {
            const statusLabel = epic.isFullyScheduled ? 'Scheduled' : 'In Progress / Partial';
            const childProgress = `${epic.completedChildrenCount}/${epic.totalChildrenCount} done (${epic.scheduledChildrenCount} scheduled)`;
            lines.push(
              `| \`${escapeTableCol(epic.epicId)}\` ${escapeTableCol(epic.epicTitle)} | ${escapeTableCol(formatIfPlanDate(epic.startDate))} | ${escapeTableCol(formatIfPlanDate(epic.endDate))} | ${escapeTableCol(statusLabel)} | ${escapeTableCol(childProgress)} | ${epic.totalPoints} pts |`,
            );
          }
          lines.push('');
        }
        break;
      }
    }

    lines.push('---', '');
  }

  // 4. Footer
  if (config.headersAndFooters.footerLeft || config.headersAndFooters.footerRight) {
    const left = interpolateTokens(config.headersAndFooters.footerLeft || '', data);
    const right = interpolateTokens(config.headersAndFooters.footerRight || '', data);
    lines.push(`*${[left, right].filter(Boolean).join(' — ')}*`, '');
  }

  return lines.join('\n');
}

/** Downloads the SRD as Markdown: a .md file or, when it has pictures and
 * that is the choice, a .zip (markdownBundle.ts). */
export function downloadSrdMarkdown(
  data: SrdDataContext,
  config: SrdTemplateConfig,
  chooseImages: ChooseMarkdownImages,
  fillImages?: FillMarkdownImages,
  /** The classification it has from its workspace, for the file's name. */
  marking = '',
): Promise<void> {
  return downloadMarkdown(
    generateSrdMarkdown(data, config),
    markingFilePrefix(marking) +
      sanitizeFileName(data.metadata.title || 'srd-specification', 'srd'),
    chooseImages,
    fillImages,
  );
}
