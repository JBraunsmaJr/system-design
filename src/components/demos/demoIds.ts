/** A new id for a demo or a part of one. */
export const newDemoId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
