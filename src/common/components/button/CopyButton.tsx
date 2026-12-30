import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './Button';

/** Puts `text` on the clipboard, and says that it did. */
export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const isCopied = copied === text;
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(text));
      }}
    >
      {isCopied ? <Check size={12} /> : <Copy size={12} />} {isCopied ? 'Copied' : 'Copy'}
    </Button>
  );
}
