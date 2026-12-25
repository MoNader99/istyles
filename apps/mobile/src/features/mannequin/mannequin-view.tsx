import { useEffect, useRef, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { Backdrop, PoseId, Shape, ViewerCommand, ViewerEvent, WornPiece } from '@istyles/mannequin';
import { API_URL } from '../../core/config';
import { Btn, Spinner, Txt } from '../../ui/kit';
import { STUDIO, space, useTheme } from '../../ui/theme';

const PAGE = `${API_URL}/mannequin/`;

/**
 * The 3D mannequin (packages/mannequin's viewer page, served by the API), shaped, posed and dressed live. No AI: the
 * pieces are the user's own product photos. Drag to turn it round. The page only ever gets the pieces it is given.
 */
export function MannequinView({ shape, pose, pieces, backdrop = 'studio', dressing, style, testID }: {
  shape: Shape; pose: PoseId; pieces: WornPiece[]; backdrop?: Backdrop; dressing?: boolean; style?: StyleProp<ViewStyle>; testID?: string;
}) {
  const t = useTheme();
  const ref = useRef<WebView<object>>(null); // the typings' default props type reduces to never
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // pieces the page left off: their picture shows a person wearing them, or another piece too
  const [unworn, setUnworn] = useState<string[]>([]);
  // The first load starts on the right body and pose; later changes go as commands, so the page never reloads.
  const [uri] = useState(() => `${PAGE}viewer.html?base=${shape.base}&pose=${pose}&backdrop=${backdrop}`);
  const send = (c: ViewerCommand) => ref.current?.postMessage(JSON.stringify(c));

  useEffect(() => { if (ready) send({ type: 'shape', shape }); }, [ready, shape]);
  useEffect(() => { if (ready) send({ type: 'pose', pose }); }, [ready, pose]);
  useEffect(() => { if (ready) send({ type: 'outfit', pieces }); }, [ready, pieces]);
  useEffect(() => { if (ready) send({ type: 'view', backdrop }); }, [ready, backdrop]);

  const onMessage = (e: WebViewMessageEvent) => {
    let m: ViewerEvent;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'ready') { setReady(true); setFailed(false); }
    if (m.type === 'error' && !ready) setFailed(true);
    if (m.type === 'unworn') setUnworn(Array.isArray(m.ids) ? m.ids : []);
  };
  const left = unworn.filter((id) => pieces.some((p) => p.id === id)).length;
  const retry = () => { setFailed(false); setReady(false); ref.current?.reload(); };

  return (
    <View testID={testID} style={[{ backgroundColor: STUDIO, overflow: 'hidden' }, style]}>
      <WebView<object>
        ref={ref}
        source={{ uri }}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(r: WebViewNavigation) => r.url.startsWith(PAGE) || r.url === 'about:blank'}
        onError={() => setFailed(true)}
        onHttpError={() => setFailed(true)}
        onContentProcessDidTerminate={retry}
        onRenderProcessGone={retry}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        allowsLinkPreview={false}
        allowsBackForwardNavigationGestures={false}
        textInteractionEnabled={false}
        dataDetectorTypes="none"
        setSupportMultipleWindows={false}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        webviewDebuggingEnabled={__DEV__}
        style={{ flex: 1, backgroundColor: 'transparent', opacity: ready ? 1 : 0 }}
        containerStyle={{ backgroundColor: 'transparent' }}
      />
      {!ready && (
        <Animated.View exiting={FadeOut.duration(300)} pointerEvents={failed ? 'auto' : 'none'}
          style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', gap: space.m, padding: 32 }}>
          {failed ? <>
            <Txt v="subhead" color={t.text2} style={{ textAlign: 'center' }}>The mannequin didn’t load.</Txt>
            <Btn size="m" kind="secondary" title="Try again" icon="arrow.clockwise" onPress={retry} testID="mannequin-retry" />
          </> : <>
            <Spinner size={22} color={t.text2} />
            <Txt v="footnote" color={t.text2}>Setting up your mannequin</Txt>
          </>}
        </Animated.View>
      )}
      {ready && !dressing && left > 0 && (
        <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(200)} testID="mannequin-unworn"
          style={{ position: 'absolute', left: 12, top: 12, maxWidth: '72%', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderCurve: 'continuous', backgroundColor: 'rgba(255,253,249,0.92)' }}>
          <Txt v="footnote" color={t.text2} style={{ flexShrink: 1 }}>
            {left === 1 ? 'Left off: not photographed alone' : `${left} left off: not photographed alone`}
          </Txt>
        </Animated.View>
      )}
      {ready && dressing && (
        <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(200)} testID="mannequin-dressing"
          style={{ position: 'absolute', left: 12, bottom: 12, flexDirection: 'row', alignItems: 'center', gap: 8, height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,253,249,0.92)' }}>
          <Spinner size={13} color={t.text2} />
          <Txt v="footnote" color={t.text2}>Dressing</Txt>
        </Animated.View>
      )}
    </View>
  );
}
