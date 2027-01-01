/** @jest-environment node */

import { formatPostQuote, parsePostContentBlocks } from '~/utils/forumQuote';

describe('forumQuote', () => {
  describe('formatPostQuote', () => {
    it('formats a single-line post with author attribution', () => {
      expect(formatPostQuote('Matti', 'Hei kaikki!')).toBe(
        '> Matti:\n> Hei kaikki!\n\n'
      );
    });

    it('preserves multi-line posts and blank lines inside the quote', () => {
      expect(formatPostQuote('Maija', 'Ensimmäinen\r\n\r\nKolmas\n')).toBe(
        '> Maija:\n> Ensimmäinen\n>\n> Kolmas\n\n'
      );
    });

    it('falls back to Tuntematon when author name is missing', () => {
      expect(formatPostQuote(null, 'Viesti')).toBe(
        '> Tuntematon:\n> Viesti\n\n'
      );
    });
  });

  describe('parsePostContentBlocks', () => {
    it('returns a single text block when there are no quotes', () => {
      expect(parsePostContentBlocks('Tavallinen viesti')).toEqual([
        { type: 'text', text: 'Tavallinen viesti' },
      ]);
    });

    it('separates quote blocks from reply text', () => {
      const content = '> Matti:\n> Hei!\n>\n> Toinen rivi\n\nVastaukseni tähän';
      expect(parsePostContentBlocks(content)).toEqual([
        { type: 'quote', text: 'Matti:\nHei!\n\nToinen rivi' },
        { type: 'text', text: 'Vastaukseni tähän' },
      ]);
    });

    it('omits trailing blank separator lines after a quote', () => {
      expect(parsePostContentBlocks('> Matti:\n> Hei!\n\n')).toEqual([
        { type: 'quote', text: 'Matti:\nHei!' },
      ]);
    });
  });
});
