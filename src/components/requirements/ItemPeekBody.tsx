import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { resolveReferencesToMarkdownLinks } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { ImagePlace } from '../../collab/trusted/imageLibrary';
import { MarkdownLink } from '../images/MarkdownLink';
import { imageUrlTransform, MARKDOWN_IMAGE } from '../images/markdownImages';
import { markdownPreviewSource } from '../../common/utils/markdownExcerpt';

/** Same sentinel RequirementBody uses for #ID references turned into links. */
const REF_SCHEME_PREFIX = '#ref:';

/** Made once per place: see BodyLink in RequirementBody.tsx for why. */
function peekComponents(imagePlace: ImagePlace): Components {
  return {
    img: MARKDOWN_IMAGE[imagePlace],
    a: ({ href, children, node, ...rest }) => {
      if (href?.startsWith(REF_SCHEME_PREFIX)) {
        return <span className="item-peek__ref">{children}</span>;
      }
      return (
        <MarkdownLink href={href} node={node} place={imagePlace} {...rest}>
          {children}
        </MarkdownLink>
      );
    },
    // Wide tables scroll inside the card instead of stretching it.
    table: ({ children, node: _n, ...rest }) => {
      void _n;
      return (
        <div className="item-peek__table-wrap">
          <table {...rest}>{children}</table>
        </div>
      );
    },
  };
}
const COMPONENTS = {
  document: peekComponents('document'),
  workspace: peekComponents('workspace'),
};

/**
 * An item's body rendered as markdown for the hover preview - same parser
 * and plugins as RequirementBody, so a table or list looks the way it does
 * on the card rather than as raw pipes and dashes.
 *
 * References render as chips but aren't interactive: a peek opening its own
 * peek would stack popovers, and the "Go to" button already covers
 * navigation.
 */
export function ItemPeekBody({
  markdown,
  doc,
  imagePlace,
}: {
  markdown: string;
  doc: RequirementsDocument;
  imagePlace: ImagePlace;
}) {
  const { source, truncated } = markdownPreviewSource(markdown);
  if (!source) return null;

  return (
    <div className={`item-peek__body${truncated ? ' is-truncated' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={COMPONENTS[imagePlace]}
        urlTransform={imageUrlTransform}
      >
        {resolveReferencesToMarkdownLinks(source, doc)}
      </ReactMarkdown>
    </div>
  );
}
