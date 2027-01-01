import { parsePostContentBlocks } from '~/utils/forumQuote';

export type ForumPostContentProps = {
  content: string;
};

export const ForumPostContent = ({ content }: ForumPostContentProps) => {
  const blocks = parsePostContentBlocks(content);

  return (
    <div className="min-w-0 space-y-2">
      {blocks.map((block, index) =>
        block.type === 'quote' ? (
          <blockquote
            key={index}
            className="min-w-0 rounded-r border-l-2 border-gray-500 bg-white/5 px-3 py-2 text-sm break-words whitespace-pre-wrap text-gray-300"
          >
            {block.text}
          </blockquote>
        ) : (
          <p
            key={index}
            className="min-w-0 break-words whitespace-pre-wrap text-white"
          >
            {block.text}
          </p>
        )
      )}
    </div>
  );
};
