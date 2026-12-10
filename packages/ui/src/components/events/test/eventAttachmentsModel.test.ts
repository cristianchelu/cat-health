import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GetEventMediaResponseDTO } from 'shared';

import {
  attachmentsChanged,
  attachmentsRequestOf,
  keptItemsOf,
  problemWith,
  type AttachmentDraftItem,
  type UploadState,
} from '../eventAttachmentsModel.ts';

const SAVED: GetEventMediaResponseDTO = [
  {
    id: 7,
    created_at: 1_700_000_000,
    file_path: 'attachments/slip.pdf',
    mime_type: 'application/pdf',
    file_size: 2048,
    description: 'Urinalysis',
    metadata: null,
    relation: null,
  },
  {
    id: 9,
    created_at: 1_700_000_100,
    file_path: 'attachments/rash.jpg',
    mime_type: 'image/jpeg',
    file_size: 4096,
    description: null,
    metadata: null,
    relation: null,
  },
];

const png = () => new File(['x'], 'a.png', { type: 'image/png' });

function newItem(upload: UploadState): AttachmentDraftItem {
  return { key: 'new-1', kind: 'new', file: png(), title: 'Scan', upload };
}

function withTitle(
  items: AttachmentDraftItem[],
  mediaId: number,
  title: string,
): AttachmentDraftItem[] {
  return items.map((item) =>
    item.kind === 'kept' && item.mediaId === mediaId
      ? { ...item, title }
      : item,
  );
}

describe('keptItemsOf', () => {
  it('starts the draft from the saved list, a missing description becoming an empty title', () => {
    assert.deepEqual(keptItemsOf(SAVED), [
      {
        key: 'media-7',
        kind: 'kept',
        mediaId: 7,
        filePath: 'attachments/slip.pdf',
        mimeType: 'application/pdf',
        title: 'Urinalysis',
      },
      {
        key: 'media-9',
        kind: 'kept',
        mediaId: 9,
        filePath: 'attachments/rash.jpg',
        mimeType: 'image/jpeg',
        title: '',
      },
    ]);
  });

  it('is an empty draft for an event without attachments', () => {
    assert.deepEqual(keptItemsOf([]), []);
  });
});

describe('problemWith', () => {
  it('accepts jpeg, png, webp and pdf files within the size and count limits', () => {
    const files = [
      new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
      new File(['x'], 'b.png', { type: 'image/png' }),
      new File(['x'], 'c.webp', { type: 'image/webp' }),
      new File(['x'], 'd.pdf', { type: 'application/pdf' }),
    ];
    assert.equal(problemWith(files, 0), undefined);
  });

  it('refuses a file type the server would not hold', () => {
    const gif = new File(['x'], 'a.gif', { type: 'image/gif' });
    assert.equal(problemWith([gif], 0), 'type');
  });

  it('refuses a file with no recognised type at all', () => {
    assert.equal(problemWith([new File(['x'], 'notes')], 0), 'type');
  });

  it('accepts a file of exactly 15 MB', () => {
    const exact = new File([new Uint8Array(15_000_000)], 'a.png', {
      type: 'image/png',
    });
    assert.equal(problemWith([exact], 0), undefined);
  });

  it('refuses a file one byte over 15 MB', () => {
    const over = new File([new Uint8Array(15_000_001)], 'b.png', {
      type: 'image/png',
    });
    assert.equal(problemWith([over], 0), 'size');
  });

  it('fills the event to ten attachments', () => {
    assert.equal(problemWith([png(), png()], 8), undefined);
  });

  it('refuses the eleventh attachment', () => {
    assert.equal(problemWith([png(), png(), png()], 8), 'count');
  });

  it('reports the type problem before the count when both apply', () => {
    const gif = new File(['x'], 'a.gif', { type: 'image/gif' });
    assert.equal(problemWith([gif], 10), 'type');
  });

  it('has nothing to say about picking no files', () => {
    assert.equal(problemWith([], 10), undefined);
  });
});

describe('attachmentsRequestOf', () => {
  it('names a kept attachment by media id and a held upload by upload id, in draft order', () => {
    const items: AttachmentDraftItem[] = [
      ...keptItemsOf(SAVED).slice(0, 1),
      newItem({ status: 'held', uploadId: 'up-1' }),
    ];
    assert.deepEqual(attachmentsRequestOf(items), {
      attachments: [
        { media_id: 7, title: 'Urinalysis' },
        { upload_id: 'up-1', title: 'Scan' },
      ],
    });
  });

  it('is an empty list, not nothing, once every attachment has been removed', () => {
    assert.deepEqual(attachmentsRequestOf([]), { attachments: [] });
  });

  it('is nothing while a file is still uploading', () => {
    const items = [...keptItemsOf(SAVED), newItem({ status: 'uploading' })];
    assert.equal(attachmentsRequestOf(items), undefined);
  });

  it('is nothing when a file failed to upload', () => {
    assert.equal(
      attachmentsRequestOf([newItem({ status: 'failed' })]),
      undefined,
    );
  });
});

describe('attachmentsChanged', () => {
  it('is unchanged for a draft that is the saved list', () => {
    assert.equal(attachmentsChanged(keptItemsOf(SAVED), SAVED), false);
  });

  it('is changed once a new file joins, even before it has uploaded', () => {
    const items = [...keptItemsOf(SAVED), newItem({ status: 'uploading' })];
    assert.equal(attachmentsChanged(items, SAVED), true);
  });

  it('is changed when an attachment is removed', () => {
    assert.equal(attachmentsChanged(keptItemsOf(SAVED).slice(1), SAVED), true);
  });

  it('is changed when a title is edited', () => {
    const items = withTitle(keptItemsOf(SAVED), 9, 'Rash on belly');
    assert.equal(attachmentsChanged(items, SAVED), true);
  });

  it('is unchanged when a title is typed and then erased back to blank', () => {
    const items = withTitle(keptItemsOf(SAVED), 9, '');
    assert.equal(attachmentsChanged(items, SAVED), false);
  });

  it('is unchanged for an empty draft over an empty saved list', () => {
    assert.equal(attachmentsChanged([], []), false);
  });
});
