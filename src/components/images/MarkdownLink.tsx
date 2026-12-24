import type { ComponentProps, ReactNode } from 'react';
import type { ImagePlace } from '../../collab/trusted/imageLibrary';
import { fileHashOf } from '../../domain/images/imageText';
import { AttachedFile } from './AttachedFile';

/** What ReactMarkdown gives an `a`. */
export type MarkdownLinkProps = ComponentProps<'a'> & { node?: unknown };

interface TreeNode {
  value?: string;
  children?: TreeNode[];
}
const textOf = (node: TreeNode | undefined): string =>
  node?.value ?? node?.children?.map(textOf).join('') ?? '';

/** A link in text: to a page, which opens in a new tab, or to a file that is
 * attached. */
export function MarkdownLink({
  place = 'document',
  href,
  title,
  children,
  node,
  ...rest
}: MarkdownLinkProps & { place?: ImagePlace; children?: ReactNode }) {
  const hash = fileHashOf(href);
  if (hash) {
    return (
      <AttachedFile hash={hash} name={textOf(node as TreeNode)} size={title} place={place}>
        {children}
      </AttachedFile>
    );
  }
  return (
    <a href={href} title={title} target="_blank" rel="noreferrer" {...rest}>
      {children}
    </a>
  );
}
