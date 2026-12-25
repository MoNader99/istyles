import type { Shape, WornKind } from '@istyles/mannequin';
import { api, imageDataUrl } from '../../core/api';

/** The user's mannequin body: a shape from the character sliders, and the preset it started from. */
export type MannequinShape = Shape & { preset?: string };

/** The mannequin (no AI): the user's own body shape (private), and closet pieces measured and cut out for it. */
export const mannequin = {
  shape: () => api<{ shape: MannequinShape | null }>('/me/mannequin'),
  setShape: (s: MannequinShape) => api<{ shape: MannequinShape }>('/me/mannequin', { method: 'PUT', body: s }),
  /** Where the piece's shoulders, sleeves, hem, waist and legs are in its picture, for this kind of piece. */
  fit: (assetId: string, kind: WornKind) => api<unknown>(`/assets/${assetId}/fit?kind=${kind}`),
  /** The piece alone on transparency, for the viewer page. */
  cutout: (assetId: string) => imageDataUrl(`/assets/${assetId}/content?cutout=1&w=640`),
  /** The piece's front view on an invisible mannequin (already on transparency). */
  front: (assetId: string) => imageDataUrl(`/assets/${assetId}/content?w=960`),
};
