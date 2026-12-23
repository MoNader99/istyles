import type { SymbolName } from '../../ui/kit';

export type CaptureKind = 'person' | 'garment';
export type Tip = { icon: SymbolName; title: string; body: string };

/** Shown one at a time before the camera opens. Short, calm, one idea each. */
export const TIPS: Record<CaptureKind, Tip[]> = {
  person: [
    { icon: 'iphone', title: 'Prop your phone at chest height', body: 'Lean it on a shelf or a stack of books, or ask someone to take it for you.' },
    { icon: 'arrow.left.and.right', title: 'Stand 2–3 m away, facing the camera', body: 'Far enough for your whole body, close enough to see your face clearly.' },
    { icon: 'figure.stand', title: 'Your whole body in the frame', body: 'A little space above your head, and your shoes visible at the bottom.' },
    { icon: 'figure.arms.open', title: 'Arms relaxed, slightly away from your body', body: 'So the new piece can be drawn cleanly around them.' },
    { icon: 'sun.max', title: 'Bright, even light', body: 'Daylight by a window is best. Avoid standing with a window behind you, and night shots.' },
    { icon: 'tshirt', title: 'Plain, fitted clothes', body: 'No bag, no open jacket, and nothing in front of you, like your phone.' },
    { icon: 'person', title: 'Only you in the photo', body: 'No other people in the picture, even in the background.' },
    { icon: 'face.smiling', title: 'Face uncovered', body: 'No sunglasses, and no mirror selfies: keep the phone away from your face.' },
  ],
  garment: [
    { icon: 'rectangle.portrait', title: 'Lay it flat, or hang it up', body: 'On the floor, a bed, or a plain door or wall.' },
    { icon: 'tshirt', title: 'One item per photo', body: 'Nothing else lying on it or next to it.' },
    { icon: 'viewfinder', title: 'The whole item, with a margin', body: 'Leave a little space on every side. Sleeves and hems shouldn’t be cut off.' },
    { icon: 'sun.max', title: 'Daylight, no flash', body: 'Even light without strong shadows shows the true colour.' },
    { icon: 'hand.raised', title: 'Smooth it out', body: 'Flatten wrinkles and button or zip it the way you would wear it.' },
    { icon: 'camera', title: 'Shoot straight on', body: 'From directly above if it’s flat, or straight in front if it’s hanging.' },
    { icon: 'shoe', title: 'Shoes: one shoe, from the side', body: 'A side view of a single shoe works best.' },
  ],
};

export const PRIVACY_NOTE =
  'Your photo stays on your own devices (this Mac and your home PC) and is never sent to a cloud AI. Try-on pictures are AI illustrations, not a fit preview.';
