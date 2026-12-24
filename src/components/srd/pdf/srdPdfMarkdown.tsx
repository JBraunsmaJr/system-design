import { Fragment, type ReactNode } from 'react';
import { Image, Link, Path, Rect, type Styles, Svg, Text, View } from '@react-pdf/renderer';
import type { SrdTextImage } from '../../../domain/srd/srdTypes';
import { attachedFileNote, fileHashOf, imageHashOf } from '../../../domain/images/imageText';
import type { Nodes, Paragraph, Parents, PhrasingContent, RootContent, Table } from 'mdast';
import { parseMarkdown } from './srdPdfMarkdownTree';

/**
 * Markdown for the react-pdf renderer.
 *
 * Parsed with the same remark plugins as the app's own Markdown (requirement bodies, docs) (GFM, and single
 * line breaks kept), then walked into react-pdf elements: block nodes become
 * Views, inline nodes nested Texts. Raw HTML is shown as its text, never
 * interpreted, and only http(s) and mailto links are made clickable.
 */

/** One react-pdf style, from the renderer's public types. */
export type PdfStyle = Styles[string];

/** How each kind of Markdown element is drawn; templates supply these. */
export interface PdfMarkdownStyles {
  root?: PdfStyle;
  paragraph: PdfStyle;
  heading: PdfStyle;
  strong: PdfStyle;
  emphasis: PdfStyle;
  strikethrough: PdfStyle;
  inlineCode: PdfStyle;
  codeBlock: PdfStyle;
  link: PdfStyle;
  blockquote: PdfStyle;
  list: PdfStyle;
  listItem: PdfStyle;
  listMarker: PdfStyle;
  listContent: PdfStyle;
  rule: PdfStyle;
  table: PdfStyle;
  tableRow: PdfStyle;
  tableHeaderCell: PdfStyle;
  tableCell: PdfStyle;
}

const SAFE_LINK = /^(https?:|mailto:)/i;

function plainText(node: Nodes): string {
  if ('value' in node && typeof node.value === 'string') return node.value;
  if ('children' in node) return (node.children as Nodes[]).map(plainText).join('');
  return '';
}

function renderInline(nodes: PhrasingContent[], styles: PdfMarkdownStyles): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.type) {
      case 'text':
        return node.value;
      case 'strong':
        return (
          <Text key={i} style={styles.strong}>
            {renderInline(node.children, styles)}
          </Text>
        );
      case 'emphasis':
        return (
          <Text key={i} style={styles.emphasis}>
            {renderInline(node.children, styles)}
          </Text>
        );
      case 'delete':
        return (
          <Text key={i} style={styles.strikethrough}>
            {renderInline(node.children, styles)}
          </Text>
        );
      case 'inlineCode':
        return (
          <Text key={i} style={styles.inlineCode}>
            {node.value}
          </Text>
        );
      case 'break':
        return '\n';
      case 'link':
        return SAFE_LINK.test(node.url) ? (
          <Link key={i} src={node.url} style={styles.link}>
            {renderInline(node.children, styles)}
          </Link>
        ) : (
          <Fragment key={i}>
            {fileHashOf(node.url)
              ? attachedFileNote(plainText(node))
              : renderInline(node.children, styles)}
          </Fragment>
        );
      case 'image':
        // One from another site would be fetched from there, and one that is
        // inside other text cannot be drawn there: the name keeps the meaning.
        return node.alt ? `[${node.alt}]` : '';
      default:
        return plainText(node);
    }
  });
}

