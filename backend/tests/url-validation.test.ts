import { describe, expect, it } from 'vitest';
import { parsePinterestUrl, UrlValidationError } from '../utils/url.js';

describe('Pinterest URL validation', () => {
  it('accepts pin URLs with and without slugs or locale paths', () => {
    const numeric = parsePinterestUrl('https://www.pinterest.com/pin/9332290434707909/');
    expect(numeric.kind).toBe('pin');
    expect(numeric.pinId).toBe('9332290434707909');
    expect(numeric.canonicalUrl).toBe('https://www.pinterest.com/pin/9332290434707909/');
    expect(numeric.suggestedName).toBe('pin-9332290434707909');

    const slug = parsePinterestUrl('https://www.pinterest.com/pin/italian-pot-roast--79657487154121436/?nic_v2=abc');
    expect(slug.kind).toBe('pin');
    expect(slug.pinId).toBe('79657487154121436');
    expect(slug.canonicalUrl).toBe('https://www.pinterest.com/pin/79657487154121436/');

    const locale = parsePinterestUrl('https://www.pinterest.co.uk/pin/123456789/sent/');
    expect(locale.kind).toBe('pin');
    expect(locale.pinId).toBe('123456789');
    expect(locale.canonicalUrl).toBe('https://www.pinterest.com/pin/123456789/');
  });

  it('accepts board URLs and removes tracking query parameters', () => {
    const board = parsePinterestUrl('https://www.pinterest.com/lizmrodgers/moms-night/?invite_code=abc&nic_v2=1');
    expect(board.kind).toBe('board');
    expect(board.username).toBe('lizmrodgers');
    expect(board.boardSlug).toBe('moms-night');
    expect(board.canonicalUrl).toBe('https://www.pinterest.com/lizmrodgers/moms-night/');
    expect(board.suggestedName).toBe('lizmrodgers-moms-night');

    const country = parsePinterestUrl('pinterest.de/etsy/etsy-jewelry/');
    expect(country.kind).toBe('board');
    expect(country.originalUrl).toBe('https://pinterest.de/etsy/etsy-jewelry/');
    expect(country.username).toBe('etsy');
    expect(country.boardSlug).toBe('etsy-jewelry');
  });

  it('accepts profile URLs and treats extra board sections as the whole board', () => {
    const profile = parsePinterestUrl('https://www.pinterest.com/pinterest/');
    expect(profile.kind).toBe('profile');
    expect(profile.username).toBe('pinterest');
    expect(profile.canonicalUrl).toBe('https://www.pinterest.com/pinterest/');
    expect(profile.suggestedName).toBe('pinterest');

    const boardWithSection = parsePinterestUrl('https://www.pinterest.com/tester/my-board/diy-section/');
    expect(boardWithSection.kind).toBe('board');
    expect(boardWithSection.canonicalUrl).toBe('https://www.pinterest.com/tester/my-board/');
  });

  it('accepts pin search URLs and keeps the query', () => {
    const search = parsePinterestUrl('https://www.pinterest.com/search/pins/?q=home%20decor&rs=typed');
    expect(search.kind).toBe('search');
    expect(search.query).toBe('home decor');
    expect(search.canonicalUrl).toBe('https://www.pinterest.com/search/pins/?q=home%20decor');
    expect(search.suggestedName).toBe('search-home decor');

    const shortPath = parsePinterestUrl('https://www.pinterest.com/search/?q=coffee');
    expect(shortPath.kind).toBe('search');
    expect(shortPath.query).toBe('coffee');
  });

  it('rejects non-Pinterest hosts, short links, and non-http schemes', () => {
    expect(() => parsePinterestUrl('https://example.com/tester/board/')).toThrow(UrlValidationError);
    expect(() => parsePinterestUrl('https://pinterest.evil.example/tester/')).toThrow(UrlValidationError);
    expect(() => parsePinterestUrl('ftp://www.pinterest.com/pin/123/')).toThrow(/http and https/i);
    expect(() => parsePinterestUrl('https://user:pass@www.pinterest.com/pin/123/')).toThrow(/credentials/i);
    expect(() => parsePinterestUrl('https://pin.it/abc123')).toThrow(/Short pin\.it links/i);
  });

  it('rejects unsupported or malformed Pinterest pages', () => {
    expect(() => parsePinterestUrl('')).toThrow(/Paste a Pinterest URL/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/')).toThrow(/Paste a link/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/ideas/home-decor/123/')).toThrow(/Ideas\/Explore/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/settings/')).toThrow(/not a pin, board, profile/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/pin/not-a-number/')).toThrow(/numeric pin ID/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/search/boards/?q=decor')).toThrow(/pin search URLs/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/search/pins/?q=')).toThrow(/no q= search term/i);
    expect(() => parsePinterestUrl('https://www.pinterest.com/search/pins/')).toThrow(/no q= search term/i);
  });
});
