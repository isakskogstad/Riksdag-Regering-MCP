import { describe, expect, it } from 'vitest';
import { asArray, compact, decodeEntities, excerpt, htmlToText, sliceText, toInt } from '../src/lib/text.js';

describe('decodeEntities', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities('godk&auml;nner f&ouml;resl&aring;r &#229; &#xE5; &amp; &lt;')).toBe('godkänner föreslår å å & <');
  });

  it('leaves unknown entities untouched', () => {
    expect(decodeEntities('&okand; &#0;')).toBe('&okand; &#0;');
  });
});

describe('htmlToText', () => {
  it('keeps paragraph breaks and drops markup, styles and scripts', () => {
    const html = '<style>p{color:red}</style><h1>Rubrik</h1><p>Första <b>stycket</b>.</p><script>x()</script><p>Andra<br/>raden</p>';
    expect(htmlToText(html)).toBe('Rubrik\nFörsta stycket.\nAndra\nraden');
  });

  it('collapses whitespace and removes invisible characters', () => {
    expect(htmlToText('a ​  b\r\n\r\n\r\n\r\nc&nbsp;d')).toBe('a b\n\nc d');
  });

  it('returns an empty string for missing input', () => {
    expect(htmlToText(null)).toBe('');
    expect(htmlToText(undefined)).toBe('');
  });
});

describe('excerpt', () => {
  it('returns short text unchanged and undefined for empty input', () => {
    expect(excerpt('<p>Kort text</p>')).toBe('Kort text');
    expect(excerpt('   ')).toBeUndefined();
  });

  it('cuts long text at a word boundary and adds an ellipsis', () => {
    const result = excerpt('ord '.repeat(100), 50)!;
    expect(result.length).toBeLessThanOrEqual(51);
    expect(result.endsWith('ord…')).toBe(true);
  });
});

describe('sliceText', () => {
  const text = `${'Mening ett. '.repeat(20)}SLUT`;

  it('returns everything when the text fits', () => {
    expect(sliceText('kort', 0, 100)).toEqual({ text: 'kort', total_chars: 4, offset: 0 });
  });

  it('lets a caller read a long text in consecutive windows without gaps or overlap', () => {
    let offset: number | undefined = 0;
    let assembled = '';
    let rounds = 0;
    while (offset !== undefined && rounds < 100) {
      const part = sliceText(text, offset, 50);
      assembled += part.text;
      offset = part.next_offset;
      rounds += 1;
    }
    expect(assembled).toBe(text);
    expect(rounds).toBeGreaterThan(3);
  });

  it('clamps an offset beyond the end', () => {
    expect(sliceText('abc', 99, 10)).toEqual({ text: '', total_chars: 3, offset: 3 });
  });
});

describe('compact', () => {
  it('drops empty values recursively but keeps zero and false', () => {
    expect(compact({ a: '', b: null, c: undefined, e: {}, f: 0, g: false, h: { i: '', j: 'x', n: [] }, k: [{ l: '' }, { m: 1 }] })).toEqual({
      f: 0,
      g: false,
      h: { j: 'x' },
      k: [{ m: 1 }],
    });
  });

  it('keeps empty lists on the top level so an empty result is explicit', () => {
    expect(compact({ traffar: 0, dokument: [], nasta_sida: undefined })).toEqual({ traffar: 0, dokument: [] });
  });
});

describe('asArray and toInt', () => {
  it('wraps the single-object responses Riksdagen returns for one hit', () => {
    expect(asArray({ id: 1 })).toEqual([{ id: 1 }]);
    expect(asArray([1, 2])).toEqual([1, 2]);
    expect(asArray(undefined)).toEqual([]);
  });

  it('parses counts and treats blanks as zero', () => {
    expect(toInt('42')).toBe(42);
    expect(toInt('')).toBe(0);
    expect(toInt(undefined, 7)).toBe(7);
  });
});
