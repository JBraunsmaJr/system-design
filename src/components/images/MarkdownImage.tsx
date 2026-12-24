import type { ComponentProps } from 'react';
import type { ImagePlace } from '../../collab/trusted/imageLibrary';
import { imageHashOf } from '../../domain/images/imageText';
import { DocumentImage } from './DocumentImage';

/** What ReactMarkdown gives an `img`. */
type Props = ComponentProps<'img'> & { node?: unknown };

function ImageOf({ place, node: _node, src, alt, ...rest }: Props & { place: ImagePlace }) {
  void _node;
  const hash = imageHashOf(typeof src === 'string' ? src : undefined);
  if (hash) return <DocumentImage hash={hash} name={alt ?? ''} place={place} />;
  return <img src={src} alt={alt} {...rest} />;
}

/** An image in a document's own text. */
export function DocumentMarkdownImage(props: Props) {
  return <ImageOf {...props} place="document" />;
}

/** An image in a workspace ticket's text. */
export function WorkspaceMarkdownImage(props: Props) {
  return <ImageOf {...props} place="workspace" />;
}

/** Where an image from another site must not be fetched: slides, which are
 * shown to an audience and exported. */
export function OwnMarkdownImage({ src, alt }: Props) {
  const hash = imageHashOf(typeof src === 'string' ? src : undefined);
  return hash ? <DocumentImage hash={hash} name={alt ?? ''} /> : null;
}
