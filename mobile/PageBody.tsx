import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Platform, Text, View } from 'react-native';
import { fileMark, readingBlocks, webAddress, type Block } from './reading';
import { useTheme, useWorkspace } from './session';
import { Icon, Notice, TextAction, usePalette } from './ui';
import { canShareFiles, shareAttachment } from './attachments';

function Attachment({ name, href }: { name: string; href: string }) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => () => active.current?.abort(), []);
  async function share() {
    if (active.current) return;
    const controller = active.current = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    setBusy(true);
    fail('');
    try {
      fail(await shareAttachment(session, space.id, href, controller.signal) ?? '');
    } catch {
      fail('Could not share this file. Check your connection and try again.');
    } finally {
      clearTimeout(timer);
      active.current = null;
      setBusy(false);
    }
  }
  return <View>
    <View style={[s.bar, { flexWrap: 'wrap' }]}>
      <View style={[s.bar, { flexGrow: 1, flexBasis: 165 }]}>
        <Icon name="paperclip" color={s.note.color} />
        <Text selectable style={[s.subject, { flex: 1 }]}>{name}</Text>
      </View>
      {canShareFiles(session) && <TextAction label={busy ? 'Preparing file…' : 'Share file'}
        accessibilityLabel={(busy ? 'Preparing file, ' : 'Share file, ') + name}
        icon="square.and.arrow.up" disabled={busy} onPress={share} />}
    </View>
    {!!error && <Notice error>{error}</Notice>}
  </View>;
}

function Paragraph({ line }: { line: Extract<Block, { type: 'heading' | 'paragraph' }> }) {
  const s = useTheme();
  const heading = line.type === 'heading';
  const part = line.content?.length === 1 ? line.content[0] : undefined;
  const link = !heading && part && !part.marks?.length && webAddress(part.text);
  if (part && link) return <View style={[s.bar, { flexWrap: 'wrap' }]}>
    <Text selectable style={[s.body, { flexBasis: 156, flexGrow: 1 }]}>{part.text}</Text>
    <TextAction label="Open link" accessibilityLabel={'Open link, ' + part.text.trim()} link onPress={() => Linking.openURL(link.href).catch(() =>
      Alert.alert('Could not open this link', 'Copy the address and open it in your browser.'))} />
  </View>;
  return <Text selectable accessibilityRole={heading ? 'header' : 'text'}
    style={heading ? [s.title, { marginTop: 0, fontSize: line.attrs?.level === 1 ? 23 : 20 }] : s.body}>
    {line.content?.map((part, i) => {
      if (!part.marks?.length) return <Fragment key={i}>{part.text}</Fragment>;
      if (part.marks.some(fileMark))
        return <Text key={i} style={s.subject}>Attachment · {part.text}</Text>;
      const marks = part.marks.map(mark => mark.type);
      return <Text key={i} style={{
        fontWeight: marks.includes('bold') ? '700' : undefined,
        fontStyle: marks.includes('italic') ? 'italic' : undefined,
        textDecorationLine: marks.includes('strike') ? 'line-through' : undefined,
        fontFamily: marks.includes('code') ? Platform.select({ ios: 'Menlo', android: 'monospace' }) : undefined,
      }}>{part.text}</Text>;
    })}
  </Text>;
}

function Section({ block }: { block: Block }) {
  const s = useTheme(), p = usePalette();
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return <Paragraph line={block} />;
    case 'blockquote':
      return <View style={{ gap: 8, borderLeftWidth: 3, borderColor: p.accent, paddingLeft: 14 }}>
        {block.content.map((line, i) => <Paragraph key={i} line={line} />)}
      </View>;
    default:
      return <View style={{ gap: 9 }}>
        {block.content.map((item, i) => {
          const task = block.type === 'taskList';
          const checked = item.attrs?.checked;
          return <View key={i} style={{ flexDirection: 'row', gap: 9, alignItems: 'flex-start' }}>
            {task ? <View accessible accessibilityLabel={checked ? 'Checked' : 'Unchecked'} style={{ paddingTop: 2 }}>
              <Icon name={checked ? 'checkmark.square' : 'square'} color={checked ? p.green : s.note.color} />
            </View> : <Text style={[s.body, { minWidth: 20, textAlign: 'center' }]}>
              {block.type === 'orderedList' ? (block.attrs?.start ?? 1) + i + '.' : '•'}
            </Text>}
            <View style={{ flex: 1, gap: 6 }}>
              {item.content.map((line, j) => <Paragraph key={j} line={line} />)}
            </View>
          </View>;
        })}
      </View>;
  }
}

export function PageBody({ content, text, files = false }: { content?: unknown; text: string; files?: boolean }) {
  const s = useTheme();
  const blocks = useMemo(() => readingBlocks(content), [content]);
  if (!blocks) return <Text selectable style={text ? s.body : s.note}>{text || 'This page is empty.'}</Text>;
  return <View style={{ gap: 18 }}>
    {blocks.map((block, i) => {
      const part = files && block.type === 'paragraph' && block.content?.length === 1 ? block.content[0] : undefined;
      const href = part?.marks?.find(fileMark)?.attrs?.href;
      return part && href ? <Attachment key={i} name={part.text} href={href} /> : <Section key={i} block={block} />;
    })}
  </View>;
}
