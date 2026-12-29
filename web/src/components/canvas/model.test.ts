import { describe, expect, it } from 'vitest';
import { colorStudy, connector, fit, frameBox, intersects, linkedView, openSpot, pageCards, putItem, remove, reorder, zoom, type Snapshot } from './model';

const empty: Snapshot = { version: 0, board: { format: 1, frames: [], objects: [], links: [] } };
const pages = [{ id: 'a', title: 'Color', icon: null }, { id: 'b', title: 'Light', icon: null }];

describe('canvas', () => {
  it('stops connectors before text and follows curved outlines on the diagonal', () => {
    const text = { id:'label', kind:'text' as const, text:'Read this', size:18, color:'#006600', x:0, y:0, width:100, height:50 };
    expect(connector(text,{...text, x:200})).toEqual({ x1:104, y1:25, x2:196, y2:25 });
    expect(connector(text,{...text, y:51})!.y2).toBeGreaterThan(50);
    expect(connector(text,{...text, x:50})).toBeNull();
    expect(connector(text,text)).toBeNull();
    const circle = { ...text, kind:'ellipse' as const, height:100 };
    expect(connector(circle,{...circle,x:200,y:200})!.x1).toBeCloseTo(50+54/Math.sqrt(2));
  });
  it('wraps loose pages on phones without moving placed cards or obscuring them with new text', () => {
    const cards = pageCards([...pages, { ...pages[0], id: 'c' }], empty, null, 2);
    expect(cards[2].x).toBe(cards[0].x);
    expect(cards[2].y).toBeGreaterThan(cards[0].y);
    const box = { x: 20, y: 10, width: 320, height: 160 };
    const placed = { ...box, ...openSpot(box, cards) };
    expect(cards.some(card => intersects(placed, card))).toBe(false);
    expect(openSpot(placed, cards)).toEqual({ x: placed.x, y: placed.y });
    expect(cards[0].y).toBe(0);
  });

  it('applies only legacy coordinates after the graph arrives and respects saved placements', () => {
    const legacy = JSON.stringify({ a: { x: 55, y: -20, kind: 'image', fileId: 'other' }, b: { x: '20%', y: null } });
    const [a, b] = pageCards(pages, empty, legacy);
    expect(a).toMatchObject({ x: 55, y: -20, kind: 'page', pageId: 'a' });
    expect(a).not.toHaveProperty('fileId');
    expect(b).toEqual(pageCards(pages, empty, 'broken')[1]);
    const board = putItem(empty.board, { ...a, x: -100 });
    expect(pageCards(pages, { version: 1, board }, legacy).map(o => o.id)).toEqual(['b']);
    expect(board.objects[0].x).toBe(-100);
  });

  it('opens a linked object in the smallest readable frame without shrinking it on phones', () => {
    const card = { x: 432, y: 178, width: 248, height: 106 };
    const frame = { id: 'visit', x: 0, y: 0, width: 720, title: 'Sample intake', notes: '' };
    const nested = [{ ...frame, id: 'outer', width: 1400 }, frame];
    expect(linkedView(card, nested, 838, 720)).toEqual(fit(frameBox(frame), 838, 720));
    expect(linkedView(card, nested, 390, 360)).toEqual(fit(card, 390, 360));
    const edge = { ...card, x: -15 };
    expect(linkedView(edge, nested, 838, 720)).toEqual(fit(edge, 838, 720));
  });

  it('keeps the point under the cursor stationary when zooming', () => {
    const pivot = { x: 81, y: 42 };
    const view = zoom({ x: 11, y: -12, k: 1 }, pivot, 1.25);
    expect((pivot.x - view.x) / view.k).toBe(70);
    expect((pivot.y - view.y) / view.k).toBe(54);
  });

  it('changes presentation order independently of the underlying composition', () => {
    const board = colorStudy();
    const [a, b] = board.frames;
    expect(reorder(board.frames, a.id, 1)).toEqual([b, a]);
    expect(board.frames).toEqual([a, b]);
    expect(remove(board, a.id).objects).toEqual(board.objects);
    expect(board.objects.every(o => intersects(o, frameBox(a)) !== intersects(o, frameBox(b)))).toBe(true);
    const view = fit(frameBox(b), 320, 340);
    expect(view.x + b.x * view.k).toBe(40);
    expect(view.x + (b.x + b.width) * view.k).toBe(280);
  });

  it('removes dangling connectors without modifying the prior undo state', () => {
    const board = colorStudy();
    const [a, b] = board.objects;
    board.links.push({ source: a.id, target: b.id });
    expect(remove(board, b.id).links).toEqual([]);
    expect(board.links).toHaveLength(1);
  });
});
