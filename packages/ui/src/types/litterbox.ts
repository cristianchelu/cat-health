import type {
  LitterboxAnnotationDTO,
  LitterboxBoutAnnotationDTO,
} from 'shared';

export type LitterboxBoutAnnotation = LitterboxBoutAnnotationDTO;
export type LitterboxAnnotation = LitterboxAnnotationDTO;

/** Persisted annotation workspace data on a litterbox event (superset of verified-only). */
export function hasPersistedLitterboxAnnotation(data: {
  annotation?: LitterboxAnnotation;
}): boolean {
  return data.annotation != null && typeof data.annotation === 'object';
}
