import { useState, useRef, useEffect } from "react";
import { useCanvasStore } from "../../stores/canvasStore";
import { SparkleIcon, SendIcon, CloseIcon } from "../ui/Icons";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

/**
 * AI Tutor Chat (Phase 8): freeform conversational follow-up beyond node actions.
 * Context-aware — it knows which canvas is open and what has been explored,
 * but the conversation is freeform: no node creation, no canvas modification.
 * A lightweight chat drawer for quick questions and clarifications.
 */
export function AITutorChat({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);
  const canvasId = useCanvasStore((s) => s.canvasId);
  const canvasTitle = useCanvasStore((s) => s.canvasTitle);
  const nodes = useCanvasStore((s) => s.nodes);
  const order = useCanvasStore((s) => s.order);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isThinking]);

  // Welcome message when opened
  useEffect(() => {
    if (open && messages.length === 0) {
      const completedCount = order.filter((id) => nodes[id]?.status === "complete").length;
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          content: completedCount > 0
            ? `Hi! I'm your AI tutor. I can see you've explored ${completedCount} concept${completedCount === 1 ? "" : "s"} on "${canvasTitle || "this canvas"}". Ask me anything — I'm here to help you think it through.`
            : "Hi! I'm your AI tutor. Ask me anything about what you're learning — I'm here to help you think it through.",
          timestamp: Date.now(),
        },
      ]);
    }
  }, [open, messages.length, canvasTitle, nodes, order]);

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || isThinking) return;

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setIsThinking(true);

    try {
      // Build context from the canvas (lightweight — just titles and questions)
      const context = order
        .map((id) => nodes[id])
        .filter((n) => n && n.status === "complete")
        .slice(-5) // last 5 completed nodes as context
        .map((n) => `- ${n!.title || n!.question}`)
        .join("\n");

      // Placeholder for real AI call - would stream from the server
      // For now, simulate a helpful response
      const response = await simulateTutorResponse(text, context);

      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: response,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      const errorMessage: ChatMessage = {
        id: `error-${Date.now()}`,
        role: "assistant",
        content: "Sorry, I couldn't process that. Try again in a moment.",
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsThinking(false);
    }
  };

  // Placeholder response generator - in production, this would call the real AI endpoint
  const simulateTutorResponse = async (question: string, context: string): Promise<string> => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    const q = question.toLowerCase();
    if (q.includes("why") || q.includes("how")) {
      return `Good question. Based on what you've been exploring${context ? ":\n\n" + context : ""}, let me break this down step by step. What specifically about it would you like me to go deeper on?`;
    }
    if (q.includes("what") || q.includes("explain")) {
      return `Here's how I'd explain it: the key idea is that concepts connect through mechanisms. ${context ? "From your canvas, I can see you've been working through related ideas." : ""} Would you like an analogy, a concrete example, or the formal definition?`;
    }
    return `I hear you. Let me think about that in the context of what you're learning. ${context ? "You've covered several related concepts already — this builds nicely on those." : ""} What's your current understanding, and where does it feel shaky?`;
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="AI tutor chat">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="absolute bottom-0 right-0 top-0 w-full max-w-md bg-ink-900 border-l border-ink-700 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-ink-700">
          <div className="flex items-center gap-2">
            <SparkleIcon className="w-4 h-4 text-amber-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-medium text-ink-100">AI Tutor</h2>
              <p className="text-xs text-ink-500">Freeform questions, no canvas changes</p>
            </div>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="Close tutor chat">
            <CloseIcon />
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                  msg.role === "user"
                    ? "bg-ink-800 text-ink-100 rounded-br-sm"
                    : "bg-ink-850 border border-ink-700 text-ink-200 rounded-bl-sm"
                }`}
              >
                <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
              </div>
            </div>
          ))}
          {isThinking && (
            <div className="flex justify-start">
              <div className="max-w-[85%] rounded-lg px-3 py-2 bg-ink-850 border border-ink-700">
                <div className="flex gap-1" aria-label="AI tutor is thinking">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="w-1.5 h-1.5 rounded-full bg-amber-400"
                      style={{ opacity: 0.4 + i * 0.3 }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <form
          className="border-t border-ink-700 p-3 flex gap-2 items-center"
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
        >
          <input
            className="input-bar flex-1"
            placeholder="Ask anything…"
            aria-label="Ask the AI tutor"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isThinking}
          />
          <button
            type="submit"
            className="btn-ghost"
            disabled={!input.trim() || isThinking}
            title="Send message"
            aria-label="Send message"
          >
            <SendIcon />
          </button>
        </form>

        {/* Footer note */}
        <div className="px-4 py-2 border-t border-ink-700">
          <p className="text-xs text-ink-500 text-center">
            Chat is conversation-only — your canvas stays untouched
          </p>
        </div>
      </aside>
    </div>
  );
}