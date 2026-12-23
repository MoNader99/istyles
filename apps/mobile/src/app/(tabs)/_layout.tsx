import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { Platform } from 'react-native';
import { Icon, type SymbolName } from '../../ui/kit';
import { useLayout, useTheme } from '../../ui/theme';

const TABS: { name: string; title: string; sf: SymbolName; sfOn: SymbolName; md: string }[] = [
  { name: 'today', title: 'Today', sf: 'sparkles', sfOn: 'sparkles', md: 'auto_awesome' },
  { name: 'closet', title: 'Closet', sf: 'hanger', sfOn: 'hanger', md: 'checkroom' },
  { name: 'outfits', title: 'Outfits', sf: 'square.stack', sfOn: 'square.stack.fill', md: 'layers' },
  { name: 'tryon', title: 'Try On', sf: 'person.crop.rectangle', sfOn: 'person.crop.rectangle.fill', md: 'accessibility_new' },
  { name: 'me', title: 'Me', sf: 'person.crop.circle', sfOn: 'person.crop.circle.fill', md: 'account_circle' },
];

/**
 * iPhone: native tab bar. iPad: the iPadOS tab bar that the user can turn into a sidebar (sidebarAdaptable).
 * Android phone: native bottom navigation. Android tablet: Material navigation rail on the left.
 */
export default function TabsLayout() {
  const t = useTheme();
  const L = useLayout();

  if (Platform.OS === 'android' && L.tablet) {
    return (
      <Tabs screenOptions={{
        headerShown: false, tabBarPosition: 'left', tabBarVariant: 'material', tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: t.tint, tabBarInactiveTintColor: t.text3, tabBarActiveBackgroundColor: t.fill,
        tabBarStyle: { backgroundColor: t.bgGrouped, borderRightColor: t.separator }, sceneStyle: { backgroundColor: t.bg },
      }}>
        {TABS.map((x) => <Tabs.Screen key={x.name} name={x.name} options={{ title: x.title, tabBarIcon: ({ focused, color }) => <Icon name={focused ? x.sfOn : x.sf} size={24} color={color as string} /> }} />)}
      </Tabs>
    );
  }

  return (
    <NativeTabs sidebarAdaptable tintColor={t.tint} iconColor={{ default: t.text3, selected: t.tint }} labelStyle={{ selected: { color: t.tint } }}>
      {TABS.map((x) => (
        <NativeTabs.Trigger key={x.name} name={x.name}>
          <NativeTabs.Trigger.Icon sf={{ default: x.sf as never, selected: x.sfOn as never }} md={x.md as never} />
          <NativeTabs.Trigger.Label>{x.title}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
