// Project a blocked AC input back toward the mains. Each gap between cards
// offers a vertical drop without adding length. Try the closest one first.
export function acDropColumns(sourceX: number, targetX: number, cards: { x: number; width: number }[], gap: number) {
  // Clearance is for detours only. Don't add two bends to an already clear drop.
  if (!cards.some(card => targetX >= card.x && targetX <= card.x + card.width)) return [];
  const side = targetX < sourceX ? -1 : 1;
  const spans = cards.map(card => {
    const near = side > 0 ? card.x : -(card.x + card.width);
    return { start: near - gap, end: near + card.width + gap };
  }).sort((a, b) => a.start - b.start);
  const columns: number[] = [];
  let edge = side * sourceX;
  for (const { start, end } of spans) {
    if (start >= side * targetX) break;
    if (start > edge) columns.push(side * start);
    edge = Math.max(edge, end);
  }
  return columns.reverse();
}
