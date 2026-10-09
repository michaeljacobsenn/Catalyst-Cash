import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type SetStateAction } from "react";

import { db } from "../../utils.js";
import { decryptAtRestDetailed, encryptAtRest, isEncrypted } from "../../crypto.js";
import { addFacts, getMemoryBlock, loadMemory } from "../../memory.js";

import type { AiMemory, AtRestEncryptedPayload, ChatHistoryMessage, GeminiHistoryMessage } from "../../../types/index.js";
import {
  CHAT_STORAGE_KEY,
  CHAT_SUMMARY_KEY,
  CONTEXT_SUMMARIZE_THRESHOLD,
  MAX_CONTEXT_MESSAGES,
  MAX_MESSAGES,
  SUMMARY_TTL_MS,
  createChatMessage,
  pruneExpired,
  scrubPII,
} from "./helpers.js";

import { createChatPersistenceSession, type ChatPersistenceLease } from "./chatPersistenceSession.js";

interface LeasedChatContext<T> {
  value: T;
  lease: ChatPersistenceLease;
}

interface ChatSummaryPayload {
  text: string;
  ts?: number;
}

async function encryptForLocalPersistence(data: unknown): Promise<AtRestEncryptedPayload | null> {
  return encryptAtRest(data, db).catch(() => null) as Promise<AtRestEncryptedPayload | null>;
}

function isChatSummaryPayload(value: unknown): value is ChatSummaryPayload {
  return Boolean(value && typeof value === "object" && typeof (value as ChatSummaryPayload).text === "string");
}

