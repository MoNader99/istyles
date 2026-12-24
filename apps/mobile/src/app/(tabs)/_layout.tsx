import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { Platform } from 'react-native';
import { COUPLE } from '../../features/couple/use-couple';
import { couple } from '../../core/services';
import { Icon, type SymbolName } from '../../ui/kit';
import { useLayout, useTheme } from '../../ui/theme';

const TABS: { name: string; title: string; sf: SymbolName; sfOn: SymbolName; md: string }[] = [
  { name: 'today', title: 'Today', sf: 'sparkles', sfOn: 'sparkles', md: 'auto_awesome' },
  { name: 'closet', title: 'Closet', sf: 'hanger', sfOn: 'hanger', md: 'checkroom' },
  { name: 'tryon', title: 'Try on', sf: 'person.crop.rectangle', sfOn: 'person.crop.rectangle.fill', md: 'accessibility_new' },
  { name: 'couple', title: 'Couple', sf: 'person.2', sfOn: 'person.2.fill', md: 'group' },
];

/**
 * Four places, always in the same order. iPhone: native tab bar. iPad: the iPadOS tab bar that can become a sidebar.
 * Android phone: bottom navigation. Android tablet: Material navigation rail. The Couple tab shows how many looks
 * from your partner wait for an answer.
 */
export default function TabsLayout() {
  const t = useTheme();
  const L = useLayout();
  const status = useQuery({ queryKey: COUPLE, queryFn: couple.status, refetchInterval: 60_000 });
  const pending = status.data?.access ? status.data.pending : 0;

  if (Platform.OS === 'android' && L.tablet) {
    return (
      <Tabs screenOptions={{
        headerShown: false, tabBarPosition: 'left', tabBarVariant: 'material', tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: t.tint, tabBarInactiveTintColor: t.text3, tabBarActiveBackgroundColor: t.fill,
        tabBarStyle: { backgroundColor: t.bgGrouped, borderRightColor: t.separator }, sceneStyle: { backgroundColor: t.bg },
      }}>
        {TABS.map((x) => <Tabs.Screen key={x.name} name={x.name} options={{
          title: x.title, tabBarBadge: x.name === 'couple' && pending ? pending : undefined,
          tabBarIcon: ({ focused, color }) => <Icon name={focused ? x.sfOn : x.sf} size={24} color={color as string} />,
        }} />)}
      </Tabs>
    );
  }

  return (
    <NativeTabs sidebarAdaptable tintColor={t.tint} iconColor={{ default: t.text3, selected: t.tint }} labelStyle={{ selected: { color: t.tint } }}>
      {TABS.map((x) => (
        <NativeTabs.Trigger key={x.name} name={x.name}>
          <NativeTabs.Trigger.Icon sf={{ default: x.sf as never, selected: x.sfOn as never }} md={x.md as never} />
          <NativeTabs.Trigger.Label>{x.title}</NativeTabs.Trigger.Label>
          {x.name === 'couple' && <NativeTabs.Trigger.Badge hidden={!pending} selectedBackgroundColor={t.brand}>{pending ? String(pending) : undefined}</NativeTabs.Trigger.Badge>}
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
