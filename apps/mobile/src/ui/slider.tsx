import { useRef, useState } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import { Txt } from './kit';
import { useTheme } from './theme';

const THUMB = 26;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A 0..1 slider: its label and read-out on one line, a thin track and a round thumb under them. A sideways drag moves
 * it from where it is (the thumb never jumps), so the page still scrolls under a vertical swipe. onChange while
 * dragging, onDone once let go. VoiceOver: adjustable in steps of 5%.
 */
export function Slider({ label, value, onChange, onDone, readout, testID }: {
  label: string; value: number; onChange: (v: number) => void; onDone?: (v: number) => void; readout?: string; testID?: string;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const span = Math.max(1, w - THUMB);
  const drag = useRef({ x0: 0, y0: 0, base: 0, last: 0 }); // the touch in progress (read and written by the handlers only)
  const moved = (e: GestureResponderEvent) => e.nativeEvent.pageX - drag.current.x0;
  const touch = {
    onStartShouldSetResponderCapture: (e: GestureResponderEvent) => { drag.current.x0 = e.nativeEvent.pageX; drag.current.y0 = e.nativeEvent.pageY; return false; },
    onMoveShouldSetResponder: (e: GestureResponderEvent) => {
      const dx = Math.abs(moved(e)), dy = Math.abs(e.nativeEvent.pageY - drag.current.y0);
      return dx > 4 && dx > dy * 1.2;
    },
    onResponderTerminationRequest: () => false,
    onResponderGrant: (e: GestureResponderEvent) => { drag.current.base = value - moved(e) / span; drag.current.last = value; },
    onResponderMove: (e: GestureResponderEvent) => {
      const v = clamp(drag.current.base + moved(e) / span);
      if (v !== drag.current.last) { drag.current.last = v; onChange(v); }
    },
    onResponderRelease: () => onDone?.(drag.current.last),
    onResponderTerminate: () => onDone?.(drag.current.last),
  };

  const step = (d: number) => { const v = clamp(Math.round((value + d) * 20) / 20); onChange(v); onDone?.(v); };
  const x = clamp(value) * span;

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: readout ?? `${Math.round(value * 100)}%` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 0.05 : -0.05)}
      style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Txt v="subhead">{label}</Txt>
        {readout ? <Txt v="footnote" color={t.text2} style={{ fontVariant: ['tabular-nums'] }}>{readout}</Txt> : null}
      </View>
      <View {...touch} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 36, justifyContent: 'center' }}>
        <View pointerEvents="none" style={{ height: 4, marginHorizontal: THUMB / 2, borderRadius: 2, backgroundColor: t.fill, overflow: 'hidden' }}>
          <View style={{ width: x, height: 4, backgroundColor: t.text }} />
        </View>
        {w > 0 && (
          <View pointerEvents="none"
            style={{ position: 'absolute', left: x, width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: '#FFFDF9',
              borderWidth: 0.5, borderColor: 'rgba(40,32,20,0.10)', boxShadow: '0 2px 8px rgba(40,32,20,0.20)' }} />
        )}
      </View>
    </View>
  );
}
