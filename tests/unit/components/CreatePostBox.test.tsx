/** @jest-environment jsdom */

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { NextRouter } from 'next/router';
import { createRef } from 'react';

jest.mock('~/utils/api', () => {
  const invalidateMock = jest.fn();
  const useMutationMock = jest.fn();

  return {
    api: {
      useContext: jest.fn(() => ({
        post: { invalidate: invalidateMock },
        thread: { invalidate: invalidateMock },
      })),
      post: {
        createPost: {
          useMutation: useMutationMock,
        },
      },
    },
    __mocks: {
      invalidate: invalidateMock,
      useMutation: useMutationMock,
    },
  };
});

import {
  CreatePostBox,
  type CreatePostBoxHandle,
} from '~/components/CreatePostBox';

const apiModule = jest.requireMock<{
  __mocks: {
    invalidate: jest.Mock;
    useMutation: jest.Mock;
  };
}>('~/utils/api');

describe('CreatePostBox', () => {
  const mockRouter = {
    asPath: '/forum/yleinen/testi',
    replace: jest.fn().mockResolvedValue(true),
  } as unknown as NextRouter;

  beforeEach(() => {
    jest.clearAllMocks();
    apiModule.__mocks.invalidate.mockResolvedValue(undefined);
    apiModule.__mocks.useMutation.mockReturnValue({
      mutate: jest.fn(),
      isPending: false,
    });
  });

  it('inserts a quoted post into an empty editor and focuses it', () => {
    const ref = createRef<CreatePostBoxHandle>();
    render(<CreatePostBox ref={ref} threadId={1} router={mockRouter} />);

    act(() => {
      ref.current?.insertQuote('> Matti:\n> Hei!\n\n');
    });

    const textarea = screen.getByRole('textbox');
    expect(textarea).toHaveValue('> Matti:\n> Hei!\n\n');
    expect(textarea).toHaveFocus();
  });

  it('appends a quote below existing draft text', () => {
    const ref = createRef<CreatePostBoxHandle>();
    render(<CreatePostBox ref={ref} threadId={1} router={mockRouter} />);

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Oma aloitus' } });

    act(() => {
      ref.current?.insertQuote('> Maija:\n> Moi!\n\n');
    });

    expect(textarea).toHaveValue('Oma aloitus\n\n> Maija:\n> Moi!\n\n');
  });

  it('supports quoting the same post multiple times cleanly', () => {
    const ref = createRef<CreatePostBoxHandle>();
    render(<CreatePostBox ref={ref} threadId={1} router={mockRouter} />);

    act(() => {
      ref.current?.insertQuote('> Matti:\n> Hei!\n\n');
      ref.current?.insertQuote('> Matti:\n> Hei!\n\n');
    });

    expect(screen.getByRole('textbox')).toHaveValue(
      '> Matti:\n> Hei!\n\n> Matti:\n> Hei!\n\n'
    );
  });
});
