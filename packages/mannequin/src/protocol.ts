/**
 * Messages between the app and the mannequin viewer (a WebView page). The app sends ViewerCommand as JSON; the viewer
 * answers with ViewerEvent through window.ReactNativeWebView.postMessage (or window.parent in a browser).
 */
import type { Shape } from './body';
import type { PoseId } from './poses';

export type Backdrop = 'studio' | 'gallery' | 'dusk';

/** A closet piece on the mannequin: its cut-out picture (a file:// or data: URL) and how it was measured. */
export type WornPiece = { id: string; kind: 'top' | 'outer' | 'dress' | 'bottom' | 'skirt' | 'shoes'; image: string; fit: unknown };

export type ViewerCommand =
  | { type: 'shape'; shape: Shape }
  | { type: 'pose'; pose: PoseId }
  | { type: 'outfit'; pieces: WornPiece[] }
  | { type: 'view'; backdrop?: Backdrop; turn?: number; zoom?: 'full' | 'upper' }
  | { type: 'snapshot'; width?: number };

export type ViewerEvent =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'snapshot'; dataUrl: string }
  | { type: 'busy'; busy: boolean };
