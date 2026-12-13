import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Bot, Loader2, MessageSquare, Send, Sparkles } from 'lucide-react';
import { CopilotMarkdown } from './CopilotMarkdown.jsx';

const ROLE_PILL = {
  ADMIN: 'border-rose-500/35 bg-rose-500/15 text-rose-300',
  RESPONDER: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
  VIEWER: 'border-slate-700 bg-slate-800 text-slate-300',
};

function getInitials(nameOrEmail) {
  const cleaned = String(nameOrEmail || 'EN').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function WarRoomChat({
  messages = [],
  currentUser = null,
  typingUsers = [],
  copilotStatus = null,
  onSendMessage,
  onTyping,
  sending = false,
}) {
  const [content, setContent] = useState('');
  const [askAi, setAskAi] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const lastTypingSentRef = useRef(0);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, typingUsers.length, copilotStatus?.status]);

  const submitMessage = async () => {
    const trimmed = content.trim();
    if (!trimmed || sending) return;
    await onSendMessage(trimmed, { askAi });
    setContent('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await submitMessage();
  };

  const handleInsertMention = () => {
    setContent((prev) => {
      if (/@aegis\b/i.test(prev)) return prev;
      return prev.trim() ? `@aegis ${prev}` : '@aegis ';
    });
    inputRef.current?.focus();
  };

  const handleChange = (e) => {
    const nextValue = e.target.value;
    setContent(nextValue);

    const now = Date.now();
    if (nextValue.trim() && onTyping && now - lastTypingSentRef.current > 1_500) {
      lastTypingSentRef.current = now;
      onTyping();
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitMessage();
    }
  };

  const typingLabel =
    typingUsers.length === 1
      ? `${typingUsers[0].userName} is typing...`
      : typingUsers.length > 1
        ? `${typingUsers.map((u) => u.userName).join(', ')} are typing...`
        : '';

  const mentionDetected = /@aegis\b/i.test(content);

  return (
    <section className="flex h-[680px] flex-col rounded-xl border border-slate-800 bg-slate-900/90">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4.5 w-4.5 text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-100">War Room Team Chat</h2>
        </div>
        <span className="rounded-md border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-400">
          {messages.length} events
        </span>
      </div>

      {/* Scrollable chronological timeline */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <p className="pt-8 text-center text-xs text-slate-500">
            No messages yet. Mention <code className="text-purple-300">@aegis</code> to ask the
            Hybrid RAG Copilot or message your teammates.
          </p>
        ) : (
          messages.map((msg) => {
            if (msg.senderType === 'SYSTEM') {
              return (
                <div key={msg.id} className="flex justify-center py-1">
                  <div className="max-w-full rounded-full border border-slate-800 bg-slate-950 px-3 py-1 text-center text-[11px] text-slate-400">
                    <span>{msg.content}</span>
                    <span className="ml-2 font-mono text-[10px] text-slate-500">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>
              );
            }

            if (msg.senderType === 'AI_AGENT') {
              const citations = Array.isArray(msg.metadata?.citations)
                ? msg.metadata.citations
                : [];
              const isCopilot = Boolean(msg.metadata?.copilot);

              return (
                <div
                  key={msg.id}
                  className="rounded-xl border border-purple-500/35 bg-purple-950/25 p-3.5 text-sm text-purple-100"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-300">
                        <Bot className="h-3.5 w-3.5" />
                        {isCopilot ? 'Aegis AI Copilot' : 'AI SRE Agent'}
                      </span>
                      {msg.metadata?.model && (
                        <span className="rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 font-mono text-[9px] text-purple-300">
                          {msg.metadata.model}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-purple-300/70">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <CopilotMarkdown content={msg.content} />

                  {citations.length > 0 && (
                    <div className="mt-3 border-t border-purple-500/20 pt-2.5">
                      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-purple-300/80">
                        RAG Source Citations
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {citations.map((c, idx) => (
                          <Link
                            key={`${c.title || 'source'}-${idx}`}
                            to="/runbooks"
                            title={`Source type: ${c.sourceType || 'RUNBOOK'} | RRF: ${c.rrfScore ?? 'n/a'}`}
                            className="inline-flex items-center gap-1 rounded-md border border-purple-400/30 bg-slate-950/80 px-2 py-1 text-[10px] font-medium text-purple-200 transition hover:border-purple-300/60 hover:bg-purple-900/30"
                          >
                            <BookOpen className="h-3 w-3 text-purple-300" />
                            <span>{c.title}</span>
                            {c.rrfScore !== undefined && c.rrfScore !== null && (
                              <span className="font-mono text-[9px] text-emerald-300">
                                (RRF {Number(c.rrfScore).toFixed(3)})
                              </span>
                            )}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            const displayName =
              msg.authorName || msg.senderName || msg.authorEmail || 'Engineer';
            const displayRole = msg.authorRole || msg.senderRole;
            const isSelf = Boolean(currentUser?.id && msg.userId === currentUser.id);
            const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });

            if (isSelf) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-indigo-500/45 bg-indigo-600/20 px-3.5 py-2.5">
                    <div className="mb-1 flex items-center justify-end gap-2">
                      <span className="font-mono text-[10px] text-indigo-300/75">
                        {timeLabel}
                      </span>
                      <span className="text-[11px] font-semibold text-indigo-200">You</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-indigo-50">
                      {msg.content}
                    </p>
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex items-start justify-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-[10px] font-bold text-slate-200">
                  {getInitials(displayName)}
                </span>
                <div className="max-w-[82%] rounded-2xl rounded-bl-sm border border-slate-800 bg-slate-950/90 px-3.5 py-2.5">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-200">
                      {displayName}
                    </span>
                    {displayRole && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${
                          ROLE_PILL[displayRole] || ROLE_PILL.VIEWER
                        }`}
                      >
                        {displayRole}
                      </span>
                    )}
                    <span className="font-mono text-[10px] text-slate-500">
                      {timeLabel}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-300">
                    {msg.content}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Live status bars + Ask @aegis composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-800 bg-slate-950/60 p-3"
      >
        {copilotStatus?.status === 'thinking' && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-purple-500/35 bg-purple-950/30 px-2.5 py-1.5 text-[11px] text-purple-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-purple-300" />
            <span>{copilotStatus.label || 'Aegis AI is searching Hybrid RAG runbooks...'}</span>
          </div>
        )}

        {copilotStatus?.status === 'error' && (
          <div className="mb-2 rounded-lg border border-rose-500/35 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-200">
            {copilotStatus.label}
          </div>
        )}

        {typingLabel && (
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] text-indigo-300">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-400" />
            <span>{typingLabel}</span>
          </div>
        )}

        {/* Quick @aegis controls */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAskAi((prev) => !prev)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                askAi || mentionDetected
                  ? 'border-purple-400/50 bg-purple-500/20 text-purple-200'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Ask @aegis AI {askAi ? 'ON' : mentionDetected ? '(Auto)' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={handleInsertMention}
              className="rounded-full border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[10px] text-purple-300 hover:border-purple-500/40 hover:bg-purple-500/10 cursor-pointer"
            >
              +@aegis
            </button>
          </div>
          <span className="text-[10px] text-slate-500">
            Enter to send &middot; Shift+Enter newline
          </span>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            maxLength={2000}
            value={content}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder={
              askAi
                ? 'Ask Aegis AI anything about runbooks, deploys, or mitigation...'
                : 'Message your team or type @aegis to ask the RAG Copilot...'
            }
            className="flex-1 resize-none rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !content.trim()}
            className={`inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
              askAi || mentionDetected
                ? 'bg-purple-600 hover:bg-purple-500'
                : 'bg-indigo-500 hover:bg-indigo-400'
            }`}
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </div>
      </form>
    </section>
  );
}
