import { useState } from 'react';
import type { FormEvent } from 'react';
import { Sparkles, X, Send, Loader2, MessageCircle } from 'lucide-react';
import { api } from '../lib/client';

interface ChatMsg {
    role: 'user' | 'assistant';
    text: string;
}

export default function WebsiteAiWidget() {
    const [open, setOpen] = useState(false);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [messages, setMessages] = useState<ChatMsg[]>([
        {
            role: 'assistant',
            text: 'Hi! I am the Codecastic GH AI Assistant. Ask me about our software & web development, IT training, School Hub, or ExamHub.',
        },
    ]);

    const sendMessage = async (e: FormEvent) => {
        e.preventDefault();
        const q = input.trim();
        if (!q || busy) return;
        setInput('');
        setMessages((prev) => [...prev, { role: 'user', text: q }]);
        setBusy(true);
        try {
            const res = await api.post('/api/ai/website-chat', { message: q });
            setMessages((prev) => [
                ...prev,
                {
                    role: 'assistant',
                    text: res.data?.reply || 'Please reach us via the Contact page for detailed inquiries.',
                },
            ]);
        } catch {
            setMessages((prev) => [
                ...prev,
                {
                    role: 'assistant',
                    text: 'Codecastic GH builds software, websites, mobile apps, School Hub, and ExamHub, and provides IT & cybersecurity solutions across Ghana. Visit /contact to speak with our team!',
                },
            ]);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="fixed bottom-5 right-5 z-50 print:hidden">
            {open ? (
                <div className="w-[330px] sm:w-[360px] rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col">
                    <div className="flex items-center justify-between bg-[#364c83] px-4 py-3 text-white">
                        <div className="flex items-center gap-2">
                            <Sparkles size={16} className="text-amber-300" />
                            <div>
                                <div className="text-xs font-bold leading-tight">Codecastic GH AI</div>
                                <div className="text-[10px] text-indigo-200">Powered by Google Gemini</div>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setOpen(false)}
                            aria-label="Close AI Assistant"
                            className="rounded-lg p-1 text-indigo-100 hover:bg-white/15 hover:text-white"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    <div className="max-h-72 overflow-y-auto p-3.5 space-y-2.5 bg-slate-50/70 text-xs">
                        {messages.map((m, idx) => (
                            <div
                                key={idx}
                                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                            >
                                <div
                                    className={`max-w-[85%] rounded-2xl px-3 py-2 leading-relaxed ${
                                        m.role === 'user'
                                            ? 'bg-[#364c83] text-white rounded-br-xs'
                                            : 'bg-white border border-slate-200 text-slate-700 rounded-bl-xs shadow-2xs'
                                    }`}
                                >
                                    {m.text}
                                </div>
                            </div>
                        ))}
                        {busy && (
                            <div className="flex justify-start">
                                <div className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-slate-500">
                                    <Loader2 size={13} className="animate-spin text-[#364c83]" />
                                    Thinking...
                                </div>
                            </div>
                        )}
                    </div>

                    <form onSubmit={sendMessage} className="flex items-center gap-2 border-t border-slate-200 bg-white p-2.5">
                        <input
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            placeholder="Ask about services, School Hub, ExamHub..."
                            maxLength={350}
                            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#364c83] focus:bg-white"
                        />
                        <button
                            type="submit"
                            disabled={busy || !input.trim()}
                            aria-label="Send message"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#364c83] text-white hover:bg-[#1f2d57] disabled:opacity-50"
                        >
                            <Send size={14} />
                        </button>
                    </form>
                </div>
            ) : (
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                    className="inline-flex items-center gap-2 rounded-full bg-[#364c83] px-4 py-2.5 text-xs font-bold text-white shadow-lg hover:bg-[#1f2d57] transition"
                >
                    <MessageCircle size={15} />
                    <span>Ask Codecastic AI</span>
                </button>
            )}
        </div>
    );
}
