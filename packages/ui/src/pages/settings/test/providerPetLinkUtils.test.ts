import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  GetPetResponseDTO,
  ProviderPetLink,
  ProviderRemotePet,
} from 'shared';

import {
  buildPetLinksFromCloud,
  getTagIdFromLink,
  getTagIdFromRemotePet,
  normalizePetName,
  petLinksForSave,
} from '../providerPetLinkUtils.ts';

function localPet(id: number, name: string): GetPetResponseDTO {
  return {
    id,
    name,
    breed: '',
    birth_date: null,
    microchip: null,
    sex: 'unknown',
    altered: 'unknown',
    presence: null,
    closed_at: null,
  };
}

const JAZZ = localPet(1, 'Jazz');
const LUNA = localPet(2, 'Luna');

describe('normalizePetName', () => {
  it('ignores case and surrounding space', () => {
    assert.equal(normalizePetName('  Luna '), 'luna');
  });
});

describe('getTagIdFromRemotePet', () => {
  it('reads the numeric tag id from the pet metadata', () => {
    assert.equal(
      getTagIdFromRemotePet({ external_id: 'a', metadata: { tag_id: 11 } }),
      11,
    );
  });

  it('has none for a tag id that is not a finite number', () => {
    assert.equal(
      getTagIdFromRemotePet({ external_id: 'a', metadata: { tag_id: '11' } }),
      undefined,
    );
    assert.equal(
      getTagIdFromRemotePet({ external_id: 'a', metadata: { tag_id: NaN } }),
      undefined,
    );
  });

  it('has none without metadata', () => {
    assert.equal(getTagIdFromRemotePet({ external_id: 'a' }), undefined);
    assert.equal(
      getTagIdFromRemotePet({ external_id: 'a', metadata: 'tag' }),
      undefined,
    );
  });
});

describe('getTagIdFromLink', () => {
  it('reads the tag id a saved link carries', () => {
    const link: ProviderPetLink = {
      external_pet_id: 'x',
      pet_id: 1,
      metadata: { tag_id: 7 },
    };
    assert.equal(getTagIdFromLink(link), 7);
  });
});

describe('buildPetLinksFromCloud', () => {
  it('links a cloud pet to the local pet of the same name, ignoring case and space', () => {
    const cloud: ProviderRemotePet[] = [
      { external_id: 'c1', name: ' LUNA ', metadata: { tag_id: 99 } },
    ];
    assert.deepEqual(buildPetLinksFromCloud(cloud, [JAZZ, LUNA]), [
      {
        external_pet_id: 'c1',
        remote_name: ' LUNA ',
        metadata: { tag_id: 99 },
        pet_id: 2,
      },
    ]);
  });

  it('leaves a cloud pet with no local namesake unlinked, as pet 0', () => {
    const cloud: ProviderRemotePet[] = [{ external_id: 'c1', name: 'Milo' }];
    assert.deepEqual(buildPetLinksFromCloud(cloud, [JAZZ, LUNA]), [
      { external_pet_id: 'c1', remote_name: 'Milo', pet_id: 0 },
    ]);
  });

  it('never matches a nameless cloud pet to a local pet with a blank name', () => {
    const cloud: ProviderRemotePet[] = [
      { external_id: 'c1', name: null },
      { external_id: 'c2', name: '   ' },
    ];
    const links = buildPetLinksFromCloud(cloud, [localPet(3, '')]);
    assert.deepEqual(
      links.map((link) => link.pet_id),
      [0, 0],
    );
  });

  it('keeps the pet a user already linked, whatever the names now say', () => {
    const existing: ProviderPetLink[] = [
      { external_pet_id: 'c1', pet_id: 1, remote_name: 'Old' },
    ];
    const cloud: ProviderRemotePet[] = [{ external_id: 'c1', name: 'Luna' }];
    const [link] = buildPetLinksFromCloud(cloud, [JAZZ, LUNA], existing);
    assert.equal(link.pet_id, 1);
    assert.equal(link.remote_name, 'Luna');
  });

  it('keeps the old remote name when the cloud no longer sends one', () => {
    const existing: ProviderPetLink[] = [
      { external_pet_id: 'c1', pet_id: 1, remote_name: 'Jazzy' },
    ];
    const cloud: ProviderRemotePet[] = [{ external_id: 'c1', name: null }];
    const [link] = buildPetLinksFromCloud(cloud, [JAZZ], existing);
    assert.equal(link.remote_name, 'Jazzy');
  });

  it('adds the cloud tag id to a link’s metadata without dropping what else it held', () => {
    const existing: ProviderPetLink[] = [
      {
        external_pet_id: 'c1',
        pet_id: 1,
        metadata: { tag_id: 5, note: 'collar' },
      },
    ];
    const cloud: ProviderRemotePet[] = [
      { external_id: 'c1', name: 'Jazz', metadata: { tag_id: 11 } },
    ];
    const [link] = buildPetLinksFromCloud(cloud, [JAZZ], existing);
    assert.deepEqual(link.metadata, { tag_id: 11, note: 'collar' });
  });

  it('leaves a link’s metadata alone when the cloud sends no tag id', () => {
    const existing: ProviderPetLink[] = [
      { external_pet_id: 'c1', pet_id: 1, metadata: { tag_id: 5 } },
    ];
    const cloud: ProviderRemotePet[] = [{ external_id: 'c1', name: 'Jazz' }];
    const [link] = buildPetLinksFromCloud(cloud, [JAZZ], existing);
    assert.deepEqual(link.metadata, { tag_id: 5 });
  });

  it('gives back one link per cloud pet, in the cloud’s order', () => {
    const cloud: ProviderRemotePet[] = [
      { external_id: 'c2', name: 'Luna' },
      { external_id: 'c1', name: 'Jazz' },
    ];
    const links = buildPetLinksFromCloud(cloud, [JAZZ, LUNA]);
    assert.deepEqual(
      links.map((link) => [link.external_pet_id, link.pet_id]),
      [
        ['c2', 2],
        ['c1', 1],
      ],
    );
  });

  it('is empty for an account with no pets', () => {
    assert.deepEqual(buildPetLinksFromCloud([], [JAZZ]), []);
  });
});

describe('petLinksForSave', () => {
  it('drops links that were never matched to a pet', () => {
    const links: ProviderPetLink[] = [
      { external_pet_id: 'c1', pet_id: 0 },
      { external_pet_id: 'c2', pet_id: 2 },
    ];
    assert.deepEqual(petLinksForSave(links), [
      { external_pet_id: 'c2', pet_id: 2 },
    ]);
  });

  it('keeps a remote name and metadata, and omits an empty name', () => {
    const links: ProviderPetLink[] = [
      {
        external_pet_id: 'c1',
        pet_id: 1,
        remote_name: 'Jazz',
        metadata: { tag_id: 11 },
      },
      { external_pet_id: 'c2', pet_id: 2, remote_name: '' },
    ];
    assert.deepEqual(petLinksForSave(links), [
      {
        external_pet_id: 'c1',
        pet_id: 1,
        remote_name: 'Jazz',
        metadata: { tag_id: 11 },
      },
      { external_pet_id: 'c2', pet_id: 2 },
    ]);
  });
});
