import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Linking, Platform, Text, View, type TextProps, type TextStyle } from 'react-native';
import { fileMark, inlineText, readingBlocks, webAddress, type Block, type ReadingTarget } from './reading';
import { useTheme, useWorkspace } from './session';
import { Icon, Notice, TextAction, usePalette } from './ui';
import { canShareFiles, shareAttachment } from './attachments';

type Target = ReadingTarget & {
  highlight: TextStyle;
  body: React.RefObject<React.ComponentRef<typeof View> | null>;
  top: { readonly current: number };
  onJump: (y: number) => void;
};

function marked(text: string, target?: Target, offset = 0) {
  if (!target || target.start >= offset + text.length || target.end <= offset) return text;
  const start = Math.max(0, target.start - offset), end = target.end - offset;
  return <>{text.slice(0, start)}<Text style={target.highlight}>{text.slice(start, end)}</Text>{text.slice(end)}</>;
}

// Reuse the active paragraph's line breaks. Moving the highlight within it
// doesn't change its dimensions, so native may not send another layout event.
function ActiveText({ target, ...props }: TextProps & { target: Target }) {
  const ref = useRef<React.ComponentRef<typeof Text>>(null);
  const [lines, setLines] = useState<{ start: number; y: number }[]>([]);
  useLayoutEffect(() => {
    const node = ref.current, body = target.body.current;
    if (!node || !body || !lines.length) return;
    let active = true;
    let y = 0;
    for (const line of lines) {
      if (line.start > target.start) break;
      y = line.y;
    }
    node.measureLayout(body, (_, paragraph) => {
      if (!active) return;
      target.onJump(target.top.current + paragraph + y);
      if ('title' in target) {
        if (props.accessibilityRole === 'header') AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
        else AccessibilityInfo.announceForAccessibility(target.title);
      }
    });
    return () => { active = false; };
  }, [target, lines, props.accessibilityRole]);
  return <Text ref={ref} selectable {...props} onTextLayout={({ nativeEvent }) => {
    // Keep offsets only for the indexed prefix, not a second copy of the text.
    const positions = [];
    let start = 0;
    for (const line of nativeEvent.lines) {
      positions.push({ start, y: line.y });
      // Native line text can include or omit the hard break.
      start += line.text.replace(/\r?\n$|\r$/, '').length;
      if (target.text[start] === '\r') start++;
      if (target.text[start] === '\n') start++;
      if (start >= target.text.length) break;
    }
    setLines(positions);
  }} />;
}

function PageText({ target, ...props }: TextProps & { target?: Target }) {
  return target ? <ActiveText target={target} {...props} /> : <Text selectable {...props} />;
}

function Attachment({ name, href, target }: { name: string; href: string; target?: Target }) {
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
        <PageText target={target} style={[s.subject, { flex: 1 }]}>{marked(name, target)}</PageText>
      </View>
      {canShareFiles(session) && <TextAction label={busy ? 'Preparing file…' : 'Share file'}
        accessibilityLabel={(busy ? 'Preparing file, ' : 'Share file, ') + name}
        icon="square.and.arrow.up" disabled={busy} onPress={share} />}
    </View>
    {!!error && <Notice error>{error}</Notice>}
  </View>;
}

const Paragraph = memo(function Paragraph({ line, target }: {
  line: Extract<Block, { type: 'heading' | 'paragraph' }>; target?: Target;
}) {
  const s = useTheme();
  const heading = line.type === 'heading';
  const part = line.content?.length === 1 ? line.content[0] : undefined;
  const link = !heading && part && !part.marks?.length && webAddress(part.text);
  if (part && link) return <View style={[s.bar, { flexWrap: 'wrap' }]}>
    <PageText target={target} style={[s.body, { flexBasis: 156, flexGrow: 1 }]}>{marked(part.text, target)}</PageText>
    <TextAction label="Open link" accessibilityLabel={'Open link, ' + part.text.trim()} link onPress={() => Linking.openURL(link.href).catch(() =>
      Alert.alert('Could not open this link', 'Copy the address and open it in your browser.'))} />
  </View>;
  let offset = 0;
  return <PageText target={target} accessibilityRole={heading ? 'header' : 'text'}
    style={heading ? [s.title, { marginTop: 0, fontSize: line.attrs?.level === 1 ? 23 : 20 }] : s.body}>
    {line.content?.map((part, i) => {
      const value = inlineText(part);
      const text = marked(value, target, offset);
      offset += value.length;
      if (!part.marks?.length) return <Fragment key={i}>{text}</Fragment>;
      if (part.marks.some(fileMark))
        return <Text key={i} style={s.subject}>{text}</Text>;
      const marks = part.marks.map(mark => mark.type);
      return <Text key={i} style={{
        fontWeight: marks.includes('bold') ? '700' : undefined,
        fontStyle: marks.includes('italic') ? 'italic' : undefined,
        textDecorationLine: marks.includes('strike') ? 'line-through' : undefined,
        fontFamily: marks.includes('code') ? Platform.select({ ios: 'Menlo', android: 'monospace' }) : undefined,
      }}>{text}</Text>;
    })}
  </PageText>;
});

const Section = memo(function Section({ block, target }: { block: Block; target?: Target }) {
  const s = useTheme(), p = usePalette();
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return <Paragraph line={block} target={target} />;
    case 'blockquote':
      return <View style={{ gap: 8, borderLeftWidth: 3, borderColor: p.accent, paddingLeft: 14 }}>
        {block.content.map((line, i) => <Paragraph key={i} line={line} target={target?.line === i ? target : undefined} />)}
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
              {item.content.map((line, j) => <Paragraph key={j} line={line}
                target={target?.item === i && target.line === j ? target : undefined} />)}
            </View>
          </View>;
        })}
      </View>;
  }
});

export const PageBody = memo(function PageBody({ content, text, files = false, reading, target, onJump }: {
  content?: unknown; text: string; files?: boolean;
  reading?: { blocks?: Block[] }; target?: ReadingTarget; onJump?: (y: number) => void;
}) {
  const s = useTheme(), p = usePalette();
  const blocks = useMemo(() => reading ? reading.blocks : readingBlocks(content), [content, reading]);
  const body = useRef<React.ComponentRef<typeof View>>(null);
  const top = useRef(0);
  const active: Target | undefined = target && onJump && {
    ...target, body, top, onJump, highlight: { backgroundColor: p.accent, color: s.screen.backgroundColor },
  };
  if (!blocks && !reading) return <Text selectable style={text ? s.body : s.note}>{text || 'This page is empty.'}</Text>;
  return <View ref={body} collapsable={false} style={{ gap: 18 }}
    onLayout={event => { top.current = event.nativeEvent.layout.y; }}>
    {!blocks ? <PageText target={active} style={text ? s.body : s.note}>
      {marked(text || 'This page is empty.', active)}
    </PageText> : blocks.map((block, i) => {
      const focus = active?.block === i ? active : undefined;
      const part = files && block.type === 'paragraph' && block.content?.length === 1 ? block.content[0] : undefined;
      const href = part?.marks?.find(fileMark)?.attrs?.href;
      return part && href ? <Attachment key={i} name={part.text} href={href} target={focus} />
        : <Section key={i} block={block} target={focus} />;
    })}
  </View>;
});
