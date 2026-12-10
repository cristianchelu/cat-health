import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';

import { Callout } from '../Callout.tsx';
import { FormError } from '../form/FormError.tsx';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(() => {
  cleanup();
});

describe('Callout', () => {
  it('announces an error', async () => {
    await renderWithProviders(<Callout message="Could not save" />);

    assert.equal(screen.getByRole('alert').textContent, 'Could not save');
  });

  it('shows warnings, confirmations and notes without announcing them', async () => {
    await renderWithProviders(
      <>
        <Callout tone="warning" message="Heads up" />
        <Callout tone="success" message="All linked" />
        <Callout tone="info" message="Worth knowing" />
      </>,
    );

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText('Heads up'));
    assert.ok(screen.getByText('All linked'));
    assert.ok(screen.getByText('Worth knowing'));
  });

  it('renders nothing without content', async () => {
    const { container } = await renderWithProviders(<Callout message={null} />);

    assert.equal(container.firstChild, null);
  });

  it('draws a different glyph for each severity, hidden from assistive tech', async () => {
    const { container } = await renderWithProviders(
      <>
        <Callout tone="warning" message="Unofficial API" />
        <Callout tone="info" message="Worth knowing" />
      </>,
    );

    const glyphs = [...container.querySelectorAll('svg')];
    assert.equal(glyphs.length, 2);
    assert.notEqual(glyphs[0].outerHTML, glyphs[1].outerHTML);
    for (const glyph of glyphs) {
      assert.ok(glyph.closest('[aria-hidden="true"]'));
    }
  });

  it('holds the buttons that answer it', async () => {
    await renderWithProviders(
      <Callout
        tone="info"
        message="We couldn't tell which cat this was"
        actions={<button type="button">Fix…</button>}
      />,
    );

    assert.ok(screen.getByRole('button', { name: 'Fix…' }));
  });

  it('draws a FormError exactly as an error Callout', async () => {
    await renderWithProviders(
      <>
        <FormError message="Name is required" />
        <Callout tone="error" message="Name is required" />
      </>,
    );

    const [formError, callout] = screen.getAllByRole('alert');
    assert.equal(formError.textContent, 'Name is required');
    assert.equal(formError.outerHTML, callout.outerHTML);
  });
});
