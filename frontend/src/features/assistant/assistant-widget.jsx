"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bot, MessageCircle, Plus, Send, Sprout, X } from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { useLanguage } from "@/features/i18n/language-context";
import { apiClient } from "@/lib/api-client";

const COPY = {
  en: {
    title: "KrishiNest AI",
    subtitle: "Agriculture assistant",
    greeting: "Hi! Ask me about crops, soil, irrigation, plant health or farm planning.",
    placeholder: "Ask an agriculture question...",
    send: "Send",
    newChat: "New chat",
    signIn: "Sign in as a farmer or nursery owner to chat.",
    signInLink: "Sign in",
    thinking: "Preparing guidance...",
    open: "Open farming assistant",
    privacy: "Your question and account context are sent to OpenRouter. Chats are not saved.",
  },
  hi: {
    title: "KrishiNest AI",
    subtitle: "कृषि सहायक",
    greeting: "नमस्ते! फसल, मिट्टी, सिंचाई, पौधों के स्वास्थ्य या खेती की योजना के बारे में पूछें।",
    placeholder: "खेती से जुड़ा सवाल पूछें...",
    send: "भेजें",
    newChat: "नई चैट",
    signIn: "चैट करने के लिए किसान या नर्सरी मालिक के रूप में साइन इन करें।",
    signInLink: "साइन इन",
    thinking: "सलाह तैयार हो रही है...",
    open: "कृषि सहायक खोलें",
    privacy: "आपका सवाल और खाते का संदर्भ OpenRouter को भेजा जाता है। चैट सेव नहीं होती।",
  },
  te: {
    title: "KrishiNest AI",
    subtitle: "వ్యవసాయ సహాయకుడు",
    greeting: "నమస్కారం! పంటలు, నేల, నీటిపారుదల, మొక్కల ఆరోగ్యం లేదా వ్యవసాయ ప్రణాళిక గురించి అడగండి.",
    placeholder: "వ్యవసాయ ప్రశ్న అడగండి...",
    send: "పంపండి",
    newChat: "కొత్త చాట్",
    signIn: "చాట్ చేయడానికి రైతు లేదా నర్సరీ యజమానిగా సైన్ ఇన్ చేయండి.",
    signInLink: "సైన్ ఇన్",
    thinking: "సలహా సిద్ధమవుతోంది...",
    open: "వ్యవసాయ సహాయకుడిని తెరవండి",
    privacy: "మీ ప్రశ్న మరియు ఖాతా సందర్భం OpenRouter కు పంపబడతాయి. చాట్ సేవ్ చేయబడదు.",
  },
};

export function AssistantWidget() {
  const { isAuthenticated, isLoading, role } = useAuth();
  const { language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef(null);
  const generation = useRef(0);
  const supportedRole = role === "farmer" || role === "nursery";
  const text = COPY[language] || COPY.en;

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy, open]);

  if (!isLoading && isAuthenticated && !supportedRole) return null;

  function newChat() {
    generation.current += 1;
    setMessages([]);
    setInput("");
    setError("");
    setBusy(false);
  }

  async function send(event) {
    event.preventDefault();
    const question = input.trim();
    if (!question || busy || !isAuthenticated || !supportedRole) return;

    const requestId = generation.current;
    const history = messages.slice(-8).map(({ role: messageRole, text: content }) => ({
      role: messageRole,
      content,
    }));
    setMessages(current => [...current, { role: "user", text: question }]);
    setInput("");
    setError("");
    setBusy(true);

    try {
      const response = await apiClient.askNurseryAssistant({
        message: question,
        language: ["en", "hi", "te"].includes(language) ? language : "en",
        history,
      });
      if (requestId === generation.current) {
        setMessages(current => [...current, { role: "assistant", text: response.answer }]);
      }
    } catch (err) {
      if (requestId === generation.current) {
        setMessages(current => current.slice(0, -1));
        setInput(question);
        setError(err.message || "Could not get an answer. Try again.");
      }
    } finally {
      if (requestId === generation.current) setBusy(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
      {open && (
        <section
          aria-label={text.title}
          className="flex h-[min(34rem,calc(100dvh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[#DCE8DF] bg-white shadow-2xl"
        >
          <header className="flex items-center justify-between gap-3 bg-[#0A5030] px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15">
                <Sprout className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">{text.title}</h2>
                <p className="text-xs text-white/75">{text.subtitle}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={newChat}
                aria-label={text.newChat}
                title={text.newChat}
                className="rounded-lg p-2 text-white/90 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close assistant"
                className="rounded-lg p-2 text-white/90 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto bg-[#F7F9F7] p-3">
            <div className="max-w-[90%] rounded-2xl rounded-tl-sm border border-[#E2E8E3] bg-white p-3 text-sm text-[#26352B]">
              <p className="mb-1 flex items-center gap-1.5 font-semibold text-[#0A5030]">
                <Bot className="h-4 w-4" aria-hidden="true" />
                {text.title}
              </p>
              {text.greeting}
            </div>

            {!isAuthenticated && (
              <div className="rounded-xl border border-[#DCE8DF] bg-white p-3 text-sm text-[#475569]">
                <p>{text.signIn}</p>
                <Link href="/login" className="mt-2 inline-block font-semibold text-[#0A5030] underline">
                  {text.signInLink}
                </Link>
              </div>
            )}

            {messages.map((message, index) => (
              <div
                key={`${index}-${message.role}`}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <p className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-3 py-2.5 text-sm ${
                  message.role === "user"
                    ? "rounded-br-sm bg-[#0A5030] text-white"
                    : "rounded-tl-sm border border-[#E2E8E3] bg-white text-[#26352B]"
                }`}>
                  {message.text}
                </p>
              </div>
            ))}

            {busy && <p role="status" className="text-xs text-slate-500">{text.thinking}</p>}
            <div aria-live="polite" />
          </div>

          {isAuthenticated && supportedRole && <p className="border-t border-[#E2E8E3] px-3 py-2 text-[10px] leading-4 text-slate-500">{text.privacy}</p>}

          {error && <p role="alert" className="border-t border-red-100 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}

          {isAuthenticated && supportedRole && (
            <form onSubmit={send} className="flex items-end gap-2 border-t border-[#E2E8E3] bg-white p-3">
              <label className="sr-only" htmlFor="assistant-widget-question">Question</label>
              <textarea
                id="assistant-widget-question"
                rows={1}
                maxLength={2500}
                value={input}
                onChange={event => setInput(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder={text.placeholder}
                className="max-h-24 min-h-10 min-w-0 flex-1 resize-y rounded-xl border border-[#DCE8DF] px-3 py-2.5 text-sm outline-none focus:border-[#0A5030] focus:ring-2 focus:ring-[#0A5030]/15"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                aria-label={text.send}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0A5030] text-white hover:bg-[#12633E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          )}
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-label={open ? "Close farming assistant" : text.open}
        aria-expanded={open}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-[#047857] text-white shadow-lg transition hover:bg-[#065F46] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#047857]/30"
      >
        {open ? <X className="h-6 w-6" aria-hidden="true" /> : <MessageCircle className="h-6 w-6" aria-hidden="true" />}
      </button>
    </div>
  );
}
