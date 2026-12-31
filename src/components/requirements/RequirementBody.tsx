import { useCanEdit } from './canEditContext';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
/**
 * Makes a single newline render as an actual line break.
 *
 * CommonMark treats one newline as a "soft break" and renders it as a
 * space, so consecutive lines collapse into one reflowed paragraph -
 * which is not what anyone typing line by line into a plain textarea
 * expects, and not what the chat and issue trackers people are used to
 * do either. A blank line between every line would technically work, but
 * that's a markdown rule to know rather than something the editor
 * surfaces, and it doubles the vertical space.
 *
 * remark-breaks only rewrites soft breaks inside paragraphs, so code
 * blocks, tables and lists keep their own line handling.
 */
import remarkBreaks from 'remark-breaks';
import { resolveReferencesToMarkdownLinks } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { highlightInReactNode } from '../../common/components/highlight/reactHighlight';
import type { ImagePlace } from '../../collab/trusted/imageLibrary';
import { MarkdownLink, type MarkdownLinkProps } from '../images/MarkdownLink';
import { imageUrlTransform, MARKDOWN_IMAGE } from '../images/markdownImages';
import { getBaseAppUrl } from '../../domain/network/sessionLink';
import { workspaceItemHref } from '../../domain/requirements/itemAddress';
import { useItemPlace } from './itemPlaceContext';
import { useItemPeek } from './useItemPeek';
import { useWorkspaceTickets } from './workspaceTicketsContext';

interface RequirementBodyProps {
  text: string;
  doc: RequirementsDocument;
  onNavigateToItem: (itemId: string) => void;
  searchQuery?: string;
  /** Whose text it is, for the images it shows. */
  imagePlace?: ImagePlace;
}

/** Not a real URL scheme - resolveReferencesToMarkdownLinks uses this
 * specifically so the custom `a` override below can tell "a real link the
 * user wrote" apart from "a #REQ-3 reference that got turned into
 * markdown-link syntax so it renders through the normal link machinery",
 * and handle the two completely differently (scroll-to vs navigate). */
const REF_SCHEME_PREFIX = '#ref:';

interface BodyLinks {
  onNavigateToItem: (itemId: string) => void;
  peekHandlers: ReturnType<typeof useItemPeek>['peekHandlers'];
  query: string | undefined;
  imagePlace: ImagePlace;
}
const BodyLinksContext = createContext<BodyLinks | null>(null);

/**
 * A link in the text. It is one component for good, and is told the rest
 * through the context: made anew with each render it would be another
 * component each time, and React would replace the button being clicked,
 * between the mouse going down and coming up, with a new one.
 */
function BodyLink({ href, children, node, ...rest }: MarkdownLinkProps) {
  const links = useContext(BodyLinksContext);
  const shown = links?.query ? highlightInReactNode(children, links.query) : children;
  if (links && href?.startsWith(REF_SCHEME_PREFIX)) {
    const itemId = href.slice(REF_SCHEME_PREFIX.length);
    return (
      <button
        type="button"
        className="requirement-body__ref-link"
        {...links.peekHandlers(itemId)}
        onClick={(e) => {
          e.preventDefault();
          links.onNavigateToItem(itemId);
        }}
      >
        {shown}
      </button>
    );
  }
  return (
    <MarkdownLink href={href} node={node} place={links?.imagePlace} {...rest}>
      {shown}
    </MarkdownLink>
  );
}

/** What draws each kind of element, with the words searched for marked. */
function bodyComponents(query: string | undefined, imagePlace: ImagePlace): Components {
  if (!query) return { a: BodyLink, img: MARKDOWN_IMAGE[imagePlace] };
  const highlight = (children: ReactNode) => highlightInReactNode(children, query);
  return {
    a: BodyLink,
    img: MARKDOWN_IMAGE[imagePlace],
    p: ({ children, node: _n, ...rest }) => {
      void _n;
      return <p {...rest}>{highlight(children)}</p>;
    },
    li: ({ children, node: _n, ...rest }) => {
      void _n;
      return <li {...rest}>{highlight(children)}</li>;
    },
    h1: ({ children, node: _n, ...rest }) => {
      void _n;
      return <h1 {...rest}>{highlight(children)}</h1>;
    },
    h2: ({ children, node: _n, ...rest }) => {
      void _n;
      return <h2 {...rest}>{highlight(children)}</h2>;
    },
    h3: ({ children, node: _n, ...rest }) => {
      void _n;
      return <h3 {...rest}>{highlight(children)}</h3>;
    },
    h4: ({ children, node: _n, ...rest }) => {
      void _n;
      return <h4 {...rest}>{highlight(children)}</h4>;
    },
    h5: ({ children, node: _n, ...rest }) => {
      void _n;
      return <h5 {...rest}>{highlight(children)}</h5>;
    },
    h6: ({ children, node: _n, ...rest }) => {
      void _n;
      return <h6 {...rest}>{highlight(children)}</h6>;
    },
    blockquote: ({ children, node: _n, ...rest }) => {
      void _n;
      return <blockquote {...rest}>{highlight(children)}</blockquote>;
    },
    strong: ({ children, node: _n, ...rest }) => {
      void _n;
      return <strong {...rest}>{highlight(children)}</strong>;
    },
    em: ({ children, node: _n, ...rest }) => {
      void _n;
      return <em {...rest}>{highlight(children)}</em>;
    },
    td: ({ children, node: _n, ...rest }) => {
      void _n;
      return <td {...rest}>{highlight(children)}</td>;
    },
    th: ({ children, node: _n, ...rest }) => {
      void _n;
      return <th {...rest}>{highlight(children)}</th>;
    },
    code: ({ children, className, node: _n, ...rest }) => {
      void _n;
      return (
        <code className={className} {...rest}>
          {highlight(children)}
        </code>
      );
    },
  };
}

export function RequirementBody({
  text,
  doc,
  onNavigateToItem,
  searchQuery,
  imagePlace = 'document',
}: RequirementBodyProps) {
  const workspaceTickets = useWorkspaceTickets();
  const workspaceId = useItemPlace()?.workspaceId ?? null;
  // A workspace item this document has no copy of opens in the workspace.
  const resolved = resolveReferencesToMarkdownLinks(text, doc, (id) =>
    workspaceId && workspaceTickets?.items.getSnapshot().items.some((item) => item.id === id)
      ? workspaceItemHref(getBaseAppUrl(), workspaceId, id)
      : null,
  );
  const { peekHandlers, peekNode } = useItemPeek(doc, onNavigateToItem);
  const canEdit = useCanEdit();

  const trimmedQuery = searchQuery?.trim();

  const components = useMemo(
    () => bodyComponents(trimmedQuery, imagePlace),
    [trimmedQuery, imagePlace],
  );

  return (
    <div className="requirement-body">
      {text.trim() ? (
        <BodyLinksContext
          value={{ onNavigateToItem, peekHandlers, query: trimmedQuery, imagePlace }}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkBreaks]}
            components={components}
            urlTransform={imageUrlTransform}
          >
            {resolved}
          </ReactMarkdown>
        </BodyLinksContext>
      ) : (
        <span className="requirement-body__placeholder">
          {canEdit ? 'Double-click to edit' : 'Nothing written yet.'}
        </span>
      )}
      {peekNode}
    </div>
  );
}
