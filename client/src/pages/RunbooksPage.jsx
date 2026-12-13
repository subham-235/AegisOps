import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { toast } from 'sonner';
import {
  ArrowUpRight,
  BookOpen,
  Cpu,
  Database,
  FileText,
  FileUp,
  GitMerge,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AnimatedTabs } from '../components/ui/AnimatedTabs.jsx';
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from '../components/ui/ObsidianMediaFrame.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { apiRequest } from '../utils/api.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';

const SAMPLE_DB_RUNBOOK = `# Payment Service Database Troubleshooting Guide

## Overview
The payment-service connects to PostgreSQL through PgBouncer in transaction pooling mode. Under checkout traffic bursts, slow uncommitted queries can saturate the pool and trigger cascading timeouts.

## Diagnosing ERR_POOL_EXHAUSTED
When logs emit ERR_POOL_EXHAUSTED or "remaining connection slots are reserved", inspect PgBouncer before restarting API pods.

### Verification Steps
1. Connect to PgBouncer admin console and run \`SHOW POOLS;\` to inspect \`cl_waiting\` and \`sv_active\`.
2. Query \`pg_stat_activity\` to find long-running queries stuck in \`idle in transaction\`.
3. Check recent deployments for missing \`client.release()\` calls inside \`finally\` blocks.

### Mitigation
Terminate idle-in-transaction backends older than 120 seconds and temporarily raise \`default_pool_size\` in PgBouncer.`;

const RETRIEVAL_MODES = [
  { id: 'hybrid', label: 'Hybrid RRF' },
  { id: 'keyword', label: 'Keyword FTS' },
  { id: 'semantic', label: 'Semantic Vector' },
];

const SAMPLE_PROBES = [
  'ERR_POOL_EXHAUSTED',
  'CircuitBreakerOpenException upstream',
  'remaining connection slots reserved',
  'database pool running out of slots',
];

function extractProbeQuery(sourceTitle) {
  return String(sourceTitle || '')
    .replace(/^Postmortem:\s*/i, '')
    .replace(/[[\]._:]+/g, ' ')
    .replace(/\b(md|markdown|txt)\b/gi, ' ')
    .trim()
    .slice(0, 72);
}

