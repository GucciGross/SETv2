import { type ComponentPropsWithRef, type ReactNode } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View, useColorScheme, useWindowDimensions } from 'react-native';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useTheme } from './session';

// SF Symbols on iOS and their Material equivalents in native Android previews.
const material = {
  'arrow.clockwise': 'refresh', 'arrow.up.right': 'open_in_new', checkmark: 'check',
  'checkmark.circle': 'check_circle', 'chevron.right': 'chevron_right', cpu: 'memory',
  'doc.text': 'description', 'doc.text.magnifyingglass': 'find_in_page', 'doc.badge.plus': 'post_add',
  'exclamationmark.circle': 'error', 'person.2': 'group', 'person.crop.circle': 'account_circle',
  'icloud.slash': 'cloud_off', 'keyboard': 'keyboard', 'lock': 'lock', magnifyingglass: 'search',
  'keyboard.chevron.compact.down': 'keyboard_hide',
  paperclip: 'attach_file', 'pencil': 'edit', 'qrcode.viewfinder': 'qr_code_scanner',
  'slider.horizontal.3': 'tune', sparkles: 'auto_awesome', 'square.and.arrow.up': 'share',
  'xmark.circle.fill': 'cancel', 'xmark': 'close', 'checkmark.square': 'check_box',
  square: 'check_box_outline_blank', clock: 'schedule', 'arrow.triangle.2.circlepath': 'sync',
  'book': 'menu_book', 'tray': 'inbox', 'arrow.right': 'arrow_forward',
} satisfies Partial<Record<SFSymbol, AndroidSymbol>>;
type Glyph = keyof typeof material;

export function Icon({ name, color, size = 20 }: { name: Glyph; color: string; size?: number }) {
  // Android draws a scaled text glyph inside a fixed-size SymbolView.
  const { fontScale } = useWindowDimensions();
  const box = Math.ceil(size * fontScale);
  return <SymbolView name={{ ios: name, android: material[name] }} tintColor={color} size={size}
    style={Platform.OS === 'android' ? { width: box, height: box } : undefined}
    accessible={false} importantForAccessibility="no-hide-descendants" />;
}

export function usePalette() {
  const dark = useColorScheme() === 'dark';
  return {
    surface: dark ? '#24221f' : '#ffffff',
    subtle: dark ? '#34312d' : '#edeae4',
    tint: dark ? '#452e20' : '#ffe8d6',
    accent: dark ? '#ffab77' : '#a23e08',
    ink: dark ? '#fff8ef' : '#231d18',
    danger: dark ? '#ff9f95' : '#ac2d21',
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
  icon?: Glyph;
  selected?: boolean;
  danger?: boolean;
}) {
  const p = usePalette();
  const color = primary ? '#fff' : danger ? p.danger : p.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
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
      {icon && <Icon name={icon} color={color} size={17} />}
      <Text style={{ fontSize: 16, fontWeight: '600', color, flexShrink: 1, textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}
export function TextAction({ label, accessibilityLabel, onPress, disabled, icon, danger, link }: {
  label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; icon?: Glyph; danger?: boolean; link?: boolean;
}) {
  const p = usePalette();
  const color = danger ? p.danger : p.accent;
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole={link ? 'link' : 'button'}
    accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }}
    style={({ pressed }) => ({ minHeight: 48, flexShrink: 1, alignItems: 'center', flexDirection: 'row',
      gap: 7, paddingVertical: 8, opacity: disabled ? 0.48 : pressed ? 0.62 : 1 })}>
    {icon && <Icon name={icon} color={color} size={19} />}
    <Text style={{ fontSize: 16, fontWeight: '600', color, flexShrink: 1 }}>{label}</Text>
    {link && <Icon name="arrow.up.right" color={color} size={16} />}
  </Pressable>;
}

export function IconButton({ label, name, onPress, disabled }: {
  label: string; name: Glyph; onPress: () => void; disabled?: boolean;
}) {
  const p = usePalette();
  return <Pressable onPress={onPress} accessibilityLabel={label} accessibilityRole="button"
    accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    style={({ pressed }) => ({ alignItems: 'center', justifyContent: 'center', width: 48, height: 48,
      borderRadius: 12, backgroundColor: pressed ? p.subtle : 'transparent', opacity: disabled ? 0.45 : 1 })}>
    <Icon name={name} color={p.accent} size={22} />
  </Pressable>;
}

export function Notice({ children, error = false, busy, icon }: {
  children: ReactNode; error?: boolean; busy?: boolean; icon?: Glyph;
}) {
  const s = useTheme(), p = usePalette();
  const color = error ? p.danger : s.note.color;
  return <View style={{ flexDirection: 'row', gap: 8, paddingVertical: 6, alignItems: 'flex-start' }}>
    {busy ? <ActivityIndicator color={p.accent} size="small" /> :
      (icon || error) && <Icon name={icon ?? 'exclamationmark.circle'} color={color} size={19} />}
    <Text accessibilityRole={error ? 'alert' : 'text'} accessibilityLiveRegion="polite"
      style={[s.note, { color, flex: 1 }]}>{children}</Text>
  </View>;
}

// iOS adjusts the scroll insets itself. In an edge-to-edge Android window
// the layout can extend behind the keyboard, including inside a page sheet.
export function WritingScroll(props: ComponentPropsWithRef<typeof ScrollView>) {
  return <KeyboardAvoidingView enabled={Platform.OS === 'android'} behavior="padding" style={{ flex: 1 }}>
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'none'} {...props} />
  </KeyboardAvoidingView>;
}

export function Header({ title, workspace, children }: {
  title: string; workspace: string; children?: ReactNode;
}) {
  const s = useTheme();
  return <View style={{ gap: 3, paddingBottom: 10 }}>
    <Text style={s.note}>{workspace}</Text>
    <View style={s.bar}>
      <Text accessibilityRole="header" style={[s.heading, { flex: 1 }]}>{title}</Text>
      {children}
    </View>
  </View>;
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