function renderTable(node: Table, styles: PdfMarkdownStyles, key: number): ReactNode {
  return (
    <View key={key} style={styles.table}>
      {node.children.map((row, r) => (
        // A row never splits across pages.
        <View key={r} style={styles.tableRow} wrap={false}>
          {row.children.map((cell, c) => (
            <Text key={c} style={r === 0 ? styles.tableHeaderCell : styles.tableCell}>
              {renderInline(cell.children, styles)}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * A task-list item's box, ticked or empty. Drawn, not typed: the PDF's
 * fonts need not have a checkbox character, and "[x]" is the Markdown
 * someone wrote, not what they meant to see.
 */
function TaskBox({ checked, style }: { checked: boolean; style: PdfStyle }) {
  const color = String((style as { color?: unknown } | undefined)?.color ?? '#555555');
  const width = (style as { width?: unknown } | undefined)?.width;
  return (
    <View style={{ width: typeof width === 'number' ? width : 16, paddingTop: 1.5 }}>
      <Svg width={9} height={9} viewBox="0 0 10 10">
        <Rect
          x={0.6}
          y={0.6}
          width={8.8}
          height={8.8}
          rx={1.6}
          stroke={color}
          strokeWidth={1.2}
          fill={checked ? color : 'none'}
        />
        {checked && (
          <Path
            d="M2.4 5.2 L4.3 7.1 L7.7 3.1"
            stroke="#ffffff"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        )}
      </Svg>
    </View>
  );
}

type PdfImages = Readonly<Record<string, SrdTextImage>>;

/** The room an image has at most, in points: the narrowest text column of
 * any template, and under half a page. */
const IMAGE_ROOM = { width: 400, height: 320 };
/** Points to a pixel, at the usual 96 pixels to an inch. */
const PIXEL = 0.75;

/** An image between the lines of a paragraph. Both sides are given and it is
 * never split: react-pdf in the browser drops images it has to measure (see
 * IMAGES_IN_THE_BROWSER in sections/SrdPdfSections.tsx). */
function TextImage({ image }: { image: SrdTextImage }) {
  const scale = Math.min(PIXEL, IMAGE_ROOM.width / image.width, IMAGE_ROOM.height / image.height);
  return (
    <View wrap={false} style={{ marginVertical: 4 }}>
      <Image
        src={image.dataUrl}
        style={{ width: image.width * scale, height: image.height * scale }}
      />
    </View>
  );
}

/** A paragraph, parted where it shows an image that is here to be drawn. */
function renderParagraph(
  node: Paragraph,
  styles: PdfMarkdownStyles,
  images: PdfImages,
  key: number,
): ReactNode {
  const imageOf = (child: PhrasingContent) =>
    child.type === 'image' ? images[imageHashOf(child.url) ?? ''] : undefined;
  if (!node.children.some(imageOf)) {
    return (
      <Text key={key} style={styles.paragraph}>
        {renderInline(node.children, styles)}
      </Text>
    );
  }
  const parts: ReactNode[] = [];
  let run: PhrasingContent[] = [];
  const endRun = () => {
    // The line breaks around an image are the ones it makes itself.
    while (run[0]?.type === 'break') run.shift();
    while (run.at(-1)?.type === 'break') run.pop();
    if (run.some((child) => plainText(child).trim() || child.type === 'image')) {
      parts.push(
        <Text key={parts.length} style={styles.paragraph}>
          {renderInline(run, styles)}
        </Text>,
      );
    }
    run = [];
  };
  for (const child of node.children) {
    const image = imageOf(child);
    if (!image) {
      run.push(child);
      continue;
    }
    endRun();
    parts.push(<TextImage key={parts.length} image={image} />);
  }
  endRun();
  return <Fragment key={key}>{parts}</Fragment>;
}

function renderBlocks(
  parent: Parents,
  styles: PdfMarkdownStyles,
  images: PdfImages,
  ordered?: { start: number },
): ReactNode[] {
  return (parent.children as RootContent[]).map((node, i) => {
    switch (node.type) {
      case 'paragraph':
        return renderParagraph(node, styles, images, i);
      case 'heading':
        return (
          <Text key={i} style={styles.heading} minPresenceAhead={24}>
            {renderInline(node.children, styles)}
          </Text>
        );
      case 'list':
        return (
          <View key={i} style={styles.list}>
            {renderBlocks(
              node,
              styles,
              images,
              node.ordered ? { start: node.start ?? 1 } : undefined,
            )}
          </View>
        );
      case 'listItem': {
        const marker = ordered ? `${ordered.start + i}.` : '•';
        return (
          <View key={i} style={styles.listItem}>
            {node.checked != null ? (
              <TaskBox checked={node.checked} style={styles.listMarker} />
            ) : (
              <Text style={styles.listMarker}>{marker}</Text>
            )}
            <View style={styles.listContent}>{renderBlocks(node, styles, images)}</View>
          </View>
        );
      }
      case 'blockquote':
        return (
          <View key={i} style={styles.blockquote}>
            {renderBlocks(node, styles, images)}
          </View>
        );
      case 'code':
        return (
          <Text key={i} style={styles.codeBlock}>
            {node.value}
          </Text>
        );
      case 'thematicBreak':
        return <View key={i} style={styles.rule} />;
      case 'table':
        return renderTable(node, styles, i);
      case 'html':
        return (
          <Text key={i} style={styles.paragraph}>
            {node.value}
          </Text>
        );
      default:
        return null;
    }
  });
}

interface PdfMarkdownProps {
  markdown: string;
  styles: PdfMarkdownStyles;
  /** The images the text shows, by hash. */
  images?: PdfImages;
}

const NO_IMAGES: PdfImages = {};

export function PdfMarkdown({ markdown, styles, images = NO_IMAGES }: PdfMarkdownProps) {
  if (!markdown.trim()) return null;
  return <View style={styles.root}>{renderBlocks(parseMarkdown(markdown), styles, images)}</View>;
}