function HighlightedSnippet({ text }) {
  const parts = String(text || '').split(/(\*\*.*?\*\*)/g);
  return (
    <span>
      {parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <mark
              key={idx}
              className="rounded border border-amber-500/35 bg-amber-500/15 px-1 py-0.2 font-semibold text-amber-300"
            >
              {part.slice(2, -2)}
            </mark>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
}

export function RunbooksPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const canUpload = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

  const { rootRef, scrollToSection } = useGsapScrollChoreography();
  const ragMedia = resolveMediaSlot({
    videoStem: 'runbooks-rag',
    imageStem: 'rag-vector-lattice',
    fallbackImage: '/landing-media/rag-vector-lattice.jpg',
  });

  const fileInputRef = useRef(null);
  const [resultsRef] = useAutoAnimate({ duration: 180 });
  const [docsRef] = useAutoAnimate({ duration: 180 });

  const [runbooks, setRunbooks] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);

  // Upload form state
  const [title, setTitle] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [content, setContent] = useState('');
  const [uploading, setUploading] = useState(false);

  // Hybrid RAG search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState('hybrid');
  const [searchServiceId, setSearchServiceId] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState(null);
  const [selectedDocTitle, setSelectedDocTitle] = useState('');

  const loadRunbooksAndServices = useCallback(async () => {
    try {
      setError('');
      const [rbData, svcData] = await Promise.all([
        apiRequest('/api/v1/runbooks'),
        apiRequest('/api/v1/services'),
      ]);
      const loadedRunbooks = rbData.runbooks || [];
      setRunbooks(loadedRunbooks);
      setSelectedDocTitle((prev) => {
        if (prev && loadedRunbooks.some((rb) => rb.sourceTitle === prev)) return prev;
        return loadedRunbooks[0]?.sourceTitle || '';
      });
      setServices(svcData.services || []);
    } catch (err) {
      setError(err.message || 'Failed to load runbooks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRunbooksAndServices();
  }, [loadRunbooksAndServices]);

  const handleInsertSample = () => {
    setTitle('Payment_DB_Runbook.md');
    setContent(SAMPLE_DB_RUNBOOK);
  };

  const handleMarkdownFile = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      setTitle(file.name);
      setContent(text);
      toast.success(`Loaded "${file.name}" into editor`);
    } catch {
      toast.error('Unable to read selected Markdown file');
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    if (!canUpload) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await handleMarkdownFile(file);
    }
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    setError('');
    setUploading(true);
    try {
      const data = await apiRequest('/api/v1/runbooks', {
        method: 'POST',
        body: {
          title,
          serviceId: serviceId || null,
          content,
        },
      });
      toast.success(
        `Indexed "${data.title}" (${data.chunkCount} Hybrid RAG chunks embedded)`
      );
      setTitle('');
      setContent('');
      setServiceId('');
      await loadRunbooksAndServices();
    } catch (err) {
      const msg = err.message || 'Failed to upload runbook';
      setError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  const executeSearch = async (rawQuery, modeToUse, serviceFilter = searchServiceId) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    setError('');
    setSearching(true);
    try {
      const params = new URLSearchParams({
        q: trimmed,
        mode: modeToUse,
        limit: '5',
      });
      if (serviceFilter) {
        params.set('serviceId', serviceFilter);
      }
      const data = await apiRequest(`/api/v1/runbooks/search?${params.toString()}`);
      setSearchResults(data);
    } catch (err) {
      setError(err.message || 'Runbook search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    await executeSearch(searchQuery, searchMode, searchServiceId);
  };

  const handleModeChange = async (nextMode) => {
    setSearchMode(nextMode);
    if (searchQuery.trim() && searchResults) {
      await executeSearch(searchQuery, nextMode, searchServiceId);
    }
  };

  const handleProbeQuery = async (queryText) => {
    setSearchQuery(queryText);
    await executeSearch(queryText, searchMode, searchServiceId);
  };

  const handleDeleteRunbook = async (sourceTitle) => {
    setError('');
    try {
      await apiRequest(`/api/v1/runbooks/${encodeURIComponent(sourceTitle)}`, {
        method: 'DELETE',
      });
      toast.success(`Deleted runbook "${sourceTitle}"`);
      await loadRunbooksAndServices();
    } catch (err) {
      const msg = err.message || 'Failed to delete runbook';
      setError(msg);
      toast.error(msg);
    }
  };

  const totalIndexedChunks = runbooks.reduce((sum, rb) => sum + (Number(rb.chunkCount) || 0), 0);
  const runbookDocs = runbooks.filter((rb) => rb.sourceType !== 'POSTMORTEM');
  const postmortemDocs = runbooks.filter((rb) => rb.sourceType === 'POSTMORTEM');
  const runbookChunks = runbookDocs.reduce((sum, rb) => sum + (Number(rb.chunkCount) || 0), 0);
  const postmortemChunks = postmortemDocs.reduce((sum, rb) => sum + (Number(rb.chunkCount) || 0), 0);
  const postmortemChunkPct =
    totalIndexedChunks > 0 ? Math.round((postmortemChunks / totalIndexedChunks) * 100) : 0;
  const runbookChunkPct = totalIndexedChunks > 0 ? 100 - postmortemChunkPct : 0;
  const avgChunksPerDoc =
    runbooks.length > 0 ? (totalIndexedChunks / runbooks.length).toFixed(1) : '0.0';
  const selectedDoc =
    runbooks.find((rb) => rb.sourceTitle === selectedDocTitle) || runbooks[0] || null;

  return (
    <div ref={rootRef} className="overflow-x-clip">
      {/* Hero RAG Studio Header (.bg-dot-grid) */}
      <section className="bg-dot-grid border-b border-[#27272a]">
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="gsap-hero-item inline-flex items-center gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                <LivePulseBeacon color="indigo" label="HYBRID RAG ENGINE" />
                <span className="h-3 w-px bg-[#27272a]" aria-hidden="true" />
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  TSVECTOR + 384D PGVECTOR (RRF k=60)
                </span>
              </div>

              <div>
                <h1 className="gsap-hero-item text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Runbooks Knowledge Base &amp; Hybrid RAG Studio
                </h1>
                <p className="gsap-hero-item mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                  Chunk operational Markdown guides into PostgreSQL keyword lexemes and local
                  384-dimensional ONNX vector indexes for instant grounded copilot citations.
                </p>
              </div>

              <div className="gsap-hero-item flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('#rag-upload')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Upload Markdown
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#rag-inventory')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Indexed Docs ({runbooks.length})
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#rag-tester')}
                  className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1.5 font-mono-tabular text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20 cursor-pointer"
                >
                  Live Search Tester
                </button>
              </div>
            </div>

            <div className="gsap-hero-item lg:col-span-5">
              <ObsidianMediaFrame
                media={ragMedia}
                chromeLabel={
                  ragMedia.hasVideo
                    ? 'rag // runbooks-rag.mp4'
                    : 'index // tsvector + hnsw lattice'
                }
                badgeSlot={
                  <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-indigo-300">
                    384d ONNX
                  </span>
                }
                alt="Hybrid RAG 384d vector and keyword coordinate lattice"
                footerStats={[
                  { label: 'INDEXED DOCS', value: runbooks.length, accent: 'text-zinc-200' },
                  { label: 'VECTOR CHUNKS', value: totalIndexedChunks, accent: 'text-emerald-400' },
                  { label: 'FUSION MODEL', value: 'RRF k = 60', accent: 'text-indigo-400' },
                ]}
              />
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-5 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column (5 cols): Markdown Dropzone Upload + Document Inventory */}
          <div className="space-y-5 lg:col-span-5">
            <section
              id="rag-upload"
              className="gsap-scrub-section rounded-lg border border-[#27272a] bg-[#111113] p-5"
            >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-100">Upload Markdown Runbook</h2>
              </div>
              {canUpload && (
                <button
                  type="button"
                  onClick={handleInsertSample}
                  className="inline-flex items-center gap-1 rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-1 font-mono-tabular text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20 cursor-pointer"
                >
                  <Sparkles className="h-3 w-3" />
                  Sample Runbook
                </button>
              )}
            </div>

            {!canUpload ? (
              <p className="rounded-md border border-[#27272a] bg-[#09090b] p-4 text-xs text-zinc-400">
                Only <strong className="text-zinc-200">ADMIN</strong> and{' '}
                <strong className="text-zinc-200">RESPONDER</strong> roles can upload runbooks.
              </p>
            ) : (
              <form onSubmit={handleUpload} className="space-y-3">
                {/* Interactive Spring Dropzone */}
                <motion.div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  animate={{ scale: dragOver ? 1.015 : 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-4 py-4 text-center transition-colors ${
                    dragOver
                      ? 'border-emerald-400 bg-emerald-500/10'
                      : 'border-[#27272a] bg-[#09090b] hover:border-[#3f3f46]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.markdown,.txt"
                    className="hidden"
                    onChange={(e) => handleMarkdownFile(e.target.files?.[0])}
                  />
                  <FileUp
                    className={`h-5 w-5 ${dragOver ? 'text-emerald-400' : 'text-zinc-400'}`}
                  />
                  <p className="mt-1.5 text-xs font-medium text-zinc-200">
                    Drop a <code className="font-mono-tabular text-emerald-400">.md</code> file
                    here or click to browse
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-[10px] text-zinc-500">
                    Or edit Markdown content directly below
                  </p>
                </motion.div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-mono-tabular text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                      Document Title
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Payment_DB_Runbook.md"
                      className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-1.5 font-mono-tabular text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-mono-tabular text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                      Service Scope
                    </label>
                    <select
                      value={serviceId}
                      onChange={(e) => setServiceId(e.target.value)}
                      className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#fafafa] focus:outline-none"
                    >
                      <option value="">Organization-wide</option>
                      {services.map((svc) => (
                        <option key={svc.id} value={svc.id}>
                          {svc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-mono-tabular text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                    Markdown Content
                  </label>
                  <textarea
                    required
                    minLength={10}
                    rows={7}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="# Runbook Title&#10;&#10;## Symptoms & Recovery..."
                    className="w-full rounded-md border border-[#27272a] bg-[#09090b] p-3 font-mono-tabular text-xs leading-relaxed text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                  />
                </div>

                <motion.button
                  type="submit"
                  disabled={uploading}
                  whileTap={{ scale: 0.98 }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Chunking &amp; Embedding...
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      Chunk &amp; Save Runbook
                    </>
                  )}
                </motion.button>
              </form>
            )}
          </section>

          {/* Document Inventory */}
          <section
            id="rag-inventory"
            className="gsap-scrub-section rounded-lg border border-[#27272a] bg-[#111113] p-5"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">Indexed Document Inventory</h2>
              <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-400">
                {runbooks.length} docs
              </span>
            </div>

            {loading ? (
              <p className="font-mono-tabular text-xs text-zinc-400">Loading documents...</p>
            ) : runbooks.length === 0 ? (
              <div className="rounded-md border border-dashed border-[#27272a] p-6 text-center font-mono-tabular text-xs text-zinc-500">
                No runbooks indexed yet. Drop a `.md` file or click Sample Runbook above.
              </div>
            ) : (
              <div ref={docsRef} className="space-y-2">
                {runbooks.map((rb) => {
                  const isSelected = selectedDoc?.sourceTitle === rb.sourceTitle;
                  return (
                    <div
                      key={`${rb.sourceType}-${rb.sourceTitle}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedDocTitle(rb.sourceTitle)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedDocTitle(rb.sourceTitle);
                        }
                      }}
                      className={`flex cursor-pointer items-start justify-between gap-3 rounded-md border p-3 transition-colors ${
                        isSelected
                          ? 'border-indigo-500/60 bg-[#18181b]'
                          : 'border-[#27272a] bg-[#09090b] hover:border-[#3f3f46]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-mono-tabular text-xs font-semibold text-zinc-100">
                            {rb.sourceTitle}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                              rb.sourceType === 'POSTMORTEM'
                                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                                : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-300'
                            }`}
                          >
                            {rb.sourceType}
                          </span>
                        </div>
                        <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                          <strong className="text-emerald-400">{rb.chunkCount}</strong> chunks ·{' '}
                          {new Date(rb.uploadedAt).toLocaleDateString()}
                          {isSelected && (
                            <span className="ml-2 text-indigo-300">&middot; Inspecting</span>
                          )}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedDocTitle(rb.sourceTitle);
                            handleProbeQuery(extractProbeQuery(rb.sourceTitle));
                          }}
                          title="Probe matching chunks in Hybrid RAG"
                          className="inline-flex items-center gap-1 rounded border border-[#27272a] bg-[#111113] px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-indigo-500/45 hover:text-indigo-300 cursor-pointer"
                        >
                          <Search className="h-3 w-3" />
                          Probe
                        </button>

                        {isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteRunbook(rb.sourceTitle);
                            }}
                            title="Delete runbook"
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column (7 cols): Sticky Hybrid RAG Workbench + Document Inspector */}
        <div className="space-y-5 lg:col-span-7 lg:sticky lg:top-16 lg:self-start">
          <section
            id="rag-tester"
            className="gsap-scrub-section rounded-lg border border-[#27272a] bg-[#111113] p-5"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#27272a] pb-3.5">
              <div className="flex items-center gap-2">
                <Search className="h-4 w-4 text-amber-400" />
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Live Hybrid RAG Search Tester
                  </h2>
                  <p className="font-mono-tabular text-[11px] text-zinc-400">
                    TSVECTOR FTS + 384d pgvector Cosine + Reciprocal Rank Fusion
                  </p>
                </div>
              </div>

              <AnimatedTabs
                tabs={RETRIEVAL_MODES}
                activeTab={searchMode}
                onChange={handleModeChange}
                layoutId="runbooks-rag-tabs"
              />
            </div>

            <form onSubmit={handleSearch} className="flex flex-col gap-2.5 sm:flex-row">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Try ERR_POOL_EXHAUSTED or paraphrased: database running out of slots..."
                className="flex-1 rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 font-mono-tabular text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
              />
              <select
                aria-label="Filter search by service"
                value={searchServiceId}
                onChange={(e) => {
                  const nextSvc = e.target.value;
                  setSearchServiceId(nextSvc);
                  if (searchQuery.trim() && searchResults) {
                    executeSearch(searchQuery, searchMode, nextSvc);
                  }
                }}
                className="rounded-md border border-[#27272a] bg-[#09090b] px-2.5 py-2 text-xs text-zinc-200 focus:border-[#fafafa] focus:outline-none cursor-pointer"
              >
                <option value="">All Services</option>
                {services.map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name}
                  </option>
                ))}
              </select>
              <motion.button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                whileTap={{ scale: 0.98 }}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                {searching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )}
                Search Chunks
              </motion.button>
            </form>

            {/* 1-Click Probe Chips */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-zinc-500">
                Sample Probes:
              </span>
              {SAMPLE_PROBES.map((probe) => (
                <button
                  key={probe}
                  type="button"
                  onClick={() => handleProbeQuery(probe)}
                  className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[10px] text-zinc-300 transition-colors hover:border-amber-500/45 hover:text-amber-300 cursor-pointer"
                >
                  {probe}
                </button>
              ))}
            </div>

            {!searchResults ? (
              <div className="mt-4 space-y-3 rounded-md border border-[#27272a] bg-[#09090b] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[11px] font-semibold text-zinc-200">
                    DUAL-PIPELINE RETRIEVAL PREVIEW
                  </span>
                  <button
                    type="button"
                    onClick={() => handleProbeQuery(SAMPLE_PROBES[0])}
                    className="inline-flex items-center gap-1 font-mono-tabular text-[11px] font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Run Quick Benchmark
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="rounded border border-[#27272a] bg-[#111113] p-3">
                    <div className="flex items-center gap-1.5 font-mono-tabular text-[10px] font-semibold text-emerald-400">
                      <Database className="h-3 w-3" />
                      PATH A // LEXICAL
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      PostgreSQL <code className="text-zinc-200">TSVECTOR</code> GIN index ranks
                      exact error codes and stack identifiers.
                    </p>
                  </div>

                  <div className="rounded border border-[#27272a] bg-[#111113] p-3">
                    <div className="flex items-center gap-1.5 font-mono-tabular text-[10px] font-semibold text-indigo-400">
                      <Cpu className="h-3 w-3" />
                      PATH B // SEMANTIC
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      Local <code className="text-zinc-200">384d</code> ONNX HNSW index matches
                      paraphrased symptoms across past incidents.
                    </p>
                  </div>

                  <div className="rounded border border-[#27272a] bg-[#111113] p-3">
                    <div className="flex items-center gap-1.5 font-mono-tabular text-[10px] font-semibold text-amber-400">
                      <GitMerge className="h-3 w-3" />
                      FUSION // RRF k=60
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      Combines rank positions via{' '}
                      <code className="text-zinc-200">1/(60+rank)</code> so both signals reinforce
                      true matches.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-xs text-zinc-400">
                  <span>
                    Matched{' '}
                    <strong className="text-zinc-100">
                      {searchResults.count ?? searchResults.resultCount ?? 0}
                    </strong>{' '}
                    chunk(s) for <code className="text-amber-300">{searchResults.query}</code>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] uppercase text-zinc-300">
                      mode: {searchResults.mode || searchMode}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSearchResults(null)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {searchResults.results.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#27272a] p-6 text-center font-mono-tabular text-xs text-zinc-500">
                    No matching chunks in{' '}
                    <strong className="text-zinc-300">{searchResults.mode || searchMode}</strong>{' '}
                    mode. Switch to <strong className="text-amber-300">Hybrid RRF</strong> or upload
                    a runbook on the left.
                  </div>
                ) : (
                  <div ref={resultsRef} className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                    {searchResults.results.map((hit, idx) => {
                      const rrfScore = Number(hit.rrfScore ?? hit.rank ?? 0);
                      const maxRrf = 1 / 61 + 1 / 61;
                      const scoreBarPct = Math.min(100, Math.round((rrfScore / maxRrf) * 100));
                      return (
                        <SpotlightCard key={hit.id} className="p-3.5">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="rounded border border-[#27272a] bg-[#09090b] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-zinc-300">
                                #{idx + 1}
                              </span>
                              <span className="inline-flex items-center gap-1.5 truncate font-mono-tabular text-xs font-semibold text-zinc-100">
                                <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                {hit.sourceTitle}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10px]">
                              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                                RRF:{' '}
                                <NumberFlow
                                  value={rrfScore}
                                  format={{ minimumFractionDigits: 4, maximumFractionDigits: 4 }}
                                />
                              </span>
                              {hit.semanticSimilarity !== null &&
                                hit.semanticSimilarity !== undefined && (
                                  <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-indigo-300">
                                    Vec {(Number(hit.semanticSimilarity) * 100).toFixed(1)}%
                                    {hit.vectorRank ? ` (#${hit.vectorRank})` : ''}
                                  </span>
                                )}
                              {hit.keywordRank !== null && hit.keywordRank !== undefined && (
                                <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                                  FTS #{hit.keywordRank}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-[#18181b]">
                            <div
                              className="h-full rounded-full bg-amber-400"
                              style={{ width: `${Math.max(8, scoreBarPct)}%` }}
                            />
                          </div>

                          <p className="text-xs leading-relaxed text-zinc-300">
                            <HighlightedSnippet text={hit.highlightedSnippet} />
                          </p>
                        </SpotlightCard>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Corpus Telemetry & Selected Document Inspector */}
          <section
            id="rag-corpus"
            className="gsap-scrub-section rounded-lg border border-[#27272a] bg-[#111113] p-5"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#27272a] pb-3">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Knowledge Corpus Telemetry &amp; Document Inspector
                  </h2>
                  <p className="font-mono-tabular text-[11px] text-zinc-400">
                    Select any document from the left inventory to probe its embedded RAG chunks
                  </p>
                </div>
              </div>
              <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-300">
                {avgChunksPerDoc} avg chunks/doc
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              {/* Left Half: Runbook vs Closed-Loop Postmortem Mix */}
              <div className="space-y-3 rounded-md border border-[#27272a] bg-[#09090b] p-4 md:col-span-5">
                <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  CORPUS SOURCE MIX ({totalIndexedChunks} CHUNKS)
                </div>

                <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#18181b]">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${postmortemChunkPct}%` }}
                    title={`Postmortems: ${postmortemChunks} chunks`}
                  />
                  <div
                    className="h-full bg-indigo-400 transition-all"
                    style={{ width: `${runbookChunkPct}%` }}
                    title={`Runbooks: ${runbookChunks} chunks`}
                  />
                </div>

                <div className="space-y-2 font-mono-tabular text-xs">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      Postmortems
                    </span>
                    <span className="text-emerald-400">
                      {postmortemDocs.length} docs ({postmortemChunks} chunks)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-zinc-300">
                      <span className="h-2 w-2 rounded-full bg-indigo-400" />
                      Manual Runbooks
                    </span>
                    <span className="text-indigo-300">
                      {runbookDocs.length} docs ({runbookChunks} chunks)
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Half: Selected Document Inspector */}
              <div className="flex flex-col justify-between rounded-md border border-[#27272a] bg-[#09090b] p-4 md:col-span-7">
                {selectedDoc ? (
                  <>
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          SELECTED DOCUMENT
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                            selectedDoc.sourceType === 'POSTMORTEM'
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                              : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-300'
                          }`}
                        >
                          {selectedDoc.sourceType}
                        </span>
                      </div>

                      <h3 className="mt-2 break-all font-mono-tabular text-xs font-semibold text-zinc-100">
                        {selectedDoc.sourceTitle}
                      </h3>
                      <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                        <strong className="text-emerald-400">{selectedDoc.chunkCount}</strong>{' '}
                        vector chunks · Indexed{' '}
                        {new Date(selectedDoc.uploadedAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#27272a] pt-3">
                      <span className="font-mono-tabular text-[10px] text-zinc-500">
                        {totalIndexedChunks > 0
                          ? `${Math.round((Number(selectedDoc.chunkCount) / totalIndexedChunks) * 100)}% of org RAG corpus`
                          : 'Indexed cleanly'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleProbeQuery(extractProbeQuery(selectedDoc.sourceTitle))}
                        className="inline-flex items-center gap-1.5 rounded-md bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-indigo-400 cursor-pointer"
                      >
                        <Search className="h-3.5 w-3.5" />
                        Inspect Chunks in Tester
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="my-auto text-center font-mono-tabular text-xs text-zinc-500">
                    Upload or select a document from the left inventory to inspect its vector
                    footprint.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
      </div>
    </div>
  );
}
