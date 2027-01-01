import type { NextRouter } from 'next/router';
import { type Ref, useImperativeHandle, useRef, useState } from 'react';

import { api } from '~/utils/api';

export type CreatePostBoxHandle = {
  insertQuote: (quoteText: string) => void;
};

export type CreatePostBoxProps = {
  threadId: number;
  router: NextRouter;
  ref?: Ref<CreatePostBoxHandle>;
};

const CreatePostBox = ({ threadId, router, ref }: CreatePostBoxProps) => {
  const [postContent, setPostContent] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const apiContext = api.useContext();

  useImperativeHandle(ref, () => ({
    insertQuote: (quoteText: string) => {
      setPostContent((prev) => {
        if (prev.length === 0) {
          return quoteText;
        }
        const separator = prev.endsWith('\n\n')
          ? ''
          : prev.endsWith('\n')
            ? '\n'
            : '\n\n';
        return `${prev}${separator}${quoteText}`;
      });
      textareaRef.current?.focus();
    },
  }));

  const mutation = api.post.createPost.useMutation({
    onSuccess: () => {
      console.log('post created successfully!');
      setPostContent('');
      router.replace(router.asPath).catch((err) => console.log(err));
      apiContext.post.invalidate().catch((err) => console.log(err));
      apiContext.thread.invalidate().catch((err) => console.log(err));
    },
    onError: (error) => {
      console.error('Failed to create post:', error);
    },
  });

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (postContent.trim().length === 0) {
      return;
    }
    mutation.mutate({ content: postContent, threadId });
  };

  return (
    <div className="pt-8">
      <form onSubmit={handleFormSubmit}>
        <textarea
          ref={textareaRef}
          className="h-32 w-full bg-gray-800 text-white"
          value={postContent}
          onChange={(e) => {
            setPostContent(e.target.value);
          }}
        ></textarea>
        <button
          type="submit"
          className="mt-2 w-full flex-1 rounded-md bg-red-600 p-2.5 text-white ring-red-600 ring-offset-2 outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={postContent.trim().length === 0 || mutation.isPending}
        >
          {mutation.isPending ? 'Lähetetään...' : 'Lähetä'}
        </button>
      </form>
    </div>
  );
};

export { CreatePostBox };
