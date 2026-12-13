import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { BookOpen, Bot, MessageSquare, Send, Sparkles } from 'lucide-react';
import { AiThinkingWave } from '../ui/AiThinkingWave.jsx';
import { CopilotMarkdown } from './CopilotMarkdown.jsx';

const ROLE_PILL = {
  ADMIN: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  RESPONDER: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  VIEWER: 'border-[#27272a] bg-[#18181b] text-zinc-400',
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
    <section className="flex h-[700px] flex-col rounded-lg border border-[#27272a] bg-[#111113]">
      <div className="flex items-center justify-between border-b border-[#27272a] px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">War Room &amp; @aegis Copilot</h2>
        </div>
        <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-400">
          {messages.length} events
        </span>
      </div>

      {/* Chronological Timeline */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {messages.length === 0 ? (
          <p className="pt-8 text-center font-mono-tabular text-xs text-zinc-500">
            No messages yet. Mention <code className="text-indigo-400">@aegis</code> to query Hybrid
            RAG runbooks or coordinate with responders.
          </p>
        ) : (
          messages.map((msg) => {
            if (msg.senderType === 'SYSTEM') {
              return (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.14 }}
                  className="flex justify-center py-0.5"
                >
                  <div className="max-w-full rounded-md border border-[#27272a] bg-[#09090b] px-2.5 py-1 text-center font-mono-tabular text-[11px] text-zinc-400">
                    <span>{msg.content}</span>
                    <span className="ml-2 text-[10px] text-zinc-500">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </motion.div>
              );
            }

            if (msg.senderType === 'AI_AGENT') {
              const citations = Array.isArray(msg.metadata?.citations)
                ? msg.metadata.citations
                : [];
              const isCopilot = Boolean(msg.metadata?.copilot);

              return (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16 }}
                  className="rounded-md border border-indigo-500/35 bg-[#18181b] p-3 text-xs text-zinc-100"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                        <Bot className="h-3.5 w-3.5" />
                        {isCopilot ? 'Aegis AI Copilot' : 'AI SRE Agent'}
                      </span>
                      {msg.metadata?.model && (
                        <span className="rounded border border-indigo-500/30 bg-[#09090b] px-1.5 py-0.5 font-mono-tabular text-[9px] text-indigo-300">
                          {msg.metadata.model}
                        </span>
                      )}
                    </div>
                    <span className="font-mono-tabular text-[10px] text-zinc-500">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <CopilotMarkdown content={msg.content} />

                  {citations.length > 0 && (
                    <div className="mt-2.5 border-t border-[#27272a] pt-2">
                      <p className="mb-1.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                        RAG Source Citations
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {citations.map((c, idx) => (
                          <Link
                            key={`${c.title || 'source'}-${idx}`}
                            to="/runbooks"
                            title={`Source type: ${c.sourceType || 'RUNBOOK'} | RRF: ${c.rrfScore ?? 'n/a'}`}
                            className="inline-flex items-center gap-1 rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-white"
                          >
                            <BookOpen className="h-3 w-3 text-indigo-400" />
                            <span>{c.title}</span>
                            {c.rrfScore !== undefined && c.rrfScore !== null && (
                              <span className="font-mono-tabular text-[9px] text-emerald-400">
                                (RRF {Number(c.rrfScore).toFixed(3)})
                              </span>
                            )}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </motion.div>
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
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.14 }}
                  className="flex justify-end"
                >
                  <div className="max-w-[85%] rounded-md border border-indigo-500/35 bg-[#18181b] px-3 py-2">
                    <div className="mb-0.5 flex items-center justify-end gap-2">
                      <span className="font-mono-tabular text-[10px] text-zinc-500">
                        {timeLabel}
                      </span>
                      <span className="font-mono-tabular text-[10px] font-semibold text-indigo-300">
                        You
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-100">
                      {msg.content}
                    </p>
                  </div>
                </motion.div>
              );
            }

            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14 }}
                className="flex items-start justify-start gap-2"
              >
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#27272a] bg-[#18181b] font-mono-tabular text-[10px] font-semibold text-zinc-300">
                  {getInitials(displayName)}
                </span>
                <div className="max-w-[82%] rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2">
                  <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-zinc-200">{displayName}</span>
                    {displayRole && (
                      <span
                        className={`rounded border px-1 py-0.2 font-mono-tabular text-[9px] font-semibold ${
                          ROLE_PILL[displayRole] || ROLE_PILL.VIEWER
                        }`}
                      >
                        {displayRole}
                      </span>
                    )}
                    <span className="font-mono-tabular text-[10px] text-zinc-500">
                      {timeLabel}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-300">
                    {msg.content}
                  </p>
                </div>
              </motion.div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Live Copilot Wave + Command Bar */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-[#27272a] bg-[#09090b] p-3"
      >
        {copilotStatus?.status === 'thinking' && (
          <div className="mb-2">
            <AiThinkingWave
              label={copilotStatus.label || '@aegis searching Hybrid RAG runbooks...'}
            />
          </div>
        )}

        {copilotStatus?.status === 'error' && (
          <div className="mb-2 rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
            {copilotStatus.label}
          </div>
        )}

        {typingLabel && (
          <div className="mb-2 flex items-center gap-1.5 px-1 font-mono-tabular text-[11px] text-indigo-300">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-400" />
            <span>{typingLabel}</span>
          </div>
        )}

        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAskAi((prev) => !prev)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold transition-colors cursor-pointer ${
                askAi || mentionDetected
                  ? 'border-indigo-500/45 bg-indigo-500/15 text-indigo-300'
                  : 'border-[#27272a] bg-[#111113] text-zinc-400 hover:border-[#3f3f46] hover:text-zinc-200'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              @aegis AI {askAi ? 'ON' : mentionDetected ? '(Auto)' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={handleInsertMention}
              className="rounded border border-[#27272a] bg-[#111113] px-2 py-0.5 font-mono-tabular text-[10px] text-indigo-300 hover:border-indigo-500/40 cursor-pointer"
            >
              +@aegis
            </button>
          </div>
          <span className="font-mono-tabular text-[10px] text-zinc-500">Enter to send</span>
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
                ? 'Ask @aegis about runbooks, deploys, or mitigation...'
                : 'Message your team or type @aegis <question>...'
            }
            className="w-full flex-1 resize-none rounded-md border border-[#27272a] bg-[#111113] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#fafafa] focus:outline-none"
          />
          <motion.button
            type="submit"
            disabled={sending || !content.trim()}
            whileTap={{ scale: 0.97 }}
            className={`inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
              askAi || mentionDetected
                ? 'bg-indigo-500 text-zinc-950 hover:bg-indigo-400'
                : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
            }`}
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </motion.button>
        </div>
      </form>
    </section>
  );
}
