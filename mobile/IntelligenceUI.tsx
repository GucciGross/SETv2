import { type ReactNode } from 'react';
import { Alert, Pressable, Text, View, useColorScheme } from 'react-native';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useTheme } from './session';

export function usePalette() {
  const dark = useColorScheme() === 'dark';
  return {
    surface: dark ? '#24221f' : '#ffffff',
    subtle: dark ? '#34312d' : '#edeae4',
    tint: dark ? '#452e20' : '#ffe8d6',
    accent: dark ? '#ffab77' : '#a23e08',
    ink: dark ? '#fff8ef' : '#231d18',
    green: dark ? '#99d6b0' : '#28653f',
  };
}
export function Card({ children, tinted = false }: { children: ReactNode; tinted?: boolean }) {
  const p = usePalette();
  return (
    <View style={{ gap: 10, padding: 16, borderRadius: 20, backgroundColor: tinted ? p.tint : p.surface }}>
      {children}
    </View>
  );
}
export function Action({
  label,
  onPress,
  disabled = false,
  primary = false,
  icon,
  selected = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  icon?: SFSymbol;
  selected?: boolean;
  danger?: boolean;
}) {
  const p = usePalette();
  const color = primary ? '#fff' : danger ? '#c84b3a' : p.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        borderRadius: 13,
        backgroundColor: primary ? '#a6410e' : selected ? p.tint : p.subtle,
        paddingHorizontal: 12,
        paddingVertical: 9,
        opacity: disabled ? 0.48 : pressed ? 0.7 : 1,
      })}
    >
      {icon && <SymbolView name={icon} tintColor={color} size={17} />}
      <Text style={{ fontSize: 15, fontWeight: '600', color, flexShrink: 1, textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Label({ children }: { children: ReactNode }) {
  const s = useTheme();
  return (
    <Text
      style={[s.note, { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1.1 }]}
    >
      {children}
    </Text>
  );
}
export function Wrap({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>;
}
export function confirmAction(
  title: string,
  message: string,
  action: string,
  run: () => void,
  danger = false,
) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: danger ? 'destructive' : 'default', onPress: run },
  ]);
}
