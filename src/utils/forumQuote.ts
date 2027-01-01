export type PostContentBlock = {
  type: 'quote' | 'text';
  text: string;
};

/**
 * Formats a forum post into a Markdown-style blockquote attributed to its author.
 */
export const formatPostQuote = (
  authorName: string | null | undefined,
  content: string
): string => {
  const label = authorName?.trim() || 'Tuntematon';
  const normalized = content.replace(/\r\n/g, '\n').trimEnd();
  const quotedLines = normalized
    .split('\n')
    .map((line) => (line.length > 0 ? `> ${line}` : '>'))
    .join('\n');

  return `> ${label}:\n${quotedLines}\n\n`;
};

/**
 * Splits forum post text into alternating blockquote and paragraph blocks.
 */
export const parsePostContentBlocks = (content: string): PostContentBlock[] => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: PostContentBlock[] = [];
  let currentType: PostContentBlock['type'] | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentType === null || buffer.length === 0) {
      return;
    }
    let linesToJoin = buffer;
    if (currentType === 'text') {
      if (
        blocks.length > 0 &&
        blocks[blocks.length - 1]?.type === 'quote' &&
        linesToJoin[0] === ''
      ) {
        linesToJoin = linesToJoin.slice(1);
      }
      if (linesToJoin.every((line) => line.length === 0)) {
        buffer = [];
        return;
      }
    }
    blocks.push({ type: currentType, text: linesToJoin.join('\n') });
    buffer = [];
  };

  for (const line of lines) {
    const isQuoteLine = line.startsWith('>');
    const nextType: PostContentBlock['type'] = isQuoteLine ? 'quote' : 'text';

    if (currentType !== nextType) {
      flush();
      currentType = nextType;
    }

    buffer.push(isQuoteLine ? line.replace(/^> ?/, '') : line);
  }

  flush();

  return blocks;
};
