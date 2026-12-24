import { defaultUrlTransform } from 'react-markdown';
import { fileHashOf, imageHashOf } from '../../domain/images/imageText';
import { DocumentMarkdownImage, WorkspaceMarkdownImage } from './MarkdownImage';

/** For ReactMarkdown's urlTransform, which drops addresses it does not know. */
export const imageUrlTransform = (url: string): string =>
  imageHashOf(url) || fileHashOf(url) ? url : defaultUrlTransform(url);

/** The `img` of ReactMarkdown's components, by whose text it is. */
export const MARKDOWN_IMAGE = {
  document: DocumentMarkdownImage,
  workspace: WorkspaceMarkdownImage,
};
