/**
 * Splits a single oversized block into pieces <= `maxPieceSize`, preferring
 * sentence or whitespace boundaries so words are not cut in half.
 */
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

    // 1. Prefer ending on a sentence boundary or newline near the end of the window
    const sentenceMatch = window.match(/[\s\S]*([.!?]\s|\n)/);
    if (sentenceMatch && sentenceMatch.index !== undefined) {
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
    }

    // 2. Otherwise fall back to the last space in the window
    if (splitAt === -1) {
      const lastSpace = window.lastIndexOf(' ');
      if (lastSpace >= Math.floor(maxPieceSize * 0.3)) {
        splitAt = lastSpace;
      }
    }

    // 3. Hard cut only if there is a single huge unbreakable token (e.g. long URL)
    if (splitAt <= 0) {
      splitAt = maxPieceSize;
    }

    const slice = block.slice(cursor, cursor + splitAt).trim();
    if (slice) {
      pieces.push(slice);
    }

    // Advance strictly forward past any whitespace at the split boundary
    cursor += splitAt;
    while (cursor < block.length && /\s/.test(block[cursor])) {
      cursor += 1;
    }
  }

  return pieces;
}

/**
 * Extracts up to `overlap` trailing characters from `chunk` while snapping
 * forward to a word boundary so the overlap prefix starts on a clean word.
 */
function extractOverlapTail(chunk, overlap) {
  if (overlap <= 0 || chunk.length === 0) {
    return '';
  }
  if (chunk.length <= overlap) {
    return chunk.trim();
  }

  const rawTail = chunk.slice(-overlap);
  const firstSpace = rawTail.search(/\s/);
  if (firstSpace > 0 && firstSpace < rawTail.length - 1) {
    return rawTail.slice(firstSpace + 1).trim();
  }
  return rawTail.trim();
}

/**
 * Splits a Markdown runbook or postmortem into overlapping, retrieval-friendly chunks.
 *
 * WHY CHUNK + OVERLAP FOR RAG & FULL-TEXT SEARCH?
 * 1. Precision: Storing an entire 10-page runbook in one row dilutes both keyword
 *    ranking (ts_rank_cd) and vector embeddings, and wastes LLM context tokens.
 * 2. Context Continuity: Adding ~100 characters of overlap carries section headings
 *    or error codes across adjacent chunks so critical instructions aren't severed
 *    right at a chunk boundary.
 */
export function chunkMarkdownText(text, { maxChunkSize = 600, overlap = 100 } = {}) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }

  const safeMax = Math.max(100, Number(maxChunkSize) || 600);
  const safeOverlap = Math.min(Math.max(0, Number(overlap) || 0), Math.floor(safeMax / 2));
  // Reserve space for overlap + "\n\n" separator so combining overlap + next block
  // stays within safeMax.
  const maxSegmentSize = Math.max(50, safeMax - safeOverlap - 2);

  // Split first on Markdown heading boundaries or blank lines so logical sections stay intact.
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

    // Flush the completed chunk and carry trailing overlap context into the next chunk.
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
