import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicPage } from '../../../worker/publicPages';
import { DisclaimerBanner } from '../../components/common/DisclaimerBanner';
import { privacyUrl, termsUrl } from '../../components/common/LegalLinks';
import { TermsGate } from '../../components/common/TermsGate';
import { legalEffectiveDate, termsChanges, termsVersion } from '../legalVersion';

const page = async (url: string) => {
  const response = publicPage(new Request(url));
  expect(response?.status).toBe(200);
  return response!.text();
};

describe('terms and privacy pages', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requires fresh agreement for each account, guests and new terms versions', async () => {
    const records = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => records.get(key) });
    const render = (userId?: string) => renderToStaticMarkup(createElement(TermsGate, { userId, children: 'private planner' }));
    expect(render()).not.toContain('private planner');
    expect(render()).not.toContain('What changed');
    const acceptedAt = new Date().toISOString();
    records.set('lew:terms:account:one', JSON.stringify({ version: termsVersion, acceptedAt }));
    expect(render('one')).toBe('private planner');
    expect(render('two')).not.toContain('private planner');
    expect(render()).not.toContain('private planner');

    const previous = JSON.stringify({ version: '2026-12-24.1', acceptedAt });
    records.set('lew:terms:guest', previous);
    records.set('lew:terms:account:two', previous);
    for (const prompt of [render(), render('two')]) {
      expect(prompt).not.toContain('private planner');
      expect(prompt).toContain('Review the updated terms');
      expect(prompt).toContain(`href="${termsUrl}"`);
      expect(prompt).toContain(legalEffectiveDate);
      for (const change of termsChanges) expect(prompt).toContain(change);
    }
    const terms = await page(termsUrl);
    expect(terms).toContain(`Terms version ${termsVersion}`);
    expect(terms).toContain(`Effective ${legalEffectiveDate}`);
  });

  it('links the workspace banner to pages the Worker serves', async () => {
    const banner = renderToStaticMarkup(createElement(DisclaimerBanner));
    for (const [url, title] of [[termsUrl, 'Terms of service'], [privacyUrl, 'Privacy policy']]) {
      expect(banner).toContain(`href="${url}" target="_blank"`);
      expect(await page(url)).toContain(`<h1>${title}</h1>`);
    }
  });

  it('keeps the liability, governing law and change-notice sections', async () => {
    const terms = await page(termsUrl);
    for (const heading of ['Planning estimates', 'No warranty', 'Limit of liability', 'Governing law', 'General terms', 'Changes to these terms']) {
      expect(terms).toContain(`<h2>${heading}</h2>`);
    }
    expect(await page(privacyUrl)).toContain('<h2>Changes to this policy</h2>');
  });
});
