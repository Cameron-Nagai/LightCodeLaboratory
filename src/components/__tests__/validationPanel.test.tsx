import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ValidationIssue } from '../../types/models';
import { ValidationPanel } from '../layout/ValidationPanel';

describe('ValidationPanel fuse and ampacity explanation', () => {
  it('provides a collapsed Learn more disclosure for the detailed fuse warning', () => {
    const issue: ValidationIssue = {
      severity: 'error',
      code: 'fuse-exceeds-wire-ampacity',
      message: 'Run "LED Ring 1" fuse rating 15A exceeds the selected wire ampacity.',
      suggestedFix: 'Use larger wire or split the circuit so the fuse protects the wire.',
      explanation: 'The estimated current is 8.51 A. A 15 A fuse may allow an overload that heats the wire before it opens.',
      runId: 'ring-1',
    };
    const html = renderToStaticMarkup(createElement(ValidationPanel, { issues: [issue] }));
    expect(html).toContain('<details');
    expect(html).toContain('<summary');
    expect(html).toContain('Learn more');
    expect(html).toContain('8.51 A');
    expect(html).toContain('heats the wire before it opens');
    expect(html).toContain('<strong>Fix:</strong>');
  });

  it('does not describe a design without issues as safe', () => {
    const html = renderToStaticMarkup(createElement(ValidationPanel, { issues: [] }));
    expect(html).toContain('still needs independent electrical review');
    expect(html).not.toContain('All clear');
  });

  it('keeps other validation issues compact', () => {
    const issue: ValidationIssue = {
      severity: 'warning',
      code: 'low-fps',
      message: 'Low frame rate.',
    };
    const html = renderToStaticMarkup(createElement(ValidationPanel, { issues: [issue] }));
    expect(html).not.toContain('Learn more');
    expect(html).not.toContain('<details');
  });
});
