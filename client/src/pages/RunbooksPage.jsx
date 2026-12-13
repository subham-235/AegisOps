import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  FileText,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Navbar } from '../components/Navbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiRequest } from '../utils/api.js';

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

/**
 * Safely renders ts_headline `**keyword**` markers as <mark> JSX elements
 * without ever calling dangerouslySetInnerHTML.
 */
function HighlightedSnippet({ text }) {
  const parts = String(text || '').split(/(\*\*.*?\*\*)/g);
  return (
    <span>
      {parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <mark
              key={idx}
              className="rounded bg-amber-400/25 px-1 py-0.5 font-semibold text-amber-200"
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

  const [runbooks, setRunbooks] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Upload form state
  const [title, setTitle] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [content, setContent] = useState('');
  const [uploading, setUploading] = useState(false);

  // Hybrid RAG search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState('hybrid');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState(null);

  const loadRunbooksAndServices = useCallback(async () => {
    try {
      setError('');
      const [rbData, svcData] = await Promise.all([
        apiRequest('/api/v1/runbooks'),
        apiRequest('/api/v1/services'),
      ]);
      setRunbooks(rbData.runbooks || []);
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

  const handleUpload = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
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
      setSuccessMsg(
        `Uploaded "${data.title}" (${data.chunkCount} Hybrid RAG chunks embedded & indexed).`
      );
      setTitle('');
      setContent('');
      setServiceId('');
      await loadRunbooksAndServices();
    } catch (err) {
      setError(err.message || 'Failed to upload runbook');
    } finally {
      setUploading(false);
    }
  };

  const executeSearch = async (rawQuery, modeToUse) => {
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
    await executeSearch(searchQuery, searchMode);
  };

  const handleModeChange = async (nextMode) => {
    setSearchMode(nextMode);
    if (searchQuery.trim() && searchResults) {
      await executeSearch(searchQuery, nextMode);
    }
  };

  const handleDeleteRunbook = async (sourceTitle) => {
    setError('');
    setSuccessMsg('');
    try {
      await apiRequest(`/api/v1/runbooks/${encodeURIComponent(sourceTitle)}`, {
        method: 'DELETE',
      });
      setSuccessMsg(`Deleted runbook "${sourceTitle}".`);
      await loadRunbooksAndServices();
    } catch (err) {
      setError(err.message || 'Failed to delete runbook');
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Runbooks Knowledge Base & Hybrid RAG Search
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Upload Markdown troubleshooting docs indexed with{' '}
            <code className="text-emerald-400">TSVECTOR</code> full-text lexemes and 384d{' '}
            <code className="text-purple-400">pgvector</code> embeddings for Hybrid RAG.
          </p>
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="mb-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
            {successMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left 7 cols: Upload Form + Live Search Tester */}
          <div className="space-y-6 lg:col-span-7">
            {/* Live Hybrid RAG Search Tester */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Search className="h-5 w-5 text-amber-400" />
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      Live Hybrid RAG Search Tester
                    </h2>
                    <p className="text-xs text-slate-400">
                      Combines <code>websearch_to_tsquery</code>, <code>pgvector &lt;=&gt;</code> cosine similarity, and{' '}
                      <code>Reciprocal Rank Fusion</code>
                    </p>
                  </div>
                </div>

                {/* Compact Retrieval Mode Toggle */}
                <div
                  role="group"
                  aria-label="Retrieval mode"
                  className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1"
                >
                  {RETRIEVAL_MODES.map((m) => {
                    const active = searchMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleModeChange(m.id)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleSearch} className="flex flex-col gap-3 sm:flex-row">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Try ERR_POOL_EXHAUSTED or paraphrased: database running out of available client slots..."
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searching || !searchQuery.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  Search Chunks
                </button>
              </form>

              {searchResults && (
                <div className="mt-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span>
                      Found{' '}
                      <strong className="text-slate-200">
                        {searchResults.count ?? searchResults.resultCount ?? 0}
                      </strong>{' '}
                      chunk(s) for <code className="text-amber-300">{searchResults.query}</code>
                    </span>
                    <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-300">
                      mode: {searchResults.mode || searchMode}
                    </span>
                  </div>

                  {searchResults.results.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
                      No matching runbook chunks found in{' '}
                      <strong className="text-slate-300">{searchResults.mode || searchMode}</strong>{' '}
                      mode. Try switching to <strong className="text-amber-300">Hybrid RRF</strong> or upload a runbook below!
                    </div>
                  ) : (
                    searchResults.results.map((hit) => (
                      <div
                        key={hit.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/70 p-4"
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-200">
                            <FileText className="h-3.5 w-3.5 text-emerald-400" />
                            {hit.sourceTitle}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                              RRF: {Number(hit.rrfScore ?? hit.rank ?? 0).toFixed(4)}
                            </span>
                            {hit.semanticSimilarity !== null &&
                              hit.semanticSimilarity !== undefined && (
                                <span className="rounded border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 font-mono text-[11px] text-purple-300">
                                  Semantic: {(Number(hit.semanticSimilarity) * 100).toFixed(1)}%
                                </span>
                              )}
                            {hit.keywordRank !== null && hit.keywordRank !== undefined && (
                              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                                Keyword Rank #{hit.keywordRank}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-300">
                          <HighlightedSnippet text={hit.highlightedSnippet} />
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>

            {/* Upload Runbook Form */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <BookOpen className="h-5 w-5 text-emerald-400" />
                  <h2 className="text-base font-semibold text-slate-100">
                    Upload Troubleshooting Runbook
                  </h2>
                </div>

                {canUpload && (
                  <button
                    type="button"
                    onClick={handleInsertSample}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 text-xs font-medium text-purple-200 transition hover:bg-purple-500/25 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Insert Sample DB Runbook
                  </button>
                )}
              </div>

              {!canUpload ? (
                <p className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-400">
                  Only <strong className="text-slate-200">ADMIN</strong> and{' '}
                  <strong className="text-slate-200">RESPONDER</strong> roles can upload runbooks.
                </p>
              ) : (
                <form onSubmit={handleUpload} className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                        Document Title
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Payment_DB_Runbook.md"
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                        Associated Service (Optional)
                      </label>
                      <select
                        value={serviceId}
                        onChange={(e) => setServiceId(e.target.value)}
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                      >
                        <option value="">Organization-wide (All services)</option>
                        {services.map((svc) => (
                          <option key={svc.id} value={svc.id}>
                            {svc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                      Markdown Content
                    </label>
                    <textarea
                      required
                      minLength={10}
                      rows={9}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder="# Service Runbook&#10;&#10;## Symptoms&#10;..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={uploading}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Chunking & Indexing...
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        Chunk & Save Runbook
                      </>
                    )}
                  </button>
                </form>
              )}
            </section>
          </div>

          {/* Right 5 cols: Uploaded Runbooks List */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-6 lg:col-span-5 h-fit">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-100">
                Indexed Knowledge Base
              </h2>
              <span className="rounded border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-xs text-slate-400">
                {runbooks.length} docs
              </span>
            </div>

            {loading ? (
              <p className="text-xs text-slate-400">Loading indexed runbooks...</p>
            ) : runbooks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No runbooks indexed yet. Click{' '}
                <strong className="text-slate-300">Insert Sample DB Runbook</strong> to test!
              </div>
            ) : (
              <div className="space-y-3">
                {runbooks.map((rb) => (
                  <div
                    key={`${rb.sourceType}-${rb.sourceTitle}`}
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-mono text-xs font-semibold text-slate-100">
                          {rb.sourceTitle}
                        </span>
                        <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                          {rb.sourceType}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-400">
                        <strong className="text-emerald-300">{rb.chunkCount}</strong> indexed chunks •{' '}
                        {new Date(rb.uploadedAt).toLocaleString()}
                      </p>
                    </div>

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRunbook(rb.sourceTitle)}
                        title="Delete runbook"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
