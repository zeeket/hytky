/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react';

import { ForumPostContent } from '~/components/ForumPostContent';

describe('ForumPostContent', () => {
  it('renders plain text inside a paragraph without blockquotes', () => {
    const { container } = render(
      <ForumPostContent content="Tavallinen viesti" />
    );

    expect(screen.getByText('Tavallinen viesti')).toBeInTheDocument();
    expect(container.querySelector('blockquote')).toBeNull();
  });

  it('renders quoted lines in a blockquote and reply text in a paragraph', () => {
    const { container } = render(
      <ForumPostContent content={'> Matti:\n> Hei!\n\nVastaus tähän'} />
    );

    const blockquote = container.querySelector('blockquote');
    expect(blockquote).not.toBeNull();
    expect(blockquote).toHaveTextContent('Matti: Hei!');
    expect(screen.getByText('Vastaus tähän')).toBeInTheDocument();
  });

  it('escapes HTML tags inside quoted text', () => {
    const { container } = render(
      <ForumPostContent content={'> <script>alert(1)</script>'} />
    );

    const blockquote = container.querySelector('blockquote');
    expect(blockquote).toHaveTextContent('<script>alert(1)</script>');
    expect(container.querySelector('script')).toBeNull();
  });
});
