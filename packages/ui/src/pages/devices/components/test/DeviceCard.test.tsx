import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  DEVICE_SIGNAL_KEYS,
  type DeviceListItemDTO,
  type DeviceSignal,
  type DeviceSignalKey,
} from 'shared';

import DeviceCard, { type DeviceCardPreview } from '../DeviceCard.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { renderWithProviders } from '@/test/render.tsx';

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) {
    client.clear();
  }
});

function signal(
  key: DeviceSignalKey,
  overrides: Partial<DeviceSignal> = {},
): DeviceSignal {
  return {
    key,
    label_key: `devices.signals.${key}`,
    value: { kind: 'none' },
    display: { kind: 'none' },
    icon: 'check',
    category: 'primary',
    ...overrides,
  };
}

const percent = (
  key: DeviceSignalKey,
  value: number,
  overrides: Partial<DeviceSignal> = {},
) =>
  signal(key, {
    value: { kind: 'percent', value },
    display: { kind: 'bar', fill: value / 100 },
    severity: { kind: 'percent', value },
    ...overrides,
  });

function device(overrides: Partial<DeviceListItemDTO> = {}): DeviceListItemDTO {
  return {
    id: 5,
    provider_account_id: 1,
    camera_link: null,
    recognition: null,
    live_feed: false,
    provider: 'surepet',
    external_id: 'fountain-5',
    name: 'Kitchen fountain',
    type: 'water_fountain',
    config: null,
    stored_secrets: [],
    enabled: true,
    account_enabled: true,
    account_health_state: null,
    last_seen: '2026-08-20T10:00:00.000Z',
    status: 'online',
    model: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/*
 * Every reading the card prints goes through `SignalValue`, which formats
 * regionally — so the card cannot render at all without the preferences
 * provider. It also brings the real translation bundle, which is what makes
 * the assertions below readable and catches a `label_key` that stops
 * resolving.
 */
function cardTree(
  client: QueryClient,
  overrides: Partial<DeviceListItemDTO>,
  preview?: DeviceCardPreview,
) {
  return (
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        {/* The drawer cells are tooltip triggers, and the app mounts the
            provider once at its root. */}
        <TooltipProvider>
          <DeviceCard device={device(overrides)} preview={preview} />
        </TooltipProvider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>
  );
}

async function renderCard(
  overrides: Partial<DeviceListItemDTO> = {},
  preview?: DeviceCardPreview,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());

  const view = await renderWithProviders(cardTree(client, overrides, preview), {
    router: { initialEntries: ['/devices'] },
  });

  return {
    ...view,
    rerenderPreview: (next: DeviceCardPreview) =>
      view.rerender(cardTree(client, overrides, next)),
  };
}

/** The card names itself, so this is also how a reader picks it out of a grid. */
function card() {
  return screen.getByRole('link', { name: 'Kitchen fountain' });
}

/* The camera frame is a decorative background, so its cell's class is the
   only handle on it; the style it carries is what the browser paints. */
function previewCells(): HTMLElement[] {
  return [...card().querySelectorAll('.device-card-tile-preview')].filter(
    (cell) => cell instanceof HTMLElement,
  );
}

const atlasCss = (url: string) =>
  `url(${JSON.stringify(new URL(url, document.baseURI).href)})`;

describe('DeviceCard', () => {
  it('is one link to the device, named for it', async () => {
    await renderCard();

    assert.equal(card().getAttribute('href'), '/devices/5');
    /* Model, under the name — a fountain with no project name falls back to
       the brand, which is the only thing we can say about it. */
    assert.match(card().textContent ?? '', /Sure Petcare/);
  });

  it('names the maker and the model under the device name', async () => {
    await renderCard({
      provider: 'petlibro',
      model: 'Dockstream Smart Fountain',
    });

    assert.ok(within(card()).getByText('PETLIBRO Dockstream Smart Fountain'));
  });

  it('says a reachable device is online', async () => {
    await renderCard();
    assert.ok(within(card()).getByTitle('Online'));
  });

  it('says an unreachable device is offline', async () => {
    await renderCard({ status: 'offline' });
    assert.ok(within(card()).getByTitle('Offline'));
  });

  it('says so when it cannot tell whether the device is reachable', async () => {
    await renderCard({ status: null });
    assert.ok(within(card()).getByTitle('Unknown'));
  });

  it('gives the gauge to the worst signal and names its reading', async () => {
    await renderCard({
      signals: [
        percent(DEVICE_SIGNAL_KEYS.WATER_LEVEL, 12),
        percent(DEVICE_SIGNAL_KEYS.FILTER_LIFE, 80),
      ],
    });

    const text = card().textContent ?? '';
    assert.match(text, /Water\s*12%/);
    /* The loser is not dropped — it keeps a meta line with its own reading. */
    assert.match(text, /Filter life\s*80%/);
    assert.ok(within(card()).getByRole('meter', { name: 'Water' }));
  });

  it('draws a stepped level that lost the gauge as its meter, beside its word', async () => {
    await renderCard({
      signals: [
        percent(DEVICE_SIGNAL_KEYS.WATER_LEVEL, 5),
        signal(DEVICE_SIGNAL_KEYS.FEEDER_FILL, {
          value: { kind: 'text', key: 'devices.signals.values.food_low' },
          display: { kind: 'segments', lit: 2, of: 3, weights: [5, 20, 75] },
          severity: { kind: 'step', value: 1 },
        }),
      ],
    });

    assert.ok(within(card()).getByRole('meter', { name: 'Food' }));
    assert.match(card().textContent ?? '', /Food\s*Low/);
  });

  it('writes countdowns in short units', async () => {
    await renderCard({
      signals: [
        signal(DEVICE_SIGNAL_KEYS.FILTER_LIFE, {
          value: { kind: 'days', value: -58 },
          severity: { kind: 'days', value: -58 },
        }),
        signal(DEVICE_SIGNAL_KEYS.DEEP_CLEAN, {
          value: { kind: 'days', value: 14 },
        }),
      ],
    });

    const text = card().textContent ?? '';
    assert.match(text, /58 d overdue/);
    assert.match(text, /14 d left/);
  });

  it('names a fault and says whether it is happening', async () => {
    await renderCard({
      signals: [
        signal(DEVICE_SIGNAL_KEYS.PUMP_FAULT, {
          value: { kind: 'flag', on: true },
          severity: { kind: 'flag', value: 1 },
        }),
      ],
    });

    assert.match(card().textContent ?? '', /Pump fault\s*Yes/);
  });

  it('says a reachable device has told us nothing yet, rather than showing an empty card', async () => {
    await renderCard({ signals: [] });

    assert.match(card().textContent ?? '', /No readings/);
    assert.ok(within(card()).getByRole('meter', { name: 'No readings' }));
  });

  it('flags a device that needs attention, in words', async () => {
    await renderCard({
      signals: [percent(DEVICE_SIGNAL_KEYS.WATER_LEVEL, 5)],
    });

    assert.ok(within(card()).getByLabelText('Needs attention now'));
  });

  it('draws battery and signal strength as coarse glyphs that still name their reading', async () => {
    await renderCard({
      signals: [
        percent(DEVICE_SIGNAL_KEYS.BATTERY, 40, { category: 'drawer_ranked' }),
        signal(DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH, {
          category: 'drawer',
          icon: 'signal',
          display: { kind: 'segments', lit: 3, of: 4 },
          value: { kind: 'number', value: -58, unit: 'dBm' },
        }),
      ],
    });

    /* Both the wide and the narrow drawer are in the DOM — CSS picks one, so
       the reading is named twice and that is expected. */
    assert.ok(within(card()).getAllByLabelText('Battery 40%').length > 0);
    assert.ok(within(card()).getAllByLabelText(/^Signal: /).length > 0);
  });

  it('overlays an atlas cell when a preview is passed', async () => {
    await renderCard(
      { camera_link: { camera_id: 9 } },
      {
        atlasUrl: 'api/devices/previews/atlas?g=1',
        atlasWidth: 80,
        atlasHeight: 80,
        cellSize: 80,
        x: 0,
        y: 0,
      },
    );

    assert.deepEqual(
      previewCells().map((cell) =>
        cell.style.getPropertyValue('--device-card-atlas'),
      ),
      [atlasCss('api/devices/previews/atlas?g=1')],
    );
  });

  it('keeps the previous atlas cell mounted under the next generation', async () => {
    const first: DeviceCardPreview = {
      atlasUrl: 'api/devices/previews/atlas?g=1',
      atlasWidth: 80,
      atlasHeight: 80,
      cellSize: 80,
      x: 0,
      y: 0,
    };
    const { rerenderPreview } = await renderCard(
      { camera_link: { camera_id: 9 } },
      first,
    );

    rerenderPreview({ ...first, atlasUrl: 'api/devices/previews/atlas?g=2' });

    assert.deepEqual(
      previewCells().map((cell) =>
        cell.style.getPropertyValue('--device-card-atlas'),
      ),
      [
        atlasCss('api/devices/previews/atlas?g=1'),
        atlasCss('api/devices/previews/atlas?g=2'),
      ],
    );
  });

  it('places a non-origin atlas cell by grid index', async () => {
    await renderCard(
      { camera_link: { camera_id: 9 } },
      {
        atlasUrl: 'api/devices/previews/atlas?g=1',
        atlasWidth: 160,
        atlasHeight: 160,
        cellSize: 80,
        x: 80,
        y: 80,
      },
    );

    const [overlay] = previewCells();
    assert.ok(overlay);
    assert.equal(
      overlay.style.getPropertyValue('--device-card-atlas-col'),
      '1',
    );
    assert.equal(
      overlay.style.getPropertyValue('--device-card-atlas-row'),
      '1',
    );
  });

  it('keeps the type icon when no preview cell is passed', async () => {
    await renderCard({ camera_link: { camera_id: 9 } });
    assert.deepEqual(previewCells(), []);
  });
});