export function useAIChatPersistence({ privacyMode = false, aiProvider, aiModel, sessionSummary = null }) {
  const [messages, setMessages] = useState<ChatHistoryMessage[]>([]);
  const [memoryContext, setMemoryContext] = useState<LeasedChatContext<AiMemory> | null>(null);
  const [summaryContext, setSummaryContext] = useState<LeasedChatContext<string> | null>(null);

  const persistenceToken = useMemo(() => ({ privateMode: privacyMode }), [privacyMode]);
  const [persistence] = useState(() => createChatPersistenceSession(db));

  const setMemoryData = useCallback((next: SetStateAction<AiMemory | null>) => {
    const lease = persistence.capture(persistenceToken);
    if (!lease || privacyMode) return;
    setMemoryContext(previous => {
      const oldValue = previous && persistence.isCurrent(previous.lease) ? previous.value : null;
      const value = typeof next === "function" ? next(oldValue) : next;
      return value ? { value, lease } : null;
    });
  }, [persistence, persistenceToken, privacyMode]);
  const setStoredSessionSummary = useCallback((next: SetStateAction<string | null>) => {
    const lease = persistence.capture(persistenceToken);
    if (!lease || privacyMode) return;
    setSummaryContext(previous => {
      const oldValue = previous && persistence.isCurrent(previous.lease) ? previous.value : null;
      const value = typeof next === "function" ? next(oldValue) : next;
      return value ? { value, lease } : null;
    });
  }, [persistence, persistenceToken, privacyMode]);
  const renderLease = persistence.capture(persistenceToken);
  const memoryData = memoryContext && persistence.isCurrent(memoryContext.lease) ? memoryContext.value : null;
  const storedSessionSummary = summaryContext && persistence.isCurrent(summaryContext.lease) ? summaryContext.value : null;


  useLayoutEffect(() => {
    persistence.activate(persistenceToken);
    if (privacyMode) {
      setSummaryContext(null);
      setMemoryContext(null);
      void persistence.clear();
    }
    return () => persistence.invalidate(persistenceToken);
  }, [persistence, persistenceToken, privacyMode]);

  useEffect(() => {
    let cancelled = false;
    const lease = persistence.capture(persistenceToken);
    if (!lease) return;
    const isCurrent = () => !cancelled && persistence.isCurrent(lease);

    void (async () => {
      await persistence.barrier();
      if (!isCurrent()) return;
      if (privacyMode) {
        if (isCurrent()) {
          setSummaryContext(null);
          setMemoryContext(null);
        }
        return;
      }

      let saved = (await db.get(CHAT_STORAGE_KEY)) as ChatHistoryMessage[] | AtRestEncryptedPayload | null;
      if (!isCurrent()) return;
      if (isEncrypted(saved)) {
        try {
          const decrypted = await decryptAtRestDetailed(saved as AtRestEncryptedPayload, db);
          if (!isCurrent()) return;
          saved = decrypted.data as ChatHistoryMessage[] | null;
          if (decrypted.usedLegacyKey && Array.isArray(saved)) {
            const migrated = await encryptForLocalPersistence(saved);
            if (!isCurrent()) return;
            if (migrated) await persistence.write(lease, CHAT_STORAGE_KEY, migrated);
          }
        } catch {
          saved = null;
        }
      } else if (Array.isArray(saved)) {
        const migrated = await encryptForLocalPersistence(saved);
        if (!isCurrent()) return;
        await persistence.write(lease, CHAT_STORAGE_KEY, migrated);
      }
      if (Array.isArray(saved) && saved.length) {
        const fresh = pruneExpired(saved);
        if (isCurrent()) setMessages(fresh);
        if (fresh.length !== saved.length) {
          const encrypted = await encryptForLocalPersistence(fresh);
          if (!isCurrent()) return;
          await persistence.write(lease, CHAT_STORAGE_KEY, encrypted);
        }
      }
      let summary = (await db.get(CHAT_SUMMARY_KEY)) as ChatSummaryPayload | AtRestEncryptedPayload | null;
      if (!isCurrent()) return;
      if (isEncrypted(summary)) {
        const decrypted = await decryptAtRestDetailed(summary as AtRestEncryptedPayload, db).catch(() => ({ data: null }));
        if (!isCurrent()) return;
        summary = isChatSummaryPayload(decrypted.data) ? decrypted.data : null;
      } else if (isChatSummaryPayload(summary)) {
        const encryptedSummary = await encryptForLocalPersistence(summary);
        if (!isCurrent()) return;
        await persistence.write(lease, CHAT_SUMMARY_KEY, encryptedSummary);
      }
      if (isChatSummaryPayload(summary) && Date.now() - (summary.ts || 0) < SUMMARY_TTL_MS) {
        if (isCurrent()) setSummaryContext({ value: summary.text, lease });
      } else if (summary) {
        if (!isCurrent()) return;
        await persistence.write(lease, CHAT_SUMMARY_KEY, null);
      }
      loadMemory()
        .then((memory: AiMemory) => {
          if (isCurrent()) setMemoryContext({ value: memory, lease });
        })
        .catch(() => {});
    })();

    return () => {
      cancelled = true;
    };
  }, [persistence, persistenceToken, privacyMode]);

  const persistMessages = useCallback(
    async (msgs: ChatHistoryMessage[]): Promise<void> => {
      const lease = persistence.capture(persistenceToken);
      if (!lease) return;
      if (privacyMode) {
        await persistence.barrier();
        return;
      }

      const trimmed = msgs.slice(-MAX_MESSAGES);
      const scrubbed = trimmed.map(message => ({ ...message, content: scrubPII(message.content) }));
      const payload = await encryptForLocalPersistence(scrubbed);
      await persistence.write(lease, CHAT_STORAGE_KEY, payload);
      if (!persistence.isCurrent(lease)) return;

      if (trimmed.length >= CONTEXT_SUMMARIZE_THRESHOLD) {
        const topics = trimmed
          .filter(message => message.role === "user")
          .slice(-6)
          .map(message => {
            const scrubbedContent = scrubPII(message.content);
            return scrubbedContent.length > 80 ? scrubbedContent.slice(0, 77) + "..." : scrubbedContent;
          })
          .join(" | ");
        if (topics) {
          const summaryPayload = { text: `Prior session topics: ${topics}`, ts: Date.now() };
          const encryptedSummary = await encryptForLocalPersistence(summaryPayload);
          await persistence.write(lease, CHAT_SUMMARY_KEY, encryptedSummary);
        }
      }
    },
    [persistence, persistenceToken, privacyMode]
  );

  const buildAPIMessages = useCallback(
    (msgs: ChatHistoryMessage[]): ChatHistoryMessage[] | GeminiHistoryMessage[] => {
      const allValid = msgs.filter(message => message.content && message.content.trim().length > 0);
      let withMemory = allValid;
      const effectiveSummary = !privacyMode
        ? (renderLease && persistence.isCurrent(renderLease) ? sessionSummary : null)
          || (summaryContext && persistence.isCurrent(summaryContext.lease) ? summaryContext.value : null)
        : null;
      if (effectiveSummary && allValid.length <= 2) {
        withMemory = [
          createChatMessage("user", `[Context from prior sessions] ${effectiveSummary}`),
          createChatMessage("assistant", "Got it. I remember our previous discussions. How can I help today?"),
          ...allValid,
        ];
      }

      let contextMsgs: ChatHistoryMessage[];
      if (withMemory.length > CONTEXT_SUMMARIZE_THRESHOLD) {
        const oldMsgs = withMemory.slice(0, -CONTEXT_SUMMARIZE_THRESHOLD);
        const recentMsgs = withMemory.slice(-CONTEXT_SUMMARIZE_THRESHOLD);
        const summaryParts = oldMsgs.map(message => {
          const role = message.role === "user" ? "User" : "CFO";
          const content = message.content.length > 150 ? message.content.slice(0, 147) + "..." : message.content;
          return `${role}: ${content}`;
        });
        const summaryText = `[Earlier conversation summary: ${oldMsgs.length} messages]\n${summaryParts.join("\n")}`;
        contextMsgs = [
          createChatMessage("user", summaryText),
          createChatMessage("assistant", "Understood, I have the conversation context. Continuing from where we left off."),
          ...recentMsgs,
        ];
      } else {
        contextMsgs = withMemory.slice(-MAX_CONTEXT_MESSAGES);
      }

      const isGemini = aiProvider === "gemini" || (aiProvider === "backend" && aiModel.includes("gemini"));
      if (isGemini) {
        const merged: GeminiHistoryMessage[] = [];
        for (const message of contextMsgs) {
          const role = message.role === "assistant" ? "model" : "user";
          const last = merged[merged.length - 1];
          if (last && last.role === role) {
            last.parts[0].text += "\n" + message.content;
          } else {
            merged.push({ role, parts: [{ text: message.content }] });
          }
        }
        const lastMerged = merged[merged.length - 1];
        if (lastMerged && lastMerged.role === "model") merged.pop();
        return merged;
      }

      return contextMsgs.map(message => ({ role: message.role, content: message.content }));
    },
    [aiModel, aiProvider, persistence, privacyMode, renderLease, sessionSummary, summaryContext]
  );

  const rememberFacts = useCallback(async newFacts => {
    const lease = persistence.capture(persistenceToken);
    if (!lease || privacyMode || !newFacts.length) return;
    const memory = await addFacts(newFacts).catch(() => null);
    if (memory && persistence.isCurrent(lease)) setMemoryContext({ value: memory, lease });
  }, [persistence, persistenceToken, privacyMode]);

  return {
    messages,
    setMessages,
    memoryData: privacyMode ? null : memoryData,
    setMemoryData,
    sessionSummary: privacyMode ? null : storedSessionSummary,
    setSessionSummary: setStoredSessionSummary,
    persistMessages,
    buildAPIMessages,
    rememberFacts,
    getMemoryBlock: () => (!privacyMode && memoryContext && persistence.isCurrent(memoryContext.lease) ? getMemoryBlock(memoryContext.value) : ""),
  };
}
