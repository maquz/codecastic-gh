import { useEffect, useState, useCallback, useMemo } from 'react';
import type { FormEvent } from 'react';
import { api } from '../lib/client';
import {
    Trophy,
    Gamepad2,
    Sparkles,
    Gift,
    Flame,
    Award,
    Loader2,
    CheckCircle2,
    Clock,
    HelpCircle,
    Plus,
    Trash2,
    Lightbulb,
    MessageSquare,
    Zap,
} from 'lucide-react';

interface PlayAndPrizesHubProps {
    hubRole: 'principal' | 'teacher' | 'student' | 'parent';
    token: string;
    user: any;
    availableSubjects: string[];
    onNavigateCommunication?: () => void;
    flash?: (ok: boolean, text: string) => void;
}

export default function PlayAndPrizesHub({
    hubRole,
    token,
    user,
    availableSubjects,
    onNavigateCommunication,
    flash,
}: PlayAndPrizesHubProps) {
    const [loading, setLoading] = useState(true);
    const [xp, setXp] = useState(0);
    const [streak, setStreak] = useState(0);
    const [badges, setBadges] = useState<string[]>([]);
    const [leaderboard, setLeaderboard] = useState<any[]>([]);
    const [prizes, setPrizes] = useState<any[]>([]);
    const [redemptions, setRedemptions] = useState<any[]>([]);

    const [activeTab, setActiveTab] = useState<'games' | 'prizes' | 'leaderboard'>(
        hubRole === 'student' ? 'games' : 'prizes'
    );

    // Prize management state (Principal / Teacher)
    const [prizeTitle, setPrizeTitle] = useState('');
    const [prizeDesc, setPrizeDesc] = useState('');
    const [prizeCost, setPrizeCost] = useState(100);
    const [savingPrize, setSavingPrize] = useState(false);

    // Game state: Quiz Blitz & Concept Match
    const [selectedSubject, setSelectedSubject] = useState<string>(availableSubjects[0] || 'Computing');
    const [gameMode, setGameMode] = useState<'menu' | 'blitz' | 'match'>('menu');
    const [gameQuestions, setGameQuestions] = useState<any[]>([]);
    const [loadingGame, setLoadingGame] = useState(false);

    // Blitz state
    const [blitzIdx, setBlitzIdx] = useState(0);
    const [blitzScore, setBlitzScore] = useState(0);
    const [blitzCombo, setBlitzCombo] = useState(0);
    const [blitzTimeLeft, setBlitzTimeLeft] = useState(60);
    const [blitzDone, setBlitzDone] = useState(false);
    const [blitzFeedback, setBlitzFeedback] = useState<string | null>(null);
    const [aiHint, setAiHint] = useState<string | null>(null);
    const [loadingHint, setLoadingHint] = useState(false);

    // Concept Match state
    const [matchPairs, setMatchPairs] = useState<{ id: string; prompt: string; answer: string }[]>([]);
    const [shuffledAnswers, setShuffledAnswers] = useState<{ id: string; text: string }[]>([]);
    const [selectedPromptId, setSelectedPromptId] = useState<string | null>(null);
    const [matchedIds, setMatchedIds] = useState<string[]>([]);
    const [matchAttempts, setMatchAttempts] = useState(0);
    const [matchDone, setMatchDone] = useState(false);

    const notify = useCallback(
        (ok: boolean, text: string) => {
            if (flash) flash(ok, text);
        },
        [flash]
    );

    const loadStatus = useCallback(async () => {
        if (!token) return;
        setLoading(true);
        try {
            const res = await api.post('/api/gamification/status', { token });
            setXp(Number(res.data?.xp ?? 0));
            setStreak(Number(res.data?.streak ?? 0));
            setBadges(Array.isArray(res.data?.badges) ? res.data.badges : []);
            setLeaderboard(Array.isArray(res.data?.leaderboard) ? res.data.leaderboard : []);
            setPrizes(Array.isArray(res.data?.prizes) ? res.data.prizes : []);
            setRedemptions(Array.isArray(res.data?.redemptions) ? res.data.redemptions : []);
        } catch {
            // ignore silently
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        loadStatus();
    }, [loadStatus]);

    const submitGameXp = useCallback(
        async (gameType: 'quiz_blitz' | 'concept_match', score: number, total: number, xpEarned: number) => {
            try {
                const res = await api.post('/api/gamification/submit-game', {
                    token,
                    gameType,
                    subject: selectedSubject,
                    score,
                    total,
                    xpEarned,
                });
                if (typeof res.data?.xp === 'number') setXp(res.data.xp);
                if (typeof res.data?.streak === 'number') setStreak(res.data.streak);
                if (Array.isArray(res.data?.badges)) setBadges(res.data.badges);
                loadStatus();
                notify(
                    true,
                    res.data?.demo
                        ? `Demo round complete! (+${xpEarned} XP preview — not saved for demo accounts)`
                        : `Awesome! You earned +${xpEarned} XP!`
                );
            } catch {
                // ignore
            }
        },
        [token, selectedSubject, loadStatus, notify]
    );

    // Blitz countdown timer
    useEffect(() => {
        if (gameMode !== 'blitz' || blitzDone) return;
        if (blitzTimeLeft <= 0) {
            setBlitzDone(true);
            const xpEarned = Math.max(10, blitzScore * 15);
            submitGameXp('quiz_blitz', blitzScore, gameQuestions.length, xpEarned);
            return;
        }
        const t = setTimeout(() => setBlitzTimeLeft((s) => s - 1), 1000);
        return () => clearTimeout(t);
    }, [gameMode, blitzDone, blitzTimeLeft, blitzScore, gameQuestions.length, submitGameXp]);

    const startGame = async (mode: 'blitz' | 'match') => {
        setLoadingGame(true);
        setAiHint(null);
        setBlitzFeedback(null);
        try {
            const lvl = user?.gradeLevel ?? 8;
            const res = await api.get(
                `/api/questions?subject=${encodeURIComponent(selectedSubject)}&level=${encodeURIComponent(String(lvl))}&userId=${encodeURIComponent(String(user?.id || ''))}`
            );
            const pool: any[] = Array.isArray(res.data?.questions) ? res.data.questions : [];
            const usable = pool.filter((q) => Array.isArray(q.options) && q.options.length >= 2 && q.text);
            if (usable.length < 3) {
                notify(false, `Not enough questions in ${selectedSubject} yet. Try another subject!`);
                return;
            }
            const shuffled = [...usable].sort(() => Math.random() - 0.5);
            if (mode === 'blitz') {
                setGameQuestions(shuffled.slice(0, 12));
                setBlitzIdx(0);
                setBlitzScore(0);
                setBlitzCombo(0);
                setBlitzTimeLeft(60);
                setBlitzDone(false);
                setGameMode('blitz');
            } else {
                const chosen = shuffled.slice(0, Math.min(5, shuffled.length));
                const pairs = chosen.map((q, idx) => ({
                    id: String(q.id || idx),
                    prompt: String(q.text).slice(0, 110),
                    answer: String(q.options[q.correctIndex ?? 0] || ''),
                }));
                setMatchPairs(pairs);
                setShuffledAnswers(
                    pairs
                        .map((p) => ({ id: p.id, text: p.answer }))
                        .sort(() => Math.random() - 0.5)
                );
                setSelectedPromptId(null);
                setMatchedIds([]);
                setMatchAttempts(0);
                setMatchDone(false);
                setGameMode('match');
            }
        } catch {
            notify(false, 'Could not load questions for this game.');
        } finally {
            setLoadingGame(false);
        }
    };

    const handleBlitzAnswer = (optIdx: number) => {
        if (blitzDone || blitzFeedback) return;
        const q = gameQuestions[blitzIdx];
        if (!q) return;
        const isRight = optIdx === (q.correctIndex ?? 0);
        if (isRight) {
            setBlitzScore((s) => s + 1);
            setBlitzCombo((c) => c + 1);
            setBlitzFeedback('Correct! +15 XP');
        } else {
            setBlitzCombo(0);
            setBlitzFeedback(`Oops! Answer: ${q.options[q.correctIndex ?? 0]}`);
        }
        setTimeout(() => {
            setBlitzFeedback(null);
            setAiHint(null);
            if (blitzIdx + 1 >= gameQuestions.length) {
                setBlitzDone(true);
                const finalScore = isRight ? blitzScore + 1 : blitzScore;
                const xpEarned = Math.max(10, finalScore * 15 + (isRight ? blitzCombo * 5 : 0));
                submitGameXp('quiz_blitz', finalScore, gameQuestions.length, xpEarned);
            } else {
                setBlitzIdx((i) => i + 1);
            }
        }, 700);
    };

    const requestAiHint = async () => {
        const q = gameQuestions[blitzIdx];
        if (!q || loadingHint) return;
        setLoadingHint(true);
        try {
            const res = await api.post('/api/ai/hint', {
                token,
                subject: selectedSubject,
                gradeLevel: String(user?.gradeLevel || 'Basic 8'),
                question: q.text,
                options: q.options,
                correctIndex: q.correctIndex ?? 0,
            });
            setAiHint(res.data?.hint || 'Think carefully about the key concept in the question.');
        } catch {
            setAiHint('Focus on the key terms in the question and eliminate clearly unrelated choices.');
        } finally {
            setLoadingHint(false);
        }
    };

    const handleMatchAnswerClick = (ansId: string) => {
        if (!selectedPromptId || matchedIds.includes(ansId) || matchDone) return;
        setMatchAttempts((a) => a + 1);
        if (ansId === selectedPromptId) {
            const nextMatched = [...matchedIds, ansId];
            setMatchedIds(nextMatched);
            setSelectedPromptId(null);
            if (nextMatched.length >= matchPairs.length) {
                setMatchDone(true);
                const xpEarned = Math.max(20, matchPairs.length * 15 - Math.max(0, matchAttempts + 1 - matchPairs.length) * 3);
                submitGameXp('concept_match', matchPairs.length, matchPairs.length, xpEarned);
            }
        } else {
            setSelectedPromptId(null);
        }
    };

    const handleCreatePrize = async (e: FormEvent) => {
        e.preventDefault();
        if (!prizeTitle.trim()) return;
        setSavingPrize(true);
        try {
            await api.post('/api/schoolhub/prizes/save', {
                token,
                title: prizeTitle.trim(),
                description: prizeDesc.trim(),
                xpCost: prizeCost,
            });
            setPrizeTitle('');
            setPrizeDesc('');
            setPrizeCost(100);
            notify(true, 'School prize added!');
            loadStatus();
        } catch {
            notify(false, 'Could not save prize.');
        } finally {
            setSavingPrize(false);
        }
    };

    const handleRedeemPrize = async (prize: any) => {
        if (xp < Number(prize.xpCost || 0)) {
            notify(false, `You need ${prize.xpCost} XP to redeem "${prize.title}".`);
            return;
        }
        try {
            const res = await api.post('/api/schoolhub/prizes/redeem', { token, prizeId: prize.id });
            if (typeof res.data?.xp === 'number') setXp(res.data.xp);
            notify(true, res.data?.message || `Redeemed "${prize.title}"! Your teacher/principal will award it.`);
            loadStatus();
        } catch (err: any) {
            notify(false, err?.response?.data?.error || 'Could not redeem prize.');
        }
    };

    const handleFulfillRedemption = async (redemptionId: string) => {
        try {
            await api.post('/api/schoolhub/prizes/fulfill', { token, id: redemptionId });
            notify(true, 'Marked as Awarded!');
            loadStatus();
        } catch {
            notify(false, 'Could not update redemption status.');
        }
    };

    const handleDeletePrize = async (prizeId: string) => {
        try {
            await api.post('/api/schoolhub/prizes/delete', { token, id: prizeId });
            notify(true, 'Prize removed.');
            loadStatus();
        } catch {
            notify(false, 'Could not delete prize.');
        }
    };

    const canManagePrizes = hubRole === 'principal' || hubRole === 'teacher';
    const subjectChoices = useMemo(
        () => (availableSubjects.length > 0 ? availableSubjects : ['Mathematics', 'Science', 'English Language', 'Computing']),
        [availableSubjects]
    );

    if (loading) {
        return (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                <Loader2 size={20} className="animate-spin mx-auto mb-2 text-[#364c83]" />
                Loading Play, Prizes &amp; Support Hub...
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {/* Header & Student XP / Streak Banner */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-wrap items-center justify-between gap-4">
                <div>
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                        <Gamepad2 size={13} />
                        Interactive Learning, Prizes &amp; Support
                    </div>
                    <h2 className="mt-0.5 text-lg font-extrabold text-slate-900">
                        {hubRole === 'student' ? 'Play, Earn XP & Redeem School Prizes' : 'School Prizes, Leaderboard & Student Engagement'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                        {hubRole === 'student'
                            ? 'Play timed brain games, use AI hints when stuck, climb your class leaderboard, and claim school rewards.'
                            : 'Create real or symbolic prizes to motivate learners and track XP leaderboards across your school.'}
                    </p>
                </div>

                {hubRole === 'student' && (
                    <div className="flex flex-wrap items-center gap-2.5">
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-center">
                            <div className="text-sm font-extrabold text-amber-800 flex items-center gap-1 justify-center">
                                <Zap size={14} /> {xp} XP
                            </div>
                            <div className="text-[10px] font-semibold text-amber-700">Total Points</div>
                        </div>
                        <div className="rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2 text-center">
                            <div className="text-sm font-extrabold text-orange-800 flex items-center gap-1 justify-center">
                                <Flame size={14} /> {streak}d
                            </div>
                            <div className="text-[10px] font-semibold text-orange-700">Study Streak</div>
                        </div>
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-center">
                            <div className="text-sm font-extrabold text-[#364c83] flex items-center gap-1 justify-center">
                                <Award size={14} /> {badges.length}
                            </div>
                            <div className="text-[10px] font-semibold text-[#364c83]">Badges</div>
                        </div>
                    </div>
                )}
            </div>

            {/* Sub-Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 shadow-2xs text-xs font-bold">
                    {hubRole === 'student' && (
                        <button
                            type="button"
                            onClick={() => {
                                setActiveTab('games');
                                setGameMode('menu');
                            }}
                            className={`rounded-lg px-3.5 py-2 transition flex items-center gap-1.5 ${
                                activeTab === 'games' ? 'bg-[#364c83] text-white' : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <Gamepad2 size={14} /> Interactive Games
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setActiveTab('prizes')}
                        className={`rounded-lg px-3.5 py-2 transition flex items-center gap-1.5 ${
                            activeTab === 'prizes' ? 'bg-[#364c83] text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                        <Gift size={14} /> {canManagePrizes ? 'Manage School Prizes' : 'Prize Vault'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('leaderboard')}
                        className={`rounded-lg px-3.5 py-2 transition flex items-center gap-1.5 ${
                            activeTab === 'leaderboard' ? 'bg-[#364c83] text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                        <Trophy size={14} /> Class Leaderboard
                    </button>
                </div>

                {hubRole === 'student' && onNavigateCommunication && (
                    <button
                        type="button"
                        onClick={onNavigateCommunication}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-[#364c83] hover:bg-indigo-100"
                    >
                        <MessageSquare size={14} /> Ask Teacher for Support
                    </button>
                )}
            </div>

            {/* TAB 1: INTERACTIVE GAMES (STUDENT) */}
            {activeTab === 'games' && hubRole === 'student' && (
                <div className="space-y-4">
                    {gameMode === 'menu' && (
                        <>
                            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <h3 className="text-sm font-bold text-slate-900">Choose a Subject &amp; Game Mode</h3>
                                        <p className="text-xs text-slate-500">Every completed round awards XP toward badges and school prizes.</p>
                                    </div>
                                    <select
                                        value={selectedSubject}
                                        onChange={(e) => setSelectedSubject(e.target.value)}
                                        className="input !w-auto text-xs font-semibold"
                                    >
                                        {subjectChoices.map((s) => (
                                            <option key={s} value={s}>{s}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5 flex flex-col justify-between">
                                        <div>
                                            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#364c83] px-2.5 py-0.5 text-[10px] font-bold text-white">
                                                <Clock size={11} /> 60-Second Challenge
                                            </div>
                                            <h4 className="mt-2.5 text-base font-extrabold text-slate-900">Quiz Blitz</h4>
                                            <p className="mt-1 text-xs text-slate-600">
                                                Answer rapid-fire {selectedSubject} questions before time runs out! Build answer streaks for bonus XP and use AI Hints if you get stuck.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={loadingGame}
                                            onClick={() => startGame('blitz')}
                                            className="mt-4 w-full rounded-xl bg-[#364c83] py-2.5 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                        >
                                            {loadingGame ? 'Loading...' : 'Play Quiz Blitz →'}
                                        </button>
                                    </div>

                                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 flex flex-col justify-between">
                                        <div>
                                            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-2.5 py-0.5 text-[10px] font-bold text-white">
                                                <Sparkles size={11} /> Memory &amp; Concept Match
                                            </div>
                                            <h4 className="mt-2.5 text-base font-extrabold text-slate-900">Concept Match</h4>
                                            <p className="mt-1 text-xs text-slate-600">
                                                Match {selectedSubject} questions to their correct answers in as few moves as possible to earn bonus XP!
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={loadingGame}
                                            onClick={() => startGame('match')}
                                            className="mt-4 w-full rounded-xl bg-emerald-700 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                                        >
                                            {loadingGame ? 'Loading...' : 'Play Concept Match →'}
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Badges Showcase */}
                            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                                <h3 className="text-sm font-bold text-slate-900 mb-2">My Achievement Badges</h3>
                                {badges.length === 0 ? (
                                    <p className="text-xs text-slate-400">Play your first game round to unlock your first badge!</p>
                                ) : (
                                    <div className="flex flex-wrap gap-2">
                                        {badges.map((b) => (
                                            <span key={b} className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                                                <Award size={13} /> {b}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </>
                    )}

                    {/* QUIZ BLITZ ACTIVE SCREEN */}
                    {gameMode === 'blitz' && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                                <div className="flex items-center gap-2">
                                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-[#364c83]">
                                        {selectedSubject} · Q{blitzIdx + 1}/{gameQuestions.length}
                                    </span>
                                    {blitzCombo > 1 && (
                                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">
                                            🔥 {blitzCombo}x Streak!
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-3">
                                    <span className={`rounded-lg px-3 py-1 text-xs font-extrabold ${blitzTimeLeft <= 10 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-800'}`}>
                                        ⏱ {blitzTimeLeft}s
                                    </span>
                                    <span className="text-xs font-bold text-emerald-700">Score: {blitzScore}</span>
                                    <button
                                        type="button"
                                        onClick={() => setGameMode('menu')}
                                        className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                                    >
                                        Exit
                                    </button>
                                </div>
                            </div>

                            {blitzDone ? (
                                <div className="py-8 text-center space-y-3">
                                    <Trophy size={40} className="mx-auto text-amber-500" />
                                    <h3 className="text-xl font-extrabold text-slate-900">Time&apos;s Up! Great Effort!</h3>
                                    <p className="text-sm text-slate-600">
                                        You answered <strong>{blitzScore}</strong> out of <strong>{gameQuestions.length}</strong> correctly.
                                    </p>
                                    <div className="flex justify-center gap-3 pt-2">
                                        <button
                                            type="button"
                                            onClick={() => startGame('blitz')}
                                            className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]"
                                        >
                                            Play Again
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setGameMode('menu')}
                                            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                            Back to Games
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                gameQuestions[blitzIdx] && (
                                    <div className="space-y-4">
                                        <div className="text-base font-bold text-slate-900 leading-snug">
                                            {gameQuestions[blitzIdx].text}
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                            <button
                                                type="button"
                                                disabled={loadingHint}
                                                onClick={requestAiHint}
                                                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                            >
                                                {loadingHint ? <Loader2 size={13} className="animate-spin" /> : <Lightbulb size={13} />}
                                                {loadingHint ? 'Getting AI Hint...' : 'Get AI Hint (Support)'}
                                            </button>
                                        </div>

                                        {aiHint && (
                                            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
                                                <strong>AI Hint:</strong> {aiHint}
                                            </div>
                                        )}

                                        {blitzFeedback && (
                                            <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-[#364c83]">
                                                {blitzFeedback}
                                            </div>
                                        )}

                                        <div className="grid gap-2.5 sm:grid-cols-2">
                                            {(gameQuestions[blitzIdx].options || []).map((opt: string, idx: number) => (
                                                <button
                                                    key={idx}
                                                    type="button"
                                                    onClick={() => handleBlitzAnswer(idx)}
                                                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-left text-xs font-semibold text-slate-800 hover:border-[#364c83] hover:bg-indigo-50 transition"
                                                >
                                                    <span className="font-bold text-[#364c83] mr-2">{['A', 'B', 'C', 'D'][idx]}.</span>
                                                    {opt}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )
                            )}
                        </div>
                    )}

                    {/* CONCEPT MATCH ACTIVE SCREEN */}
                    {gameMode === 'match' && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
                            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                                <div>
                                    <h3 className="text-sm font-bold text-slate-900">Concept Match · {selectedSubject}</h3>
                                    <p className="text-xs text-slate-500">Click a question on the left, then click its matching answer on the right.</p>
                                </div>
                                <div className="flex items-center gap-3 text-xs">
                                    <span className="font-bold text-emerald-700">{matchedIds.length}/{matchPairs.length} matched</span>
                                    <button type="button" onClick={() => setGameMode('menu')} className="text-slate-500 hover:text-slate-800 font-semibold">
                                        Exit
                                    </button>
                                </div>
                            </div>

                            {matchDone ? (
                                <div className="py-8 text-center space-y-3">
                                    <CheckCircle2 size={40} className="mx-auto text-emerald-600" />
                                    <h3 className="text-xl font-extrabold text-slate-900">All Pairs Matched!</h3>
                                    <p className="text-xs text-slate-600">Completed in {matchAttempts} attempts.</p>
                                    <div className="flex justify-center gap-3 pt-2">
                                        <button type="button" onClick={() => startGame('match')} className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white">
                                            Play Again
                                        </button>
                                        <button type="button" onClick={() => setGameMode('menu')} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700">
                                            Back to Games
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="space-y-2">
                                        {matchPairs.map((p) => {
                                            const isMatched = matchedIds.includes(p.id);
                                            const isSel = selectedPromptId === p.id;
                                            return (
                                                <button
                                                    key={p.id}
                                                    type="button"
                                                    disabled={isMatched}
                                                    onClick={() => setSelectedPromptId(p.id)}
                                                    className={`w-full rounded-xl border p-3 text-left text-xs transition ${
                                                        isMatched
                                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 opacity-60'
                                                            : isSel
                                                            ? 'border-[#364c83] bg-indigo-50 font-bold text-[#364c83]'
                                                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                                                    }`}
                                                >
                                                    {p.prompt}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div className="space-y-2">
                                        {shuffledAnswers.map((a) => {
                                            const isMatched = matchedIds.includes(a.id);
                                            return (
                                                <button
                                                    key={a.id}
                                                    type="button"
                                                    disabled={isMatched || !selectedPromptId}
                                                    onClick={() => handleMatchAnswerClick(a.id)}
                                                    className={`w-full rounded-xl border p-3 text-left text-xs transition ${
                                                        isMatched
                                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 opacity-60'
                                                            : selectedPromptId
                                                            ? 'border-indigo-200 bg-indigo-50/40 hover:bg-indigo-100 text-slate-900 font-semibold'
                                                            : 'border-slate-200 bg-slate-50 text-slate-500'
                                                    }`}
                                                >
                                                    {a.text}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* TAB 2: SCHOOL PRIZE VAULT */}
            {activeTab === 'prizes' && (
                <div className="space-y-4">
                    {canManagePrizes && (
                        <form onSubmit={handleCreatePrize} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                                <Plus size={15} className="text-[#364c83]" /> Add School Prize / Reward
                            </h3>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <input
                                    required
                                    value={prizeTitle}
                                    onChange={(e) => setPrizeTitle(e.target.value)}
                                    placeholder="Prize Title (e.g. Exercise Book Pack)"
                                    className="input text-xs"
                                />
                                <input
                                    value={prizeDesc}
                                    onChange={(e) => setPrizeDesc(e.target.value)}
                                    placeholder="Details (e.g. Collected from Class Teacher)"
                                    className="input text-xs"
                                />
                                <div className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        min={10}
                                        max={10000}
                                        value={prizeCost}
                                        onChange={(e) => setPrizeCost(Number(e.target.value))}
                                        className="input text-xs"
                                        placeholder="XP Cost"
                                    />
                                    <button
                                        type="submit"
                                        disabled={savingPrize}
                                        className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] whitespace-nowrap"
                                    >
                                        {savingPrize ? 'Saving...' : 'Add Prize'}
                                    </button>
                                </div>
                            </div>
                        </form>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {prizes.length === 0 ? (
                            <div className="sm:col-span-2 lg:col-span-3 rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
                                No school prizes configured yet. {canManagePrizes ? 'Add your first reward above!' : 'Ask your teacher or principal to add school prizes.'}
                            </div>
                        ) : (
                            prizes.map((p) => (
                                <div key={p.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs flex flex-col justify-between">
                                    <div>
                                        <div className="flex items-start justify-between gap-2">
                                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                                                <Gift size={12} /> {p.xpCost} XP
                                            </span>
                                            {canManagePrizes && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeletePrize(p.id)}
                                                    className="text-slate-400 hover:text-rose-600"
                                                    title="Delete prize"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            )}
                                        </div>
                                        <h4 className="mt-2.5 text-sm font-bold text-slate-900">{p.title}</h4>
                                        {p.description && <p className="mt-1 text-xs text-slate-500">{p.description}</p>}
                                    </div>
                                    {hubRole === 'student' && (
                                        <button
                                            type="button"
                                            disabled={xp < Number(p.xpCost || 0)}
                                            onClick={() => handleRedeemPrize(p)}
                                            className="mt-4 w-full rounded-xl bg-[#364c83] py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:bg-slate-200 disabled:text-slate-500"
                                        >
                                            {xp >= Number(p.xpCost || 0) ? `Redeem (${p.xpCost} XP)` : `Need ${Number(p.xpCost || 0) - xp} more XP`}
                                        </button>
                                    )}
                                </div>
                            ))
                        )}
                    </div>

                    {/* Prize Redemptions */}
                    {redemptions.length > 0 && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                            <h3 className="text-sm font-bold text-slate-900 mb-3">
                                {hubRole === 'student' ? 'My Redeemed Prizes' : 'Student Prize Redemptions'}
                            </h3>
                            <div className="space-y-2">
                                {redemptions.map((r) => (
                                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                                        <div>
                                            <span className="font-bold text-slate-900">{r.prizeTitle}</span>
                                            {canManagePrizes && <span className="text-slate-500"> · {r.studentName}</span>}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                                r.status === 'Awarded' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                                            }`}>
                                                {r.status}
                                            </span>
                                            {canManagePrizes && r.status !== 'Awarded' && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleFulfillRedemption(r.id)}
                                                    className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800"
                                                >
                                                    Mark Awarded
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* TAB 3: CLASS LEADERBOARD */}
            {activeTab === 'leaderboard' && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between mb-3">
                        <div>
                            <h3 className="text-sm font-bold text-slate-900">School &amp; Class XP Leaderboard</h3>
                            <p className="text-xs text-slate-500">Top learners ranked by XP earned from quizzes and interactive games.</p>
                        </div>
                        <HelpCircle size={16} className="text-slate-400" />
                    </div>
                    {leaderboard.length === 0 ? (
                        <p className="text-xs text-slate-400 py-6 text-center">No leaderboard entries yet. Start playing games to claim #1!</p>
                    ) : (
                        <div className="space-y-2">
                            {leaderboard.map((row, idx) => (
                                <div key={row.id || idx} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/60 px-3.5 py-2.5 text-xs">
                                    <div className="flex items-center gap-3">
                                        <span className={`flex h-6 w-6 items-center justify-center rounded-full font-extrabold ${
                                            idx === 0 ? 'bg-amber-100 text-amber-800' : idx === 1 ? 'bg-slate-200 text-slate-700' : idx === 2 ? 'bg-orange-100 text-orange-800' : 'bg-white text-slate-500 border border-slate-200'
                                        }`}>
                                            {idx + 1}
                                        </span>
                                        <div>
                                            <div className="font-bold text-slate-900">{row.name}</div>
                                            <div className="text-[11px] text-slate-400">{row.classSection || `Basic ${row.gradeLevel || ''}`}</div>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <span className="text-[11px] text-orange-600 font-semibold">🔥 {row.streak || 0}d</span>
                                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-extrabold text-[#364c83]">{row.xp || 0} XP</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
