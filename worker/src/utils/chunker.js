function splitOversizedBlock(block, maxPieceSize) {
  const pieces = [];
  let cursor = 0;

  while (cursor < block.length) {
    if (block.length - cursor <= maxPieceSize) {
      pieces.push(block.slice(cursor).trim());
      break;
    }

    const window = block.slice(cursor, cursor + maxPieceSize + 1);
    let splitAt = -1;

    const candidate = window.lastIndexOf('\n');
    const dotIdx = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('! '),
      window.lastIndexOf('? ')
    );
    const bestBoundary = Math.max(candidate, dotIdx >= 0 ? dotIdx + 1 : -1);
    if (bestBoundary >= Math.floor(maxPieceSize * 0.4)) {
      splitAt = bestBoundary;
    }

    if (splitAt === -1) {
      const lastSpace = window.lastIndexOf(' ');
      if (lastSpace >= Math.floor(maxPieceSize * 0.3)) {
        splitAt = lastSpace;
      }
    }

    if (splitAt <= 0) {
      splitAt = maxPieceSize;
    }

    const slice = block.slice(cursor, cursor + splitAt).trim();
    if (slice) {
      pieces.push(slice);
    }

    cursor += splitAt;
    while (cursor < block.length && /\s/.test(block[cursor])) {
      cursor += 1;
    }
  }

  return pieces;
}

function extractOverlapTail(chunk, overlap) {
  if (overlap <= 0 || chunk.length === 0) return '';
  if (chunk.length <= overlap) return chunk.trim();

  const rawTail = chunk.slice(-overlap);
  const firstSpace = rawTail.search(/\s/);
  if (firstSpace > 0 && firstSpace < rawTail.length - 1) {
    return rawTail.slice(firstSpace + 1).trim();
  }
  return rawTail.trim();
}

/**
 * Splits Markdown postmortems into overlapping chunks ready for TSVECTOR + 384d pgvector indexing.
 */
export function chunkMarkdownText(text, { maxChunkSize = 600, overlap = 100 } = {}) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const safeMax = Math.max(100, Number(maxChunkSize) || 600);
  const safeOverlap = Math.min(Math.max(0, Number(overlap) || 0), Math.floor(safeMax / 2));
  const maxSegmentSize = Math.max(50, safeMax - safeOverlap - 2);

  const rawBlocks = normalized
    .split(/\n{2,}|\n(?=#{1,6}\s)/)
    .map((part) => part.trim())
    .filter(Boolean);

  const segments = [];
  for (const block of rawBlocks) {
    if (block.length <= maxSegmentSize) {
      segments.push(block);
    } else {
      segments.push(...splitOversizedBlock(block, maxSegmentSize));
    }
  }

  const chunks = [];
  let currentChunk = '';

  for (const segment of segments) {
    if (!currentChunk) {
      currentChunk = segment;
      continue;
    }
    if (currentChunk.length + 2 + segment.length <= safeMax) {
      currentChunk = `${currentChunk}\n\n${segment}`;
      continue;
    }
    chunks.push(currentChunk);
    const tail = extractOverlapTail(currentChunk, safeOverlap);
    currentChunk =
      tail && tail.length + 2 + segment.length <= safeMax
        ? `${tail}\n\n${segment}`
        : segment;
  }

  if (currentChunk) {
    chunks.push(currentChunk);
  }
  return chunks;
}
