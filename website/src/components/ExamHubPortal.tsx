import { useEffect, useState, useCallback, useMemo } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { api } from '@appdeploy/client';
import { TRACKS } from '../exams';
import { navigate } from '../ui';
import {
    SchoolAuthModal,
    SchoolAdminPortalView,
    TeacherPortalView,
    isTeacherUser,
    emitSystemSync,
    getSchoolAvailableLevels,
    isShsSchoolOnly,
} from './SchoolTeacherPortal';
import type { PortalUser } from './SchoolTeacherPortal';
import SpecialLessonNotesAdmin from './SpecialLessonNotesAdmin';
import {
    GraduationCap,
    BookOpen,
    Calculator,
    Monitor,
    FlaskConical,
    Languages,
    Lock,
    LogOut,
    Plus,
    Trash2,
    ChevronLeft,
    ChevronRight,
    CheckCircle2,
    XCircle,
    Loader2,
    RotateCcw,
    Trophy,
    ClipboardCheck,
    ArrowLeft,
    ArrowRight,
    UserCheck,
    School,
    Eye,
    EyeOff,
    Pencil,
    Download,
    Upload,
    FileText,
    FileSpreadsheet,
    FileCode,
    Users,
    Activity,
    TrendingUp,
    Award,
    Search,
    Calendar,
    Clock,
    BarChart3,
    Sparkles,
    ChevronDown,
    ChevronUp,
    X,
    Mail,
    Phone,
    ExternalLink,
    Database,
    AlertCircle,
    Send,
    CornerUpLeft,
    Paperclip,
    Pause,
    Play,
    StopCircle,
    Check,
    Wifi,
    WifiOff,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    Crown,
    UserPlus,
    Home,
    Star,
    Wallet,
    User,
    Key,
} from 'lucide-react';
import {
    saveOfflinePack,
    getMatchingOfflinePack,
    getOfflineQuestions,
    getOfflineSubjects,
    queueOfflineResult,
    getPendingSyncQueue,
    removePendingSync,
    getOfflineResults,
} from '../lib/offlineDb';

export type Level = number | string;

export const TRACK_NAMES: Record<string, string> = {
    'ges-promotion': 'GES Promotion Exams',
    'basic': 'Basic 4 to 9 (BECE)',
    'bece': 'Basic 4 to 9 (BECE)',
    'shs': 'WASSCE (SHS 1 - 3)',
    'wassce': 'WASSCE (SHS 1 - 3)',
    'gtle': 'GTLE (Teacher Licensure) Exams',
};

export const DEFAULT_TIMERS: Record<string, number> = {
    'ges-promotion': 45,
    'basic': 30,
    'bece': 45,
    'shs': 45,
    'wassce': 60,
    'gtle': 60,
};

export function getTrackSlugForCandidate(c: { accountType?: string; gradeLevel?: Level }): string {
    if (c.accountType === 'ges-promo') return 'ges-promotion';
    const lvl = String(c.gradeLevel || '').toUpperCase();
    if (lvl === 'BECE') return 'bece';
    if (lvl === 'WASSCE') return 'wassce';
    if (lvl === 'GTLE') return 'gtle';
    if (lvl.startsWith('SHS') || lvl === 'SHS 1' || lvl === 'SHS 2' || lvl === 'SHS 3') return 'shs';
    return 'basic';
}

/**
 * Official Ghana WAEC BECE Stanine Grading Scale.
 * Enforced strictly ONLY for candidates who completed 100 questions in a sitting.
 */
export function getBeceStanineGrade(percent: number, totalQuestions: number) {
    if (totalQuestions !== 100) return null;
    const p = Math.round(percent);
    if (p >= 90) return { grade: 1, label: 'Grade 1', remark: 'Highest Distinction', desc: 'Score: 90–100% (Highest Distinction / Excellent Mastery)' };
    if (p >= 80) return { grade: 2, label: 'Grade 2', remark: 'Higher Distinction', desc: 'Score: 80–89% (Distinction / Outstanding Mastery)' };
    if (p >= 70) return { grade: 3, label: 'Grade 3', remark: 'High Pass', desc: 'Score: 70–79% (High Pass / Very Good Competence)' };
    if (p >= 60) return { grade: 4, label: 'Grade 4', remark: 'Pass', desc: 'Score: 60–69% (Good Standard Pass)' };
    if (p >= 55) return { grade: 5, label: 'Grade 5', remark: 'Pass', desc: 'Score: 55–59% (Credit / Satisfactory Pass)' };
    if (p >= 50) return { grade: 6, label: 'Grade 6', remark: 'Standard Pass', desc: 'Score: 50–54% (Standard Benchmark Pass)' };
    if (p >= 40) return { grade: 7, label: 'Grade 7', remark: 'Pass', desc: 'Score: 40–49% (Pass / Basic Foundation)' };
    if (p >= 35) return { grade: 8, label: 'Grade 8', remark: 'Pass', desc: 'Score: 35–39% (Narrow Pass)' };
    return { grade: 9, label: 'Grade 9', remark: 'Remedial', desc: 'Score: 0–34% (Remedial / Needs Intensive Practice)' };
}

type Subject = { id: string; name: string; categories?: string[] };

const SUBJECT_CATEGORIES: { slug: string; label: string; trackCode: string | null }[] = [
    { slug: 'basic', label: 'Basic 4 to 9 (BECE)', trackCode: null },
    { slug: 'shs', label: 'WASSCE (SHS 1 - 3)', trackCode: 'SHS' },
    { slug: 'gtle', label: 'GTLE', trackCode: 'GTLE' },
    { slug: 'ges-promotion', label: 'GES Promotion Exams', trackCode: 'GES-PROMO' },
];

function normalizeTrackSlug(slugOrCode: string): string {
    const s = String(slugOrCode || '').trim().toLowerCase();
    if (s === 'bece' || s === 'basic') return 'basic';
    if (s === 'wassce' || s === 'shs') return 'shs';
    if (s === 'gtle') return 'gtle';
    if (s === 'ges-promotion' || s === 'ges-promo') return 'ges-promotion';
    return s;
}

function getEffectiveSubjectCategories(s: Subject): string[] {
    if (Array.isArray(s.categories) && s.categories.length > 0) {
        return s.categories.map(normalizeTrackSlug);
    }
    const n = s.name.toLowerCase();
    if (n.includes('professional studies')) return ['gtle'];
    if (n === 'ict' || n.includes('information and communications technology') || n.startsWith('ict ')) {
        return ['shs'];
    }
    return ['basic', 'shs'];
}

function subjectBelongsToTrack(s: Subject, trackSlug: string): boolean {
    const normSlug = normalizeTrackSlug(trackSlug);
    return getEffectiveSubjectCategories(s).includes(normSlug);
}
type ContactMsg = {
    id: string;
    name: string;
    email: string;
    phone: string;
    topic: string;
    message: string;
    createdAt: number;
    repliedAt?: number;
    replyCount?: number;
    lastReply?: string;
};
type UploadedAnswerFile = {
    name: string;
    type: string;
    size: number;
    dataUrl: string;
};
type ExamQ = {
    id: string;
    type?: 'multiple_choice' | 'text' | 'file_upload';
    text: string;
    imageUrl?: string | null;
    options: string[];
    correctIndex?: number;
    acceptedAnswer?: string;
    longAnswer?: boolean;
    allowedFileTypes?: 'any' | 'images_pdf' | 'documents' | string;
    explanation?: string;
    passage?: string | null;
    passageTitle?: string | null;
    passageType?: string | null;
    year?: string;
    category?: string;
    rank?: string;
    subjectId?: string;
    subjectName?: string;
};
type AdminQ = ExamQ & { subjectId: string; level: Level; correctIndex: number; explanation: string };
type ReviewItem = {
    id: string;
    type?: 'multiple_choice' | 'text' | 'file_upload';
    imageUrl?: string | null;
    correctIndex: number;
    chosen: number | null;
    textAnswer?: string | null;
    acceptedAnswer?: string | null;
    fileAnswer?: UploadedAnswerFile | null;
    pendingReview?: boolean;
    correct: boolean;
    explanation: string;
};
type ResultRow = {
    id: string;
    studentName: string;
    studentEmail?: string;
    schoolName?: string;
    level: Level;
    subjectName: string;
    score: number;
    total: number;
    percent: number;
    createdAt: number;
};

type CandidateRow = {
    id: string;
    name: string;
    email: string;
    role?: string;
    adminRole?: 'superadmin' | 'admin' | 'editor' | null;
    isSuperAdmin?: boolean;
    accountType: 'ges-promo' | 'student';
    gradeLevel: Level;
    region: string;
    promotionRank: string;
    schoolName: string;
    registeredAt: number;
    examsTaken: number;
    avgPercent: number;
    bestPercent: number;
    lastExamAt: number | null;
    lastSubject: string | null;
    performanceStatus: 'Distinction' | 'Pass' | 'Remedial' | 'Pending';
    recentResults: {
        id: string;
        subjectName: string;
        level: Level;
        score: number;
        total: number;
        percent: number;
        createdAt: number;
    }[];
};

type CandidatesStats = {
    totalCandidates: number;
    totalExams: number;
    overallAverage: number;
    passRate: number;
    distinctionRate: number;
};

type StudentUser = {
    id: string;
    name: string;
    email: string;
    role?: 'student' | 'teacher' | 'school_admin' | 'ges-promo' | 'admin' | 'superadmin' | 'editor';
    adminRole?: 'superadmin' | 'admin' | 'editor';
    isSuperAdmin?: boolean;
    accountType?: 'student' | 'ges-promo' | 'teacher' | 'school_admin';
    schoolId?: string;
    schoolName: string;
    schoolCode?: string;
    studentCode?: string;
    classSection?: string;
    assignedSubjects?: string[];
    assignedLevels?: (string | number)[];
    gradeLevel: Level;
    isTeacher?: boolean;
    teacherCode?: string;
    region?: string;
    promotionRank?: string;
    gender?: string;
};

const TOKEN_KEY = 'codecastic_examhub_token';
const SCHOOL_LEVELS: number[] = [4, 5, 6, 7, 8, 9];
const SHS_LEVELS: string[] = ['SHS 1', 'SHS 2', 'SHS 3'];
const EXAM_TRACKS: { id: string; label: string }[] = [
    { id: 'BECE', label: 'BECE' },
    { id: 'WASSCE', label: 'WASSCE' },
    { id: 'GTLE', label: 'GTLE' },
    { id: 'GES-PROMO', label: 'GES Promotion' },
];
const GHANA_REGIONS: string[] = [
    'Ahafo',
    'Ashanti',
    'Bono',
    'Bono East',
    'Central',
    'Eastern',
    'Greater Accra',
    'North East',
    'Northern',
    'Oti',
    'Savannah',
    'Upper East',
    'Upper West',
    'Volta',
    'Western',
    'Western North',
];
const PROMOTION_RANKS: string[] = [
    'Assistant Director II (AD II)',
    'Assistant Director I (AD I)',
    'Deputy Director (DD)',
    'Director II (Dir II)',
    'Director I (Dir I)',
];
const PROMOTION_RANK_ITEMS: Subject[] = [
    { id: 'rank-ad-ii', name: 'Assistant Director II (AD II)' },
    { id: 'rank-ad-i', name: 'Assistant Director I (AD I)' },
    { id: 'rank-dd', name: 'Deputy Director (DD)' },
    { id: 'rank-dir-ii', name: 'Director II (Dir II)' },
    { id: 'rank-dir-i', name: 'Director I (Dir I)' },
];
const PROMOTION_RANK_CODE_BY_ID: Record<string, string> = {
    'rank-ad-ii': 'AD_II',
    'rank-ad-i': 'AD_I',
    'rank-dd': 'DD',
    'rank-dir-ii': 'DIR_II',
    'rank-dir-i': 'DIR_I',
};
const LETTERS = ['A', 'B', 'C', 'D'];

function isSchoolAdminUser(u?: StudentUser | null): boolean {
    if (!u) return false;
    return u.role === 'school_admin' || u.accountType === 'school_admin';
}

function hasAdminPortalAccess(u?: StudentUser | null): boolean {
    if (!u) return false;
    const isMark = Boolean(u.email && u.email.trim().toLowerCase() === 'anibrikamark@gmail.com');
    return Boolean(
        isMark ||
        u.isSuperAdmin ||
        u.adminRole === 'superadmin' ||
        u.adminRole === 'admin' ||
        u.adminRole === 'editor' ||
        u.role === 'superadmin' ||
        u.role === 'admin' ||
        u.role === 'editor'
    );
}

function isSchoolStaffOrAdmin(u?: StudentUser | null): boolean {
    if (!u) return false;
    return !!(
        hasAdminPortalAccess(u) ||
        isSchoolAdminUser(u) ||
        isTeacherUser(u)
    );
}

function levelLabel(l: Level): string {
    if (l === 'ADMIN') return 'Basic 8';
    if (typeof l === 'number') return `Basic ${l}`;
    if (l === 'SHS') return 'SHS 1 - 3';
    if (SHS_LEVELS.includes(String(l))) return String(l);
    return EXAM_TRACKS.find((t) => t.id === l)?.label ?? String(l);
}

function parseLevel(v: string): Level {
    return /^\d+$/.test(v) ? Number(v) : v;
}

function errMsg(e: any, fallback: string): string {
    return e?.response?.data?.error || fallback;
}

function slugForUser(u: StudentUser): string {
    if (isSchoolStaffOrAdmin(u)) return 'basic';
    if (u.accountType === 'ges-promo' || u.gradeLevel === 'GES-PROMO') return 'ges-promotion';
    if (u.gradeLevel === 'BECE') return 'basic';
    if (u.gradeLevel === 'SHS' || SHS_LEVELS.includes(String(u.gradeLevel))) return 'shs';
    if (u.gradeLevel === 'WASSCE') return 'shs';
    if (u.gradeLevel === 'GTLE') return 'gtle';
    return 'basic';
}

function userMatchesSection(u: StudentUser, activeSlug: string): boolean {
    if (isSchoolStaffOrAdmin(u)) return true;
    const userSlug = slugForUser(u);
    if (userSlug === activeSlug) return true;
    if (userSlug === 'basic' && activeSlug === 'bece') return true;
    if (userSlug === 'shs' && activeSlug === 'wassce') return true;
    return false;
}

function SubjectIcon({ name, size = 20 }: { name: string; size?: number }) {
    const n = name.toLowerCase();
    if (n.includes('math')) return <Calculator size={size} />;
    if (n.includes('comput') || n.includes('ict')) return <Monitor size={size} />;
    if (n.includes('sci')) return <FlaskConical size={size} />;
    if (n.includes('eng') || n.includes('lang')) return <Languages size={size} />;
    if (n.includes('prof') || n.includes('teach') || n.includes('director')) return <ClipboardCheck size={size} />;
    return <BookOpen size={size} />;
}

export function FormattedQuestionText({
    text,
    className = '',
}: {
    text: string;
    className?: string;
}) {
    if (!text) return null;

    // Check if question contains Roman numerals (I., II., III., IV., V., etc.), (i), (ii), or numbered statements
    // Example: "Which of the following statements is/are false? I. It is easy... II. Students who..."
    let formattedText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    // Step down Roman numerals (I., II., III., IV., V., VI., VII., VIII., IX., X.) that follow a space, question mark, colon, or period
    formattedText = formattedText.replace(/([?.!:]|\s)\s+([IVXLCDM]+\.\s+)/g, '$1\n$2');

    // Step down lowercase roman numerals (i), (ii), (iii), (iv)
    formattedText = formattedText.replace(/([?.!:]|\s)\s+(\([ivxlcdm]+\)\s+)/gi, '$1\n$2');

    // Step down numbered statements like "1. ", "2. " if they appear after a sentence/question mark
    formattedText = formattedText.replace(/([?:]|\.\s+)\s*([0-9]+\.\s+[A-Z])/g, '$1\n$2');

    const lines = formattedText.split('\n').map((l) => l.trim()).filter(Boolean);

    if (lines.length <= 1) {
        return <div className={`leading-relaxed whitespace-pre-line ${className}`}>{text}</div>;
    }

    return (
        <div className={`space-y-2 leading-relaxed ${className}`}>
            {lines.map((line, idx) => {
                const isStatement = /^(?:[IVXLCDM]+\.|\([ivxlcdm]+\)|[0-9]+\.)\s+/i.test(line);
                return (
                    <div
                        key={idx}
                        className={
                            isStatement
                                ? 'font-medium text-slate-900 pl-3 border-l-2 border-indigo-400 bg-indigo-50/40 py-1 rounded-r-md'
                                : ''
                        }
                    >
                        {line}
                    </div>
                );
            })}
        </div>
    );
}

export function GlobalProfileModal({
    isOpen,
    onClose,
    user,
    token,
    onLogout,
    onUserUpdated,
}: {
    isOpen: boolean;
    onClose: () => void;
    user: any;
    token: string;
    onLogout: () => void;
    onUserUpdated?: (updatedUser: any) => void;
}) {
    const [showChangePw, setShowChangePw] = useState<boolean>(false);
    const [candOldPw, setCandOldPw] = useState<string>('');
    const [candNewPw, setCandNewPw] = useState<string>('');
    const [candConfirmPw, setCandConfirmPw] = useState<string>('');
    const [changingCandPw, setChangingCandPw] = useState<boolean>(false);
    const [candPwMsg, setCandPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [copiedId, setCopiedId] = useState<boolean>(false);

    // Edit Profile State
    const [editingProfile, setEditingProfile] = useState<boolean>(false);
    const [editName, setEditName] = useState<string>('');
    const [editEmail, setEditEmail] = useState<string>('');
    const [editPhone, setEditPhone] = useState<string>('');
    const [editSchoolName, setEditSchoolName] = useState<string>('');
    const [editGradeLevel, setEditGradeLevel] = useState<string>('');
    const [editClassSection, setEditClassSection] = useState<string>('');
    const [savingProfile, setSavingProfile] = useState<boolean>(false);
    const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        if (isOpen && user) {
            setEditingProfile(false);
            setProfileMsg(null);
        }
    }, [isOpen, user?.id]);

    if (!isOpen || !user) return null;

    const isShs = isShsSchoolOnly(user.schoolName, user.schoolCategory);
    const availableProfileLevels = getSchoolAvailableLevels(user.schoolName, user.schoolCategory);
    const displayGradeLabel = (() => {
        if (isShs && (user.role === 'school_admin' || isTeacherUser(user)) && ['4', '5', '6', '7', '8', '9'].includes(String(user.gradeLevel ?? ''))) {
            return 'SHS 1 – 3';
        }
        return levelLabel(user.gradeLevel);
    })();

    const startEditProfile = () => {
        setEditName(user.name || '');
        setEditEmail(user.email || '');
        setEditPhone(user.phone || '');
        setEditSchoolName(user.schoolName || '');
        const rawLvl = String(user.gradeLevel ?? '');
        const hasLvl = availableProfileLevels.some((l) => l.id === rawLvl);
        setEditGradeLevel(hasLvl ? rawLvl : availableProfileLevels[0]?.id || rawLvl);
        setEditClassSection(user.classSection || '');
        setProfileMsg(null);
        setEditingProfile(true);
    };

    const handleSaveProfile = async (e: FormEvent) => {
        e.preventDefault();
        setSavingProfile(true);
        setProfileMsg(null);
        try {
            const res = await api.post('/api/user/profile/update', {
                token,
                name: editName.trim(),
                email: editEmail.trim(),
                phone: editPhone.trim(),
                schoolName: user.role === 'school_admin' ? editSchoolName.trim() : undefined,
                gradeLevel: editGradeLevel || undefined,
                classSection: editClassSection.trim(),
            });
            if (res.data?.user && onUserUpdated) {
                onUserUpdated(res.data.user);
            }
            emitSystemSync('profile');
            setEditingProfile(false);
            setProfileMsg({ ok: true, text: 'Profile updated successfully!' });
        } catch (err: any) {
            setProfileMsg({ ok: false, text: err?.response?.data?.error || 'Could not update profile.' });
        } finally {
            setSavingProfile(false);
        }
    };

    const handleCandChangePassword = async (e: FormEvent) => {
        e.preventDefault();
        if (candNewPw !== candConfirmPw) {
            setCandPwMsg({ ok: false, text: 'New passwords do not match.' });
            return;
        }
        if (candNewPw.length < 6) {
            setCandPwMsg({ ok: false, text: 'Password must be at least 6 characters.' });
            return;
        }
        setChangingCandPw(true);
        setCandPwMsg(null);
        try {
            await api.post('/api/user/change-password', {
                token,
                oldPassword: candOldPw,
                newPassword: candNewPw,
            });
            setCandPwMsg({ ok: true, text: 'Password successfully updated!' });
            setCandOldPw('');
            setCandNewPw('');
            setCandConfirmPw('');
        } catch (err: any) {
            setCandPwMsg({ ok: false, text: err?.response?.data?.error || 'Failed to change password.' });
        } finally {
            setChangingCandPw(false);
        }
    };

    const handleCopyId = () => {
        const idToCopy = user.studentCode || user.teacherCode || user.schoolCode || user.id;
        if (idToCopy) {
            navigator.clipboard.writeText(idToCopy);
            setCopiedId(true);
            setTimeout(() => setCopiedId(false), 2000);
        }
    };

    const roleName =
        isTeacherUser(user)
            ? 'Subject Teacher'
            : user.role === 'school_admin'
            ? 'School Administrator'
            : user.accountType === 'ges-promo'
            ? 'GES Promotion Candidate'
            : user.role === 'admin' || user.role === 'superadmin' || user.adminRole === 'admin' || user.adminRole === 'superadmin'
            ? 'System Administrator'
            : `Student · ${levelLabel(user.gradeLevel)}`;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto">
                {/* Header */}
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2.5">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#364c83] text-white shadow-2xs">
                            <User size={22} />
                        </div>
                        <div>
                            <h3 className="text-base font-bold text-slate-900 leading-tight">User Profile &amp; Settings</h3>
                            <span className="text-[11px] font-bold text-[#364c83] bg-indigo-50 px-2 py-0.5 rounded-full inline-block mt-0.5">
                                {roleName}
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition cursor-pointer"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Profile Information List */}
                <div className="mt-4 space-y-2.5 text-xs">
                    {profileMsg && (
                        <div
                            className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                                profileMsg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
                            }`}
                        >
                            {profileMsg.text}
                        </div>
                    )}

                    {editingProfile ? (
                        <form onSubmit={handleSaveProfile} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between">
                                <span className="font-bold text-[#364c83] text-xs">Edit Profile Details</span>
                                <button
                                    type="button"
                                    onClick={() => setEditingProfile(false)}
                                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                                >
                                    Cancel
                                </button>
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Full Name</label>
                                <input
                                    required
                                    value={editName}
                                    onChange={(e) => setEditName(e.target.value)}
                                    className="input text-xs w-full bg-white"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Email Address</label>
                                <input
                                    required
                                    type="email"
                                    value={editEmail}
                                    onChange={(e) => setEditEmail(e.target.value)}
                                    className="input text-xs w-full bg-white"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Phone Number</label>
                                <input
                                    value={editPhone}
                                    onChange={(e) => setEditPhone(e.target.value)}
                                    placeholder="e.g. 0244-000-000"
                                    className="input text-xs w-full bg-white"
                                />
                            </div>
                            {user.role === 'school_admin' && (
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">School / Institution</label>
                                    <input
                                        required
                                        value={editSchoolName}
                                        onChange={(e) => setEditSchoolName(e.target.value)}
                                        className="input text-xs w-full bg-white"
                                    />
                                </div>
                            )}
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Grade Level</label>
                                    <select
                                        value={editGradeLevel}
                                        onChange={(e) => setEditGradeLevel(e.target.value)}
                                        className="input text-xs w-full bg-white"
                                    >
                                        {availableProfileLevels.map((lvl) => (
                                            <option key={lvl.id} value={lvl.id}>
                                                {lvl.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Class Section</label>
                                    <input
                                        value={editClassSection}
                                        onChange={(e) => setEditClassSection(e.target.value)}
                                        placeholder={isShs ? 'e.g. SHS 1A' : 'e.g. Basic 8A'}
                                        className="input text-xs w-full bg-white"
                                    />
                                </div>
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                                <button
                                    type="submit"
                                    disabled={savingProfile}
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#364c83] py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50 cursor-pointer"
                                >
                                    {savingProfile && <Loader2 size={13} className="animate-spin" />}
                                    Save Profile
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setEditingProfile(false)}
                                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                                >
                                    Cancel
                                </button>
                            </div>
                        </form>
                    ) : (
                        <>
                            {/* Identity Card */}
                            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                                <div className="flex items-center justify-between pb-1 border-b border-slate-200/70">
                                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Account Details</span>
                                    <button
                                        type="button"
                                        onClick={startEditProfile}
                                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-[#364c83] hover:bg-indigo-50 transition cursor-pointer shadow-2xs"
                                    >
                                        Edit Profile
                                    </button>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Full Name</span>
                                    <span className="font-bold text-slate-900 text-sm">{user.name}</span>
                                </div>
                                {user.email && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-slate-500 font-medium">Email Address</span>
                                        <span className="font-semibold text-slate-700">{user.email}</span>
                                    </div>
                                )}
                                {user.phone && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-slate-500 font-medium">Phone Number</span>
                                        <span className="font-semibold text-slate-700">{user.phone}</span>
                                    </div>
                                )}
                                <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Account Role</span>
                                    <span className="font-semibold text-slate-800 capitalize">{user.role || user.accountType}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-slate-500 font-medium">Account ID / Code</span>
                                    <div className="flex items-center gap-1.5">
                                        <span className="font-mono font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                                            {user.studentCode || user.teacherCode || user.schoolCode || user.id?.slice(0, 8)?.toUpperCase()}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleCopyId}
                                            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer shadow-2xs"
                                        >
                                            {copiedId ? 'Copied!' : 'Copy'}
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Institution / Academic Assignment Card */}
                            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                                {user.schoolName && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-slate-500 font-medium">School / Institution</span>
                                        <span className="font-bold text-slate-800">{user.schoolName}</span>
                                    </div>
                                )}
                                {user.gradeLevel && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-slate-500 font-medium">Grade Level</span>
                                        <span className="font-semibold text-slate-800">{displayGradeLabel}</span>
                                    </div>
                                )}
                                {user.classSection && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-slate-500 font-medium">Class Section</span>
                                        <span className="font-semibold text-slate-800">{user.classSection}</span>
                                    </div>
                                )}
                        {user.assignedSubjects && user.assignedSubjects.length > 0 && (
                            <div className="flex items-start justify-between">
                                <span className="text-slate-500 font-medium">Assigned Subjects</span>
                                <span className="font-semibold text-slate-800 text-right max-w-[200px]">
                                    {user.assignedSubjects.join(', ')}
                                </span>
                            </div>
                        )}
                        {user.assignedLevels && user.assignedLevels.length > 0 && (
                            <div className="flex items-start justify-between">
                                <span className="text-slate-500 font-medium">Assigned Classes</span>
                                <span className="font-semibold text-slate-800 text-right max-w-[200px]">
                                    {user.assignedLevels.map((l: any) => (!isNaN(Number(l)) ? `Basic ${l}` : String(l))).join(', ')}
                                </span>
                            </div>
                        )}
                        {user.promotionRank && (
                            <div className="flex items-center justify-between">
                                <span className="text-slate-500 font-medium">Promotion Rank</span>
                                <span className="font-semibold text-slate-800">{user.promotionRank}</span>
                            </div>
                        )}
                        {user.region && (
                            <div className="flex items-center justify-between">
                                <span className="text-slate-500 font-medium">Region</span>
                                <span className="font-semibold text-slate-800">{user.region}</span>
                            </div>
                        )}
                    </div>
                        </>
                    )}

                    {/* Change Password Collapsible Section */}
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                        <button
                            type="button"
                            onClick={() => setShowChangePw(!showChangePw)}
                            className="flex w-full items-center justify-between text-xs font-bold text-slate-700 hover:text-[#364c83] cursor-pointer"
                        >
                            <span className="flex items-center gap-1.5">
                                <Lock size={14} className="text-[#364c83]" />
                                Change &amp; Update Password
                            </span>
                            <ChevronRight size={14} className={`transform transition-transform ${showChangePw ? 'rotate-90' : ''}`} />
                        </button>

                        {showChangePw && (
                            <form onSubmit={handleCandChangePassword} className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Current Password</label>
                                    <input
                                        type="password"
                                        required
                                        value={candOldPw}
                                        onChange={(e) => setCandOldPw(e.target.value)}
                                        placeholder="Enter current password"
                                        className="input text-xs w-full"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">New Password</label>
                                    <input
                                        type="password"
                                        required
                                        value={candNewPw}
                                        onChange={(e) => setCandNewPw(e.target.value)}
                                        placeholder="Enter new password (min 6 chars)"
                                        className="input text-xs w-full"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Confirm New Password</label>
                                    <input
                                        type="password"
                                        required
                                        value={candConfirmPw}
                                        onChange={(e) => setCandConfirmPw(e.target.value)}
                                        placeholder="Confirm new password"
                                        className="input text-xs w-full"
                                    />
                                </div>
                                {candPwMsg && (
                                    <div
                                        className={`p-2 rounded text-[11px] font-semibold ${
                                            candPwMsg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
                                        }`}
                                    >
                                        {candPwMsg.text}
                                    </div>
                                )}
                                <button
                                    type="submit"
                                    disabled={changingCandPw}
                                    className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[#364c83] py-2 text-xs font-bold text-white hover:bg-[#1f2d57] transition disabled:opacity-50 cursor-pointer shadow-xs"
                                >
                                    {changingCandPw ? <Loader2 size={13} className="animate-spin" /> : <Key size={13} />}
                                    <span>Update Password</span>
                                </button>
                            </form>
                        )}
                    </div>
                </div>

                {/* Footer Actions */}
                <div className="mt-5 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                    >
                        Close
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            if (window.confirm('Are you sure you want to sign out of the portal?')) {
                                onClose();
                                onLogout();
                            }
                        }}
                        className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 transition cursor-pointer shadow-2xs"
                    >
                        <LogOut size={13} />
                        <span>Sign Out of Portal</span>
                    </button>
                </div>
            </div>
        </div>
    );
}

type Tab = 'student' | 'admin' | 'school' | 'teacher';

export default function ExamHubPortal({
    activeSlug,
    initialLevel,
    sectionLabel,
}: {
    activeSlug: string;
    initialLevel: Level | null;
    sectionLabel: string;
}) {
    const [tab, setTab] = useState<Tab>('student');
    const [user, setUser] = useState<StudentUser | null>(null);
    const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_KEY) || '');
    const [checkingAuth, setCheckingAuth] = useState<boolean>(true);
    const [showSchoolAuthModal, setShowSchoolAuthModal] = useState<boolean>(false);
    const [showGlobalProfileModal, setShowGlobalProfileModal] = useState<boolean>(false);
    const [teacherTab, setTeacherTab] = useState<'results' | 'roster' | 'strengths-weaknesses' | 'diagnostics' | 'assigned-quizzes'>('results');
    const [schoolTab, setSchoolTab] = useState<'overview' | 'teachers' | 'students' | 'analysis' | 'profile' | 'lab'>('overview');
    const isGesPromoSection = activeSlug === 'ges-promotion' || initialLevel === 'GES-PROMO';

    const routeUserToPortal = useCallback(
        (u: StudentUser) => {
            if (isSchoolAdminUser(u)) {
                setTab('school');
            } else if (isTeacherUser(u)) {
                setTab('teacher');
            } else if (hasAdminPortalAccess(u)) {
                setTab('admin');
            } else {
                setTab('student');
                const targetSlug = slugForUser(u);
                if (!userMatchesSection(u, activeSlug) && targetSlug !== activeSlug) {
                    navigate(`/exams/${targetSlug}`);
                }
            }
        },
        [activeSlug]
    );

    useEffect(() => {
        const saved = localStorage.getItem(TOKEN_KEY);
        if (!saved) {
            setCheckingAuth(false);
            return;
        }
        api.post('/api/auth/me', { token: saved })
            .then((r) => {
                const u = r.data.user;
                setUser(u);
                setToken(saved);
                if (u) {
                    routeUserToPortal(u);
                }
            })
            .catch(() => {
                localStorage.removeItem(TOKEN_KEY);
                setUser(null);
                setToken('');
            })
            .finally(() => setCheckingAuth(false));
    }, []);

    // Restrict teachers and school admins from accessing the Student Portal
    useEffect(() => {
        if (isTeacherUser(user) && tab === 'student') {
            setTab('teacher');
        } else if (isSchoolAdminUser(user) && tab === 'student') {
            setTab('school');
        }
    }, [user, tab]);

    const handleAuthenticated = (newUser: StudentUser, newToken: string) => {
        localStorage.setItem(TOKEN_KEY, newToken);
        setUser(newUser);
        setToken(newToken);
        routeUserToPortal(newUser);
    };

    const handleStudentLogout = async () => {
        try {
            if (token) await api.post('/api/auth/logout', { token });
        } catch {
            // ignore
        }
        localStorage.removeItem(TOKEN_KEY);
        setUser(null);
        setToken('');
    };

    const [showSwitchPicker, setShowSwitchPicker] = useState<boolean>(false);
    const requiresAuth = !user || !userMatchesSection(user, activeSlug);
    const currentTrack = TRACKS.find((t) => t.slug === activeSlug);

    const isMarkAnibrika = Boolean(
        user?.email && user.email.trim().toLowerCase() === 'anibrikamark@gmail.com'
    );
    const isSuperAdmin = Boolean(
        isMarkAnibrika || user?.isSuperAdmin || user?.adminRole === 'superadmin' || user?.role === 'superadmin'
    );
    const isAdmin = Boolean(
        isSuperAdmin || user?.adminRole === 'admin' || user?.role === 'admin'
    );
    const isEditor = Boolean(
        user?.adminRole === 'editor' || user?.role === 'editor'
    );
    const hasAdminAccess = Boolean(isSuperAdmin || isAdmin || isEditor);

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col w-full max-w-full overflow-x-hidden">
            {/* Full-screen Portal Top Bar */}
            <header className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-sm w-full max-w-full">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                    {/* Left: Brand & Clear Navigation */}
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#364c83] text-white shrink-0">
                                <GraduationCap size={19} />
                            </div>
                            <div>
                                <div className="text-sm sm:text-base font-extrabold leading-tight text-slate-900">
                                    ExamHub Portal
                                </div>
                                <p className="text-[11px] leading-tight text-slate-500">{sectionLabel}</p>
                            </div>
                        </div>

                        <div className="h-5 w-px bg-slate-200 hidden sm:block" />

                        <div className="flex items-center gap-2">
                            <a
                                href="/school-hub"
                                onClick={(e) => {
                                    e.preventDefault();
                                    navigate('/school-hub');
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-[#364c83] transition hover:bg-indigo-100"
                            >
                                <School size={14} />
                                School Hub
                            </a>
                            <a
                                href="/"
                                onClick={(e) => {
                                    e.preventDefault();
                                    navigate('/');
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
                            >
                                <ArrowLeft size={14} />
                                Website
                            </a>
                        </div>
                    </div>

                    {/* Right: Signed-in User & Role Switcher (only when multiple roles exist) */}
                    <div className="flex flex-wrap items-center gap-2.5">
                        {tab === 'student' && user && !requiresAuth && (
                            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                                <UserCheck size={14} className="text-emerald-600 shrink-0" />
                                <div className="leading-tight">
                                    <span className="font-bold text-slate-800">{user.name}</span>
                                    <span className="text-slate-500 hidden sm:inline">
                                        {' '}
                                        &middot;{' '}
                                        {user.accountType === 'ges-promo'
                                            ? `${user.region} (${user.promotionRank})`
                                            : levelLabel(user.gradeLevel)}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={handleStudentLogout}
                                    className="ml-1 rounded-md border border-red-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                                >
                                    Sign out
                                </button>
                            </div>
                        )}

                        {(!user || isSchoolAdminUser(user) || isTeacherUser(user) || hasAdminAccess) && (
                            <nav className="flex items-center gap-1 rounded-lg bg-slate-100 p-1" aria-label="Portal mode">
                                {(!user || (!isSchoolAdminUser(user) && !isTeacherUser(user))) && (
                                    <button
                                        type="button"
                                        onClick={() => setTab('student')}
                                        className={`rounded-md px-3 py-1.5 text-xs sm:text-sm font-semibold transition ${
                                            tab === 'student' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                                        }`}
                                    >
                                        {user?.accountType === 'ges-promo' ? 'GES Promotion Portal' : 'Student Portal'}
                                    </button>
                                )}

                                {isSchoolAdminUser(user) && (
                                    <button
                                        type="button"
                                        onClick={() => setTab('school')}
                                        className={`rounded-md px-3 py-1.5 text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 ${
                                            tab === 'school' ? 'bg-[#364c83] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        <School size={13} />
                                        School Admin
                                    </button>
                                )}

                                {isTeacherUser(user) && (
                                    <button
                                        type="button"
                                        onClick={() => setTab('teacher')}
                                        className={`rounded-md px-3 py-1.5 text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 ${
                                            tab === 'teacher' ? 'bg-[#364c83] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        <UserCheck size={13} />
                                        Teacher Portal
                                    </button>
                                )}

                                {!user && (
                                    <button
                                        type="button"
                                        onClick={() => setShowSchoolAuthModal(true)}
                                        className="rounded-md px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-600 hover:text-[#364c83] transition flex items-center gap-1.5"
                                        title="School Head & Subject Teacher Portal"
                                    >
                                        <School size={13} />
                                        Schools &amp; Teachers
                                    </button>
                                )}

                                {hasAdminAccess && (
                                    <button
                                        type="button"
                                        onClick={() => setTab('admin')}
                                        className={`rounded-md px-3 py-1.5 text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 ${
                                            tab === 'admin' ? 'bg-[#364c83] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        {isSuperAdmin ? (
                                            <>
                                                <Crown size={13} className="text-amber-400" />
                                                Super Admin
                                            </>
                                        ) : isEditor ? (
                                            <>
                                                <Pencil size={13} />
                                                Quiz Editor
                                            </>
                                        ) : (
                                            <>
                                                <ShieldCheck size={13} />
                                                Admin Portal
                                            </>
                                        )}
                                    </button>
                                )}
                            </nav>
                        )}
                    </div>
                </div>

                {/* Exam Sub-Header: Clean Exam Level & School Context */}
                <div className="border-t border-slate-100 bg-slate-50/70 w-full">
                    <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                Exam Level:
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#364c83] px-3 py-0.5 text-xs font-bold text-white shadow-xs">
                                <GraduationCap size={13} />
                                {tab === 'student' && user && !requiresAuth
                                    ? user.accountType === 'ges-promo'
                                        ? `${currentTrack?.label || 'GES Promotion Exams'} · ${user.promotionRank}`
                                        : typeof user.gradeLevel === 'number'
                                        ? `Basic ${user.gradeLevel}`
                                        : SHS_LEVELS.includes(String(user.gradeLevel))
                                        ? String(user.gradeLevel)
                                        : currentTrack?.label || sectionLabel
                                    : currentTrack?.label || sectionLabel}
                            </span>
                            {tab === 'student' && user?.schoolName && !requiresAuth && (
                                <span className="text-xs font-medium text-slate-600 hidden sm:inline">
                                    · {user.schoolName}
                                </span>
                            )}
                        </div>
                        {(!user || requiresAuth) && (
                            <button
                                type="button"
                                onClick={() => setShowSwitchPicker((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:border-[#364c83] hover:text-[#364c83] shadow-xs"
                                title="Change to a different examination category"
                            >
                                <RotateCcw size={11} />
                                {showSwitchPicker ? 'Hide Other Exams' : 'Change Exam'}
                            </button>
                        )}
                    </div>

                    {showSwitchPicker && (!user || requiresAuth) && (
                        <div className="border-t border-slate-200/70 bg-white px-4 py-3 sm:px-6 shadow-xs animate-in fade-in duration-150">
                            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-2">
                                <span className="w-full text-center text-xs font-semibold text-slate-500 mb-1">
                                    Switch examination category:
                                </span>
                                {TRACKS.map((t) => {
                                    const isCurrent = t.slug === activeSlug;
                                    return (
                                        <a
                                            key={t.slug}
                                            href={`/exams/${t.slug}`}
                                            onClick={(e) => {
                                                e.preventDefault();
                                                setShowSwitchPicker(false);
                                                navigate(`/exams/${t.slug}`);
                                            }}
                                            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                                                isCurrent
                                                    ? 'bg-[#364c83] text-white shadow-sm ring-1 ring-[#364c83]'
                                                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                            }`}
                                        >
                                            {t.label}
                                        </a>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            </header>

            <main className={`mx-auto w-full min-w-0 flex-1 px-4 py-8 sm:px-6 max-w-full ${tab === 'admin' || tab === 'school' || tab === 'teacher' ? 'max-w-6xl' : 'max-w-4xl'} ${user ? 'pb-24' : ''}`}>
                {tab === 'admin' ? (
                    <AdminView
                        user={user}
                        token={token}
                        onSwitchToStudent={() => setTab('student')}
                    />
                ) : tab === 'school' ? (
                    user && isSchoolAdminUser(user) ? (
                        <SchoolAdminPortalView
                            user={user as unknown as PortalUser}
                            token={token}
                            onLogout={handleStudentLogout}
                            onSwitchToStudent={() => setTab('student')}
                            activeTab={schoolTab}
                            onTabChange={(t) => setSchoolTab(t)}
                        />
                    ) : (
                        <div className="mx-auto max-w-md py-12 text-center bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
                            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#364c83]/10 text-[#364c83] mb-4">
                                <School size={28} />
                            </div>
                            <h2 className="text-xl font-bold text-slate-900">School Admin Portal</h2>
                            <p className="mt-2 text-sm text-slate-600">
                                Mount your school, provision subject teachers and students, and monitor test performance school-wide.
                            </p>
                            <div className="mt-6 flex flex-col gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setShowSchoolAuthModal(true)}
                                    className="w-full rounded-xl bg-[#364c83] py-3 text-sm font-bold text-white shadow-sm hover:bg-[#1f2d57] transition"
                                >
                                    Sign In or Mount School
                                </button>
                                <button
                                    type="button"
                                    onClick={() => navigate('/')}
                                    className="w-full rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
                                >
                                    Back to Website
                                </button>
                            </div>
                        </div>
                    )
                ) : tab === 'teacher' ? (
                    user && isTeacherUser(user) ? (
                        <TeacherPortalView
                            user={user as unknown as PortalUser}
                            token={token}
                            onLogout={handleStudentLogout}
                            onSwitchToStudent={() => setTab('student')}
                            activeTab={teacherTab}
                            onTabChange={(t) => setTeacherTab(t)}
                        />
                    ) : (
                        <div className="mx-auto max-w-md py-12 text-center bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
                            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#364c83]/10 text-[#364c83] mb-4">
                                <UserCheck size={28} />
                            </div>
                            <h2 className="text-xl font-bold text-slate-900">Subject Teacher Portal</h2>
                            <p className="mt-2 text-sm text-slate-600">
                                Track your students' test attempts, review individual question answers, diagnose weak topics, and export gradebook records.
                            </p>
                            <div className="mt-6 flex flex-col gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setShowSchoolAuthModal(true)}
                                    className="w-full rounded-xl bg-[#364c83] py-3 text-sm font-bold text-white shadow-sm hover:bg-[#1f2d57] transition"
                                >
                                    Sign In as Subject Teacher
                                </button>
                                <button
                                    type="button"
                                    onClick={() => navigate('/')}
                                    className="w-full rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
                                >
                                    Back to Website
                                </button>
                            </div>
                        </div>
                    )
                ) : checkingAuth ? (
                    <div className="flex items-center justify-center gap-2 py-24 text-slate-400">
                        <Loader2 className="animate-spin" size={18} />
                        Loading your account...
                    </div>
                ) : requiresAuth ? (
                    <StudentAuthView
                        key={`${activeSlug}-auth`}
                        isGesPromo={isGesPromoSection}
                        initialLevel={initialLevel}
                        activeSlug={activeSlug}
                        onAuthenticated={handleAuthenticated}
                    />
                ) : user && isTeacherUser(user) ? (
                    <TeacherPortalView
                        user={user as unknown as PortalUser}
                        token={token}
                        onLogout={handleStudentLogout}
                        activeTab={teacherTab}
                        onTabChange={(t) => setTeacherTab(t)}
                    />
                ) : user && isSchoolAdminUser(user) ? (
                    <SchoolAdminPortalView
                        user={user as unknown as PortalUser}
                        token={token}
                        onLogout={handleStudentLogout}
                        activeTab={schoolTab}
                        onTabChange={(t) => setSchoolTab(t)}
                    />
                ) : (
                    <StudentView
                        key={`${activeSlug}-${user.id}`}
                        user={user}
                        token={token}
                        activeSlug={activeSlug}
                        sectionLabel={sectionLabel}
                        onLogout={handleStudentLogout}
                        onSwitchPortal={(newTab) => setTab(newTab)}
                    />
                )}
            </main>

            {/* Bottom Bar for Staff/Admin when not in Student tab */}
            {user && tab !== 'student' && !checkingAuth && (
                <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] px-3 py-2 pb-safe">
                    <div className="mx-auto max-w-md flex items-center justify-between relative">
                        <button
                            type="button"
                            onClick={() => {
                                if (tab === 'teacher') setTeacherTab('results');
                                else if (tab === 'school') setSchoolTab('overview');
                            }}
                            className={`flex flex-col items-center justify-center flex-1 py-1 font-medium transition cursor-pointer ${
                                (tab === 'teacher' && teacherTab === 'results') || (tab === 'school' && schoolTab === 'overview')
                                    ? 'text-[#364c83] font-bold'
                                    : 'text-slate-500 hover:text-[#364c83]'
                            }`}
                            title="Home / Overview"
                        >
                            <Home size={20} />
                            <span className="text-[10px] mt-1">Home</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                if (tab === 'teacher') setTeacherTab('strengths-weaknesses');
                                else if (tab === 'school') setSchoolTab('teachers');
                            }}
                            className={`flex flex-col items-center justify-center flex-1 py-1 font-medium transition cursor-pointer ${
                                (tab === 'teacher' && teacherTab === 'strengths-weaknesses') || (tab === 'school' && schoolTab === 'teachers')
                                    ? 'text-amber-600 font-bold'
                                    : 'text-slate-500 hover:text-amber-600'
                            }`}
                            title={tab === 'teacher' ? 'Intervention Hub / Highlights' : 'Teacher Directory'}
                        >
                            <Star size={20} />
                            <span className="text-[10px] mt-1">{tab === 'teacher' ? 'Highlights' : 'Teachers'}</span>
                        </button>
                        <div className="flex-1 flex justify-center -mt-5">
                            <button
                                type="button"
                                onClick={() => {
                                    if (tab === 'teacher') setTeacherTab('assigned-quizzes');
                                    else if (tab === 'school') setSchoolTab('analysis');
                                }}
                                className="group flex flex-col items-center focus:outline-none cursor-pointer"
                                title={tab === 'teacher' ? 'Assigned Quizzes' : 'Performance Analysis'}
                            >
                                <div className="flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-full bg-[#364c83] text-white shadow-lg ring-4 ring-white hover:bg-[#1f2d57] transition transform group-hover:scale-105 active:scale-95">
                                    <TrendingUp size={22} className="stroke-[2.5]" />
                                </div>
                                <span className="text-[10px] font-bold text-[#364c83] mt-0.5 tracking-tight">
                                    {tab === 'teacher' ? 'Quizzes' : 'Analysis'}
                                </span>
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                if (tab === 'teacher') setTeacherTab('roster');
                                else if (tab === 'school') setSchoolTab('students');
                            }}
                            className={`flex flex-col items-center justify-center flex-1 py-1 font-medium transition cursor-pointer ${
                                (tab === 'teacher' && teacherTab === 'roster') || (tab === 'school' && schoolTab === 'students')
                                    ? 'text-[#364c83] font-bold'
                                    : 'text-slate-500 hover:text-[#364c83]'
                            }`}
                            title={tab === 'teacher' ? 'Class Roster & Diagnostic Profile' : 'Student Registry'}
                        >
                            <Wallet size={20} />
                            <span className="text-[10px] mt-1">{tab === 'teacher' ? 'Roster' : 'Students'}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowGlobalProfileModal(true)}
                            className="flex flex-col items-center justify-center flex-1 py-1 text-slate-500 hover:text-[#364c83] font-medium transition cursor-pointer"
                            title="View Profile & Account Settings"
                        >
                            <User size={20} />
                            <span className="text-[10px] mt-1">Profile</span>
                        </button>
                    </div>
                </nav>
            )}

            <GlobalProfileModal
                isOpen={showGlobalProfileModal}
                onClose={() => setShowGlobalProfileModal(false)}
                user={user}
                token={token}
                onLogout={handleStudentLogout}
                onUserUpdated={(updated) => setUser((prev) => ({ ...(prev || {}), ...updated }))}
            />

            <SchoolAuthModal
                isOpen={showSchoolAuthModal}
                onClose={() => setShowSchoolAuthModal(false)}
                onAuthenticated={(newUser, newToken) => handleAuthenticated(newUser as unknown as StudentUser, newToken)}
            />
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Student / Candidate Registration & Login Gate                       */
/* ------------------------------------------------------------------ */

function StudentAuthView({
    isGesPromo,
    initialLevel,
    activeSlug,
    onAuthenticated,
}: {
    isGesPromo: boolean;
    initialLevel: Level | null;
    activeSlug?: string;
    onAuthenticated: (u: StudentUser, token: string) => void;
}) {
    const isShsTrack = activeSlug === 'shs' || initialLevel === 'SHS';
    const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login');
    const [studentLoginType, setStudentLoginType] = useState<'school' | 'direct'>(isGesPromo ? 'direct' : 'school');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [schoolCode, setSchoolCode] = useState('');
    const [classSection, setClassSection] = useState('');
    const [gradeLevel, setGradeLevel] = useState<Level>(isShsTrack ? 'SHS 1' : initialLevel && initialLevel !== 'basic' ? initialLevel : 4);
    const [region, setRegion] = useState('');
    const [promotionRank, setPromotionRank] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [newPassword, setNewPassword] = useState('');
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [recoveredInfo, setRecoveredInfo] = useState<{
        accountName: string;
        email: string;
        gradeLabel: string;
        recoveredPassword: string;
        isTemporary?: boolean;
    } | null>(null);
    const [copiedRecovery, setCopiedRecovery] = useState(false);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setGradeLevel(isShsTrack ? 'SHS 1' : initialLevel && initialLevel !== 'basic' ? initialLevel : 4);
    }, [initialLevel, isShsTrack]);

    const switchMode = (nextMode: 'login' | 'register' | 'recover') => {
        setMode(nextMode);
        setErr('');
        setRecoveredInfo(null);
        setNewPassword('');
        setCopiedRecovery(false);
    };

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setErr('');
        setBusy(true);
        try {
            if (mode === 'register') {
                const payload = isGesPromo
                    ? {
                          accountType: 'ges-promo',
                          name: name.trim(),
                          email: email.trim(),
                          region,
                          promotionRank,
                          password,
                      }
                    : {
                          accountType: 'student',
                          name: name.trim(),
                          email: email.trim(),
                          gradeLevel,
                          schoolCode: schoolCode.trim() || undefined,
                          classSection: classSection.trim() || undefined,
                          password,
                      };
                const res = await api.post('/api/auth/register', payload);
                onAuthenticated(res.data.user, res.data.token);
            } else if (mode === 'login') {
                const trimmedSchoolCode = schoolCode.trim().toUpperCase();
                const trimmedIdent = name.trim() || email.trim();
                const res = await api.post(
                    '/api/auth/login',
                    !isGesPromo && studentLoginType === 'school'
                        ? trimmedSchoolCode
                            ? {
                                  schoolCode: trimmedSchoolCode,
                                  studentIdentifier: trimmedIdent,
                                  password: password || 'Student2026#',
                              }
                            : {
                                  email: trimmedIdent,
                                  studentIdentifier: trimmedIdent,
                                  password: password || 'Student2026#',
                              }
                        : {
                              email: email.trim(),
                              password,
                          }
                );
                onAuthenticated(res.data.user, res.data.token);
            } else {
                const res = await api.post('/api/auth/recover', {
                    email: email.trim(),
                });
                setRecoveredInfo(res.data);
            }
        } catch (e2) {
            setErr(
                errMsg(
                    e2,
                    mode === 'register'
                        ? 'Could not create account.'
                        : mode === 'recover'
                        ? 'Could not recover password.'
                        : 'Could not sign in.'
                )
            );
        } finally {
            setBusy(false);
        }
    };

    const handleResetPasswordAndLogin = async (e: FormEvent) => {
        e.preventDefault();
        setErr('');
        setBusy(true);
        try {
            const res = await api.post('/api/auth/recover', {
                email: email.trim(),
                newPassword,
            });
            onAuthenticated(res.data.user, res.data.token);
        } catch (e2) {
            setErr(errMsg(e2, 'Could not update password.'));
        } finally {
            setBusy(false);
        }
    };

    const handleUseRecoveredPassword = async () => {
        if (!recoveredInfo) return;
        setErr('');
        setBusy(true);
        try {
            const res = await api.post('/api/auth/login', {
                email: recoveredInfo.email,
                password: recoveredInfo.recoveredPassword,
            });
            onAuthenticated(res.data.user, res.data.token);
        } catch (e2) {
            setErr(errMsg(e2, 'Could not sign in with recovered password.'));
        } finally {
            setBusy(false);
        }
    };

    const renderBrowserRecoveryPanel = () => (
        <div className="mt-5 space-y-4">
            <form onSubmit={submit} className="space-y-4">
                <Field label="Registered Email Address">
                    <input
                        required
                        type="email"
                        value={email}
                        onChange={(e) => {
                            setEmail(e.target.value);
                            setRecoveredInfo(null);
                        }}
                        placeholder={isGesPromo ? 'admin@ges.gov.gh' : 'e.g. kofi@example.com'}
                        autoComplete="email"
                        className="input"
                    />
                </Field>
                <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#364c83] py-2.5 text-sm font-semibold text-white transition hover:bg-[#1f2d57] disabled:opacity-50"
                >
                    {busy && !recoveredInfo && <Loader2 className="animate-spin" size={16} />}
                    Show Recovered Password in Browser
                </button>
            </form>

            {recoveredInfo && (
                <div
                    className="rounded-xl border-2 border-[#364c83]/30 bg-indigo-50/50 p-4 space-y-3.5"
                    role="region"
                    aria-label="Recovered password details"
                >
                    <div className="flex items-start justify-between gap-2">
                        <div>
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                                <CheckCircle2 size={13} />
                                Account Verified in Browser
                            </span>
                            <p className="mt-0.5 text-sm font-bold text-slate-900">{recoveredInfo.accountName}</p>
                            <p className="text-xs text-slate-500">
                                {recoveredInfo.email} &middot; {recoveredInfo.gradeLabel}
                            </p>
                        </div>
                    </div>

                    <div className="rounded-lg border border-indigo-200 bg-white p-3">
                        <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            {recoveredInfo.isTemporary ? 'Your Temporary Recovery Password' : 'Your Recovered Password'}
                        </span>
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                            <code className="rounded bg-slate-100 px-2.5 py-1 font-mono text-base font-bold tracking-wide text-[#364c83]">
                                {recoveredInfo.recoveredPassword}
                            </code>
                            <button
                                type="button"
                                onClick={() => {
                                    navigator.clipboard?.writeText(recoveredInfo.recoveredPassword);
                                    setCopiedRecovery(true);
                                    setTimeout(() => setCopiedRecovery(false), 2000);
                                }}
                                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                                {copiedRecovery ? 'Copied!' : 'Copy'}
                            </button>
                        </div>
                    </div>

                    <button
                        type="button"
                        disabled={busy}
                        onClick={handleUseRecoveredPassword}
                        className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#364c83] py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#1f2d57] disabled:opacity-50"
                    >
                        {busy && <Loader2 className="animate-spin" size={14} />}
                        Sign In Now with Recovered Password →
                    </button>

                    <form onSubmit={handleResetPasswordAndLogin} className="border-t border-indigo-200/70 pt-3 space-y-2.5">
                        <span className="block text-xs font-semibold text-slate-700">
                            Or set a new password (min. 6 characters)
                        </span>
                        <div className="relative">
                            <input
                                required
                                type={showNewPassword ? 'text' : 'password'}
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                placeholder="Enter new password"
                                autoComplete="new-password"
                                className="input pr-20 bg-white"
                            />
                            <button
                                type="button"
                                onClick={() => setShowNewPassword((s) => !s)}
                                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                            >
                                {showNewPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                {showNewPassword ? 'Hide' : 'Show'}
                            </button>
                        </div>
                        <button
                            type="submit"
                            disabled={busy || newPassword.length < 6}
                            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#364c83] bg-white py-2 text-xs font-semibold text-[#364c83] transition hover:bg-indigo-50 disabled:opacity-50"
                        >
                            Update Password &amp; Sign In
                        </button>
                    </form>
                </div>
            )}

            <div className="border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
                Remembered your password?{' '}
                <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#364c83] hover:underline"
                >
                    Back to Sign In
                </button>
            </div>
        </div>
    );

    if (isGesPromo) {
        return (
            <div className="mx-auto max-w-md py-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                    <div className="mb-5 flex items-center justify-between">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-[#364c83]">
                            <GraduationCap size={22} />
                        </div>
                        <div className="flex rounded-lg bg-slate-100 p-1">
                            <button
                                type="button"
                                onClick={() => switchMode('login')}
                                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                                    mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                                }`}
                            >
                                Sign in
                            </button>
                            <button
                                type="button"
                                onClick={() => switchMode('register')}
                                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                                    mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                                }`}
                            >
                                Register
                            </button>
                            <button
                                type="button"
                                onClick={() => switchMode('recover')}
                                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                                    mode === 'recover' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                                }`}
                            >
                                Recover
                            </button>
                        </div>
                    </div>

                    <div className="text-center">
                        <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
                            {mode === 'register'
                                ? 'Create Account'
                                : mode === 'recover'
                                ? 'Password Recovery'
                                : 'Candidate Sign In'}
                        </h2>
                        <p className="mt-2 text-xs font-bold uppercase tracking-wider text-[#364c83]">
                            {mode === 'register'
                                ? 'REGISTER TO ACCESS YOUR GES PROMOTION TRIAL EXAM PORTAL'
                                : mode === 'recover'
                                ? 'RECOVER YOUR GES PROMOTION PASSWORD IN THE BROWSER'
                                : 'SIGN IN TO ACCESS YOUR GES PROMOTION TRIAL EXAM PORTAL'}
                        </p>
                    </div>

                    {err && (
                        <div className="mt-5 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700" role="alert">
                            {err}
                        </div>
                    )}

                    {mode === 'recover' ? (
                        renderBrowserRecoveryPanel()
                    ) : (
                        <>
                            <form onSubmit={submit} className="mt-6 space-y-4">
                                {mode === 'register' && (
                                    <label className="block">
                                        <span className="mb-1.5 block text-sm font-semibold text-slate-800">
                                            Full Name (Candidate) <span className="text-red-500">*</span>
                                        </span>
                                        <input
                                            required
                                            value={name}
                                            onChange={(e) => setName(e.target.value)}
                                            placeholder="e.g. Kwaku Mensah Addo"
                                            autoComplete="name"
                                            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[#364c83] focus:bg-white focus:ring-2 focus:ring-[#364c83]/15"
                                        />
                                    </label>
                                )}

                                <label className="block">
                                    <span className="mb-1.5 block text-sm font-semibold text-slate-800">
                                        Candidate Email Address <span className="text-red-500">*</span>
                                    </span>
                                    <input
                                        required
                                        type={mode === 'register' ? 'email' : 'text'}
                                        inputMode="email"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                        placeholder="admin@ges.gov.gh"
                                        autoComplete="email"
                                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[#364c83] focus:bg-white focus:ring-2 focus:ring-[#364c83]/15"
                                    />
                                </label>

                                {mode === 'register' && (
                                    <label className="block">
                                        <span className="mb-1.5 block text-sm font-semibold text-slate-800">
                                            Ghana Region <span className="text-red-500">*</span>
                                        </span>
                                        <select
                                            required
                                            value={region}
                                            onChange={(e) => setRegion(e.target.value)}
                                            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-[#364c83] focus:bg-white focus:ring-2 focus:ring-[#364c83]/15"
                                        >
                                            <option value="" disabled>
                                                Select Your Region in Ghana...
                                            </option>
                                            {GHANA_REGIONS.map((reg) => (
                                                <option key={reg} value={reg}>
                                                    {reg}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                )}

                                <div className="block">
                                    <div className="mb-1.5 flex items-center justify-between">
                                        <span className="text-sm font-semibold text-slate-800">
                                            Candidate Password <span className="text-red-500">*</span>
                                        </span>
                                        {mode === 'login' && (
                                            <button
                                                type="button"
                                                onClick={() => switchMode('recover')}
                                                className="text-xs font-semibold text-[#364c83] hover:underline"
                                            >
                                                Forgot password?
                                            </button>
                                        )}
                                    </div>
                                    <div className="relative">
                                        <input
                                            required
                                            type={showPassword ? 'text' : 'password'}
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            placeholder="••••••••"
                                            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                                            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3 pl-4 pr-20 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[#364c83] focus:bg-white focus:ring-2 focus:ring-[#364c83]/15"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowPassword((s) => !s)}
                                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                                            className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-lg bg-slate-200/70 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-300/70"
                                        >
                                            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                                            {showPassword ? 'Hide' : 'Show'}
                                        </button>
                                    </div>
                                </div>

                                {mode === 'register' && (
                                    <label className="block">
                                        <span className="mb-1.5 block text-sm font-semibold text-slate-800">
                                            Eligible Promotion Rank <span className="text-red-500">*</span>
                                        </span>
                                        <select
                                            required
                                            value={promotionRank}
                                            onChange={(e) => setPromotionRank(e.target.value)}
                                            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-[#364c83] focus:bg-white focus:ring-2 focus:ring-[#364c83]/15"
                                        >
                                            <option value="" disabled>
                                                Select Your Promotion Trial Examination Rank...
                                            </option>
                                            {PROMOTION_RANKS.map((rk) => (
                                                <option key={rk} value={rk}>
                                                    {rk}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                )}

                                <button
                                    type="submit"
                                    disabled={busy}
                                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#364c83] py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#1f2d57] disabled:opacity-50"
                                >
                                    {busy && <Loader2 className="animate-spin" size={16} />}
                                    {mode === 'register' ? 'Register Account & Launch Portal →' : 'Sign In & Launch Portal →'}
                                </button>
                            </form>

                            <div className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
                                {mode === 'register' ? (
                                    <>
                                        Already registered for GES Promotion?{' '}
                                        <button
                                            type="button"
                                            onClick={() => switchMode('login')}
                                            className="font-semibold text-[#364c83] hover:underline"
                                        >
                                            Sign in here
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        Need to create a candidate account?{' '}
                                        <button
                                            type="button"
                                            onClick={() => switchMode('register')}
                                            className="font-semibold text-[#364c83] hover:underline"
                                        >
                                            Register Account
                                        </button>
                                    </>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className="mx-auto max-w-md py-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                <div className="flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-[#364c83]">
                        <GraduationCap size={22} />
                    </div>
                    <div className="flex rounded-lg bg-slate-100 p-1">
                        <button
                            type="button"
                            onClick={() => switchMode('login')}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                                mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                            }`}
                        >
                            Sign in
                        </button>
                        <button
                            type="button"
                            onClick={() => switchMode('register')}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                                mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                            }`}
                        >
                            Register
                        </button>
                        <button
                            type="button"
                            onClick={() => switchMode('recover')}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                                mode === 'recover' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                            }`}
                        >
                            Recover
                        </button>
                    </div>
                </div>

                <h2 className="mt-4 text-xl font-bold text-slate-900">
                    {mode === 'login'
                        ? 'Sign in to ExamHub'
                        : mode === 'recover'
                        ? 'Password Recovery'
                        : 'Create your ExamHub account'}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                    {mode === 'login'
                        ? !isGesPromo && studentLoginType === 'school'
                            ? 'Enter your School Join Code (or Student ID) and your Full Name to sign in.'
                            : 'Enter your registered email and password to sign in — you will be taken straight to your portal.'
                        : mode === 'recover'
                        ? 'Enter your registered email address below to view your recovered password or set a new one directly in the browser.'
                        : 'Register with your details below to start practising exams on ExamHub.'}
                </p>

                {err && (
                    <div className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700" role="alert">
                        {err}
                    </div>
                )}

                {mode === 'recover' ? (
                    renderBrowserRecoveryPanel()
                ) : (
                    <>
                        {mode === 'login' && !isGesPromo && (
                            <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-semibold mb-3">
                                <button
                                    type="button"
                                    onClick={() => setStudentLoginType('school')}
                                    className={`flex-1 rounded-md py-1.5 transition text-center ${
                                        studentLoginType === 'school'
                                            ? 'bg-white text-[#364c83] shadow-xs font-bold'
                                            : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                >
                                    🏫 School Student (Join Code)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setStudentLoginType('direct')}
                                    className={`flex-1 rounded-md py-1.5 transition text-center ${
                                        studentLoginType === 'direct'
                                            ? 'bg-white text-slate-800 shadow-xs font-bold'
                                            : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                >
                                    ✉️ Email &amp; Password
                                </button>
                            </div>
                        )}

                        <form onSubmit={submit} className="mt-3 space-y-4">
                            {mode === 'login' && !isGesPromo && studentLoginType === 'school' ? (
                                <>
                                    <Field label="School Join Code (Optional if using Student ID)">
                                        <input
                                            value={schoolCode}
                                            onChange={(e) => setSchoolCode(e.target.value.toUpperCase())}
                                            placeholder="e.g. SCH-XXXX (or leave blank with Student ID)"
                                            className="input font-mono font-bold tracking-wide text-[#364c83]"
                                        />
                                        <span className="text-[11px] text-slate-400 mt-1 block">
                                            Required only if signing in with your Full Name instead of Student ID
                                        </span>
                                    </Field>

                                    <Field label="Student ID or Full Name">
                                        <input
                                            required
                                            value={name}
                                            onChange={(e) => setName(e.target.value)}
                                            placeholder="e.g. 1033250077-001 or Kwame Osei"
                                            className="input"
                                        />
                                    </Field>
                                </>
                            ) : (
                                <>
                                    {mode === 'register' && (
                                        <Field label="Full Name">
                                            <input
                                                required
                                                value={name}
                                                onChange={(e) => setName(e.target.value)}
                                                placeholder="e.g. Kofi Mensah"
                                                autoComplete="name"
                                                className="input"
                                            />
                                        </Field>
                                    )}

                                    <Field label={mode === 'login' ? 'Email Address or Account ID' : 'Email Address'}>
                                        <input
                                            required
                                            type={mode === 'register' ? 'email' : 'text'}
                                            inputMode="email"
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            placeholder="e.g. kofi@example.com"
                                            autoComplete="email"
                                            className="input"
                                        />
                                    </Field>
                                </>
                            )}

                            {mode === 'register' && (
                                <>
                                    <Field label="Grade / Exam Level">
                                        {isShsTrack ? (
                                            <select
                                                value={String(gradeLevel)}
                                                onChange={(e) => setGradeLevel(parseLevel(e.target.value))}
                                                className="input"
                                            >
                                                <option value="SHS 1">SHS 1</option>
                                                <option value="SHS 2">SHS 2</option>
                                                <option value="SHS 3">SHS 3 (WASSCE Candidate)</option>
                                            </select>
                                        ) : initialLevel && typeof initialLevel === 'string' && initialLevel !== 'basic' && initialLevel !== 'shs' ? (
                                            <input
                                                readOnly
                                                value={levelLabel(initialLevel)}
                                                className="input bg-slate-50 font-semibold text-[#364c83]"
                                            />
                                        ) : (
                                            <select
                                                value={String(gradeLevel)}
                                                onChange={(e) => setGradeLevel(parseLevel(e.target.value))}
                                                className="input"
                                            >
                                                <option value="4">Basic 4 (Lower Primary)</option>
                                                <option value="5">Basic 5 (Upper Primary)</option>
                                                <option value="6">Basic 6 (Upper Primary)</option>
                                                <option value="7">Basic 7 (JHS 1 / BECE)</option>
                                                <option value="8">Basic 8 (JHS 2 / BECE)</option>
                                                <option value="9">Basic 9 (JHS 3 / BECE Candidate)</option>
                                            </select>
                                        )}
                                    </Field>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <Field label="School Code / Name (Optional)">
                                            <input
                                                value={schoolCode}
                                                onChange={(e) => setSchoolCode(e.target.value)}
                                                placeholder="e.g. SCH-XXXX or School name"
                                                className="input"
                                            />
                                        </Field>
                                        <Field label="Class / Section (Optional)">
                                            <input
                                                value={classSection}
                                                onChange={(e) => setClassSection(e.target.value)}
                                                placeholder="e.g. Basic 7A or Form 2 Green"
                                                className="input"
                                            />
                                        </Field>
                                    </div>
                                </>
                            )}

                            <div>
                                <div className="mb-1.5 flex items-center justify-between">
                                    <span className="text-xs font-medium text-slate-600">
                                        {mode === 'login' && !isGesPromo && studentLoginType === 'school'
                                            ? 'Password / PIN (Optional)'
                                            : mode === 'register'
                                            ? 'Password (min. 6 characters)'
                                            : 'Password'}
                                    </span>
                                    {mode === 'login' && (isGesPromo || studentLoginType !== 'school') && (
                                        <button
                                            type="button"
                                            onClick={() => switchMode('recover')}
                                            className="text-xs font-semibold text-[#364c83] hover:underline"
                                        >
                                            Forgot password?
                                        </button>
                                    )}
                                </div>
                                <div className="relative">
                                    <input
                                        required={mode === 'register' || (mode === 'login' && (isGesPromo || studentLoginType !== 'school'))}
                                        type={showPassword ? 'text' : 'password'}
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        placeholder={mode === 'login' && !isGesPromo && studentLoginType === 'school' ? 'Default: Student2026#' : '••••••••'}
                                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                                        className="input pr-20"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword((s) => !s)}
                                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                                    >
                                        {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                        {showPassword ? 'Hide' : 'Show'}
                                    </button>
                                </div>
                            </div>

                            <button
                                type="submit"
                                disabled={busy}
                                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#364c83] py-2.5 text-sm font-semibold text-white transition hover:bg-[#1f2d57] disabled:opacity-50"
                            >
                                {busy && <Loader2 className="animate-spin" size={16} />}
                                {mode === 'login'
                                    ? !isGesPromo && studentLoginType === 'school'
                                        ? 'Join Exam with School Code'
                                        : 'Sign in to ExamHub'
                                    : 'Create account & continue'}
                            </button>
                        </form>

                        <div className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
                            {mode === 'login' ? (
                                <>
                                    Don&apos;t have an account yet?{' '}
                                    <button
                                        type="button"
                                        onClick={() => switchMode('register')}
                                        className="font-semibold text-[#364c83] hover:underline"
                                    >
                                        Register now
                                    </button>
                                </>
                            ) : (
                                <>
                                    Already have an account?{' '}
                                    <button
                                        type="button"
                                        onClick={() => switchMode('login')}
                                        className="font-semibold text-[#364c83] hover:underline"
                                    >
                                        Sign in
                                    </button>
                                </>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Candidate AI Tutor Dialog                                           */
/* ------------------------------------------------------------------ */

function AiTutorDialog({
    question,
    loading,
    reply,
    customPrompt,
    onCustomPromptChange,
    onAsk,
    onClose,
}: {
    question: {
        text: string;
        options: string[];
        correctIndex: number;
        explanation?: string;
        chosen: number | null;
    };
    loading: boolean;
    reply: string | null;
    customPrompt: string;
    onCustomPromptChange: (val: string) => void;
    onAsk: (prompt: string) => void;
    onClose: () => void;
}) {
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
            <div className="relative flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 bg-linear-to-r from-indigo-50/80 to-purple-50/80 rounded-t-2xl">
                    <div className="flex items-center gap-2.5">
                        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-linear-to-br from-indigo-600 to-purple-600 text-white shadow-xs">
                            <Sparkles size={18} />
                        </span>
                        <div>
                            <h3 className="text-sm font-bold text-slate-900">Codecastic AI Tutor</h3>
                            <p className="text-[11px] text-slate-500">Interactive question clarifications &amp; memory tips</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-600 transition"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Content body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {/* Question snapshot */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs">
                        <p className="font-semibold text-slate-900 leading-snug">{question.text}</p>
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                            {(Array.isArray(question.options) ? question.options : []).map((opt, i) => {
                                const isCorrect = i === question.correctIndex;
                                const isChosen = i === question.chosen;
                                return (
                                    <div
                                        key={i}
                                        className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
                                            isCorrect
                                                ? 'bg-emerald-100/80 text-emerald-950 ring-1 ring-emerald-300 font-semibold'
                                                : isChosen
                                                ? 'bg-rose-100/80 text-rose-950 ring-1 ring-rose-300 font-semibold'
                                                : 'bg-white text-slate-600 border border-slate-200'
                                        }`}
                                    >
                                        <span className="font-bold mr-1">{LETTERS[i]}.</span> {opt}
                                        {isCorrect && ' ✓ (Correct)'}
                                        {isChosen && !isCorrect && ' ✗ (Your Answer)'}
                                    </div>
                                );
                            })}
                        </div>
                        {question.explanation && (
                            <p className="mt-2 pt-2 border-t border-slate-200/60 text-[11px] text-slate-600">
                                <strong className="font-semibold text-slate-700">Official Note:</strong> {question.explanation}
                            </p>
                        )}
                    </div>

                    {/* Quick prompt chips */}
                    <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1.5">
                            What would you like the AI Tutor to explain?
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                            {[
                                'Why is the correct answer right?',
                                question.chosen !== null && question.chosen !== question.correctIndex
                                    ? 'Why was my selected answer incorrect?'
                                    : null,
                                'Explain with an everyday Ghanaian example',
                                'Give me a Ghanaian memory tip / mnemonic to remember this',
                                'What do Ghanaian examiners look for in this question?',
                            ]
                                .filter(Boolean)
                                .map((chip, idx) => (
                                    <button
                                        key={idx}
                                        type="button"
                                        onClick={() => onAsk(chip!)}
                                        disabled={loading}
                                        className="rounded-full border border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100 hover:border-indigo-300 px-3 py-1 text-xs font-semibold text-[#364c83] transition disabled:opacity-50"
                                    >
                                        {chip}
                                    </button>
                                ))}
                        </div>
                    </div>

                    {/* Custom input */}
                    <div className="flex items-center gap-2">
                        <input
                            type="text"
                            value={customPrompt}
                            onChange={(e) => onCustomPromptChange(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && customPrompt.trim() && !loading) {
                                    onAsk(customPrompt.trim());
                                }
                            }}
                            placeholder="Or type your own question to the tutor..."
                            className="input text-xs flex-1 bg-white"
                            disabled={loading}
                        />
                        <button
                            type="button"
                            onClick={() => {
                                if (customPrompt.trim() && !loading) {
                                    onAsk(customPrompt.trim());
                                }
                            }}
                            disabled={!customPrompt.trim() || loading}
                            className="rounded-lg bg-linear-to-r from-[#364c83] to-purple-800 hover:from-[#1f2d57] hover:to-purple-900 text-white px-3.5 py-2 text-xs font-bold transition disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0 shadow-xs"
                        >
                            {loading ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                            <span>Ask Tutor</span>
                        </button>
                    </div>

                    {/* Tutor response */}
                    {loading && (
                        <div className="flex items-center justify-center gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/40 p-6 text-xs font-medium text-[#364c83]">
                            <Loader2 className="animate-spin text-purple-600" size={18} />
                            <span>AI Tutor is reviewing the curriculum and preparing clarification...</span>
                        </div>
                    )}

                    {reply && !loading && (
                        <div className="rounded-xl border border-indigo-200 bg-linear-to-b from-indigo-50/40 to-purple-50/30 p-4 text-xs">
                            <div className="flex items-center gap-2 font-bold text-[#364c83] mb-2 border-b border-indigo-100/80 pb-2">
                                <Sparkles size={14} className="text-purple-600" />
                                <span>Codecastic AI Tutor Response:</span>
                            </div>
                            <div className="whitespace-pre-line leading-relaxed text-slate-800 font-normal">
                                {reply}
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="border-t border-slate-100 px-5 py-3 flex items-center justify-between text-[11px] text-slate-400 bg-slate-50/50 rounded-b-2xl">
                    <span>Powered by Google Gemini &middot; ExamHub AI</span>
                    <button
                        type="button"
                        onClick={onClose}
                        className="font-semibold text-slate-600 hover:text-slate-900"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Student Exam Interface                                              */
/* ------------------------------------------------------------------ */

function isDemoUserAccount(u: any): boolean {
    if (!u) return false;
    if (u.isDemo) return true;
    const id = String(u.id || '').trim().toLowerCase();
    const email = String(u.email || '').trim().toLowerCase();
    const schoolId = String(u.schoolId || '').trim().toLowerCase();
    const schoolCode = String(u.schoolCode || '').trim().toUpperCase();
    return id.startsWith('demo-') || schoolId === 'demo-school-1' || schoolCode === 'CMA-2026' || email.endsWith('@cma.edu.gh');
}

function StudentView({
    user,
    token,
    activeSlug,
    sectionLabel,
    onLogout,
    onSwitchPortal,
}: {
    user: StudentUser;
    token: string;
    activeSlug?: string;
    sectionLabel?: string;
    onLogout?: () => void;
    onSwitchPortal?: (newTab: Tab) => void;
}) {
    const [stage, setStage] = useState<'select' | 'exam' | 'result'>('select');
    const isStaffOrAdmin = isSchoolStaffOrAdmin(user);
    const isParentAccount = (user as any).role === 'parent' || (user as any).accountType === 'parent';
    const isDemoUser = isDemoUserAccount(user);
    const computeInitialLevel = useCallback((): Level => {
        if (activeSlug === 'ges-promotion' || user.accountType === 'ges-promo') return 'GES-PROMO';
        if (activeSlug === 'gtle') return 'GTLE';
        if (activeSlug === 'bece') return 'BECE';
        if (activeSlug === 'shs' || activeSlug === 'wassce') {
            if (SHS_LEVELS.includes(String(user.gradeLevel))) return user.gradeLevel;
            return activeSlug === 'wassce' ? 'WASSCE' : 'SHS 1';
        }
        if (typeof user.gradeLevel === 'number' && SCHOOL_LEVELS.includes(user.gradeLevel)) {
            return user.gradeLevel;
        }
        const num = Number(String(user.gradeLevel || '').replace(/\D+/g, ''));
        if (SCHOOL_LEVELS.includes(num as any)) {
            return num as Level;
        }
        return 8; // Default to Basic 8 (JHS 2)
    }, [activeSlug, user.gradeLevel, user.accountType]);

    const [level, setLevel] = useState<Level>(computeInitialLevel);

    useEffect(() => {
        setLevel(computeInitialLevel());
    }, [computeInitialLevel]);
    const [subjects, setSubjects] = useState<Subject[]>([]);
    const [counts, setCounts] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState('');
    const [starting, setStarting] = useState<string | null>(null);

    // Offline & Sync state
    const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
    const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
    const [isSyncing, setIsSyncing] = useState<boolean>(false);
    const [syncMsg, setSyncMsg] = useState<string>('');
    const [offlinePackCached, setOfflinePackCached] = useState<boolean>(false);
    const [downloadingPack, setDownloadingPack] = useState<boolean>(false);
    const [isOfflineSession, setIsOfflineSession] = useState<boolean>(false);

    // Per-question timer: default 60s, adjustable (30s, 45s, 60s, 90s, 120s, or 0/untimed)
    const [perQuestionSeconds, setPerQuestionSeconds] = useState<number>(60);
    const [questionSecondsLeft, setQuestionSecondsLeft] = useState<number>(60);
    const [isPaused, setIsPaused] = useState<boolean>(false);
    const [showEndConfirm, setShowEndConfirm] = useState<boolean>(false);
    const [_timedOutQuestionIds, setTimedOutQuestionIds] = useState<Record<string, boolean>>({});

    // Assigned quizzes from teacher
    const [assignedQuizzes, setAssignedQuizzes] = useState<any[]>([]);
    const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
    const [_loadingAssignments, setLoadingAssignments] = useState<boolean>(false);

    const loadAssignedQuizzes = useCallback(async () => {
        if (!token) return;
        try {
            setLoadingAssignments(true);
            const res = await api.post('/api/student/assigned-quizzes', { token });
            if (res.data?.assignedQuizzes) {
                setAssignedQuizzes(res.data.assignedQuizzes);
            }
        } catch {
            // ignore
        } finally {
            setLoadingAssignments(false);
        }
    }, [token]);

    useEffect(() => {
        loadAssignedQuizzes();
    }, [loadAssignedQuizzes]);

    const handleStartAssignedQuiz = async (asgn: any) => {
        try {
            setStarting(asgn.id);
            const res = await api.get(`/api/exam/assignment/${asgn.id}`);
            const asgnData = res.data?.assignment;
            if (!asgnData || !asgnData.questions || asgnData.questions.length === 0) {
                alert('No questions found in this assignment.');
                return;
            }
            const matchSub = subjects.find(
                (s) => s.id === asgnData.subjectId || s.name.toLowerCase() === asgnData.subjectName.toLowerCase()
            ) || {
                id: asgnData.subjectId || 'asgn-sub',
                name: asgnData.subjectName || 'Assigned Quiz',
                category: 'standard',
            };
            setSubject(matchSub);
            const numMatch = String(asgnData.gradeLevel || '').match(/\b([4-9])\b/);
            const targetLevel: Level = numMatch
                ? (Number(numMatch[1]) as Level)
                : SHS_LEVELS.includes(String(asgnData.gradeLevel))
                ? (asgnData.gradeLevel as Level)
                : String(asgnData.gradeLevel).toUpperCase() === 'WASSCE'
                ? 'WASSCE'
                : String(asgnData.gradeLevel).toUpperCase() === 'BECE'
                ? 'BECE'
                : level || 8;
            setLevel(targetLevel);
            // Fisher-Yates shuffle the assigned questions so learners always receive a varied and fresh sequence
            const shuffledAsgn = [...asgnData.questions];
            for (let i = shuffledAsgn.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [shuffledAsgn[i], shuffledAsgn[j]] = [shuffledAsgn[j], shuffledAsgn[i]];
            }
            setQuestions(shuffledAsgn);
            setActiveAssignmentId(asgn.id);
            const timer = asgnData.timerSeconds || 60;
            setPerQuestionSeconds(timer);
            setQuestionSecondsLeft(timer);
            setAnswers({});
            setTextAnswers({});
            setFileAnswers({});
            setIndex(0);
            setStage('exam');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err: any) {
            alert(err?.response?.data?.error || 'Failed to start assigned quiz');
        } finally {
            setStarting(null);
        }
    };

    // Student performance stats for interactive KPI cards
    const [studentStats, setStudentStats] = useState<{
        examsTaken: number;
        avgScore: number;
        passRate: number;
        recentResults: any[];
    }>({ examsTaken: 0, avgScore: 0, passRate: 0, recentResults: [] });
    const [showRecentModal, setShowRecentModal] = useState<boolean>(false);

    // Starred questions state persisted in localStorage
    const [starredQuestions, setStarredQuestions] = useState<ExamQ[]>(() => {
        try {
            const raw = localStorage.getItem(`codecastic_starred_${user.id}`);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    const isStarred = (qId: string) => starredQuestions.some((q) => q.id === qId);

    const toggleStar = (q: ExamQ) => {
        setStarredQuestions((prev) => {
            const exists = prev.some((x) => x.id === q.id);
            let next: ExamQ[];
            if (exists) {
                next = prev.filter((x) => x.id !== q.id);
            } else {
                next = [
                    ...prev,
                    {
                        ...q,
                        starredAt: Date.now(),
                        subjectName: (q as any).subjectName || subject?.name || 'General',
                    } as any,
                ];
            }
            try {
                localStorage.setItem(`codecastic_starred_${user.id}`, JSON.stringify(next));
            } catch {
                // ignore
            }
            return next;
        });
    };

    // Bottom Navigation Modals
    const [showStarredModal, setShowStarredModal] = useState<boolean>(false);
    const [showLauncherModal, setShowLauncherModal] = useState<boolean>(false);
    const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
    const [starredSubjectFilter, setStarredSubjectFilter] = useState<string>('all');
    const [launcherSubjectId, setLauncherSubjectId] = useState<string>('all');
    const [copiedId, setCopiedId] = useState<boolean>(false);

    // Candidate Profile Change Password State
    const [showChangePw, setShowChangePw] = useState<boolean>(false);
    const [candOldPw, setCandOldPw] = useState<string>('');
    const [candNewPw, setCandNewPw] = useState<string>('');
    const [candConfirmPw, setCandConfirmPw] = useState<string>('');
    const [changingCandPw, setChangingCandPw] = useState<boolean>(false);
    const [candPwMsg, setCandPwMsg] = useState<{ ok: boolean; text: string } | null>(null);

    const handleCandChangePassword = async (e: FormEvent) => {
        e.preventDefault();
        if (candNewPw !== candConfirmPw) {
            setCandPwMsg({ ok: false, text: 'New passwords do not match.' });
            return;
        }
        if (candNewPw.length < 6) {
            setCandPwMsg({ ok: false, text: 'Password must be at least 6 characters.' });
            return;
        }
        setChangingCandPw(true);
        setCandPwMsg(null);
        try {
            await api.post('/api/user/change-password', {
                token,
                oldPassword: candOldPw,
                newPassword: candNewPw,
            });
            setCandPwMsg({ ok: true, text: 'Password successfully updated!' });
            setCandOldPw('');
            setCandNewPw('');
            setCandConfirmPw('');
        } catch (err: any) {
            setCandPwMsg({ ok: false, text: err?.response?.data?.error || 'Failed to change password.' });
        } finally {
            setChangingCandPw(false);
        }
    };

    // Number of exam questions limit: Dropbox selection (10, 20, 30, 40, 50, 60, 70, 75, 100)
    const [questionLimit, setQuestionLimit] = useState<number>(20);

    // Examination Mode & Focus Filter: 'all' | 'year' | 'category'
    const [filterMode, setFilterMode] = useState<'all' | 'year' | 'category'>('all');
    const [selectedYear, setSelectedYear] = useState<string>('all');
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [yearsMap, setYearsMap] = useState<Record<string, string[]>>({});
    const [categoriesMap, setCategoriesMap] = useState<Record<string, string[]>>({});
    const [yearCounts, setYearCounts] = useState<Record<string, number>>({});
    const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
    const [autoBackfill, setAutoBackfill] = useState<boolean>(false);

    const [subject, setSubject] = useState<Subject | null>(null);
    const [questions, setQuestions] = useState<ExamQ[]>([]);
    const [answers, setAnswers] = useState<Record<string, number>>({});
    const [textAnswers, setTextAnswers] = useState<Record<string, string>>({});
    const [fileAnswers, setFileAnswers] = useState<Record<string, UploadedAnswerFile>>({});
    const [index, setIndex] = useState(0);
    const [submitting, setSubmitting] = useState(false);
    const [result, setResult] = useState<{ score: number; total: number; percent: number; review: ReviewItem[] } | null>(null);

    // Candidate AI Tutor State
    const [tutorQuestion, setTutorQuestion] = useState<{
        text: string;
        options: string[];
        correctIndex: number;
        explanation?: string;
        chosen: number | null;
    } | null>(null);
    const [tutorReply, setTutorReply] = useState<string | null>(null);
    const [tutorLoading, setTutorLoading] = useState<boolean>(false);
    const [tutorCustomPrompt, setTutorCustomPrompt] = useState<string>('');

    const openAiTutor = (q: { text: string; options: string[]; correctIndex?: number; explanation?: string }, chosen: number | null) => {
        setTutorQuestion({
            text: q.text,
            options: q.options,
            correctIndex: q.correctIndex ?? 0,
            explanation: q.explanation || '',
            chosen,
        });
        setTutorReply(null);
        setTutorCustomPrompt('');
    };

    const askAiTutor = async (promptText: string) => {
        if (!tutorQuestion) return;
        setTutorLoading(true);
        setTutorReply(null);
        try {
            const res = await api.post('/api/ai/clarify', {
                question: {
                    text: tutorQuestion.text,
                    options: tutorQuestion.options,
                    subjectId: subject?.id || '',
                },
                subjectId: subject?.id || '',
                correctIndex: tutorQuestion.correctIndex,
                studentChosen: tutorQuestion.chosen,
                explanation: tutorQuestion.explanation,
                studentQuestion: promptText,
                level: levelLabel(level),
                subjectName: subject?.name || (level === 'GES-PROMO' ? (user.promotionRank || 'GES Promotion') : 'General Studies'),
            });
            if (res.data?.reply) {
                setTutorReply(res.data.reply);
            } else {
                setTutorReply('Unable to get an answer from AI Tutor right now. Please try again.');
            }
        } catch (e: any) {
            setTutorReply(errMsg(e, 'Unable to connect to AI Tutor. Please try again later.'));
        } finally {
            setTutorLoading(false);
        }
    };

    const handleSyncPending = useCallback(async () => {
        if (!navigator.onLine) return;
        setIsSyncing(true);
        try {
            const queue = await getPendingSyncQueue();
            if (queue.length === 0) {
                setPendingSyncCount(0);
                return;
            }
            const res = await api.post('/api/offline/sync-batch', { submissions: queue });
            if (res.data?.ok) {
                for (const item of queue) {
                    await removePendingSync(item.id);
                }
                const remaining = await getPendingSyncQueue();
                setPendingSyncCount(remaining.length);
                setSyncMsg(`Synced ${res.data.syncedCount || queue.length} offline test(s) to server!`);
                setTimeout(() => setSyncMsg(''), 4000);
            }
        } catch (err) {
            console.warn('Sync failed', err);
        } finally {
            setIsSyncing(false);
        }
    }, []);

    const handleDownloadOfflinePack = async () => {
        if (!navigator.onLine) {
            alert('Please connect to the internet to download the offline question pack.');
            return;
        }
        setDownloadingPack(true);
        try {
            const trackSlug = activeSlug || slugForUser(user);
            const res = await api.get(`/api/offline/pack?level=${encodeURIComponent(String(level))}&track=${encodeURIComponent(trackSlug)}`);
            if (res.data?.ok) {
                await saveOfflinePack({
                    track: trackSlug,
                    level: String(level),
                    label: `${sectionLabel || 'Exam'} (${levelLabel(level)})`,
                    subjects: res.data.subjects || [],
                    questions: res.data.questions || [],
                    timers: res.data.timers || {},
                });
                setOfflinePackCached(true);
                alert(`Offline pack successfully installed! ${res.data.totalQuestions} questions cached. You can now take tests anytime without internet.`);
            }
        } catch (err) {
            alert('Could not download offline pack. Please check your internet connection and try again.');
        } finally {
            setDownloadingPack(false);
        }
    };

    const loadCatalog = useCallback(async () => {
        try {
            if (navigator.onLine) {
                const s = await api.get('/api/subjects');
                setSubjects(s.data.subjects);
                const c = await api.get('/api/counts');
                setCounts(c.data.counts || {});
                if (c.data.yearsMap) setYearsMap(c.data.yearsMap);
                if (c.data.categoriesMap) setCategoriesMap(c.data.categoriesMap);
                if (c.data.yearCounts) setYearCounts(c.data.yearCounts);
                if (c.data.categoryCounts) setCategoryCounts(c.data.categoryCounts);
                return;
            }
        } catch (netErr) {
            console.warn('Network catalog fetch failed, loading offline subjects', netErr);
        }

        // Offline fallback
        const offSubjs = await getOfflineSubjects(level, activeSlug || slugForUser(user));
        if (offSubjs.length > 0) {
            setSubjects(offSubjs as Subject[]);
            const offCounts: Record<string, number> = {};
            for (const sub of offSubjs) {
                const offQs = await getOfflineQuestions(level, sub.id);
                offCounts[`${sub.id}|${level}`] = offQs.length;
            }
            setCounts(offCounts);
        }
    }, [level, activeSlug, user]);

    const loadStudentStats = useCallback(async () => {
        try {
            if (navigator.onLine) {
                const res = await api.post('/api/student/history', {
                    token,
                    studentEmail: user.email,
                    studentName: user.name,
                    userId: user.id,
                });
                if (res.data) {
                    const d = res.data;
                    const examsTaken = Number(d.examsTaken ?? d.stats?.examsTaken ?? (Array.isArray(d.results) ? d.results.length : 0)) || 0;
                    const avgScore = Number(d.avgScore ?? d.stats?.avgPercent ?? 0) || 0;
                    const passRate = Number(d.passRate ?? 0) || 0;
                    const recentResults = Array.isArray(d.recentResults) ? d.recentResults : (Array.isArray(d.results) ? d.results : []);
                    setStudentStats({
                        examsTaken,
                        avgScore,
                        passRate,
                        recentResults,
                    });
                    return;
                }
            }
        } catch {
            // ignore
        }

        // Offline fallback
        const localResults = await getOfflineResults();
        if (localResults.length > 0) {
            const count = localResults.length;
            const avg = Math.round(localResults.reduce((acc, r) => acc + (r.percent || 0), 0) / count);
            const passedCount = localResults.filter((r) => r.passed).length;
            const pRate = Math.round((passedCount / count) * 100);
            setStudentStats({
                examsTaken: count,
                avgScore: avg,
                passRate: pRate,
                recentResults: localResults,
            });
        }
    }, [token, user.email, user.name, user.id]);

    useEffect(() => {
        const onOnline = () => {
            setIsOnline(true);
            handleSyncPending();
            loadStudentStats().catch(() => undefined);
            loadCatalog().catch(() => undefined);
        };
        const onOffline = () => {
            setIsOnline(false);
        };
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);

        getPendingSyncQueue().then((q) => {
            setPendingSyncCount(q.length);
            if (navigator.onLine && q.length > 0) {
                handleSyncPending();
            }
        });

        const trackSlug = activeSlug || slugForUser(user);
        getMatchingOfflinePack(level, trackSlug).then((pack) => {
            setOfflinePackCached(!!pack);
        });

        return () => {
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, [activeSlug, level, user, handleSyncPending, loadStudentStats, loadCatalog]);

    useEffect(() => {
        (async () => {
            try {
                await Promise.all([loadCatalog(), loadStudentStats()]);
            } catch {
                setNotice('Could not load exams. Please refresh.');
            } finally {
                setLoading(false);
            }
        })();
    }, [loadCatalog, loadStudentStats]);

    const availableItems = useMemo(() => {
        if (level === 'GES-PROMO') {
            const customGes = subjects.filter((s) => Array.isArray(s.categories) && s.categories.map(normalizeTrackSlug).includes('ges-promotion'));
            const baseRanks = PROMOTION_RANK_ITEMS.filter((r) => !user.promotionRank || r.name === user.promotionRank);
            return [...baseRanks, ...customGes];
        }
        if (level === 'GTLE') {
            return subjects.filter((s) => subjectBelongsToTrack(s, 'gtle'));
        }
        const isBasicLevel = level === 'BECE' || activeSlug === 'basic' || activeSlug === 'bece' || (typeof level === 'number' && level >= 4 && level <= 9);
        const trackKey = isBasicLevel ? 'basic' : 'shs';
        return subjects.filter((s) => subjectBelongsToTrack(s, trackKey));
    }, [level, activeSlug, user.promotionRank, subjects]);


    const displayedYears = useMemo(() => {
        const set = new Set<string>();
        Object.entries(yearsMap).forEach(([k, yrs]) => {
            if (k.endsWith(`|${level}`)) {
                yrs.forEach((y) => { if (y) set.add(String(y).trim()); });
            }
        });
        ['2024', '2023', '2022', '2021', '2020', '2019'].forEach((y) => set.add(y));
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [yearsMap, level]);

    const displayedCategories = useMemo(() => {
        const set = new Set<string>();
        Object.entries(categoriesMap).forEach(([k, cats]) => {
            if (k.endsWith(`|${level}`)) {
                cats.forEach((c) => { if (c) set.add(String(c).trim()); });
            }
        });
        if (level === 'GES-PROMO') {
            ['Pedagogy & Teaching Methodology', 'Educational Policies & Governance', 'School Management & Supervision', 'Curriculum & Assessment', 'Educational Technology (ICT)'].forEach((c) => set.add(c));
        } else {
            ['Core Concepts', 'Past Papers & Mock', 'Problem Solving', 'Comprehension & Vocabulary'].forEach((c) => set.add(c));
        }
        return Array.from(set).sort();
    }, [categoriesMap, level]);

    const getYearTotalCount = useCallback(
        (yr: string) => {
            return availableItems.reduce((sum, s) => {
                return sum + (yearCounts[`${s.id}|${level}|${yr}`] || 0);
            }, 0);
        },
        [availableItems, yearCounts, level]
    );

    const getCategoryTotalCount = useCallback(
        (cat: string) => {
            return availableItems.reduce((sum, s) => {
                return sum + (categoryCounts[`${s.id}|${level}|${cat}`] || 0);
            }, 0);
        },
        [availableItems, categoryCounts, level]
    );

    const startExam = async (s: Subject) => {
        if (level === null) return;
        setNotice('');
        setStarting(s.id);
        try {
            const queryParts: string[] = [];
            if (filterMode === 'year' && selectedYear !== 'all') {
                queryParts.push(`year=${encodeURIComponent(selectedYear)}`);
            }
            if (filterMode === 'category' && selectedCategory !== 'all') {
                queryParts.push(`category=${encodeURIComponent(selectedCategory)}`);
            }
            const effectiveLimit = isDemoUser ? Math.min(questionLimit || 5, 5) : questionLimit;
            queryParts.push(`limit=${effectiveLimit}`);
            if (autoBackfill) {
                queryParts.push(`backfill=true`);
            }
            if (token) {
                queryParts.push(`token=${encodeURIComponent(token)}`);
            }
            if (user?.id) {
                queryParts.push(`userId=${encodeURIComponent(user.id)}`);
            }
            const queryStr = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';

            let qs: ExamQ[] = [];
            let offlineUsed = false;

            if (navigator.onLine) {
                try {
                    const res = await api.get(`/api/exam/${level}/${s.id}${queryStr}`);
                    qs = res.data.questions || [];
                } catch (netErr) {
                    console.warn('Network exam fetch failed, attempting offline store', netErr);
                }
            }

            if (qs.length === 0) {
                const offQs = await getOfflineQuestions(level, s.id, Math.max(questionLimit * 5, 200));
                if (offQs.length > 0) {
                    let seenSet = new Set<string>();
                    try {
                        const rawSeen = localStorage.getItem(`codecastic_seen_qs_${user.id}`);
                        if (rawSeen) {
                            const parsed = JSON.parse(rawSeen);
                            if (Array.isArray(parsed)) seenSet = new Set(parsed.map(String));
                        }
                    } catch {
                        // ignore
                    }
                    const unseenOff = offQs.filter((q: any) => !seenSet.has(String(q.id)));
                    const seenOff = offQs.filter((q: any) => seenSet.has(String(q.id)));
                    if (unseenOff.length >= questionLimit) {
                        qs = unseenOff as ExamQ[];
                    } else if (unseenOff.length > 0) {
                        qs = [...unseenOff, ...seenOff] as ExamQ[];
                    } else {
                        qs = offQs as ExamQ[];
                    }
                    offlineUsed = true;
                }
            }

            if (qs.length === 0) {
                setNotice(
                    filterMode === 'year' && selectedYear !== 'all'
                        ? `No questions found for Year ${selectedYear} in ${s.name}. Please select another year or choose "All Questions".`
                        : filterMode === 'category' && selectedCategory !== 'all'
                        ? `No questions found for category "${selectedCategory}" in ${s.name}. Please select another category or choose "All Questions".`
                        : 'There are no questions for this section and subject yet. If offline, please download the offline pack first.'
                );
                return;
            }

            // Group passage/story/poem siblings together while shuffling standalone questions & groups
            const passageKeyOf = (item: ExamQ) => {
                const p = String(item?.passage || '').trim().toLowerCase().replace(/\s+/g, ' ');
                const pt = String(item?.passageTitle || '').trim().toLowerCase().replace(/\s+/g, ' ');
                return p || pt ? `${pt}|${p}` : '';
            };
            const groupsMap = new Map<string, ExamQ[]>();
            const units: ExamQ[][] = [];
            for (const item of qs) {
                const pk = passageKeyOf(item);
                if (pk) {
                    let grp = groupsMap.get(pk);
                    if (!grp) {
                        grp = [];
                        groupsMap.set(pk, grp);
                        units.push(grp);
                    }
                    grp.push(item);
                } else {
                    units.push([item]);
                }
            }
            for (let i = units.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [units[i], units[j]] = [units[j], units[i]];
            }
            const chosenQs: ExamQ[] = [];
            for (const unit of units) {
                if (effectiveLimit > 0 && chosenQs.length >= effectiveLimit && unit.length === 1) break;
                chosenQs.push(...unit);
                if (effectiveLimit > 0 && chosenQs.length >= effectiveLimit) break;
            }
            if (isDemoUser && chosenQs.length > 5) {
                chosenQs.splice(5);
            }

            setIsOfflineSession(offlineUsed || !navigator.onLine);
            setSubject(s);
            setQuestions(chosenQs);
            setAnswers({});
            setTextAnswers({});
            setFileAnswers({});
            setIndex(0);
            setResult(null);

            // Initialize per-question countdown timer (default 60s, adjustable)
            setQuestionSecondsLeft(perQuestionSeconds);
            setIsPaused(false);
            setShowEndConfirm(false);
            setTimedOutQuestionIds({});

            setStage('exam');
        } catch (e) {
            setNotice(errMsg(e, 'Could not start the exam.'));
        } finally {
            setStarting(null);
        }
    };

    const submitExam = async (force = false) => {
        if (!force) {
            const unanswered = questions.filter((q) => answers[q.id] === undefined).length;
            if (unanswered > 0 && !window.confirm(`You have ${unanswered} unanswered question(s). Submit anyway?`)) return;
        }
        if (!subject || level === null) return;
        setIsPaused(false);
        setShowEndConfirm(false);
        setSubmitting(true);
        try {
            // When a candidate ends a quiz, do not include or summarize questions not taken
            const isQAnswered = (q: ExamQ) => {
                if (q.type === 'text') return (textAnswers[q.id] || '').trim() !== '';
                if (q.type === 'file_upload') return Boolean(fileAnswers[q.id]?.dataUrl);
                return answers[q.id] !== undefined;
            };
            const takenQuestions = force
                ? questions.filter(isQAnswered)
                : questions;
            const finalQuestions = takenQuestions.length > 0 ? takenQuestions : [questions[index] || questions[0]];

            if (!isDemoUser) {
                try {
                    const seenKey = `codecastic_seen_qs_${user.id}`;
                    const existingRaw = localStorage.getItem(seenKey);
                    const existingArr: string[] = existingRaw ? JSON.parse(existingRaw) : [];
                    const nextSet = new Set<string>(Array.isArray(existingArr) ? existingArr.map(String) : []);
                    finalQuestions.forEach((q) => {
                        if (q?.id) nextSet.add(String(q.id));
                    });
                    localStorage.setItem(seenKey, JSON.stringify(Array.from(nextSet)));
                } catch {
                    // ignore storage quota errors
                }
            }

            if (navigator.onLine && !isOfflineSession) {
                try {
                    const res = await api.post('/api/exam/submit', {
                        token,
                        userId: user.id,
                        studentName: user.name,
                        schoolName: user.schoolName,
                        schoolId: user.schoolId,
                        classSection: user.classSection,
                        studentEmail: user.email,
                        level,
                        subjectId: subject.id,
                        subjectName: subject.name,
                        answers,
                        textAnswers,
                        fileAnswers,
                        questionIds: finalQuestions.map((q) => q.id),
                        assignmentId: activeAssignmentId || null,
                    });
                    setQuestions(finalQuestions);
                    setResult(res.data);
                    setStage('result');
                    window.scrollTo({ top: 0 });
                    loadCatalog().catch(() => undefined);
                    loadStudentStats().catch(() => undefined);
                    loadAssignedQuizzes().catch(() => undefined);
                    return;
                } catch (netErr) {
                    console.warn('Online submit failed, saving offline in outbox', netErr);
                }
            }

            // Grade offline locally
            let offScore = 0;
            let offAutoGraded = 0;
            const offReview: any[] = [];
            const offDetails: any[] = [];
            finalQuestions.forEach((q) => {
                const qType = q.type || 'multiple_choice';
                const chosen = answers[q.id];
                const studentText = (textAnswers[q.id] || '').trim();
                const fileAns = fileAnswers[q.id] || null;
                const acceptedAnswer = (q.acceptedAnswer || '').trim();
                const correct = typeof q.correctIndex === 'number' ? q.correctIndex : 0;

                let isCorrect = false;
                let pendingReview = false;

                if (qType === 'text') {
                    if (acceptedAnswer) {
                        offAutoGraded++;
                        const acceptedList = acceptedAnswer
                            .split(',')
                            .map((a) => a.trim().toLowerCase())
                            .filter(Boolean);
                        isCorrect = studentText !== '' && acceptedList.includes(studentText.toLowerCase());
                        if (isCorrect) offScore++;
                    } else {
                        pendingReview = true;
                    }
                } else if (qType === 'file_upload') {
                    pendingReview = true;
                } else {
                    offAutoGraded++;
                    isCorrect = chosen !== undefined && chosen !== null && Number(chosen) === correct;
                    if (isCorrect) offScore++;
                }

                const item = {
                    id: q.id,
                    questionId: q.id,
                    type: qType,
                    text: q.text,
                    imageUrl: q.imageUrl || null,
                    options: q.options,
                    chosen: chosen !== undefined ? chosen : null,
                    selected: chosen !== undefined ? chosen : null,
                    textAnswer: studentText || null,
                    acceptedAnswer: acceptedAnswer || null,
                    fileAnswer: fileAns,
                    pendingReview,
                    correctIndex: correct,
                    isCorrect,
                    correct: isCorrect,
                    explanation: q.explanation || '',
                    year: q.year || null,
                    category: q.category || null,
                };
                offDetails.push(item);
                offReview.push(item);
            });

            const totalQ = finalQuestions.length;
            const denom = offAutoGraded > 0 ? offAutoGraded : totalQ;
            const percent = denom > 0 ? Math.round((offScore / denom) * 100) : 0;
            const passed = percent >= 50;

            const offId = 'offline-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);
            const offlinePayload = {
                id: offId,
                resultId: offId,
                userId: user.id,
                studentName: user.name,
                studentEmail: user.email,
                schoolName: user.schoolName,
                schoolId: user.schoolId,
                schoolCode: user.schoolCode,
                classSection: user.classSection,
                level,
                subjectId: subject.id,
                subjectName: subject.name,
                score: offScore,
                total: totalQ,
                totalQuestions: totalQ,
                percent,
                passed,
                review: offReview,
                details: offDetails,
                answers,
                questionIds: finalQuestions.map((q) => q.id),
                assignmentId: activeAssignmentId || null,
                timestamp: Date.now(),
                isOfflineSubmitted: true,
            };

            if (!isDemoUser) {
                await queueOfflineResult(offlinePayload as any);
                setPendingSyncCount((prev) => prev + 1);
            }
            setQuestions(finalQuestions);
            setResult(offlinePayload as any);
            setStage('result');
            window.scrollTo({ top: 0 });
            loadStudentStats().catch(() => undefined);
        } catch (e) {
            setNotice(errMsg(e, 'Could not submit the exam. Please try again.'));
        } finally {
            setSubmitting(false);
        }
    };

    // Live Per-Question Timer (Default 60 seconds, adjustable, pause-aware)
    useEffect(() => {
        if (stage !== 'exam' || isPaused || perQuestionSeconds === 0) return;
        const curQ = questions[index];
        if (!curQ) return;
        // Pause timer once the question is answered so candidate can review explanation
        if (answers[curQ.id] !== undefined) return;

        const interval = setInterval(() => {
            setQuestionSecondsLeft((prev) => {
                if (prev <= 1) {
                    clearInterval(interval);
                    // 60s reached 0: lock question as timed-out (shows explanation and 0 marks)
                    setAnswers((prevAns) => ({ ...prevAns, [curQ.id]: -1 }));
                    setTimedOutQuestionIds((prevT) => ({ ...prevT, [curQ.id]: true }));
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, [stage, isPaused, perQuestionSeconds, index, questions, answers]);

    const backToStart = () => {
        setIsPaused(false);
        setShowEndConfirm(false);
        setActiveAssignmentId(null);
        setStage('select');
        setSubject(null);
        setQuestions([]);
        setAnswers({});
        setTextAnswers({});
        setFileAnswers({});
        setResult(null);
        setNotice('');
        loadStudentStats().catch(() => undefined);
        loadAssignedQuizzes().catch(() => undefined);
    };

    const startStarredPractice = (filterSubId?: string) => {
        let pool = starredQuestions;
        if (filterSubId && filterSubId !== 'all') {
            pool = pool.filter((q) => q.subjectId === filterSubId || (q as any).subjectName === filterSubId);
        }
        if (pool.length === 0) return;
        setShowStarredModal(false);
        setStage('exam');
        setSubject({ id: 'starred', name: 'Starred Questions Revision' });
        setQuestions(pool);
        setAnswers({});
        setTextAnswers({});
        setFileAnswers({});
        setIndex(0);
        setResult(null);
        setNotice('');
        setQuestionSecondsLeft(perQuestionSeconds);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleQuickLaunch = async (mode: 'sprint10' | 'weakness' | 'mock40', customSubId?: string) => {
        setShowLauncherModal(false);
        let targetSub = availableItems.find((s) => s.id === customSubId);
        if (!targetSub) {
            targetSub = availableItems[0];
        }
        if (!targetSub) return;

        let limit = 20;
        if (mode === 'sprint10') limit = 10;
        else if (mode === 'mock40') limit = 40;
        else if (mode === 'weakness') limit = 15;

        setQuestionLimit(limit);
        await startExam(targetSub);
    };

    const handleHomeClick = () => {
        setShowStarredModal(false);
        setShowLauncherModal(false);
        setShowRecentModal(false);
        setShowProfileModal(false);
        if (stage === 'exam') {
            setShowEndConfirm(true);
        } else {
            backToStart();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center gap-2 py-24 text-slate-400">
                <Loader2 className="animate-spin" size={18} />
                Loading...
            </div>
        );
    }

    /* ---------------- Exam ---------------- */
    if (stage === 'exam' && subject && level !== null) {
        const passageKeyOf = (item: ExamQ | undefined) => {
            if (!item) return '';
            const p = String(item.passage || '').trim().toLowerCase().replace(/\s+/g, ' ');
            const pt = String(item.passageTitle || '').trim().toLowerCase().replace(/\s+/g, ' ');
            return p || pt ? `${pt}|${p}` : '';
        };

        const q = questions[index];
        const activePassageKey = passageKeyOf(q);
        let groupStartIndex = index;
        let groupEndIndex = index;
        let groupQuestions: ExamQ[] = q ? [q] : [];

        if (activePassageKey) {
            const matchedIndices: number[] = [];
            questions.forEach((item, idx) => {
                if (passageKeyOf(item) === activePassageKey) matchedIndices.push(idx);
            });
            if (matchedIndices.length > 0) {
                groupStartIndex = matchedIndices[0];
                groupEndIndex = matchedIndices[matchedIndices.length - 1];
                groupQuestions = matchedIndices.map((idx) => questions[idx]);
            }
        }

        const isPassageGroup = Boolean(activePassageKey);
        const passageTypeRaw = String(q?.passageType || 'passage').toLowerCase();
        const passageBadgeLabel =
            passageTypeRaw === 'poem'
                ? 'Poem'
                : passageTypeRaw === 'story'
                ? 'Story'
                : 'Reading Passage';

        const qType = q.type || 'multiple_choice';
        const isLast = groupEndIndex >= questions.length - 1;
        const selectedOption = answers[q.id];
        const currentTextAns = textAnswers[q.id] || '';
        const currentFileAns = fileAnswers[q.id] || null;
        const isAnswered =
            qType === 'text'
                ? currentTextAns.trim() !== ''
                : qType === 'file_upload'
                ? Boolean(currentFileAns?.dataUrl)
                : selectedOption !== undefined;
        const isCorrectChoice = qType === 'multiple_choice' && isAnswered && q.correctIndex !== undefined && selectedOption === q.correctIndex;

        // Basic 4 - 9, BECE, SHS 1 - 3, and WASSCE are school candidates who receive explanations at the end
        const isSchoolCandidate = level !== 'GES-PROMO' && activeSlug !== 'ges-promotion' && level !== 'GTLE' && activeSlug !== 'gtle';

        // Calculate live score
        const liveScore = questions.reduce((acc, curr) => {
            if ((curr.type || 'multiple_choice') !== 'multiple_choice') return acc;
            const ans = answers[curr.id];
            return ans !== undefined && curr.correctIndex !== undefined && ans === curr.correctIndex ? acc + 1 : acc;
        }, 0);
        const answeredCount = questions.filter((x) => {
            if (x.type === 'text') return (textAnswers[x.id] || '').trim() !== '';
            if (x.type === 'file_upload') return Boolean(fileAnswers[x.id]?.dataUrl);
            return answers[x.id] !== undefined;
        }).length;
        const livePercent = answeredCount > 0 ? Math.round((liveScore / answeredCount) * 100) : 0;

        const handleSelectOption = (optIdx: number) => {
            if (!isSchoolCandidate && isAnswered) return; // Locked once answered only for adult study tracks
            setAnswers((prev) => ({ ...prev, [q.id]: optIdx }));
        };

        const handleStudentFileUpload = (file: File | null) => {
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) {
                setNotice('File is too large. Maximum allowed file size is 5 MB.');
                return;
            }
            setNotice('');
            const reader = new FileReader();
            reader.onload = () => {
                setFileAnswers((prev) => ({
                    ...prev,
                    [q.id]: {
                        name: file.name,
                        type: file.type || 'application/octet-stream',
                        size: file.size,
                        dataUrl: String(reader.result || ''),
                    },
                }));
            };
            reader.readAsDataURL(file);
        };

        const fileAcceptAttr =
            q.allowedFileTypes === 'images_pdf'
                ? 'image/*,.pdf'
                : q.allowedFileTypes === 'documents'
                ? '.pdf,.doc,.docx,.txt,.rtf'
                : '*/*';

        return (
            <div className="mx-auto max-w-2xl pb-24">
                {/* Live Exam Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2 font-bold text-[#364c83] flex-wrap">
                        <SubjectIcon name={subject.name} size={18} />
                        <span>{subject.name} &middot; {levelLabel(level)}</span>
                        {filterMode === 'year' && selectedYear !== 'all' && (
                            <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#364c83]">
                                Year {selectedYear}
                            </span>
                        )}
                        {filterMode === 'category' && selectedCategory !== 'all' && (
                            <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#364c83]">
                                {selectedCategory}
                            </span>
                        )}
                    </span>
                    <div className="flex items-center gap-2.5 flex-wrap">
                        {/* Live Per-Question Countdown Timer Badge (Default: 60s, adjustable) */}
                        {perQuestionSeconds > 0 ? (
                            <div
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition-all shadow-2xs ${
                                    isPaused
                                        ? 'bg-amber-100 text-amber-800 border border-amber-300 animate-pulse'
                                        : questionSecondsLeft <= 10
                                        ? 'bg-rose-100 text-rose-700 animate-pulse border border-rose-300'
                                        : questionSecondsLeft <= 20
                                        ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                        : 'bg-indigo-50 text-[#364c83] border border-indigo-200'
                                }`}
                                title={`Per-question time limit: ${perQuestionSeconds} seconds`}
                            >
                                <Clock
                                    size={13}
                                    className={
                                        questionSecondsLeft <= 10
                                            ? 'text-rose-600'
                                            : questionSecondsLeft <= 20
                                            ? 'text-amber-600'
                                            : 'text-[#364c83]'
                                    }
                                />
                                <span>{isPaused ? 'Timer Paused' : `Question Time: ${questionSecondsLeft}s`}</span>
                            </div>
                        ) : (
                            <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 border border-slate-200">
                                <Clock size={13} />
                                <span>Untimed Practice</span>
                            </div>
                        )}

                        {/* Running score is only shown during study/promo modes; school candidates get final score & explanations at the end */}
                        {!isSchoolCandidate && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-[#364c83]">
                                <Sparkles size={13} />
                                Score: {liveScore} / {answeredCount} ({livePercent}%)
                            </span>
                        )}
                        <span className="text-xs font-semibold text-slate-500">
                            {answeredCount}/{questions.length} answered
                        </span>
                    </div>
                </div>

                <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-200">
                    <div
                        className="h-full rounded-full bg-[#364c83] transition-all duration-300"
                        style={{ width: `${((index + 1) / questions.length) * 100}%` }}
                    />
                </div>

                {notice && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{notice}</p>}

                {/* Pause State Notice if Paused */}
                {isPaused && (
                    <div className="mt-5 rounded-2xl border border-amber-300 bg-amber-50/90 p-8 text-center shadow-sm animate-in fade-in duration-150">
                        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-800 mb-3">
                            <Pause size={28} />
                        </div>
                        <h3 className="text-base font-bold text-slate-900">Quiz Paused</h3>
                        <p className="mt-1 text-xs text-slate-600 max-w-sm mx-auto">
                            Your question timer is frozen and your progress is securely saved. Take a break and click resume whenever you are ready.
                        </p>
                        <button
                            type="button"
                            onClick={() => setIsPaused(false)}
                            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#364c83] hover:bg-[#1f2d57] text-white px-5 py-2.5 text-xs font-bold shadow-xs transition active:scale-95"
                        >
                            <Play size={14} />
                            Resume Quiz
                        </button>
                    </div>
                )}

                {/* Reading Passage / Story / Poem + All Grouped Questions (e.g. all 4 questions under a passage) */}
                {isPassageGroup ? (
                    <div className={`mt-5 space-y-5 transition ${isPaused ? 'opacity-30 pointer-events-none blur-xs select-none' : ''}`}>
                        <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-6 shadow-sm">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/70 pb-3">
                                <div className="flex items-center gap-2">
                                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#364c83] px-3 py-1 text-xs font-bold text-white">
                                        <BookOpen size={13} />
                                        {passageBadgeLabel}
                                    </span>
                                    {q.passageTitle && (
                                        <h3 className="text-sm sm:text-base font-bold text-slate-900">{q.passageTitle}</h3>
                                    )}
                                </div>
                                <span className="rounded-full bg-white border border-indigo-200 px-2.5 py-0.5 text-[11px] font-bold text-[#364c83]">
                                    Questions {groupStartIndex + 1}–{groupEndIndex + 1} ({groupQuestions.length} Questions)
                                </span>
                            </div>
                            <p className="mt-2 text-[11px] font-medium text-slate-500">
                                Read the {passageBadgeLabel.toLowerCase()} carefully below and answer all {groupQuestions.length} related questions.
                            </p>
                            {q.passage && (
                                <div className="mt-3 rounded-xl border border-indigo-100 bg-white p-4 sm:p-5 text-sm sm:text-[15px] leading-relaxed text-slate-800 whitespace-pre-wrap">
                                    {q.passage}
                                </div>
                            )}
                        </div>

                        {groupQuestions.map((gq, gOffset) => {
                            const gIdx = groupStartIndex + gOffset;
                            const gType = gq.type || 'multiple_choice';
                            const gSelected = answers[gq.id];
                            const gText = textAnswers[gq.id] || '';
                            const gFile = fileAnswers[gq.id] || null;
                            const gAnswered =
                                gType === 'text'
                                    ? gText.trim() !== ''
                                    : gType === 'file_upload'
                                    ? Boolean(gFile?.dataUrl)
                                    : gSelected !== undefined;
                            const gCorrect = gType === 'multiple_choice' && gAnswered && gq.correctIndex !== undefined && gSelected === gq.correctIndex;

                            return (
                                <div key={gq.id} className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                                        <div className="flex items-center gap-2">
                                            <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-slate-700">
                                                Question {gIdx + 1} of {questions.length}
                                            </span>
                                            {gAnswered && (
                                                isSchoolCandidate || gType !== 'multiple_choice' ? (
                                                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-bold text-[#364c83]">
                                                        <CheckCircle2 size={13} />
                                                        {gType === 'text'
                                                            ? 'Text Answer Entered'
                                                            : gType === 'file_upload'
                                                            ? 'File Attached'
                                                            : gSelected !== undefined && gSelected !== null && LETTERS[gSelected]
                                                            ? `Option ${LETTERS[gSelected]} Selected`
                                                            : 'Answered'}
                                                    </span>
                                                ) : (
                                                    <span
                                                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold ${
                                                            gCorrect ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                                        }`}
                                                    >
                                                        {gCorrect ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                                                        {gCorrect ? 'Scored: +1 Mark' : 'Scored: 0 Marks'}
                                                    </span>
                                                )
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => toggleStar(gq)}
                                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold transition ${
                                                    isStarred(gq.id)
                                                        ? 'bg-amber-50 text-amber-600 border border-amber-200'
                                                        : 'text-slate-400 hover:text-amber-500 hover:bg-slate-50'
                                                }`}
                                            >
                                                <Star size={13} className={isStarred(gq.id) ? 'fill-amber-400 text-amber-500' : ''} />
                                                <span>{isStarred(gq.id) ? 'Starred' : 'Star'}</span>
                                            </button>
                                        </div>
                                    </div>

                                    <div className="mt-4">
                                        <FormattedQuestionText text={gq.text} className="text-base sm:text-lg font-semibold text-slate-900" />
                                    </div>

                                    <div className="mt-4 space-y-2.5">
                                        {(Array.isArray(gq.options) ? gq.options : []).map((opt, i) => {
                                            const isSel = gSelected === i;
                                            const isThisCorrect = gq.correctIndex === i;
                                            let btnStyle = 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800';
                                            let badgeStyle = 'bg-slate-100 text-slate-600';

                                            if (isSchoolCandidate) {
                                                if (isSel) {
                                                    btnStyle = 'border-[#364c83] bg-indigo-50/80 text-[#364c83] font-semibold ring-2 ring-[#364c83]/20';
                                                    badgeStyle = 'bg-[#364c83] text-white';
                                                }
                                            } else if (gAnswered) {
                                                if (isThisCorrect) {
                                                    btnStyle = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-medium ring-1 ring-emerald-500/30';
                                                    badgeStyle = 'bg-emerald-600 text-white';
                                                } else if (isSel && !isThisCorrect) {
                                                    btnStyle = 'border-rose-400 bg-rose-50 text-rose-950 font-medium ring-1 ring-rose-400/30';
                                                    badgeStyle = 'bg-rose-600 text-white';
                                                } else {
                                                    btnStyle = 'border-slate-200 bg-slate-50/40 text-slate-400 opacity-60';
                                                    badgeStyle = 'bg-slate-100 text-slate-400';
                                                }
                                            }

                                            return (
                                                <button
                                                    key={i}
                                                    type="button"
                                                    disabled={!isSchoolCandidate && gAnswered}
                                                    onClick={() => {
                                                        if (!isSchoolCandidate && gAnswered) return;
                                                        setAnswers((prev) => ({ ...prev, [gq.id]: i }));
                                                    }}
                                                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-left text-sm transition-all ${btnStyle}`}
                                                >
                                                    <div className="flex items-center gap-3">
                                                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${badgeStyle}`}>
                                                            {LETTERS[i]}
                                                        </span>
                                                        <span className="leading-snug">{opt}</span>
                                                    </div>
                                                    {isSchoolCandidate && isSel && (
                                                        <span className="flex items-center gap-1 text-xs font-bold text-[#364c83]">
                                                            <CheckCircle2 size={16} />
                                                            Selected
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                /* Question Card (blurred if paused) */
                <div className={`mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition ${isPaused ? 'opacity-30 pointer-events-none blur-xs select-none' : ''}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div className="flex items-center gap-2">
                            <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-slate-700">
                                Question {index + 1} of {questions.length}
                            </span>
                            {isAnswered && (
                                isSchoolCandidate || qType !== 'multiple_choice' ? (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-bold text-[#364c83]">
                                        <CheckCircle2 size={13} />
                                        {qType === 'text'
                                            ? 'Text Answer Entered'
                                            : qType === 'file_upload'
                                            ? 'File Attached'
                                            : selectedOption !== undefined && selectedOption !== null && LETTERS[selectedOption]
                                            ? `Option ${LETTERS[selectedOption]} Selected`
                                            : 'Answered'}
                                    </span>
                                ) : (
                                    <span
                                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold ${
                                            isCorrectChoice
                                                ? 'bg-emerald-100 text-emerald-800'
                                                : 'bg-rose-100 text-rose-800'
                                        }`}
                                    >
                                        {isCorrectChoice ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                                        {isCorrectChoice ? 'Scored: +1 Mark' : 'Scored: 0 Marks'}
                                    </span>
                                )
                            )}
                            <button
                                type="button"
                                onClick={() => toggleStar(q)}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold transition ${
                                    isStarred(q.id)
                                        ? 'bg-amber-50 text-amber-600 border border-amber-200'
                                        : 'text-slate-400 hover:text-amber-500 hover:bg-slate-50'
                                }`}
                                title={isStarred(q.id) ? 'Remove from Starred' : 'Star this question for revision'}
                            >
                                <Star size={13} className={isStarred(q.id) ? 'fill-amber-400 text-amber-500' : ''} />
                                <span>{isStarred(q.id) ? 'Starred' : 'Star'}</span>
                            </button>
                        </div>
                        {(q.year || q.category) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                                {q.year && (
                                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                        {q.year}
                                    </span>
                                )}
                                {q.category && (
                                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-[#364c83]">
                                        {q.category}
                                    </span>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="mt-4">
                        <FormattedQuestionText text={q.text} className="text-base sm:text-lg font-semibold text-slate-900" />
                        {q.imageUrl && (
                            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 flex justify-center">
                                <img
                                    src={q.imageUrl}
                                    alt={`Reference visual for Question ${index + 1}`}
                                    className="max-h-72 rounded-lg object-contain"
                                />
                            </div>
                        )}
                    </div>

                    {/* Answer Area: Text, Upload File, or Multiple Choice */}
                    {qType === 'text' ? (
                        <div className="mt-5 space-y-2">
                            <label className="block text-xs font-bold text-slate-600">
                                Enter your answer below:
                            </label>
                            {q.longAnswer ? (
                                <textarea
                                    rows={5}
                                    value={currentTextAns}
                                    onChange={(e) =>
                                        setTextAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                                    }
                                    placeholder="Type your detailed answer here..."
                                    className="input w-full text-sm leading-relaxed bg-white"
                                />
                            ) : (
                                <input
                                    type="text"
                                    value={currentTextAns}
                                    onChange={(e) =>
                                        setTextAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                                    }
                                    placeholder="Type your short answer here..."
                                    className="input w-full text-sm bg-white"
                                />
                            )}
                            <p className="text-[11px] text-slate-400">
                                Your response is saved automatically as you type.
                            </p>
                        </div>
                    ) : qType === 'file_upload' ? (
                        <div className="mt-5 space-y-3">
                            {currentFileAns ? (
                                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2.5">
                                            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                                                <Paperclip size={18} />
                                            </span>
                                            <div>
                                                <p className="text-sm font-bold text-slate-900">{currentFileAns.name}</p>
                                                <p className="text-[11px] text-slate-500">
                                                    {(currentFileAns.size / 1024).toFixed(1)} KB &middot; Ready for submission
                                                </p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <label className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer transition">
                                                <Upload size={13} />
                                                <span>Replace</span>
                                                <input
                                                    type="file"
                                                    accept={fileAcceptAttr}
                                                    className="hidden"
                                                    onChange={(e) => {
                                                        handleStudentFileUpload(e.target.files?.[0] || null);
                                                        e.target.value = '';
                                                    }}
                                                />
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setFileAnswers((prev) => {
                                                        const next = { ...prev };
                                                        delete next[q.id];
                                                        return next;
                                                    })
                                                }
                                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer transition"
                                            >
                                                <Trash2 size={13} />
                                                <span>Remove</span>
                                            </button>
                                        </div>
                                    </div>
                                    {currentFileAns.type.startsWith('image/') && (
                                        <img
                                            src={currentFileAns.dataUrl}
                                            alt={currentFileAns.name}
                                            className="max-h-56 rounded-lg border border-slate-200 bg-white p-1 object-contain"
                                        />
                                    )}
                                </div>
                            ) : (
                                <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 hover:border-[#364c83] hover:bg-indigo-50/40 px-6 py-8 text-center cursor-pointer transition">
                                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-100 text-[#364c83]">
                                        <Upload size={20} />
                                    </span>
                                    <span className="text-sm font-bold text-[#364c83]">Upload file</span>
                                    <span className="text-xs text-slate-500">
                                        {q.allowedFileTypes === 'images_pdf'
                                            ? 'Allowed: Images (JPG, PNG) or PDF • Max 5 MB'
                                            : q.allowedFileTypes === 'documents'
                                            ? 'Allowed: PDF, Word (DOC/DOCX), Text • Max 5 MB'
                                            : 'Click to browse and attach your file (Image, PDF, Word, etc.) • Max 5 MB'}
                                    </span>
                                    <input
                                        type="file"
                                        accept={fileAcceptAttr}
                                        className="hidden"
                                        onChange={(e) => {
                                            handleStudentFileUpload(e.target.files?.[0] || null);
                                            e.target.value = '';
                                        }}
                                    />
                                </label>
                            )}
                        </div>
                    ) : (
                        <div className="mt-5 space-y-2.5">
                            {(Array.isArray(q.options) ? q.options : []).map((opt, i) => {
                                const isSelected = selectedOption === i;
                                const isThisCorrect = q.correctIndex === i;

                                let btnStyle = 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800';
                                let badgeStyle = 'bg-slate-100 text-slate-600';

                                if (isSchoolCandidate) {
                                    // School Candidate mode: highlight selection without spoiling correctness or explanation
                                    if (isSelected) {
                                        btnStyle = 'border-[#364c83] bg-indigo-50/80 text-[#364c83] font-semibold ring-2 ring-[#364c83]/20';
                                        badgeStyle = 'bg-[#364c83] text-white';
                                    } else {
                                        btnStyle = 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800';
                                        badgeStyle = 'bg-slate-100 text-slate-600';
                                    }
                                } else if (isAnswered) {
                                    // Adult study / GES Promotion instant grading mode
                                    if (isThisCorrect) {
                                        btnStyle =
                                            'border-emerald-500 bg-emerald-50 text-emerald-950 font-medium ring-1 ring-emerald-500/30';
                                        badgeStyle = 'bg-emerald-600 text-white';
                                    } else if (isSelected && !isThisCorrect) {
                                        btnStyle =
                                            'border-rose-400 bg-rose-50 text-rose-950 font-medium ring-1 ring-rose-400/30';
                                        badgeStyle = 'bg-rose-600 text-white';
                                    } else {
                                        btnStyle = 'border-slate-200 bg-slate-50/40 text-slate-400 opacity-60';
                                        badgeStyle = 'bg-slate-100 text-slate-400';
                                    }
                                }

                                return (
                                    <button
                                        key={i}
                                        type="button"
                                        disabled={!isSchoolCandidate && isAnswered}
                                        onClick={() => handleSelectOption(i)}
                                        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-left text-sm transition-all ${btnStyle}`}
                                    >
                                        <div className="flex items-center gap-3">
                                            <span
                                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${badgeStyle}`}
                                            >
                                                {LETTERS[i]}
                                            </span>
                                            <span className="leading-snug">{opt}</span>
                                        </div>
                                        {isSchoolCandidate && isSelected && (
                                            <span className="flex items-center gap-1 text-xs font-bold text-[#364c83]">
                                                <CheckCircle2 size={16} />
                                                Selected
                                            </span>
                                        )}
                                        {!isSchoolCandidate && isAnswered && isThisCorrect && (
                                            <span className="flex items-center gap-1 text-xs font-bold text-emerald-700">
                                                <CheckCircle2 size={16} />
                                                Correct Answer
                                            </span>
                                        )}
                                        {!isSchoolCandidate && isAnswered && isSelected && !isThisCorrect && (
                                            <span className="flex items-center gap-1 text-xs font-bold text-rose-600">
                                                <XCircle size={16} />
                                                Your Answer
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {/* Instant Explanation & Scoring Card (only for adult study tracks; candidates from Basic 4 - 9 and SHS receive explanations at the end) */}
                    {!isSchoolCandidate && qType === 'multiple_choice' && isAnswered && (
                        <div
                            className={`mt-5 rounded-xl border p-4.5 text-xs transition-all ${
                                isCorrectChoice
                                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                                    : 'border-rose-200 bg-rose-50/70 text-slate-900'
                            }`}
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 pb-2.5">
                                <div className="flex items-center gap-2">
                                    <span
                                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${
                                            isCorrectChoice ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                                        }`}
                                    >
                                        {isCorrectChoice ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                                        {isCorrectChoice ? 'Scored: +1 Point' : 'Scored: 0 Points'}
                                    </span>
                                    <span className="text-xs font-semibold">
                                        {isCorrectChoice
                                            ? 'Excellent! You answered correctly.'
                                            : `Incorrect. The correct answer was Option ${LETTERS[q.correctIndex ?? 0]}.`}
                                    </span>
                                </div>
                                <span className="font-semibold text-slate-600">
                                    Current Running Score: <strong>{liveScore}</strong> / {answeredCount} ({livePercent}%)
                                </span>
                            </div>

                            <div className="mt-3">
                                <div className="flex items-center justify-between">
                                    <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                                        Explanation:
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => openAiTutor(q, selectedOption ?? null)}
                                        className="inline-flex items-center gap-1.5 rounded-full bg-linear-to-r from-indigo-50 to-purple-50 border border-indigo-200/80 px-2.5 py-0.5 text-[11px] font-bold text-[#364c83] hover:from-indigo-100 hover:to-purple-100 transition shadow-2xs"
                                    >
                                        <Sparkles size={11} className="text-purple-600 animate-pulse" />
                                        <span>Ask AI Tutor</span>
                                    </button>
                                </div>
                                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                                    {q.explanation || 'No additional explanation provided for this question.'}
                                </p>
                            </div>
                        </div>
                    )}
                </div>
                )}

                {/* Clean Navigation Bar with Pause & End Quiz Options between Previous and Next */}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={() => {
                            const prevTarget = Math.max(0, groupStartIndex - 1);
                            setIndex(prevTarget);
                            setQuestionSecondsLeft(perQuestionSeconds);
                        }}
                        disabled={groupStartIndex === 0}
                        className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 shadow-xs"
                    >
                        <ChevronLeft size={16} />
                        Previous Question
                    </button>

                    {/* Middle: Pause / Resume AND End Quiz Buttons */}
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setIsPaused((p) => !p)}
                            className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-2.5 text-xs sm:text-sm font-bold transition shadow-xs ${
                                isPaused
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 animate-pulse'
                                    : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            }`}
                            title={isPaused ? 'Resume quiz' : 'Pause question timer'}
                        >
                            {isPaused ? <Play size={15} /> : <Pause size={15} />}
                            <span>{isPaused ? 'Resume Quiz' : 'Pause Quiz'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => setShowEndConfirm(true)}
                            className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-rose-700 hover:bg-rose-100 transition shadow-xs"
                            title="End quiz early and submit answers"
                        >
                            <StopCircle size={15} />
                            <span>End Quiz</span>
                        </button>
                    </div>

                    {isLast ? (
                        <button
                            type="button"
                            onClick={() => submitExam(false)}
                            disabled={submitting}
                            className="flex items-center gap-2 rounded-lg bg-[#364c83] px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm hover:bg-[#1f2d57] disabled:opacity-60"
                        >
                            {submitting && <Loader2 className="animate-spin" size={15} />}
                            Finish &amp; Submit Exam
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => {
                                const nextTarget = Math.min(questions.length - 1, groupEndIndex + 1);
                                setIndex(nextTarget);
                                const nextPk = passageKeyOf(questions[nextTarget]);
                                const nextGroupCount = nextPk
                                    ? questions.filter((item) => passageKeyOf(item) === nextPk).length
                                    : 1;
                                setQuestionSecondsLeft(perQuestionSeconds * Math.max(1, nextGroupCount));
                            }}
                            className="flex items-center gap-1 rounded-lg bg-[#364c83] px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm hover:bg-[#1f2d57]"
                        >
                            Next Question
                            <ChevronRight size={16} />
                        </button>
                    )}
                </div>

                {/* Exit Quiz Confirmation Modal (Terminates without grading) */}
                {showEndConfirm && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150">
                        <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
                            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600 mb-3">
                                <StopCircle size={26} />
                            </div>
                            <h3 className="text-base font-bold text-slate-900">Exit Quiz Without Grading?</h3>
                            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                                You have answered <strong>{answeredCount}</strong> of <strong>{questions.length}</strong> questions.
                                Exiting now will terminate this quiz attempt immediately without grading or recording any score in your student record.
                            </p>
                            <div className="mt-5 flex items-center justify-end gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setShowEndConfirm(false)}
                                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                    Keep Answering
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowEndConfirm(false);
                                        backToStart();
                                    }}
                                    className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 shadow-xs"
                                >
                                    Yes, Terminate Quiz
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Candidate AI Tutor Modal in Exam */}
                {tutorQuestion && (
                    <AiTutorDialog
                        question={tutorQuestion}
                        loading={tutorLoading}
                        reply={tutorReply}
                        customPrompt={tutorCustomPrompt}
                        onCustomPromptChange={setTutorCustomPrompt}
                        onAsk={askAiTutor}
                        onClose={() => setTutorQuestion(null)}
                    />
                )}
            </div>
        );
    }

    /* ---------------- Result ---------------- */
    if (stage === 'result' && result && subject && level !== null) {
        const displayScore = Number(result.score) || 0;
        const displayTotal = Number(result.total ?? (result as any).totalQuestions) || questions.length || 1;
        const displayPercent = typeof result.percent === 'number' ? result.percent : Math.round((displayScore / displayTotal) * 100);
        const msg =
            displayPercent >= 70 ? 'Excellent work!' : displayPercent >= 50 ? 'Good effort, keep going!' : 'Keep practising, you will improve.';

        const reviewList: any[] = Array.isArray(result.review)
            ? result.review
            : Array.isArray((result as any).details)
            ? (result as any).details.map((d: any) => ({
                  id: d.questionId || d.id,
                  correctIndex: d.correctIndex,
                  chosen: d.selected ?? d.chosen,
                  correct: d.isCorrect ?? d.correct,
                  explanation: d.explanation || '',
              }))
            : [];
        const reviewById = new Map(reviewList.map((r: any) => [r.id, r]));
        return (
            <div className="mx-auto max-w-2xl pb-24">
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-[#364c83]">
                        <Trophy size={22} />
                    </div>
                    <p className="mt-3 text-sm text-slate-500">
                        {user.name}
                        {user.schoolName ? ` (${user.schoolName})` : ''} &middot; {subject.name} &middot; {levelLabel(level)}
                    </p>
                    <p className="mt-1 text-4xl font-bold text-slate-900">
                        {displayScore}/{displayTotal}
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[#364c83]">{displayPercent}%</p>
                    <p className="mt-2 text-sm text-slate-600">{msg}</p>

                    {/* Official WAEC BECE Stanine Grade (Strictly 100 Questions Sitting) */}
                    {displayTotal === 100 && (() => {
                        const stanine = getBeceStanineGrade(displayPercent, displayTotal);
                        if (!stanine) return null;
                        return (
                            <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50/90 p-4 text-center shadow-xs">
                                <span className="inline-block rounded-full bg-amber-200/70 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-900 border border-amber-300">
                                    Official WAEC BECE Stanine Result (100 Questions Sitting)
                                </span>
                                <div className="text-2xl sm:text-3xl font-black text-amber-950 mt-1.5">
                                    {stanine.label} &middot; {stanine.remark}
                                </div>
                                <p className="text-xs font-semibold text-amber-800 mt-1">
                                    {stanine.desc}
                                </p>
                            </div>
                        );
                    })()}
                    {String((result as any)?.id || '').startsWith('offline-') && (
                        <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs font-semibold text-amber-900 flex items-center justify-between gap-2 text-left">
                            <span className="flex items-center gap-1.5">
                                <WifiOff size={14} className="text-amber-700 shrink-0" />
                                <span>Completed offline &amp; saved locally. Will automatically sync to school portal when connected.</span>
                            </span>
                            {isOnline && (
                                <button
                                    type="button"
                                    onClick={handleSyncPending}
                                    className="rounded bg-[#364c83] text-white px-2.5 py-1 text-xs font-bold hover:bg-[#1f2d57] shrink-0"
                                >
                                    Sync Now
                                </button>
                            )}
                        </div>
                    )}
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                        <button
                            type="button"
                            onClick={() => {
                                backToStart();
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition shadow-xs"
                        >
                            <ArrowLeft size={15} />
                            Candidate Dashboard
                        </button>
                        <button
                            type="button"
                            onClick={backToStart}
                            className="inline-flex items-center gap-2 rounded-lg bg-[#364c83] px-4 py-2 text-sm font-bold text-white hover:bg-[#1f2d57] transition shadow-xs"
                        >
                            <RotateCcw size={15} />
                            Take Another Exam
                        </button>
                    </div>
                </div>

                <h3 className="mt-8 text-sm font-semibold text-slate-900">
                    Review your answers &amp; explanations ({questions.length} question{questions.length === 1 ? '' : 's'})
                </h3>
                <div className="mt-3 space-y-3.5">
                    {questions.map((q, i) => {
                        const r = reviewById.get(q.id);
                        const qType = r?.type || q.type || 'multiple_choice';
                        const isPending = Boolean(r?.pendingReview);
                        const chosen = r ? r.chosen : answers[q.id];
                        const studentTextAns = r?.textAnswer ?? (textAnswers[q.id]?.trim() || null);
                        const studentFileAns = r?.fileAnswer ?? (fileAnswers[q.id] || null);
                        const acceptedAns = r?.acceptedAnswer ?? (q.acceptedAnswer || null);
                        const qImg = r?.imageUrl || q.imageUrl || null;
                        const isAnswered =
                            qType === 'text'
                                ? Boolean(studentTextAns)
                                : qType === 'file_upload'
                                ? Boolean(studentFileAns?.dataUrl)
                                : chosen !== undefined && chosen !== null && chosen !== -1;
                        const correctIndex = typeof q.correctIndex === 'number' ? q.correctIndex : (r?.correctIndex ?? 0);
                        const isCorrect = r ? r.correct : (qType === 'multiple_choice' && isAnswered && chosen === correctIndex);
                        const explanationText = (r && r.explanation) || q.explanation || '';

                        return (
                            <div key={q.id} className="rounded-xl border border-slate-200 bg-white p-4.5 shadow-2xs">
                                <div className="flex items-start gap-2.5">
                                    {isPending ? (
                                        <Clock className="mt-0.5 shrink-0 text-amber-600" size={18} />
                                    ) : isCorrect ? (
                                        <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={18} />
                                    ) : (
                                        <XCircle className="mt-0.5 shrink-0 text-red-500" size={18} />
                                    )}
                                    <div className="text-sm font-medium text-slate-900 flex-1">
                                        <span className="font-bold text-[#364c83] mr-1">{i + 1}.</span>
                                        <FormattedQuestionText text={q.text} />
                                        {qImg && (
                                            <img
                                                src={qImg}
                                                alt={`Question ${i + 1} visual`}
                                                className="mt-2 max-h-48 rounded-lg border border-slate-200 bg-slate-50 p-1 object-contain"
                                            />
                                        )}
                                    </div>
                                </div>
                                <div className="mt-3 space-y-1.5 pl-6">
                                    {qType === 'text' ? (
                                        <div className="space-y-1.5">
                                            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-sm">
                                                <span className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Your Answer</span>
                                                <p className="text-slate-900 whitespace-pre-wrap">
                                                    {studentTextAns || <span className="italic text-slate-400">No text answer submitted</span>}
                                                </p>
                                            </div>
                                            {acceptedAns && (
                                                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-900">
                                                    <strong>Expected Answer:</strong> {acceptedAns}
                                                </div>
                                            )}
                                            {isPending && (
                                                <p className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200/70">
                                                    <Clock size={12} />
                                                    Submitted for Teacher Review
                                                </p>
                                            )}
                                        </div>
                                    ) : qType === 'file_upload' ? (
                                        <div className="space-y-1.5">
                                            {studentFileAns?.dataUrl ? (
                                                <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-2.5 space-y-2">
                                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                                        <span className="flex items-center gap-1.5 font-bold text-slate-900">
                                                            <Paperclip size={13} className="text-[#364c83]" />
                                                            {studentFileAns.name}
                                                        </span>
                                                        <a
                                                            href={studentFileAns.dataUrl}
                                                            download={studentFileAns.name}
                                                            className="inline-flex items-center gap-1 rounded-md bg-white border border-indigo-200 px-2 py-0.5 text-[11px] font-bold text-[#364c83] hover:bg-indigo-50"
                                                        >
                                                            <Download size={11} />
                                                            Download
                                                        </a>
                                                    </div>
                                                    {String(studentFileAns.type || '').startsWith('image/') && (
                                                        <img
                                                            src={studentFileAns.dataUrl}
                                                            alt={studentFileAns.name}
                                                            className="max-h-44 rounded border border-slate-200 bg-white object-contain"
                                                        />
                                                    )}
                                                </div>
                                            ) : (
                                                <p className="mt-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200/70 inline-block">
                                                    No file was uploaded
                                                </p>
                                            )}
                                            {isPending && (
                                                <p className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200/70">
                                                    <Clock size={12} />
                                                    Submitted for Teacher Review
                                                </p>
                                            )}
                                        </div>
                                    ) : (
                                        <>
                                            {(Array.isArray(q.options) ? q.options : []).map((opt, oi) => {
                                                const isCorrectChoice = oi === correctIndex;
                                                const isChosenWrong = isAnswered && oi === chosen && !isCorrect;
                                                return (
                                                    <p
                                                        key={oi}
                                                        className={`rounded-md px-2.5 py-1.5 text-sm ${
                                                            isCorrectChoice
                                                                ? 'bg-emerald-50 font-medium text-emerald-800'
                                                                : isChosenWrong
                                                                ? 'bg-red-50 text-red-700 font-medium'
                                                                : 'text-slate-500'
                                                        }`}
                                                    >
                                                        <span className="font-bold mr-1.5">{LETTERS[oi]}.</span>
                                                        {opt}
                                                        {isCorrectChoice && ' (correct answer)'}
                                                        {isChosenWrong && ' (your answer)'}
                                                    </p>
                                                );
                                            })}
                                            {!isAnswered && (
                                                <p className="mt-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200/70 inline-block">
                                                    Question was not answered
                                                </p>
                                            )}
                                        </>
                                    )}

                                    {/* Prominent explanation block at the end */}
                                    <div className="mt-3.5 rounded-xl border border-indigo-100 bg-indigo-50/70 p-3.5 text-xs text-slate-700 shadow-2xs">
                                        <div className="flex items-center justify-between mb-1.5">
                                            <span className="font-bold uppercase tracking-wider text-[#364c83] flex items-center gap-1.5">
                                                <BookOpen size={14} />
                                                Explanation &amp; Solution:
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => toggleStar(q)}
                                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition shadow-2xs ${
                                                        isStarred(q.id)
                                                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-amber-50 hover:text-amber-700'
                                                    }`}
                                                >
                                                    <Star size={11} className={isStarred(q.id) ? 'fill-amber-400 text-amber-500' : ''} />
                                                    <span>{isStarred(q.id) ? 'Starred' : 'Star'}</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openAiTutor(q, isAnswered ? chosen : null)}
                                                    className="inline-flex items-center gap-1.5 rounded-full bg-white border border-indigo-200/90 px-2.5 py-0.5 text-[11px] font-bold text-[#364c83] hover:bg-indigo-50 transition shadow-2xs"
                                                >
                                                    <Sparkles size={11} className="text-purple-600" />
                                                    <span>Ask AI Tutor</span>
                                                </button>
                                            </div>
                                        </div>
                                        <p className="leading-relaxed text-slate-800 text-xs">
                                            {explanationText || 'No additional explanation provided for this question.'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Candidate AI Tutor Modal in Result */}
                {tutorQuestion && (
                    <AiTutorDialog
                        question={tutorQuestion}
                        loading={tutorLoading}
                        reply={tutorReply}
                        customPrompt={tutorCustomPrompt}
                        onCustomPromptChange={setTutorCustomPrompt}
                        onAsk={askAiTutor}
                        onClose={() => setTutorQuestion(null)}
                    />
                )}
            </div>
        );
    }

    /* ---------------- Select ---------------- */

    return (
        <div className="mx-auto max-w-2xl space-y-5 pb-24">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                            {level === 'GES-PROMO'
                                ? user.promotionRank || 'GES Promotion Exams'
                                : `Registered Grade: ${levelLabel(level)}`}
                        </span>
                        <h2 className="mt-1.5 text-xl font-bold text-slate-900">
                            {level === 'GES-PROMO'
                                ? `${user.promotionRank || 'GES Promotion'} Portal`
                                : `${levelLabel(level)} Exams`}
                        </h2>
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                            <UserCheck size={14} className="text-slate-400" />
                            Signed in as <strong className="text-slate-700">{user.name}</strong> &middot;{' '}
                            {user.schoolName || levelLabel(level)}
                        </p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <div
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                                !isOnline
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                        >
                            {!isOnline ? <WifiOff size={13} className="text-amber-600" /> : <Wifi size={13} className="text-emerald-600" />}
                            <span>{!isOnline ? 'Offline Mode' : 'Online'}</span>
                        </div>

                        {pendingSyncCount > 0 && (
                            <button
                                type="button"
                                onClick={handleSyncPending}
                                disabled={isSyncing}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#364c83] text-white px-2.5 py-1 text-xs font-bold hover:bg-[#1f2d57] transition shadow-xs disabled:opacity-50"
                                title="Sync pending offline test results to server"
                            >
                                <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
                                <span>{isSyncing ? 'Syncing...' : `Sync Tests (${pendingSyncCount})`}</span>
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={handleDownloadOfflinePack}
                            disabled={downloadingPack}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                                offlinePackCached
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#364c83] hover:text-[#364c83]'
                            }`}
                            title={offlinePackCached ? 'Offline pack is installed! Click to refresh/update' : 'Download all questions for this exam to practice offline'}
                        >
                            {downloadingPack ? (
                                <>
                                    <Loader2 size={13} className="animate-spin text-[#364c83]" />
                                    <span>Downloading...</span>
                                </>
                            ) : offlinePackCached ? (
                                <>
                                    <Check size={13} className="text-emerald-600" />
                                    <span>Offline Ready</span>
                                </>
                            ) : (
                                <>
                                    <Download size={13} />
                                    <span>Download Offline Pack</span>
                                </>
                            )}
                        </button>
                    </div>
                </div>

                {syncMsg && (
                    <div className="mt-3 rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                        <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                        <span>{syncMsg}</span>
                    </div>
                )}

                {isDemoUser && (
                    <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                        <AlertCircle size={14} className="text-amber-600 shrink-0" />
                        <span>
                            Demo Account Preview: Question access is limited to 5 sample questions per quiz, and demo submissions are not saved to the database.
                        </span>
                    </div>
                )}
            </div>

            {isParentAccount ? (
                <div className="rounded-2xl border border-indigo-200 bg-white p-6 shadow-xs text-center space-y-3">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-[#364c83]">
                        <GraduationCap size={24} />
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900">
                        Parent Accounts View Ward Performance in School Hub
                    </h3>
                    <p className="text-xs text-slate-600 max-w-md mx-auto">
                        Parent accounts cannot sit for student exams directly. Open <strong>School Hub → ExamHub</strong> to view your wards&apos; tests taken, performance statistics, and learning challenges.
                    </p>
                    <button
                        type="button"
                        onClick={() => navigate('/school-hub')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1f2d57] cursor-pointer"
                    >
                        Go to School Hub (Ward Performance) →
                    </button>
                </div>
            ) : (
                <>

            {/* Assigned Quizzes from Subject Teacher */}
            {assignedQuizzes.length > 0 && (
                <div className="rounded-2xl border border-indigo-200 bg-linear-to-r from-indigo-50/70 via-white to-blue-50/40 p-4 sm:p-5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
                        <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#364c83] text-white shadow-2xs">
                                <BookOpen size={18} />
                            </div>
                            <div>
                                <h3 className="text-sm font-bold text-slate-900">Assigned Quizzes from Your Teacher</h3>
                                <p className="text-xs text-slate-500">Targeted examination tests assigned specifically to your class group</p>
                            </div>
                        </div>
                        <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-bold text-[#364c83]">
                            {assignedQuizzes.filter((q) => !q.isCompleted).length} Pending
                        </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {assignedQuizzes.map((asgn) => (
                            <div
                                key={asgn.id}
                                className={`rounded-xl border p-4 bg-white transition shadow-2xs flex flex-col justify-between ${
                                    asgn.isCompleted ? 'border-emerald-200 bg-emerald-50/20' : 'border-indigo-200 hover:border-[#364c83]'
                                }`}
                            >
                                <div>
                                    <div className="flex items-center justify-between gap-2 mb-1.5">
                                        <span className="text-xs font-bold text-slate-900 line-clamp-1">{asgn.title}</span>
                                        <span
                                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                                                asgn.isCompleted
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : 'bg-amber-100 text-amber-900'
                                            }`}
                                        >
                                            {asgn.isCompleted ? 'Completed' : 'Pending'}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-600 mb-2">
                                        <strong>{asgn.subjectName}</strong> &middot; {asgn.gradeLevel} &middot; Teacher: <strong>{asgn.teacherName}</strong>
                                    </p>
                                    <div className="flex items-center gap-2 text-[11px] text-slate-500 mb-3">
                                        <span className="flex items-center gap-1 font-semibold text-slate-700">
                                            <Sparkles size={12} className="text-[#364c83]" />
                                            {asgn.questionCount} Questions
                                        </span>
                                        &middot;
                                        <span className="flex items-center gap-1 font-semibold text-emerald-700">
                                            <Clock size={12} />
                                            {asgn.timerSeconds || 60}s / Question
                                        </span>
                                    </div>
                                </div>

                                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                                    {asgn.isCompleted ? (
                                        <div className="text-xs font-bold text-emerald-800">
                                            Score: {asgn.score}/{asgn.total} ({asgn.percent}%)
                                        </div>
                                    ) : (
                                        <span className="text-[11px] text-slate-400">Ready to take</span>
                                    )}

                                    {asgn.isCompleted ? (
                                        <button
                                            type="button"
                                            onClick={() => handleStartAssignedQuiz(asgn)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                                        >
                                            <RotateCcw size={12} />
                                            Retake Quiz
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => handleStartAssignedQuiz(asgn)}
                                            disabled={starting === asgn.id}
                                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#364c83] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-[#1f2d57] transition cursor-pointer"
                                        >
                                            {starting === asgn.id ? (
                                                <>
                                                    <Loader2 size={12} className="animate-spin" />
                                                    <span>Loading...</span>
                                                </>
                                            ) : (
                                                <>
                                                    <span>Start Assigned Quiz</span>
                                                    <ArrowRight size={13} />
                                                </>
                                            )}
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Interactive Candidate KPI Performance Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Card 1: Promotion Trial Exam (Clickable to Start Quiz) */}
                <div
                    onClick={() => {
                        const target = availableItems[0];
                        if (target && starting === null) startExam(target);
                    }}
                    role="button"
                    tabIndex={0}
                    className="rounded-xl border border-indigo-200/90 bg-linear-to-b from-indigo-50/50 to-white p-3.5 sm:p-4 shadow-xs hover:border-[#364c83] hover:shadow-md cursor-pointer transition active:scale-[0.99] flex flex-col justify-between min-w-0 overflow-hidden group"
                    title="Click to start trial exam"
                >
                    <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-[#364c83] truncate">
                            {level === 'GES-PROMO' ? 'Promotion Trial Exam' : level === 'GTLE' ? 'GTLE Licensure Exam' : 'Trial Practice Exam'}
                        </span>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-100/70 text-[#364c83] group-hover:bg-[#364c83] group-hover:text-white transition">
                            <Sparkles size={14} />
                        </span>
                    </div>
                    <div className="mt-2">
                        <div className="text-sm font-bold text-slate-900 truncate">
                            {level === 'GES-PROMO' ? (user.promotionRank || 'GES Promotion') : level === 'GTLE' ? 'GTLE Professional Studies' : levelLabel(level)}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                            {level === 'GTLE' ? 'NTC Licensure Syllabus' : 'Standard Syllabus'}
                        </p>
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-indigo-100/60 flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-semibold text-emerald-700">Ready</span>
                        <span className="inline-flex items-center gap-1 font-bold text-[#364c83] group-hover:translate-x-0.5 transition">
                            {starting ? (
                                <>
                                    <Loader2 className="animate-spin" size={12} />
                                    <span>Starting...</span>
                                </>
                            ) : (
                                <>
                                    <span>Start Quiz</span>
                                    <ArrowRight size={12} />
                                </>
                            )}
                        </span>
                    </div>
                </div>

                {/* Card 2: Exams Taken */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs flex flex-col justify-between min-w-0 overflow-hidden">
                    <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-500 truncate">Exams Taken</span>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                            <ClipboardCheck size={14} />
                        </span>
                    </div>
                    <div className="mt-2">
                        <div className="text-2xl font-bold text-slate-900">{studentStats.examsTaken}</div>
                        <p className="text-[11px] text-slate-400">Total attempts</p>
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-1 text-[11px]">
                        <span className="text-slate-400">History</span>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setShowRecentModal(true);
                            }}
                            className="inline-flex items-center gap-0.5 font-bold text-[#364c83] hover:underline shrink-0"
                        >
                            Reveal <ChevronDown size={12} />
                        </button>
                    </div>
                </div>

                {/* Card 3: Overall Average */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs flex flex-col justify-between min-w-0 overflow-hidden">
                    <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-500 truncate">Overall Average</span>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#364c83]">
                            <TrendingUp size={14} />
                        </span>
                    </div>
                    <div className="mt-2">
                        <div className="text-2xl font-bold text-slate-900">
                            {studentStats.examsTaken > 0 ? `${studentStats.avgScore}%` : '--%'}
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                                className="h-full rounded-full bg-[#364c83] transition-all duration-500"
                                style={{ width: `${Math.min(100, Math.max(0, studentStats.avgScore || 0))}%` }}
                            />
                        </div>
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-1 text-[11px]">
                        <span className="text-slate-400">Score analysis</span>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setShowRecentModal(true);
                            }}
                            className="inline-flex items-center gap-0.5 font-bold text-[#364c83] hover:underline shrink-0"
                        >
                            Reveal <ChevronDown size={12} />
                        </button>
                    </div>
                </div>

                {/* Card 4: Question Timer */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs flex flex-col justify-between min-w-0 overflow-hidden">
                    <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-500 truncate">Question Timer</span>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                            <Clock size={14} />
                        </span>
                    </div>
                    <div className="mt-1">
                        <div className="flex items-baseline justify-between">
                            <span className="text-2xl font-bold text-emerald-700">
                                {perQuestionSeconds}s
                            </span>
                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded flex items-center gap-1">
                                <Lock size={10} />
                                Enforced
                            </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-600">
                            <span className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
                                <Lock size={11} className="text-slate-400" />
                                Standard Default
                            </span>
                            <span className="text-[11px] font-bold text-slate-800">{perQuestionSeconds}s / Question</span>
                        </div>
                    </div>
                    <div className="mt-2 pt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                        <span>Pace</span>
                        <span className="font-semibold text-slate-600">
                            Default {perQuestionSeconds}s (Teacher/Admin Set)
                        </span>
                    </div>
                </div>
            </div>

            {/* Exam Configuration & Focus Selection Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                    <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                            Exam Settings &amp; Focus Mode
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">Customise Your Examination Session</h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                            Configure question volume, choose to practice by year or by category, and review your timed session.
                        </p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200/80 px-3 py-1 text-xs font-bold text-[#364c83]">
                            <Clock size={13} />
                            {perQuestionSeconds === 0 ? 'Untimed' : `${perQuestionSeconds}s / Question`}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 px-3 py-1 text-xs font-bold text-emerald-800">
                            <Sparkles size={13} />
                            {questionLimit} Questions Set
                        </span>
                    </div>
                </div>

                {/* Dropdowns Row: 1. Question Count Dropbox | 2. Exam Mode (By Year or Category) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Setting 1: Question Count Dropdown (Dropbox) */}
                    <div>
                        <label htmlFor="question-limit-select" className="block text-xs font-bold text-slate-700 mb-1.5">
                            Number of Exam Questions (Dropbox)
                        </label>
                        <select
                            id="question-limit-select"
                            value={String(questionLimit)}
                            onChange={(e) => {
                                const val = Number(e.target.value) || 20;
                                setQuestionLimit(val);
                            }}
                            className="input text-xs font-semibold text-slate-800 bg-white border-slate-300 w-full rounded-lg py-2 focus:border-[#364c83] focus:ring-1 focus:ring-[#364c83]"
                        >
                            <option value="10">10 Questions (Quick Practice Quiz)</option>
                            <option value="20">20 Questions (Standard Trial Quiz)</option>
                            <option value="30">30 Questions (Practice Test)</option>
                            <option value="40">40 Questions (Half Mock Paper)</option>
                            <option value="50">50 Questions (Comprehensive Examination)</option>
                            <option value="60">60 Questions</option>
                            <option value="70">70 Questions</option>
                            <option value="75">75 Questions (Full Promotion Test)</option>
                            <option value="100">100 Questions (Mastery Drill)</option>
                        </select>
                        <p className="mt-1 text-[11px] text-slate-400">
                            Select how many questions will be randomly drawn for your practice test session.
                        </p>
                    </div>

                    {/* Setting 2: Examination Mode (By Year vs By Category vs All) */}
                    <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1.5">
                            Exam Practice Focus (By Year or By Category)
                        </label>
                        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 mb-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setFilterMode('all');
                                    setSelectedYear('all');
                                    setSelectedCategory('all');
                                }}
                                className={`flex-1 rounded-md py-1.5 px-2 text-xs font-bold transition ${
                                    filterMode === 'all'
                                        ? 'bg-white text-[#364c83] shadow-xs'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                All Questions
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setFilterMode('year');
                                    setSelectedCategory('all');
                                }}
                                className={`flex-1 rounded-md py-1.5 px-2 text-xs font-bold transition ${
                                    filterMode === 'year'
                                        ? 'bg-white text-[#364c83] shadow-xs'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                By Exam Year
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setFilterMode('category');
                                    setSelectedYear('all');
                                }}
                                className={`flex-1 rounded-md py-1.5 px-2 text-xs font-bold transition ${
                                    filterMode === 'category'
                                        ? 'bg-white text-[#364c83] shadow-xs'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                By Category
                            </button>
                        </div>

                        {/* Year Selector Dropdown (when By Year is active) */}
                        {filterMode === 'year' && (
                            <div className="animate-in fade-in duration-150">
                                <select
                                    value={selectedYear}
                                    onChange={(e) => setSelectedYear(e.target.value)}
                                    className="input text-xs font-semibold text-slate-800 bg-white border-indigo-300 w-full rounded-lg py-2 focus:border-[#364c83] focus:ring-1 focus:ring-[#364c83]"
                                >
                                    <option value="all">All Available Past Years</option>
                                    {displayedYears.map((yr) => {
                                        const yrCount = getYearTotalCount(yr);
                                        return (
                                            <option key={yr} value={yr} disabled={yrCount === 0}>
                                                Year {yr} Past Questions ({yrCount} question{yrCount === 1 ? '' : 's'}{yrCount === 0 ? ' - None available' : ''})
                                            </option>
                                        );
                                    })}
                                </select>
                            </div>
                        )}

                        {/* Category Selector Dropdown (when By Category is active) */}
                        {filterMode === 'category' && (
                            <div className="animate-in fade-in duration-150">
                                <select
                                    value={selectedCategory}
                                    onChange={(e) => setSelectedCategory(e.target.value)}
                                    className="input text-xs font-semibold text-slate-800 bg-white border-indigo-300 w-full rounded-lg py-2 focus:border-[#364c83] focus:ring-1 focus:ring-[#364c83]"
                                >
                                    <option value="all">All Topics &amp; Categories</option>
                                    {displayedCategories.map((cat) => {
                                        const catCount = getCategoryTotalCount(cat);
                                        return (
                                            <option key={cat} value={cat} disabled={catCount === 0}>
                                                {cat} ({catCount} question{catCount === 1 ? '' : 's'}{catCount === 0 ? ' - None available' : ''})
                                            </option>
                                        );
                                    })}
                                </select>
                            </div>
                        )}

                        {filterMode === 'all' && (
                            <p className="text-[11px] text-slate-400">
                                Questions will be drawn randomly from across all years and syllabus categories.
                            </p>
                        )}
                    </div>
                </div>
            </div>

            {notice && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{notice}</p>}

            {isStaffOrAdmin && (
                <div className="rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50/90 via-white to-blue-50/90 p-3 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#364c83] text-white shadow-xs">
                                <GraduationCap size={16} />
                            </span>
                            <div>
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-slate-900">School Staff &amp; Admin Class Preview</span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Preview Mode</span>
                                </div>
                                <p className="text-[11px] text-slate-600">Select any grade level to test and inspect questions for that class:</p>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            {(activeSlug === 'shs' || activeSlug === 'wassce'
                                ? [
                                      { val: 'SHS 1', label: 'SHS 1' },
                                      { val: 'SHS 2', label: 'SHS 2' },
                                      { val: 'SHS 3', label: 'SHS 3' },
                                      { val: 'WASSCE', label: 'WASSCE' },
                                  ]
                                : activeSlug === 'gtle'
                                ? [{ val: 'GTLE', label: 'GTLE' }]
                                : activeSlug === 'ges-promotion'
                                ? [{ val: 'GES-PROMO', label: 'GES Promotion' }]
                                : [
                                      { val: 4, label: 'Basic 4' },
                                      { val: 5, label: 'Basic 5' },
                                      { val: 6, label: 'Basic 6' },
                                      { val: 7, label: 'Basic 7' },
                                      { val: 8, label: 'Basic 8' },
                                      { val: 9, label: 'Basic 9' },
                                      { val: 'BECE', label: 'BECE' },
                                  ]
                            ).map((opt) => {
                                const active = String(level) === String(opt.val);
                                return (
                                    <button
                                        key={String(opt.val)}
                                        type="button"
                                        onClick={() => setLevel(opt.val as Level)}
                                        className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all shadow-2xs ${
                                            active
                                                ? 'bg-[#364c83] text-white ring-2 ring-[#364c83]/30 scale-105'
                                                : 'bg-white text-slate-700 border border-slate-200 hover:border-[#364c83] hover:text-[#364c83]'
                                        }`}
                                    >
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}

            <div>
                <h3 className="text-sm font-semibold text-slate-900">
                    {level === 'GES-PROMO'
                        ? 'Your Registered Promotion Rank Assessment'
                        : level === 'GTLE'
                        ? 'Ghana Teacher Licensure Examination (GTLE) Subjects'
                        : `Choose a ${levelLabel(level)} subject to start trial quiz`}
                </h3>
                <div className={`mt-3 grid gap-3.5 ${level === 'GES-PROMO' ? 'sm:grid-cols-1' : 'sm:grid-cols-2'}`}>
                    {availableItems.map((s) => {
                        const totalCount = counts[`${s.id}|${level}`] || 0;
                        let focusCount = totalCount;
                        let focusName = 'All Syllabus Topics & Years';
                        if (filterMode === 'year' && selectedYear !== 'all') {
                            focusCount = yearCounts[`${s.id}|${level}|${selectedYear}`] || 0;
                            focusName = `Year ${selectedYear}`;
                        } else if (filterMode === 'category' && selectedCategory !== 'all') {
                            focusCount = categoryCounts[`${s.id}|${level}|${selectedCategory}`] || 0;
                            focusName = selectedCategory;
                        }

                        const isUserRank = level === 'GES-PROMO' && user.promotionRank === s.name;
                        const isEmptyFocus = focusCount === 0;
                        const isShortage = focusCount > 0 && focusCount < questionLimit;

                        // Calculate effective questions candidate will take
                        const rawQuestionsToTake = isEmptyFocus
                            ? 0
                            : autoBackfill
                            ? Math.min(totalCount, questionLimit)
                            : Math.min(focusCount, questionLimit);
                        const questionsToTake = isDemoUser ? Math.min(rawQuestionsToTake, 5) : rawQuestionsToTake;

                        const disabled = isEmptyFocus || totalCount === 0 || starting !== null;

                        return (
                            <div
                                key={s.id}
                                className={`rounded-xl border bg-white p-4 shadow-sm transition-all hover:border-[#364c83] flex flex-col justify-between gap-3 ${
                                    isUserRank ? 'border-[#364c83] ring-1 ring-[#364c83]/30 bg-indigo-50/10' : 'border-slate-200'
                                }`}
                            >
                                <div className="flex items-start gap-3">
                                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-[#364c83]">
                                        <SubjectIcon name={s.name} />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-slate-900">
                                            <span>{s.name}</span>
                                            {isUserRank && (
                                                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#364c83]">
                                                    Registered Rank
                                                </span>
                                            )}
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                            <span>
                                                Focus Bank: <strong className="text-slate-800">{focusCount} questions</strong>
                                                {filterMode !== 'all' && (
                                                    <span className="text-slate-400 font-normal"> (of {totalCount} total in rank)</span>
                                                )}
                                            </span>
                                            <span>&middot;</span>
                                            <span>Attempting: <strong className="text-[#364c83]">{questionsToTake}</strong></span>
                                            <span>&middot;</span>
                                            <span className="inline-flex items-center gap-1 text-slate-600">
                                                <Clock size={11} /> {perQuestionSeconds === 0 ? 'Untimed' : `${perQuestionSeconds}s/question`}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* Intelligent Shortage / Empty State Guidance */}
                                {isEmptyFocus && (
                                    <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-start gap-2">
                                        <AlertCircle size={15} className="shrink-0 text-rose-600 mt-0.5" />
                                        <div>
                                            <strong>No questions available:</strong> There are currently 0 questions for <em>"{focusName}"</em> in this rank. Please select another topic, past year, or choose <em>"All Questions"</em> to practice.
                                        </div>
                                    </div>
                                )}

                                {!isEmptyFocus && isShortage && (
                                    <div className="rounded-lg bg-amber-50/90 border border-amber-200/90 p-3 text-xs text-amber-900 space-y-2">
                                        <div className="flex items-start gap-2">
                                            <Sparkles size={14} className="shrink-0 text-amber-600 mt-0.5" />
                                            <div>
                                                <strong>Notice on Question Count:</strong> You selected <strong>{questionLimit} questions</strong>, but <em>"{focusName}"</em> currently has <strong>{focusCount} questions</strong> available.
                                                <p className="mt-0.5 text-amber-800">
                                                    By default, your quiz will present all <strong>{focusCount} available questions</strong> for this topic.
                                                </p>
                                            </div>
                                        </div>

                                        {totalCount > focusCount && (
                                            <label className="flex items-start gap-2 pt-1 border-t border-amber-200/60 cursor-pointer select-none">
                                                <input
                                                    type="checkbox"
                                                    checked={autoBackfill}
                                                    onChange={(e) => setAutoBackfill(e.target.checked)}
                                                    className="mt-0.5 rounded border-amber-300 text-[#364c83] focus:ring-[#364c83]"
                                                />
                                                <span className="text-[11px] leading-snug text-slate-700">
                                                    Fill remaining <strong>{Math.min(totalCount, questionLimit) - focusCount} question{Math.min(totalCount, questionLimit) - focusCount === 1 ? '' : 's'}</strong> from related {s.name} topics to complete your <strong>{questionLimit}</strong>-question trial quiz.
                                                </span>
                                            </label>
                                        )}
                                    </div>
                                )}

                                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] text-slate-400">
                                        {filterMode === 'year' && selectedYear !== 'all'
                                            ? `Year ${selectedYear} Focus`
                                            : filterMode === 'category' && selectedCategory !== 'all'
                                            ? `${selectedCategory}`
                                            : 'Comprehensive Practice'}
                                    </span>

                                    {/* Dedicated Start Trial Quiz Button */}
                                    <button
                                        type="button"
                                        onClick={() => startExam(s)}
                                        disabled={disabled}
                                        className="inline-flex items-center gap-2 rounded-lg bg-[#364c83] hover:bg-[#1f2d57] text-white px-4 py-2 text-xs font-bold transition shadow-xs active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {starting === s.id ? (
                                            <>
                                                <Loader2 className="animate-spin" size={13} />
                                                <span>Preparing Quiz...</span>
                                            </>
                                        ) : (
                                            <>
                                                <Sparkles size={13} className="text-amber-300" />
                                                <span>
                                                    Start Trial Quiz {questionsToTake > 0 ? `(${questionsToTake} Questions)` : ''}
                                                </span>
                                                <ArrowRight size={13} />
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
                </>
            )}

            {/* Recent Attempts History Modal */}
            {showRecentModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150">
                    <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200 max-h-[85vh] flex flex-col">
                        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                            <div className="flex items-center gap-2">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83]">
                                    <ClipboardCheck size={18} />
                                </span>
                                <div>
                                    <h3 className="text-sm font-bold text-slate-900">Your Exam Performance History</h3>
                                    <p className="text-[11px] text-slate-500">
                                        Review your past practice quiz scores and progression
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowRecentModal(false)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="my-3 flex-1 overflow-y-auto space-y-2.5 pr-1">
                            {studentStats.recentResults && studentStats.recentResults.length > 0 ? (
                                studentStats.recentResults.map((r, i) => (
                                    <div
                                        key={i}
                                        className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-3 hover:bg-white transition"
                                    >
                                        <div className="min-w-0 flex-1 pr-3">
                                            <div className="text-xs font-bold text-slate-900 truncate">
                                                {r.subjectName || r.subjectId || 'Trial Quiz'}
                                            </div>
                                            <div className="mt-0.5 text-[11px] text-slate-500">
                                                {r.submittedAt ? new Date(r.submittedAt).toLocaleDateString(undefined, {
                                                    month: 'short',
                                                    day: 'numeric',
                                                    year: 'numeric',
                                                    hour: '2-digit',
                                                    minute: '2-digit',
                                                }) : 'Recent'}
                                            </div>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <div className="text-sm font-bold text-slate-900">
                                                {r.score} / {r.total} &middot;{' '}
                                                <span
                                                    className={
                                                        r.percent >= 50 ? 'text-emerald-600' : 'text-rose-600'
                                                    }
                                                >
                                                    {r.percent}%
                                                </span>
                                            </div>
                                            <span
                                                className={`inline-block mt-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                                    r.percent >= 50
                                                        ? 'bg-emerald-100 text-emerald-800'
                                                        : 'bg-rose-100 text-rose-800'
                                                }`}
                                            >
                                                {r.percent >= 50 ? 'Passed' : 'Needs Review'}
                                            </span>
                                            {Number(r.total) === 100 && (() => {
                                                const st = getBeceStanineGrade(r.percent, 100);
                                                return st ? (
                                                    <span className="inline-block mt-0.5 ml-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 text-[10px] font-extrabold">
                                                        {st.label}
                                                    </span>
                                                ) : null;
                                            })()}
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="py-8 text-center text-xs text-slate-500">
                                    <ClipboardCheck size={28} className="mx-auto mb-2 text-slate-300" />
                                    No exam attempts recorded yet.
                                    <p className="mt-1 text-[11px] text-slate-400">
                                        Choose a subject or rank below to start your first trial quiz!
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setShowRecentModal(false)}
                                className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Starred Questions Revision Modal */}
            {showStarredModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-150">
                    <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 max-h-[85vh] flex flex-col">
                        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                            <div className="flex items-center gap-2.5">
                                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                                    <Star size={20} className="fill-amber-400" />
                                </span>
                                <div>
                                    <h3 className="text-base font-bold text-slate-900">Starred Questions &amp; Revision Hub</h3>
                                    <p className="text-xs text-slate-500">
                                        Review questions you have bookmarked for high-yield revision
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowStarredModal(false)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Subject Filter Chips if starred questions span multiple subjects */}
                        {starredQuestions.length > 0 && (
                            <div className="pt-3 pb-2 flex items-center gap-1.5 overflow-x-auto border-b border-slate-100">
                                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">Filter:</span>
                                <button
                                    type="button"
                                    onClick={() => setStarredSubjectFilter('all')}
                                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${
                                        starredSubjectFilter === 'all'
                                            ? 'bg-[#364c83] text-white'
                                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                    }`}
                                >
                                    All ({starredQuestions.length})
                                </button>
                                {Array.from(new Set(starredQuestions.map((q) => (q as any).subjectName || 'General'))).map((sName) => {
                                    const count = starredQuestions.filter((q) => ((q as any).subjectName || 'General') === sName).length;
                                    return (
                                        <button
                                            key={sName}
                                            type="button"
                                            onClick={() => setStarredSubjectFilter(sName)}
                                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition whitespace-nowrap ${
                                                starredSubjectFilter === sName
                                                    ? 'bg-[#364c83] text-white'
                                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                            }`}
                                        >
                                            {sName} ({count})
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        <div className="flex-1 overflow-y-auto py-4 space-y-3">
                            {starredQuestions.filter((q) => starredSubjectFilter === 'all' || ((q as any).subjectName || 'General') === starredSubjectFilter).map((q, idx) => (
                                <div key={q.id || idx} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-xs">
                                    <div className="flex items-center justify-between font-bold text-slate-700 mb-2">
                                        <div className="flex items-center gap-2">
                                            <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-[#364c83]">
                                                {(q as any).subjectName || 'Practice'}
                                            </span>
                                            <span>Question #{idx + 1}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => toggleStar(q)}
                                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:underline"
                                        >
                                            <Trash2 size={12} />
                                            Remove
                                        </button>
                                    </div>
                                    <p className="font-semibold text-slate-900 mb-2">{q.text}</p>
                                    <div className="space-y-1 mb-2">
                                        {q.options?.map((opt, oi) => (
                                            <div
                                                key={oi}
                                                className={`px-2.5 py-1 rounded text-[11px] ${
                                                    oi === q.correctIndex
                                                        ? 'bg-emerald-100 text-emerald-900 font-bold border border-emerald-300'
                                                        : 'bg-white text-slate-600'
                                                }`}
                                            >
                                                {LETTERS[oi]}. {opt} {oi === q.correctIndex ? '✓ (Correct Answer)' : ''}
                                            </div>
                                        ))}
                                    </div>
                                    {q.explanation && (
                                        <p className="mt-2 text-[11px] text-slate-600 bg-white p-2 rounded border border-slate-100">
                                            <strong>Explanation:</strong> {q.explanation}
                                        </p>
                                    )}
                                </div>
                            ))}

                            {starredQuestions.length === 0 && (
                                <div className="py-12 text-center text-xs text-slate-400">
                                    <Star size={32} className="mx-auto mb-2 text-slate-300" />
                                    <p className="font-semibold text-slate-600">No Starred Questions Yet</p>
                                    <p className="mt-1 text-[11px] text-slate-400 max-w-sm mx-auto">
                                        Tap the ⭐ Star button on any question card during a quiz or test review to save it here for targeted revision.
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                            {starredQuestions.length > 0 ? (
                                <button
                                    type="button"
                                    onClick={() => startStarredPractice(starredSubjectFilter)}
                                    className="flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 text-xs font-bold shadow-xs transition"
                                >
                                    <Sparkles size={13} />
                                    Practice Starred Questions ({starredQuestions.filter((q) => starredSubjectFilter === 'all' || ((q as any).subjectName || 'General') === starredSubjectFilter).length})
                                </button>
                            ) : <div />}
                            <button
                                type="button"
                                onClick={() => setShowStarredModal(false)}
                                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Express Exam Practice Launcher Modal */}
            {showLauncherModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-150">
                    <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200">
                        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                            <div className="flex items-center gap-2.5">
                                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#364c83] text-white shadow-xs">
                                    <TrendingUp size={22} className="stroke-[2.5]" />
                                </div>
                                <div>
                                    <h3 className="text-base font-bold text-slate-900">Express Exam Practice</h3>
                                    <p className="text-xs text-slate-500">1-Tap rapid drill for {levelLabel(level)}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowLauncherModal(false)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="mt-4 space-y-3.5 text-xs">
                            <div>
                                <label className="block font-bold text-slate-700 mb-1">Target Subject</label>
                                <select
                                    value={launcherSubjectId}
                                    onChange={(e) => setLauncherSubjectId(e.target.value)}
                                    className="input text-xs w-full font-semibold"
                                >
                                    <option value="all">Auto: First Available Subject</option>
                                    {availableItems.map((s) => (
                                        <option key={s.id} value={s.id}>{s.name}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="space-y-2">
                                <span className="block font-bold text-slate-700">Select Practice Mode:</span>

                                {/* Option 1: Sprint */}
                                <button
                                    type="button"
                                    onClick={() => handleQuickLaunch('sprint10', launcherSubjectId !== 'all' ? launcherSubjectId : undefined)}
                                    className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-[#364c83] bg-slate-50/50 hover:bg-indigo-50/40 transition group"
                                >
                                    <div className="flex items-center justify-between font-bold text-slate-900 group-hover:text-[#364c83]">
                                        <span className="flex items-center gap-1.5">
                                            ⚡ Instant 10-Question Sprint
                                        </span>
                                        <span className="rounded bg-indigo-100 text-[#364c83] px-2 py-0.5 text-[10px]">
                                            10 Qs &middot; 5 Mins
                                        </span>
                                    </div>
                                    <p className="mt-1 text-[11px] text-slate-500">
                                        Fast-paced timed drill to test speed, recall, and accuracy under pressure.
                                    </p>
                                </button>

                                {/* Option 2: Weak areas */}
                                <button
                                    type="button"
                                    onClick={() => handleQuickLaunch('weakness', launcherSubjectId !== 'all' ? launcherSubjectId : undefined)}
                                    className="w-full text-left p-3 rounded-xl border border-rose-200 hover:border-rose-400 bg-rose-50/40 hover:bg-rose-50/70 transition group"
                                >
                                    <div className="flex items-center justify-between font-bold text-slate-900 group-hover:text-rose-700">
                                        <span className="flex items-center gap-1.5 text-rose-900">
                                            🎯 Weak Areas Remediation Drill
                                        </span>
                                        <span className="rounded bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px]">
                                            15 Targeted Qs
                                        </span>
                                    </div>
                                    <p className="mt-1 text-[11px] text-slate-500">
                                        Focuses on questions and topics with high misconception rates to turn weak points into strengths.
                                    </p>
                                </button>

                                {/* Option 3: Full Mock */}
                                <button
                                    type="button"
                                    onClick={() => handleQuickLaunch('mock40', launcherSubjectId !== 'all' ? launcherSubjectId : undefined)}
                                    className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-emerald-500 bg-slate-50/50 hover:bg-emerald-50/40 transition group"
                                >
                                    <div className="flex items-center justify-between font-bold text-slate-900 group-hover:text-emerald-700">
                                        <span className="flex items-center gap-1.5">
                                            📝 Standard 40-Question Mock Paper
                                        </span>
                                        <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px]">
                                            40 Qs &middot; Standard Paper
                                        </span>
                                    </div>
                                    <p className="mt-1 text-[11px] text-slate-500">
                                        Full simulated exam mirroring official WAEC / BECE paper timing and weighting.
                                    </p>
                                </button>
                            </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setShowLauncherModal(false)}
                                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Candidate Profile & Settings Modal */}
            {showProfileModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-150">
                    <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto">
                        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                            <div className="flex items-center gap-2.5">
                                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-[#364c83]">
                                    <User size={24} />
                                </div>
                                <div>
                                    <h3 className="text-base font-bold text-slate-900">{user.name}</h3>
                                    <p className="text-xs text-slate-500">Candidate Profile &amp; Portal Account</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowProfileModal(false)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="mt-4 space-y-3 text-xs">
                            {/* Student ID Card */}
                            <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3.5 flex items-center justify-between">
                                <div>
                                    <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
                                        Auto-Generated Student ID
                                    </span>
                                    <span className="text-base font-mono font-bold text-[#364c83] mt-0.5 block">
                                        {user.studentCode || user.id?.slice(0, 8)?.toUpperCase()}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const code = user.studentCode || user.id?.slice(0, 8)?.toUpperCase();
                                        if (code) {
                                            navigator.clipboard.writeText(code);
                                            setCopiedId(true);
                                            setTimeout(() => setCopiedId(false), 2000);
                                        }
                                    }}
                                    className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-[#364c83] hover:bg-indigo-50 transition shadow-2xs"
                                >
                                    {copiedId ? 'Copied!' : 'Copy ID'}
                                </button>
                            </div>

                            {/* Performance Summary Stats */}
                            <div className="grid grid-cols-3 gap-2">
                                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-center">
                                    <span className="block text-[10px] text-slate-500 font-medium">Exams Taken</span>
                                    <span className="text-base font-bold text-slate-900">{studentStats.examsTaken}</span>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-center">
                                    <span className="block text-[10px] text-slate-500 font-medium">Average Score</span>
                                    <span className="text-base font-bold text-[#364c83]">
                                        {studentStats.examsTaken > 0 ? `${studentStats.avgScore}%` : '--%'}
                                    </span>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-center">
                                    <span className="block text-[10px] text-slate-500 font-medium">Pass Rate</span>
                                    <span className="text-base font-bold text-emerald-700">
                                        {studentStats.examsTaken > 0 ? `${studentStats.passRate}%` : '--%'}
                                    </span>
                                </div>
                            </div>

                            {/* Details List */}
                            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                                <div className="flex items-center justify-between p-3 bg-white">
                                    <span className="text-slate-500">Gender</span>
                                    <span className="font-semibold text-slate-800">{user.gender || 'Not specified'}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-white">
                                    <span className="text-slate-500">School Code</span>
                                    <span className="font-mono font-bold text-slate-800">{user.schoolCode || 'Self-Registered'}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-white">
                                    <span className="text-slate-500">School Name</span>
                                    <span className="font-semibold text-slate-800">{user.schoolName || 'Codecastic GH'}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-white">
                                    <span className="text-slate-500">Grade Level</span>
                                    <span className="font-semibold text-slate-800">{levelLabel(level)}</span>
                                </div>
                                {user.classSection && (
                                    <div className="flex items-center justify-between p-3 bg-white">
                                        <span className="text-slate-500">Class Section</span>
                                        <span className="font-semibold text-slate-800">{user.classSection}</span>
                                    </div>
                                )}
                                <div className="flex items-center justify-between p-3 bg-white">
                                    <span className="text-slate-500">Offline Pack</span>
                                    <span className={`inline-flex items-center gap-1 font-bold ${offlinePackCached ? 'text-emerald-700' : 'text-slate-400'}`}>
                                        {offlinePackCached ? <CheckCircle2 size={13} /> : null}
                                        {offlinePackCached ? 'Cached Locally' : 'Not Cached'}
                                    </span>
                                </div>
                            </div>

                            {/* Candidate Change Password Section */}
                            <div className="rounded-xl border border-slate-200 bg-white p-3">
                                <button
                                    type="button"
                                    onClick={() => setShowChangePw(!showChangePw)}
                                    className="flex w-full items-center justify-between text-xs font-bold text-slate-700 hover:text-[#364c83] cursor-pointer"
                                >
                                    <span className="flex items-center gap-1.5">
                                        <Lock size={14} className="text-[#364c83]" />
                                        Change Password
                                    </span>
                                    <ChevronRight size={14} className={`transform transition-transform ${showChangePw ? 'rotate-90' : ''}`} />
                                </button>
                                {showChangePw && (
                                    <form onSubmit={handleCandChangePassword} className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                                        <div>
                                            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Current Password</label>
                                            <input
                                                type="password"
                                                required
                                                value={candOldPw}
                                                onChange={(e) => setCandOldPw(e.target.value)}
                                                placeholder="Enter current password"
                                                className="input text-xs"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">New Password</label>
                                            <input
                                                type="password"
                                                required
                                                value={candNewPw}
                                                onChange={(e) => setCandNewPw(e.target.value)}
                                                placeholder="Enter new password (min 6 chars)"
                                                className="input text-xs"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Confirm New Password</label>
                                            <input
                                                type="password"
                                                required
                                                value={candConfirmPw}
                                                onChange={(e) => setCandConfirmPw(e.target.value)}
                                                placeholder="Confirm new password"
                                                className="input text-xs"
                                            />
                                        </div>
                                        {candPwMsg && (
                                            <div className={`p-2 rounded text-[11px] font-semibold ${candPwMsg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                                                {candPwMsg.text}
                                            </div>
                                        )}
                                        <button
                                            type="submit"
                                            disabled={changingCandPw}
                                            className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[#364c83] py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50 cursor-pointer"
                                        >
                                            {changingCandPw ? <Loader2 size={13} className="animate-spin" /> : <Key size={13} />}
                                            Update Password
                                        </button>
                                    </form>
                                )}
                            </div>

                            {/* Switch Portal buttons if Staff/Admin */}
                            {isStaffOrAdmin && (
                                <div className="pt-2 space-y-1.5">
                                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                                        Staff Portal Navigation:
                                    </span>
                                    {user.role === 'school_admin' && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowProfileModal(false);
                                                if (onSwitchPortal) onSwitchPortal('school');
                                            }}
                                            className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-[#364c83] bg-indigo-50/70 py-2 text-xs font-bold text-[#364c83] hover:bg-indigo-100"
                                        >
                                            <School size={13} />
                                            Open School Admin Portal
                                        </button>
                                    )}
                                    {isTeacherUser(user) && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowProfileModal(false);
                                                if (onSwitchPortal) onSwitchPortal('teacher');
                                            }}
                                            className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-[#364c83] bg-indigo-50/70 py-2 text-xs font-bold text-[#364c83] hover:bg-indigo-100"
                                        >
                                            <UserCheck size={13} />
                                            Open Teacher Performance Portal
                                        </button>
                                    )}
                                </div>
                            )}

                            {/* Sign Out Button */}
                            <div className="pt-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowProfileModal(false);
                                        if (onLogout) onLogout();
                                    }}
                                    className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/60 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 transition"
                                >
                                    <LogOut size={13} />
                                    Sign Out of Account
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Logged-In Bottom Navigation Bar */}
            <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] px-3 py-2 pb-safe">
                <div className="mx-auto max-w-md flex items-center justify-between relative">
                    {/* 1. Home (house icon) */}
                    <button
                        type="button"
                        onClick={handleHomeClick}
                        className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                            stage === 'select' && !showStarredModal && !showRecentModal && !showProfileModal && !showLauncherModal
                                ? 'text-[#364c83] font-bold'
                                : 'text-slate-500 hover:text-slate-800 font-medium'
                        }`}
                        title="Return to Home / Lobby"
                    >
                        <Home size={20} className={stage === 'select' && !showStarredModal && !showRecentModal && !showProfileModal && !showLauncherModal ? 'stroke-[2.5]' : ''} />
                        <span className="text-[10px] mt-1">Home</span>
                    </button>

                    {/* 2. Star (star icon) */}
                    <button
                        type="button"
                        onClick={() => {
                            setShowLauncherModal(false);
                            setShowRecentModal(false);
                            setShowProfileModal(false);
                            setShowStarredModal(true);
                        }}
                        className={`flex flex-col items-center justify-center flex-1 py-1 relative transition ${
                            showStarredModal
                                ? 'text-amber-500 font-bold'
                                : 'text-slate-500 hover:text-amber-600 font-medium'
                        }`}
                        title="Starred Questions Revision"
                    >
                        <div className="relative">
                            <Star size={20} className={showStarredModal ? 'stroke-[2.5] fill-amber-500' : ''} />
                            {starredQuestions.length > 0 && (
                                <span className="absolute -top-1 -right-2 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-500 text-[9px] font-bold text-white">
                                    {starredQuestions.length}
                                </span>
                            )}
                        </div>
                        <span className="text-[10px] mt-1">Star</span>
                    </button>

                    {/* 3. Central Action Button (blue circle with rising arrow graph TrendingUp icon) */}
                    <div className="flex-1 flex justify-center -mt-5">
                        <button
                            type="button"
                            onClick={() => {
                                setShowStarredModal(false);
                                setShowRecentModal(false);
                                setShowProfileModal(false);
                                setShowLauncherModal(true);
                            }}
                            className="group flex flex-col items-center focus:outline-none"
                            title="Quick Exams Practice"
                        >
                            <div className="flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-full bg-[#364c83] text-white shadow-lg ring-4 ring-white hover:bg-[#1f2d57] transition transform group-hover:scale-105 active:scale-95">
                                <TrendingUp size={22} className="stroke-[2.5]" />
                            </div>
                            <span className="text-[10px] font-bold text-[#364c83] mt-0.5 tracking-tight">Practice</span>
                        </button>
                    </div>

                    {/* 4. Exams Taken (card or wallet icon) */}
                    <button
                        type="button"
                        onClick={() => {
                            setShowStarredModal(false);
                            setShowLauncherModal(false);
                            setShowProfileModal(false);
                            setShowRecentModal(true);
                        }}
                        className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                            showRecentModal
                                ? 'text-[#364c83] font-bold'
                                : 'text-slate-500 hover:text-slate-800 font-medium'
                        }`}
                        title="View Completed Exams & Scores"
                    >
                        <Wallet size={20} className={showRecentModal ? 'stroke-[2.5]' : ''} />
                        <span className="text-[10px] mt-1">Exams Taken</span>
                    </button>

                    {/* 5. Profile (user icon) */}
                    <button
                        type="button"
                        onClick={() => {
                            setShowStarredModal(false);
                            setShowLauncherModal(false);
                            setShowRecentModal(false);
                            setShowProfileModal(true);
                        }}
                        className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                            showProfileModal
                                ? 'text-[#364c83] font-bold'
                                : 'text-slate-500 hover:text-slate-800 font-medium'
                        }`}
                        title="Candidate Profile & Settings"
                    >
                        <User size={20} className={showProfileModal ? 'stroke-[2.5]' : ''} />
                        <span className="text-[10px] mt-1">Profile</span>
                    </button>
                </div>
            </nav>
        </div>
    );
}

function LevelOptions() {
    return (
        <>
            <optgroup label="Basic levels (Basic 4 – 9)">
                {SCHOOL_LEVELS.map((l) => (
                    <option key={String(l)} value={String(l)}>
                        {levelLabel(l)}
                    </option>
                ))}
            </optgroup>
            <optgroup label="Senior High levels (SHS 1 – 3)">
                {SHS_LEVELS.map((l) => (
                    <option key={l} value={l}>
                        {l}
                    </option>
                ))}
            </optgroup>
            <optgroup label="Exam sections">
                {EXAM_TRACKS.map((t) => (
                    <option key={t.id} value={t.id}>
                        {t.label}
                    </option>
                ))}
            </optgroup>
        </>
    );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
            {children}
        </label>
    );
}

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

function AdminView({
    user,
    token,
    onSwitchToStudent,
}: {
    user?: StudentUser | null;
    token?: string;
    onSwitchToStudent?: () => void;
}) {
    const isMark = Boolean(user?.email && user.email.trim().toLowerCase() === 'anibrikamark@gmail.com');
    const isSuper = Boolean(isMark || user?.isSuperAdmin || user?.adminRole === 'superadmin' || user?.role === 'superadmin');
    const hasPrivilege = Boolean(isSuper || user?.adminRole === 'admin' || user?.adminRole === 'editor' || user?.role === 'admin' || user?.role === 'editor');

    const [status, setStatus] = useState<'loading' | 'setup' | 'login' | 'in'>('loading');
    const [code, setCode] = useState('');
    const [input, setInput] = useState('');
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        // If current user already has verified admin/superadmin privileges with an active session token, auto-sign-in
        if (token && hasPrivilege) {
            api.post('/api/admin/login', { passcode: token })
                .then((r) => {
                    if (r.data?.ok) {
                        setCode(token);
                        setStatus('in');
                    } else {
                        return api.get('/api/admin/status').then((res) => setStatus(res.data.configured ? 'login' : 'setup'));
                    }
                })
                .catch(() => {
                    api.get('/api/admin/status')
                        .then((res) => setStatus(res.data.configured ? 'login' : 'setup'))
                        .catch(() => setErr('Could not reach the server. Please refresh.'));
                });
            return;
        }

        api.get('/api/admin/status')
            .then((r) => setStatus(r.data.configured ? 'login' : 'setup'))
            .catch(() => setErr('Could not reach the server. Please refresh.'));
    }, [token, hasPrivilege]);

    const handleAuth = async (e: FormEvent) => {
        e.preventDefault();
        setErr('');
        setBusy(true);
        try {
            if (status === 'setup') {
                await api.post('/api/admin/setup', { passcode: input.trim() });
            } else {
                await api.post('/api/admin/login', { passcode: input.trim() });
            }
            setCode(input.trim());
            setInput('');
            setStatus('in');
        } catch (e2) {
            setErr(errMsg(e2, 'Could not sign in.'));
        } finally {
            setBusy(false);
        }
    };

    if (status === 'loading') {
        return (
            <div className="flex items-center justify-center gap-2 py-24 text-slate-400">
                {err ? (
                    <span className="text-red-600">{err}</span>
                ) : (
                    <>
                        <Loader2 className="animate-spin" size={18} />
                        Loading...
                    </>
                )}
            </div>
        );
    }

    if (status !== 'in') {
        return (
            <div className="mx-auto max-w-sm">
                <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83]">
                        <Lock size={18} />
                    </div>
                    <h2 className="mt-3 text-lg font-semibold text-slate-900">
                        {status === 'setup' ? 'Create admin passcode' : 'Admin sign in'}
                    </h2>
                    <p className="mt-1 text-sm text-slate-500">
                        {status === 'setup'
                            ? 'This is the first run. Choose a passcode (at least 4 characters) to protect the admin area.'
                            : 'Enter the admin passcode to manage subjects, questions and results.'}
                    </p>
                    <form onSubmit={handleAuth} className="mt-4 space-y-3">
                        <input
                            type="password"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            placeholder="Passcode"
                            className="input"
                        />
                        {err && <p className="text-sm text-red-600">{err}</p>}
                        <button
                            type="submit"
                            disabled={busy || !input.trim()}
                            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#364c83] py-2.5 text-sm font-medium text-white hover:bg-[#1f2d57] disabled:opacity-50"
                        >
                            {busy && <Loader2 className="animate-spin" size={15} />}
                            {status === 'setup' ? 'Create passcode' : 'Sign in'}
                        </button>
                    </form>
                </div>
            </div>
        );
    }

    return (
        <AdminPanel
            code={code}
            user={user}
            token={token}
            onLogout={() => {
                setCode('');
                setStatus('login');
                if (onSwitchToStudent) onSwitchToStudent();
            }}
        />
    );
}

type AdminTab = 'candidates' | 'questions' | 'subjects' | 'results' | 'messages' | 'timers' | 'ai' | 'lesson-notes' | 'admins';

function AdminPanel({
    code,
    onLogout,
    user,
    token,
}: {
    code: string;
    onLogout: () => void;
    user?: StudentUser | null;
    token?: string;
}) {
    const isMark = Boolean(user?.email && user.email.trim().toLowerCase() === 'anibrikamark@gmail.com');
    const isSuperAdmin = Boolean(isMark || user?.isSuperAdmin || user?.adminRole === 'superadmin' || user?.role === 'superadmin');

    const [tab, setTab] = useState<AdminTab>('candidates');
    const [subjects, setSubjects] = useState<Subject[]>([]);
    const [questions, setQuestions] = useState<AdminQ[]>([]);
    const [results, setResults] = useState<ResultRow[]>([]);
    const [candidates, setCandidates] = useState<CandidateRow[]>([]);
    const [candidateStats, setCandidateStats] = useState<CandidatesStats | null>(null);
    const [messages, setMessages] = useState<ContactMsg[]>([]);
    const [isMariaDb, setIsMariaDb] = useState<boolean>(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    const flash = useCallback((ok: boolean, text: string) => {
        setMsg({ ok, text });
        window.setTimeout(() => setMsg(null), 3500);
    }, []);

    const loadSubjects = useCallback(async () => {
        const r = await api.get('/api/subjects', { params: { _t: Date.now() } });
        setSubjects(r.data.subjects || []);
    }, []);

    const loadQuestions = useCallback(async () => {
        const r = await api.post('/api/admin/questions/list', { passcode: code });
        setQuestions(r.data.questions);
    }, [code]);

    const loadResults = useCallback(async () => {
        const r = await api.post('/api/admin/results', { passcode: code });
        setResults(r.data.results);
    }, [code]);

    const loadCandidates = useCallback(async () => {
        const r = await api.post('/api/admin/candidates', { passcode: code });
        setCandidates(r.data.candidates || []);
        setCandidateStats({
            totalCandidates: r.data.totalCandidates || 0,
            totalExams: r.data.totalExams || 0,
            overallAverage: r.data.overallAverage || 0,
            passRate: r.data.passRate || 0,
            distinctionRate: r.data.distinctionRate || 0,
        });
    }, [code]);

    const loadMessages = useCallback(async () => {
        try {
            const r = await api.post('/api/admin/messages', { passcode: code });
            setMessages(r.data.messages || []);
            if (r.data.isMariaDb !== undefined) setIsMariaDb(!!r.data.isMariaDb);
        } catch {
            // ignore
        }
    }, [code]);

    useEffect(() => {
        (async () => {
            try {
                await loadSubjects();
                await Promise.all([loadQuestions(), loadResults(), loadCandidates(), loadMessages()]);
            } catch (e) {
                flash(false, errMsg(e, 'Could not load admin data.'));
            }
        })();
    }, [loadSubjects, loadQuestions, loadResults, loadCandidates, loadMessages, flash]);

    const tabs: { id: AdminTab; label: string; icon: any; count?: number }[] = [
        { id: 'candidates', label: 'Candidates & Monitoring', icon: Users },
        { id: 'questions', label: 'Questions', icon: BookOpen },
        { id: 'subjects', label: 'Subjects', icon: ClipboardCheck },
        { id: 'results', label: 'Exam Results', icon: Trophy },
        { id: 'messages', label: 'Contact Messages', icon: Mail, count: messages.length },
        { id: 'timers', label: 'ExamHub Timers', icon: Clock },
        { id: 'ai', label: 'AI & Settings', icon: Sparkles },
    ];
    if (isSuperAdmin) {
        tabs.push({ id: 'lesson-notes', label: 'Lesson Notes (PDF)', icon: FileText });
        tabs.push({ id: 'admins', label: 'Admins & Editors', icon: ShieldCheck });
    }

    return (
        <div className="w-full max-w-full min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
                    {tabs.map((t) => {
                        const Icon = t.icon;
                        const active = tab === t.id;
                        return (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => setTab(t.id)}
                                className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                                    active
                                        ? 'bg-white text-[#364c83] shadow-sm'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                <Icon size={14} className={active ? 'text-[#364c83]' : 'text-slate-400'} />
                                <span>{t.label}</span>
                                {t.count !== undefined && (
                                    <span
                                        className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                                            active ? 'bg-[#364c83] text-white' : 'bg-slate-200 text-slate-700'
                                        }`}
                                    >
                                        {t.count}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
                <div className="flex items-center gap-2">
                    {isMariaDb ? (
                        <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 border border-emerald-200">
                            <Database size={12} />
                            MariaDB Active
                        </span>
                    ) : (
                        <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                            <Database size={12} />
                            JSON Storage
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={onLogout}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                        <LogOut size={13} />
                        Sign out
                    </button>
                </div>
            </div>

            {msg && (
                <p
                    className={`mt-4 rounded-lg px-3 py-2 text-sm ${
                        msg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                    }`}
                >
                    {msg.text}
                </p>
            )}

            <div className="mt-6 w-full max-w-full min-w-0">
                {tab === 'candidates' && (
                    <CandidatesAdmin
                        code={code}
                        candidates={candidates}
                        stats={candidateStats}
                        reload={async () => {
                            await Promise.all([loadSubjects(), loadQuestions(), loadResults(), loadCandidates(), loadMessages()]);
                        }}
                        flash={flash}
                        isSuperAdmin={isSuperAdmin}
                    />
                )}
                {tab === 'questions' && (
                    <QuestionsAdmin
                        code={code}
                        token={token}
                        subjects={subjects}
                        questions={questions}
                        setQuestions={setQuestions}
                        reload={loadQuestions}
                        flash={flash}
                    />
                )}
                {tab === 'subjects' && (
                    <SubjectsAdmin
                        code={code}
                        subjects={subjects}
                        questions={questions}
                        setSubjects={setSubjects}
                        reloadSubjects={loadSubjects}
                        reloadQuestions={loadQuestions}
                        flash={flash}
                    />
                )}
                {tab === 'results' && <ResultsAdmin results={results} reload={loadResults} flash={flash} />}
                {tab === 'messages' && (
                    <MessagesAdmin
                        code={code}
                        messages={messages}
                        reload={loadMessages}
                        flash={flash}
                        isMariaDb={isMariaDb}
                    />
                )}
                {tab === 'timers' && <AdminTimers code={code} flash={flash} />}
                {tab === 'ai' && <AdminAiSettings code={code} flash={flash} />}
                {tab === 'lesson-notes' && isSuperAdmin && (
                    <SpecialLessonNotesAdmin
                        code={code}
                        token={token}
                        subjects={subjects}
                        flash={flash}
                    />
                )}
                {tab === 'admins' && isSuperAdmin && (
                    <AdminsRolesAdmin
                        code={code}
                        flash={flash}
                        candidates={candidates}
                        reloadCandidates={loadCandidates}
                    />
                )}
            </div>
        </div>
    );
}

function AdminTimers({
    code,
    flash,
}: {
    code: string;
    flash: (ok: boolean, text: string) => void;
}) {
    const [timers, setTimers] = useState<Record<string, number>>(DEFAULT_TIMERS);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        api.get('/api/exam/timers')
            .then((res) => {
                if (res.data?.timers) setTimers({ ...DEFAULT_TIMERS, ...res.data.timers });
            })
            .catch(() => undefined)
            .finally(() => setLoading(false));
    }, []);

    const handleSave = async (e: FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const res = await api.post('/api/admin/timers', {
                passcode: code,
                timers,
            });
            if (res.data?.timers) setTimers(res.data.timers);
            flash(true, 'ExamHub timers successfully saved!');
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not save timers.'));
        } finally {
            setSaving(false);
        }
    };

    const tracksList = [
        {
            slug: 'ges-promotion',
            label: 'GES Promotion Exams',
            badge: 'Teachers & Officers',
            desc: 'For Assistant Director II, Assistant Director I, Principal Superintendent, and Deputy Director ranks.',
            defaultMins: 45,
        },
        {
            slug: 'basic',
            label: 'Basic 4 to 9 (BECE)',
            badge: 'Primary & JHS',
            desc: 'End-of-term practice for Basic 4 to 9, plus national BECE mock and past questions for Basic 7 to 9.',
            defaultMins: 30,
        },
        {
            slug: 'shs',
            label: 'WASSCE (SHS 1 - 3)',
            badge: 'Senior High School',
            desc: 'End-of-term and national WASSCE practice for SHS 1, SHS 2, and SHS 3 students.',
            defaultMins: 45,
        },
        {
            slug: 'gtle',
            label: 'GTLE (Teacher Licensure)',
            badge: 'Licensure Hub',
            desc: 'Ghana Teacher Licensure Examination professional knowledge papers.',
            defaultMins: 60,
        },
    ];

    if (loading) {
        return (
            <div className="flex items-center justify-center gap-2 py-16 text-slate-400">
                <Loader2 className="animate-spin" size={18} />
                Loading ExamHub timers...
            </div>
        );
    }

    return (
        <form onSubmit={handleSave} className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83]">
                                <Clock size={16} />
                            </span>
                            <h2 className="text-base font-bold text-slate-900">
                                ExamHub Timers Configuration
                            </h2>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                            Set the official time duration (in minutes) for every ExamHub track. Candidates will see this countdown timer during their tests.
                        </p>
                    </div>

                    <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#364c83] hover:bg-[#1f2d57] text-white px-4 py-2 text-xs font-bold transition shadow-xs disabled:opacity-50"
                    >
                        {saving ? (
                            <>
                                <Loader2 size={13} className="animate-spin" />
                                Saving Timers...
                            </>
                        ) : (
                            <>
                                <CheckCircle2 size={13} />
                                Save All Timers
                            </>
                        )}
                    </button>
                </div>

                <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                    {tracksList.map((t) => {
                        const currentVal = timers[t.slug] ?? t.defaultMins;
                        return (
                            <div
                                key={t.slug}
                                className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 hover:border-slate-300 transition"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <h3 className="text-sm font-bold text-slate-900">{t.label}</h3>
                                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-[#364c83]">
                                        {t.badge}
                                    </span>
                                </div>
                                <p className="mt-1 text-xs text-slate-500 line-clamp-2">{t.desc}</p>

                                <div className="mt-3.5 flex flex-wrap items-center gap-3">
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="number"
                                            min={5}
                                            max={300}
                                            value={currentVal}
                                            onChange={(e) => {
                                                const val = Math.max(1, Math.min(360, Number(e.target.value) || 1));
                                                setTimers((prev) => ({ ...prev, [t.slug]: val }));
                                            }}
                                            className="input text-xs w-24 font-bold text-center bg-white"
                                        />
                                        <span className="text-xs font-semibold text-slate-600">Minutes</span>
                                    </div>

                                    {/* Presets */}
                                    <div className="flex items-center gap-1 text-[11px]">
                                        <span className="text-slate-400 mr-1">Presets:</span>
                                        {[15, 30, 45, 60, 90].map((m) => (
                                            <button
                                                key={m}
                                                type="button"
                                                onClick={() => setTimers((prev) => ({ ...prev, [t.slug]: m }))}
                                                className={`rounded px-1.5 py-0.5 border text-[10px] font-bold transition ${
                                                    currentVal === m
                                                        ? 'bg-[#364c83] text-white border-[#364c83]'
                                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                                }`}
                                            >
                                                {m}m
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </form>
    );
}

function AdminAiSettings({
    code,
    flash,
}: {
    code: string;
    flash: Flash;
}) {
    const [apiKey, setApiKey] = useState('');
    const [model, setModel] = useState('gemini-1.5-flash');
    const [configured, setConfigured] = useState(false);
    const [enabled, setEnabled] = useState(true);
    const [maskedKey, setMaskedKey] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [showKeyInput, setShowKeyInput] = useState(false);
    const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

    const loadConfig = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/api/admin/ai-settings?passcode=${encodeURIComponent(code)}`);
            if (res.data) {
                setConfigured(!!res.data.configured);
                setEnabled(res.data.enabled !== false);
                setMaskedKey(res.data.maskedKey || '');
                if (res.data.model) setModel(res.data.model);
            }
        } catch {
            // ignore
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadConfig();
    }, [code]);

    const handleSave = async (e: FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setTestResult(null);
        try {
            const res = await api.post('/api/admin/ai-settings', {
                passcode: code,
                apiKey: apiKey.trim(),
                enabled,
                model,
            });
            if (res.data?.ok) {
                flash(true, 'Google Gemini AI settings saved and verified successfully!');
                setTestResult({
                    ok: true,
                    msg: res.data.message || 'Successfully connected to Google Gemini API!',
                });
                setApiKey('');
                await loadConfig();
            } else {
                flash(false, res.data?.error || 'Could not save AI settings.');
                setTestResult({
                    ok: false,
                    msg: res.data?.error || 'Failed to verify API key with Google.',
                });
            }
        } catch (err: any) {
            const m = errMsg(err, 'Failed to connect to Google Gemini. Please check your API key.');
            flash(false, m);
            setTestResult({ ok: false, msg: m });
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center gap-2 py-16 text-slate-400">
                <Loader2 className="animate-spin" size={18} />
                Loading AI configuration...
            </div>
        );
    }

    return (
        <form onSubmit={handleSave} className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                {/* Card Header with Top Save Button */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-sm">
                            <Sparkles size={20} />
                        </span>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-base font-bold text-slate-900">
                                    AI Exam Assistant &amp; Tutor Settings
                                </h2>
                                <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                        configured
                                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                            : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                                    }`}
                                >
                                    {configured ? (
                                        <>
                                            <CheckCircle2 size={11} /> Active &amp; Connected
                                        </>
                                    ) : (
                                        <>
                                            <AlertCircle size={11} /> API Key Not Set (Using Fallback Mode)
                                        </>
                                    )}
                                </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500">
                                Powered by <strong>Google Gemini API</strong> (100% Free Tier: 15 req/min, 1,500 req/day). Audits questions for duplicates/flaws and provides interactive AI explanations for students.
                            </p>
                        </div>
                    </div>

                    {/* TOP ACTION BUTTON - Always visible without scrolling */}
                    <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#364c83] hover:bg-[#1f2d57] text-white px-4 py-2.5 text-xs font-bold transition shadow-sm disabled:opacity-50"
                    >
                        {saving ? (
                            <>
                                <Loader2 size={14} className="animate-spin" />
                                <span>Verifying...</span>
                            </>
                        ) : (
                            <>
                                <Sparkles size={14} />
                                <span>Save &amp; Test Connection</span>
                            </>
                        )}
                    </button>
                </div>

                <div className="mt-5 space-y-5">
                    {/* Status Alert Banner */}
                    <div
                        className={`rounded-xl border p-4 ${
                            configured
                                ? 'border-emerald-100 bg-emerald-50/50'
                                : 'border-amber-200 bg-amber-50/60'
                        }`}
                    >
                        <div className="flex items-start gap-3">
                            <div className="mt-0.5">
                                {configured ? (
                                    <CheckCircle2 size={18} className="text-emerald-600" />
                                ) : (
                                    <AlertCircle size={18} className="text-amber-600" />
                                )}
                            </div>
                            <div className="flex-1 text-xs">
                                <h3
                                    className={`font-bold ${
                                        configured ? 'text-emerald-900' : 'text-amber-900'
                                    }`}
                                >
                                    {configured
                                        ? 'Google Gemini API is Connected'
                                        : 'Connect Google Gemini to Unlock Full AI Superpowers'}
                                </h3>
                                <p
                                    className={`mt-1 leading-relaxed ${
                                        configured ? 'text-emerald-700' : 'text-amber-800'
                                    }`}
                                >
                                    {configured ? (
                                        <>
                                            Current Key: <code className="font-mono font-semibold">{maskedKey}</code> &middot; Model: <code className="font-mono font-semibold">{model}</code>. All AI question audits and candidate tutoring queries will run through Gemini.
                                        </>
                                    ) : (
                                        <>
                                            The system currently operates in <strong>local heuristic fallback mode</strong> (basic duplicate option detection). Adding a free Gemini API key enables intelligent curriculum-aware question repair, generation of missing options, and conversational student tutoring.
                                        </>
                                    )}
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* How to get free API key guide */}
                    <div className="rounded-xl border border-indigo-100 bg-gradient-to-r from-indigo-50/60 to-purple-50/60 p-4">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#364c83]">
                                    <Sparkles size={14} className="text-purple-600" />
                                    How to get your 100% Free Google Gemini API Key:
                                </span>
                                <ol className="mt-2 list-inside list-decimal space-y-1 text-xs text-slate-700">
                                    <li>
                                        Visit{' '}
                                        <a
                                            href="https://aistudio.google.com/"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="font-bold text-[#364c83] underline hover:text-[#1f2d57]"
                                        >
                                            Google AI Studio (aistudio.google.com)
                                            <ExternalLink size={11} className="inline ml-1" />
                                        </a>{' '}
                                        and sign in with your regular Google / Gmail account.
                                    </li>
                                    <li>
                                        Click the blue <strong>"Get API key"</strong> button in the left sidebar or top right.
                                    </li>
                                    <li>
                                        Click <strong>"Create API key"</strong> &rarr; select or create a free project &rarr; copy the generated key (starts with <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">AQ...</code> or <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">AIzaSy...</code>).
                                    </li>
                                    <li>
                                        Paste the key below and click <strong>"Save &amp; Test Connection"</strong>.
                                    </li>
                                </ol>
                                <p className="mt-2 text-[11px] font-semibold text-slate-500">
                                    &bull; Zero credit card needed &bull; Completely free forever &bull; Up to 1,500 questions/explanations daily
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* API Key Input */}
                    <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                            Google Gemini API Key
                        </label>
                        <div className="relative">
                            <input
                                type={showKeyInput ? 'text' : 'password'}
                                value={apiKey}
                                onChange={(e) => setApiKey(e.target.value)}
                                placeholder={
                                    configured
                                        ? `Leave blank to keep existing key (${maskedKey})`
                                        : 'Paste your Gemini API key here (e.g. AQ... or AIzaSy...)'
                                }
                                className="input font-mono text-xs pr-20"
                            />
                            <button
                                type="button"
                                onClick={() => setShowKeyInput((s) => !s)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
                                title={showKeyInput ? 'Hide API key' : 'Show API key'}
                            >
                                {showKeyInput ? <EyeOff size={15} /> : <Eye size={15} />}
                            </button>
                        </div>
                        {apiKey.trim() && !apiKey.trim().startsWith('AIzaSy') && !apiKey.trim().startsWith('AQ.') && (
                            <div className="mt-2 flex items-start gap-1.5 text-xs text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                                <AlertCircle size={15} className="shrink-0 text-amber-600 mt-0.5" />
                                <div>
                                    <strong className="font-semibold">Notice regarding Google API Key format:</strong>
                                    <p className="mt-0.5 leading-relaxed text-[11px]">
                                        Google Gemini API keys generated from <a href="https://aistudio.google.com/" target="_blank" rel="noreferrer" className="underline font-bold text-[#364c83]">Google AI Studio</a> typically begin with <code className="font-mono font-bold bg-white px-1 py-0.5 rounded">AQ...</code> or <code className="font-mono font-bold bg-white px-1 py-0.5 rounded">AIzaSy...</code>. Please ensure you copied the key from the <em>"Get API key"</em> section in Google AI Studio.
                                    </p>
                                </div>
                            </div>
                        )}
                        {configured && (
                            <p className="mt-1 text-[11px] text-slate-500">
                                Current active key is saved securely on your server. Enter a new key above only if you wish to change it.
                            </p>
                        )}
                    </div>

                    {/* AI Model Selection */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                                Gemini AI Model
                            </label>
                            <select
                                value={model}
                                onChange={(e) => setModel(e.target.value)}
                                className="input text-xs"
                            >
                                <option value="gemini-1.5-flash">
                                    Gemini 1.5 Flash (Recommended: ultrafast, free tier, Google official)
                                </option>
                                <option value="gemini-2.0-flash">
                                    Gemini 2.0 Flash (Next-Gen: high speed, advanced reasoning &amp; multimodal)
                                </option>
                                <option value="gemini-1.5-pro">
                                    Gemini 1.5 Pro (Deep reasoning &amp; comprehensive tutoring)
                                </option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                                AI Features Status
                            </label>
                            <div className="flex items-center gap-3 pt-2">
                                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700">
                                    <input
                                        type="checkbox"
                                        checked={enabled}
                                        onChange={(e) => setEnabled(e.target.checked)}
                                        className="h-4 w-4 rounded text-[#364c83] focus:ring-[#364c83]"
                                    />
                                    Enable AI Question Audits &amp; Candidate Tutor
                                </label>
                            </div>
                        </div>
                    </div>

                    {testResult && (
                        <div
                            className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-xs ${
                                testResult.ok
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-rose-200 bg-rose-50 text-rose-800'
                            }`}
                        >
                            {testResult.ok ? (
                                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />
                            ) : (
                                <AlertCircle size={16} className="mt-0.5 shrink-0 text-rose-600" />
                            )}
                            <div className="flex-1 font-medium leading-relaxed">
                                {testResult.msg}
                            </div>
                        </div>
                    )}

                    {/* Bottom Action Button */}
                    <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                        <button
                            type="submit"
                            disabled={saving}
                            className="inline-flex items-center gap-2 rounded-lg bg-[#364c83] hover:bg-[#1f2d57] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                        >
                            {saving ? (
                                <>
                                    <Loader2 size={14} className="animate-spin" />
                                    <span>Verifying &amp; Saving...</span>
                                </>
                            ) : (
                                <>
                                    <Sparkles size={14} />
                                    <span>Save &amp; Test Connection</span>
                                </>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </form>
    );
}

type Flash = (ok: boolean, text: string) => void;

/* ------------------------------------------------------------------ */
/* Super Admin - Admins & Editors Role Management                     */
/* ------------------------------------------------------------------ */

function AdminsRolesAdmin({
    code,
    flash,
    candidates,
    reloadCandidates,
}: {
    code: string;
    flash: Flash;
    candidates: CandidateRow[];
    reloadCandidates: () => Promise<void>;
}) {
    const [admins, setAdmins] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState<string | null>(null);

    // Promote candidate state
    const [candSearch, setCandSearch] = useState('');
    const [selectedCandEmail, setSelectedCandEmail] = useState('');
    const [promoteRole, setPromoteRole] = useState<'admin' | 'editor'>('admin');
    const [promoting, setPromoting] = useState(false);

    // Create new staff account state
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [password, setPassword] = useState('');
    const [role, setRole] = useState<'admin' | 'editor'>('admin');
    const [creating, setCreating] = useState(false);

    const loadAdmins = useCallback(async () => {
        try {
            setLoading(true);
            const r = await api.post('/api/admin/roles/list', { passcode: code });
            setAdmins(r.data?.admins || []);
        } catch (e) {
            flash(false, errMsg(e, 'Could not load staff list.'));
        } finally {
            setLoading(false);
        }
    }, [code, flash]);

    useEffect(() => {
        loadAdmins();
    }, [loadAdmins]);

    const handlePromoteCandidate = async (e: FormEvent) => {
        e.preventDefault();
        if (!selectedCandEmail) {
            flash(false, 'Please select a registered candidate to promote.');
            return;
        }
        setPromoting(true);
        try {
            const res = await api.post('/api/admin/roles/promote', {
                passcode: code,
                targetEmail: selectedCandEmail,
                newRole: promoteRole,
            });
            flash(true, res.data?.message || 'Candidate role successfully updated!');
            setSelectedCandEmail('');
            setCandSearch('');
            await Promise.all([loadAdmins(), reloadCandidates()]);
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not update candidate role.'));
        } finally {
            setPromoting(false);
        }
    };

    const handleCreateStaff = async (e: FormEvent) => {
        e.preventDefault();
        if (!name.trim() || !email.trim() || !password.trim()) {
            flash(false, 'Please fill in name, email, and password.');
            return;
        }
        setCreating(true);
        try {
            const res = await api.post('/api/admin/roles/create', {
                passcode: code,
                name: name.trim(),
                email: email.trim(),
                phone: phone.trim(),
                password: password.trim(),
                role,
            });
            flash(true, res.data?.message || 'Staff account created successfully!');
            setName('');
            setEmail('');
            setPhone('');
            setPassword('');
            await Promise.all([loadAdmins(), reloadCandidates()]);
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not create staff account.'));
        } finally {
            setCreating(false);
        }
    };

    const handleRevokeRole = async (adminItem: any) => {
        if (adminItem.isPrimarySuperAdmin || adminItem.email?.toLowerCase() === 'anibrikamark@gmail.com') {
            flash(false, 'Mark Anibrika is the primary Super Admin and cannot be demoted.');
            return;
        }
        if (!window.confirm(`Are you sure you want to revoke privileges from ${adminItem.name} (${adminItem.email})?`)) {
            return;
        }
        setBusyId(adminItem.id);
        try {
            const res = await api.post('/api/admin/roles/revoke', {
                passcode: code,
                targetEmail: adminItem.email,
                targetUserId: adminItem.id,
            });
            flash(true, res.data?.message || 'Privileges revoked.');
            await Promise.all([loadAdmins(), reloadCandidates()]);
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not revoke role.'));
        } finally {
            setBusyId(null);
        }
    };

    const handleQuickRoleChange = async (adminItem: any, newRole: 'admin' | 'editor') => {
        if (adminItem.isPrimarySuperAdmin || adminItem.email?.toLowerCase() === 'anibrikamark@gmail.com') {
            flash(false, 'Mark Anibrika is the primary Super Admin and cannot have his role altered.');
            return;
        }
        setBusyId(adminItem.id);
        try {
            const res = await api.post('/api/admin/roles/promote', {
                passcode: code,
                targetEmail: adminItem.email,
                targetUserId: adminItem.id,
                newRole,
            });
            flash(true, res.data?.message || `Role updated to ${newRole === 'admin' ? 'Quiz Admin' : 'Quiz Editor'}.`);
            await Promise.all([loadAdmins(), reloadCandidates()]);
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not change role.'));
        } finally {
            setBusyId(null);
        }
    };

    const nonAdminCandidates = candidates.filter((c) => {
        const em = c.email?.toLowerCase();
        if (em === 'anibrikamark@gmail.com') return false;
        if (admins.some((a) => a.email?.toLowerCase() === em)) return false;
        if (candSearch.trim()) {
            const q = candSearch.toLowerCase();
            return c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || (c.schoolName || '').toLowerCase().includes(q);
        }
        return true;
    });

    return (
        <div className="space-y-6">
            {/* Super Admin Status Banner */}
            <div className="rounded-2xl border-2 border-amber-300 bg-linear-to-r from-amber-50/80 via-indigo-50/30 to-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm ring-4 ring-amber-100">
                            <Crown size={24} />
                        </span>
                        <div>
                            <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-lg font-bold text-slate-900">Mark Anibrika</h2>
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-0.5 text-xs font-bold text-amber-900 border border-amber-200 shadow-2xs">
                                    <Crown size={12} className="text-amber-600" />
                                    Primary Super Admin
                                </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-600">
                                <strong>anibrikamark@gmail.com</strong> &middot; Deputy Director (DD) &middot; Greater Accra
                            </p>
                            <p className="mt-1 text-[11px] text-slate-500">
                                Protected Primary Super Administrator with exclusive authority to appoint, promote, or revoke Quiz Admins and Editors.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={loadAdmins}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#364c83] hover:text-[#364c83] shadow-xs"
                    >
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                        <span>Refresh Staff List</span>
                    </button>
                </div>
            </div>

            {/* Current Staff & Assigned Roles Table */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="border-b border-slate-100 bg-slate-50/70 p-4 sm:flex sm:items-center sm:justify-between">
                    <div>
                        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                            <ShieldCheck size={16} className="text-[#364c83]" />
                            Authorized Admins &amp; Editors
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                            Users with privileged administrative or quiz editing access across ExamHub.
                        </p>
                    </div>
                    <span className="mt-2 inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-[#364c83] sm:mt-0">
                        {admins.length} Staff Member{admins.length === 1 ? '' : 's'}
                    </span>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] text-left text-sm">
                        <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] uppercase tracking-wider text-slate-500">
                                <th className="py-3 px-4 font-semibold">User</th>
                                <th className="py-3 px-3 font-semibold">Email</th>
                                <th className="py-3 px-3 font-semibold">Privilege Level</th>
                                <th className="py-3 px-3 font-semibold">Appointed Date</th>
                                <th className="py-3 px-4 font-semibold text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {admins.map((adm) => {
                                const isMark = adm.isPrimarySuperAdmin || adm.email?.toLowerCase() === 'anibrikamark@gmail.com';
                                const isBusy = busyId === adm.id;

                                return (
                                    <tr key={adm.id} className="transition hover:bg-slate-50/60">
                                        <td className="py-3 px-4">
                                            <div className="font-semibold text-slate-900">{adm.name}</div>
                                            {adm.promotionRank && (
                                                <div className="text-[11px] text-slate-500">{adm.promotionRank}</div>
                                            )}
                                        </td>
                                        <td className="py-3 px-3 text-xs text-slate-600">
                                            {adm.email}
                                        </td>
                                        <td className="py-3 px-3">
                                            {isMark ? (
                                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900 border border-amber-200">
                                                    <Crown size={12} className="text-amber-600" />
                                                    Super Admin
                                                </span>
                                            ) : adm.role === 'admin' ? (
                                                <span className="inline-flex items-center gap-1 rounded bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-900 border border-indigo-200">
                                                    <ShieldCheck size={12} className="text-[#364c83]" />
                                                    Quiz Admin
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 rounded bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-900 border border-purple-200">
                                                    <Pencil size={12} className="text-purple-600" />
                                                    Quiz Editor
                                                </span>
                                            )}
                                        </td>
                                        <td className="py-3 px-3 text-xs text-slate-500">
                                            {adm.createdAt ? new Date(adm.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Primary Lead'}
                                        </td>
                                        <td className="py-3 px-4 text-right">
                                            {isMark ? (
                                                <span className="text-[11px] font-semibold text-amber-700">Permanent Protected</span>
                                            ) : (
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {adm.role === 'editor' ? (
                                                        <button
                                                            type="button"
                                                            disabled={isBusy}
                                                            onClick={() => handleQuickRoleChange(adm, 'admin')}
                                                            className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-[#364c83] hover:bg-indigo-100 transition"
                                                            title="Upgrade to Quiz Admin (Full Admin Privileges)"
                                                        >
                                                            Promote to Admin
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled={isBusy}
                                                            onClick={() => handleQuickRoleChange(adm, 'editor')}
                                                            className="rounded-md border border-purple-200 bg-purple-50 px-2.5 py-1 text-xs font-semibold text-purple-700 hover:bg-purple-100 transition"
                                                            title="Set role to Quiz Editor"
                                                        >
                                                            Set to Editor
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        disabled={isBusy}
                                                        onClick={() => handleRevokeRole(adm)}
                                                        className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition"
                                                        title="Revoke all administrative access"
                                                    >
                                                        {isBusy ? <Loader2 size={13} className="animate-spin" /> : 'Revoke'}
                                                    </button>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Two Action Panels: Promote Existing Candidate vs Create New Staff */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Panel 1: Promote Registered Candidate */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83]">
                            <UserCheck size={18} />
                        </span>
                        <div>
                            <h3 className="text-sm font-bold text-slate-900">Promote Registered Candidate</h3>
                            <p className="text-xs text-slate-500">
                                Select an existing candidate from ExamHub and elevate them to Quiz Admin or Quiz Editor.
                            </p>
                        </div>
                    </div>

                    <form onSubmit={handlePromoteCandidate} className="mt-4 space-y-4">
                        <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                                Search Candidate Name or Email
                            </label>
                            <div className="relative">
                                <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                                <input
                                    type="text"
                                    value={candSearch}
                                    onChange={(e) => setCandSearch(e.target.value)}
                                    placeholder="Type name, email, or school to filter..."
                                    className="input pl-8 text-xs"
                                />
                            </div>
                        </div>

                        <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                                Choose Candidate ({nonAdminCandidates.length} available)
                            </label>
                            <select
                                value={selectedCandEmail}
                                onChange={(e) => setSelectedCandEmail(e.target.value)}
                                className="input text-xs"
                                required
                            >
                                <option value="">-- Select a registered candidate --</option>
                                {nonAdminCandidates.map((c) => (
                                    <option key={c.id} value={c.email}>
                                        {c.name} ({c.email}) {c.promotionRank ? `· ${c.promotionRank}` : c.schoolName ? `· ${c.schoolName}` : ''}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                                Role to Assign
                            </label>
                            <div className="grid grid-cols-2 gap-3">
                                <label
                                    className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition ${
                                        promoteRole === 'admin'
                                            ? 'border-[#364c83] bg-indigo-50/40 ring-1 ring-[#364c83]'
                                            : 'border-slate-200 bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="promoteRole"
                                        checked={promoteRole === 'admin'}
                                        onChange={() => setPromoteRole('admin')}
                                        className="mt-0.5 accent-[#364c83]"
                                    />
                                    <div>
                                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1">
                                            <ShieldCheck size={12} className="text-[#364c83]" />
                                            Quiz Admin
                                        </div>
                                        <p className="mt-0.5 text-[11px] text-slate-500 leading-tight">
                                            Can manage subjects, questions, timers, and view full exam records.
                                        </p>
                                    </div>
                                </label>

                                <label
                                    className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition ${
                                        promoteRole === 'editor'
                                            ? 'border-purple-600 bg-purple-50/40 ring-1 ring-purple-600'
                                            : 'border-slate-200 bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="promoteRole"
                                        checked={promoteRole === 'editor'}
                                        onChange={() => setPromoteRole('editor')}
                                        className="mt-0.5 accent-purple-600"
                                    />
                                    <div>
                                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1">
                                            <Pencil size={12} className="text-purple-600" />
                                            Quiz Editor
                                        </div>
                                        <p className="mt-0.5 text-[11px] text-slate-500 leading-tight">
                                            Can create, edit, audit questions, and bulk import exam questions.
                                        </p>
                                    </div>
                                </label>
                            </div>
                        </div>

                        <button
                            type="submit"
                            disabled={promoting || !selectedCandEmail}
                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#364c83] py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#1f2d57] disabled:opacity-50 transition"
                        >
                            {promoting ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                            <span>Promote Selected Candidate</span>
                        </button>
                    </form>
                </div>

                {/* Panel 2: Directly Create New Staff Account */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                            <UserPlus size={18} />
                        </span>
                        <div>
                            <h3 className="text-sm font-bold text-slate-900">Create New Staff Account</h3>
                            <p className="text-xs text-slate-500">
                                Provision a new account directly with designated Quiz Admin or Editor credentials.
                            </p>
                        </div>
                    </div>

                    <form onSubmit={handleCreateStaff} className="mt-4 space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    Full Name *
                                </label>
                                <input
                                    type="text"
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                    placeholder="e.g. Samuel Boateng"
                                    className="input text-xs"
                                    required
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    Email Address *
                                </label>
                                <input
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder="e.g. sboateng@ges.gov.gh"
                                    className="input text-xs"
                                    required
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    Phone Number (Optional)
                                </label>
                                <input
                                    type="tel"
                                    value={phone}
                                    onChange={(e) => setPhone(e.target.value)}
                                    placeholder="0244000000"
                                    className="input text-xs"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                    Password *
                                </label>
                                <input
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="At least 6 characters"
                                    className="input text-xs"
                                    required
                                />
                            </div>
                        </div>

                        <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                                Staff Role
                            </label>
                            <div className="grid grid-cols-2 gap-3">
                                <label
                                    className={`flex items-center gap-2 rounded-lg border p-2.5 cursor-pointer text-xs font-semibold transition ${
                                        role === 'admin'
                                            ? 'border-[#364c83] bg-indigo-50/50 text-[#364c83]'
                                            : 'border-slate-200 text-slate-700'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="newStaffRole"
                                        checked={role === 'admin'}
                                        onChange={() => setRole('admin')}
                                        className="accent-[#364c83]"
                                    />
                                    <span>Quiz Admin</span>
                                </label>
                                <label
                                    className={`flex items-center gap-2 rounded-lg border p-2.5 cursor-pointer text-xs font-semibold transition ${
                                        role === 'editor'
                                            ? 'border-purple-600 bg-purple-50/50 text-purple-700'
                                            : 'border-slate-200 text-slate-700'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="newStaffRole"
                                        checked={role === 'editor'}
                                        onChange={() => setRole('editor')}
                                        className="accent-purple-600"
                                    />
                                    <span>Quiz Editor</span>
                                </label>
                            </div>
                        </div>

                        <button
                            type="submit"
                            disabled={creating || !name.trim() || !email.trim() || !password.trim()}
                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50 transition"
                        >
                            {creating ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />}
                            <span>Create Staff Account</span>
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}

function SubjectsAdmin({
    code,
    subjects,
    questions,
    setSubjects,
    reloadSubjects,
    reloadQuestions,
    flash,
}: {
    code: string;
    subjects: Subject[];
    questions: AdminQ[];
    setSubjects: React.Dispatch<React.SetStateAction<Subject[]>>;
    reloadSubjects: () => Promise<void>;
    reloadQuestions: () => Promise<void>;
    flash: Flash;
}) {
    const [selectedCat, setSelectedCat] = useState<string>('basic');
    const [name, setName] = useState('');
    const [adding, setAdding] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [search, setSearch] = useState('');

    const activeCatMeta = SUBJECT_CATEGORIES.find((c) => c.slug === selectedCat) || SUBJECT_CATEGORIES[0];

    const handleRefresh = async () => {
        setRefreshing(true);
        try {
            await reloadSubjects();
            flash(true, 'Subjects reloaded from server.');
        } catch (err) {
            flash(false, errMsg(err, 'Failed to reload subjects.'));
        } finally {
            setRefreshing(false);
        }
    };

    const add = async (e: FormEvent) => {
        e.preventDefault();
        const n = name.trim();
        if (!n) return;
        setAdding(true);
        try {
            const res = await api.post('/api/admin/subjects', {
                passcode: code,
                name: n,
                category: selectedCat,
            });
            setName('');
            const addedSub: Subject =
                res.data && res.data.id
                    ? res.data
                    : { id: 'subj-' + Date.now(), name: n, categories: [selectedCat] };
            setSubjects((prev) => {
                const filtered = prev.filter((s) => s.id !== addedSub.id && s.name.toLowerCase() !== addedSub.name.toLowerCase());
                return [...filtered, addedSub].sort((a, b) => a.name.localeCompare(b.name));
            });
            flash(true, `"${n}" added to ${activeCatMeta.label}.`);
            emitSystemSync('subjects');
            await reloadSubjects();
            if (res.data?.id) {
                reloadQuestions();
            }
        } catch (e2) {
            flash(false, errMsg(e2, 'Could not add subject.'));
        } finally {
            setAdding(false);
        }
    };

    const toggleCategoryForSubject = async (s: Subject, catSlug: string) => {
        const current = getEffectiveSubjectCategories(s);
        const next = current.includes(catSlug)
            ? current.filter((c) => c !== catSlug)
            : [...current, catSlug];
        if (next.length === 0) {
            flash(false, 'A subject must belong to at least one exam category (or delete it instead).');
            return;
        }
        try {
            await api.post(`/api/admin/subjects/${encodeURIComponent(s.id)}/categories`, {
                passcode: code,
                categories: next,
            });
            setSubjects((prev) => prev.map((item) => (item.id === s.id ? { ...item, categories: next } : item)));
            emitSystemSync('subjects');
            flash(true, `Updated exam categories for "${s.name}".`);
        } catch (e2) {
            flash(false, errMsg(e2, 'Could not update subject categories.'));
        }
    };

    const remove = async (s: Subject) => {
        const n = questions.filter((q) => q.subjectId === s.id).length;
        if (!window.confirm(`Delete "${s.name}" and its ${n} question(s)? This cannot be undone.`)) return;
        try {
            setSubjects((prev) => prev.filter((item) => item.id !== s.id));
            await api.post(`/api/admin/subjects/${s.id}/delete`, { passcode: code });
            await Promise.all([reloadSubjects(), reloadQuestions()]);
            flash(true, `"${s.name}" deleted.`);
        } catch (e2) {
            await reloadSubjects();
            flash(false, errMsg(e2, 'Could not delete subject.'));
        }
    };

    const categorySubjects = useMemo(() => {
        return subjects.filter((s) => subjectBelongsToTrack(s, selectedCat));
    }, [subjects, selectedCat]);

    const filteredSubjects = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return categorySubjects;
        return categorySubjects.filter((s) => s.name.toLowerCase().includes(q));
    }, [categorySubjects, search]);

    return (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                        Category-Scoped Subjects ({categorySubjects.length} in {activeCatMeta.label})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Create and allocate subjects directly inside each exam category to avoid mixing subjects across tracks.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={refreshing}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition"
                    title="Reload subjects from server"
                >
                    <RotateCcw size={12} className={refreshing ? 'animate-spin text-[#364c83]' : ''} />
                    {refreshing ? 'Refreshing...' : 'Refresh'}
                </button>
            </div>

            {/* Exam Category Selector Tabs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {SUBJECT_CATEGORIES.map((cat) => {
                    const active = selectedCat === cat.slug;
                    const cnt = subjects.filter((s) => subjectBelongsToTrack(s, cat.slug)).length;
                    return (
                        <button
                            key={cat.slug}
                            type="button"
                            onClick={() => setSelectedCat(cat.slug)}
                            className={`rounded-xl border p-3 text-left transition ${
                                active
                                    ? 'border-[#364c83] bg-indigo-50/70 ring-1 ring-[#364c83]'
                                    : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                            }`}
                        >
                            <div className={`text-xs font-bold ${active ? 'text-[#364c83]' : 'text-slate-800'}`}>{cat.label}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                                {cnt} subject{cnt === 1 ? '' : 's'}
                            </div>
                        </button>
                    );
                })}
            </div>

            <form onSubmit={add} className="flex gap-2">
                <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={`Add a new subject inside ${activeCatMeta.label}...`}
                    className="input flex-1"
                />
                <button
                    type="submit"
                    disabled={adding || !name.trim()}
                    className="flex items-center gap-1.5 rounded-lg bg-[#364c83] px-3.5 text-sm font-medium text-white hover:bg-[#1f2d57] disabled:opacity-50 transition"
                >
                    {adding ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
                    Add to {activeCatMeta.label.split(' ')[0]}
                </button>
            </form>

            {categorySubjects.length > 5 && (
                <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={`Filter subjects in ${activeCatMeta.label}...`}
                        className="input pl-8 py-1.5 text-xs w-full"
                    />
                </div>
            )}

            <div className="divide-y divide-slate-100">
                {filteredSubjects.map((s) => {
                    const catQCount = questions.filter(
                        (q) => q.subjectId === s.id && belongsToCategory(q.level, activeCatMeta.trackCode)
                    ).length;
                    const effCats = getEffectiveSubjectCategories(s);
                    return (
                        <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                            <span className="flex items-center gap-2.5 text-sm font-medium text-slate-900">
                                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83]">
                                    <SubjectIcon name={s.name} size={16} />
                                </span>
                                <div>
                                    <div className="font-semibold text-slate-900">{s.name}</div>
                                    <div className="text-[11px] text-slate-400">{catQCount} questions in {activeCatMeta.label}</div>
                                </div>
                            </span>

                            <div className="flex flex-wrap items-center gap-1.5">
                                {SUBJECT_CATEGORIES.map((cat) => {
                                    const has = effCats.includes(cat.slug);
                                    return (
                                        <button
                                            key={cat.slug}
                                            type="button"
                                            onClick={() => toggleCategoryForSubject(s, cat.slug)}
                                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold border transition ${
                                                has
                                                    ? 'bg-indigo-100 text-[#364c83] border-indigo-200'
                                                    : 'bg-white text-slate-400 border-slate-200 hover:text-slate-600'
                                            }`}
                                            title={`Click to ${has ? 'remove from' : 'assign to'} ${cat.label}`}
                                        >
                                            {cat.slug === 'basic' ? 'BECE' : cat.slug === 'shs' ? 'WASSCE' : cat.slug === 'gtle' ? 'GTLE' : 'GES'}
                                        </button>
                                    );
                                })}
                                <button
                                    type="button"
                                    onClick={() => remove(s)}
                                    className="ml-1 rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                    aria-label={`Delete ${s.name}`}
                                >
                                    <Trash2 size={15} />
                                </button>
                            </div>
                        </div>
                    );
                })}
                {filteredSubjects.length === 0 && (
                    <p className="py-4 text-sm text-slate-400">
                        No subjects allocated to {activeCatMeta.label} yet. Use the input above to create one inside this category.
                    </p>
                )}
            </div>
        </section>
    );
}

function belongsToCategory(qLevel: Level, trackCode: string | null): boolean {
    const s = String(qLevel ?? '').trim().toUpperCase();
    if (trackCode === null) {
        return (typeof qLevel === 'number' && SCHOOL_LEVELS.includes(qLevel)) || s === 'BECE' || s === 'BASIC';
    }
    if (trackCode === 'SHS') {
        return SHS_LEVELS.some((l) => l.toUpperCase() === s) || s === 'SHS' || s === 'WASSCE';
    }
    return qLevel === trackCode || s === String(trackCode ?? '').trim().toUpperCase();
}

function QuestionsAdmin({
    code,
    token,
    subjects,
    questions,
    setQuestions,
    reload,
    flash,
}: {
    code: string;
    token?: string;
    subjects: Subject[];
    questions: AdminQ[];
    setQuestions?: React.Dispatch<React.SetStateAction<AdminQ[]>>;
    reload: () => Promise<void>;
    flash: Flash;
}) {
    const [selectedTrackSlug, setSelectedTrackSlug] = useState<string | null>(null);
    const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);

    // Add question form state
    const [subjectId, setSubjectId] = useState('');
    const [level, setLevel] = useState<Level>(4);
    const [year, setYear] = useState('');
    const [category, setCategory] = useState('');
    const [text, setText] = useState('');
    const [options, setOptions] = useState(['', '', '', '']);
    const [correct, setCorrect] = useState(0);
    const [explanation, setExplanation] = useState('');
    const [passageType, setPassageType] = useState<'passage' | 'story' | 'poem'>('passage');
    const [passageTitle, setPassageTitle] = useState('');
    const [passage, setPassage] = useState('');
    const [saving, setSaving] = useState(false);

    // Filter state inside a subject portal (for Basic 4-9 or SHS 1-3 class levels)
    const [fLevel, setFLevel] = useState<'all' | Level>('all');

    // Edit / Update existing question state
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editSubjectId, setEditSubjectId] = useState('');
    const [editLevel, setEditLevel] = useState<Level>(4);
    const [editYear, setEditYear] = useState('');
    const [editCategory, setEditCategory] = useState('');
    const [editText, setEditText] = useState('');
    const [editOptions, setEditOptions] = useState(['', '', '', '']);
    const [editCorrect, setEditCorrect] = useState(0);
    const [editExplanation, setEditExplanation] = useState('');
    const [editPassageType, setEditPassageType] = useState<'passage' | 'story' | 'poem'>('passage');
    const [editPassageTitle, setEditPassageTitle] = useState('');
    const [editPassage, setEditPassage] = useState('');
    const [updating, setUpdating] = useState(false);
    const [lastUpdatedNotice, setLastUpdatedNotice] = useState<string | null>(null);

    // Bulk template & file upload state
    const [uploadingBulk, setUploadingBulk] = useState(false);
    const [dragOverBulk, setDragOverBulk] = useState(false);
    const [bulkNotice, setBulkNotice] = useState<{ ok: boolean; msg: string } | null>(null);

    // AI Question Audit & Fix state
    const [auditingQuestion, setAuditingQuestion] = useState<AdminQ | null>(null);
    const [auditLoading, setAuditLoading] = useState(false);
    const [auditResult, setAuditResult] = useState<{
        hasIssue: boolean;
        issueSummary: string;
        fix: {
            correctedOptions: string[];
            correctIndex: number;
            explanation: string;
        };
    } | null>(null);
    const [auditEditableText, setAuditEditableText] = useState('');
    const [auditEditableOptions, setAuditEditableOptions] = useState<string[]>(['', '', '', '']);
    const [auditEditableCorrect, setAuditEditableCorrect] = useState(0);
    const [auditEditableExplanation, setAuditEditableExplanation] = useState('');
    const [applyingFix, setApplyingFix] = useState(false);
    const [filterIssuesOnly, setFilterIssuesOnly] = useState(false);
    const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
    const [bulkDeleting, setBulkDeleting] = useState(false);

    useEffect(() => {
        setSelectedQuestionIds([]);
    }, [selectedTrackSlug, selectedSubjectId, fLevel, filterIssuesOnly]);

    const authPasscode = code || token || (typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) || '' : '');

    // Duplicate question text map across questions bank
    const duplicateTextSet = useMemo(() => {
        const counts = new Map<string, number>();
        questions.forEach((q) => {
            const norm = (q.text || '').trim().toLowerCase().replace(/\s+/g, ' ');
            if (norm.length > 5) {
                counts.set(norm, (counts.get(norm) || 0) + 1);
            }
        });
        const dupes = new Set<string>();
        counts.forEach((cnt, txt) => {
            if (cnt > 1) dupes.add(txt);
        });
        return dupes;
    }, [questions]);

    const getQuestionIssue = (q: AdminQ) => {
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        if (rawOpts.length !== 4) {
            return 'Question does not have 4 options';
        }
        const opts = rawOpts.map((o) => (o || '').trim().toLowerCase()).filter(Boolean);
        const set = new Set(opts);
        if (set.size < opts.length) {
            return 'Duplicate options detected';
        }
        if (rawOpts.some((o) => !o || !o.trim())) {
            return 'Blank option(s)';
        }
        const norm = (q.text || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (duplicateTextSet.has(norm)) {
            return 'Duplicate question in bank (identical text found)';
        }
        return null;
    };

    const handleAuditQuestion = async (q: AdminQ) => {
        setAuditingQuestion(q);
        setAuditLoading(true);
        setAuditResult(null);
        setAuditEditableText(q.text);
        setAuditEditableOptions(Array.isArray(q.options) ? [...q.options] : ['', '', '', '']);
        setAuditEditableCorrect(q.correctIndex);
        setAuditEditableExplanation(q.explanation || '');

        try {
            const matchedSubj = subjects.find((s) => s.id === q.subjectId);
            const currentSubjName = matchedSubj?.name || '';
            const res = await api.post('/api/ai/audit-question', {
                passcode: authPasscode,
                question: {
                    ...q,
                    subjectName: currentSubjName,
                },
                subjectName: currentSubjName,
                level: q.level,
            });
            if (res.data?.ok) {
                setAuditResult(res.data);
                if (res.data.fix) {
                    if (res.data.fix.correctedOptions && res.data.fix.correctedOptions.length === 4) {
                        setAuditEditableOptions([...res.data.fix.correctedOptions]);
                    }
                    if (typeof res.data.fix.correctIndex === 'number') {
                        setAuditEditableCorrect(res.data.fix.correctIndex);
                    }
                    if (res.data.fix.explanation) {
                        setAuditEditableExplanation(res.data.fix.explanation);
                    }
                }
            } else {
                flash(false, res.data?.error || 'Could not audit question with AI.');
            }
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not audit question with AI.'));
        } finally {
            setAuditLoading(false);
        }
    };

    const resetToOriginal = () => {
        if (!auditingQuestion) return;
        setAuditEditableText(auditingQuestion.text);
        setAuditEditableOptions(Array.isArray(auditingQuestion.options) ? [...auditingQuestion.options] : ['', '', '', '']);
        setAuditEditableCorrect(auditingQuestion.correctIndex);
        setAuditEditableExplanation(auditingQuestion.explanation || '');
        flash(true, 'Restored original question text and options.');
    };

    const applyAuditFix = async () => {
        if (!auditingQuestion) return;

        const trimmedText = auditEditableText.trim();
        if (!trimmedText) {
            flash(false, 'Question text cannot be blank.');
            return;
        }

        const trimmedOpts = auditEditableOptions.map((o) => o.trim());
        if (trimmedOpts.length !== 4 || trimmedOpts.some((o) => !o)) {
            flash(false, 'All 4 options must be filled in with non-empty text.');
            return;
        }

        const lowerOpts = trimmedOpts.map((o) => o.toLowerCase());
        const unique = new Set(lowerOpts);
        if (unique.size < lowerOpts.length) {
            flash(false, 'Duplicate options detected. All 4 choices must be distinct.');
            return;
        }

        if (lowerOpts.some((o) => /none\s+of\s+the\s+above|all\s+of\s+the\s+above/i.test(o))) {
            flash(false, "Syllabus standards require 4 realistic, distinct distractors. Please replace 'None of the above' or 'All of the above' before saving.");
            return;
        }

        setApplyingFix(true);
        try {
            const res = await api.post('/api/ai/apply-fix', {
                passcode: authPasscode,
                questionId: auditingQuestion.id,
                fixed: {
                    text: trimmedText,
                    options: trimmedOpts,
                    correctIndex: auditEditableCorrect,
                    explanation: auditEditableExplanation.trim(),
                },
            });
            if (res.data?.ok) {
                if (setQuestions) {
                    setQuestions((prev) =>
                        prev.map((item) =>
                            item.id === auditingQuestion.id
                                ? {
                                      ...item,
                                      text: trimmedText,
                                      options: trimmedOpts,
                                      correctIndex: auditEditableCorrect,
                                      explanation: auditEditableExplanation.trim(),
                                  }
                                : item
                        )
                    );
                }
                flash(true, 'Question duplicate options successfully resolved and saved to database!');
                setLastUpdatedNotice(`Question "${trimmedText.slice(0, 45)}..." was successfully resolved.`);
                setAuditingQuestion(null);
                setAuditResult(null);
                await reload();
            } else {
                flash(false, res.data?.error || 'Could not save question fix.');
            }
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not save question fix.'));
        } finally {
            setApplyingFix(false);
        }
    };

    useEffect(() => {
        if (!subjectId && subjects.length > 0) setSubjectId(subjects[0].id);
    }, [subjects, subjectId]);

    const activeTrack = TRACKS.find((t) => t.slug === selectedTrackSlug) || null;
    const isGesPromoPortal = activeTrack?.code === 'GES-PROMO';
    const portalItems = isGesPromoPortal
        ? [
              ...PROMOTION_RANK_ITEMS,
              ...subjects.filter((s) => Array.isArray(s.categories) && s.categories.map(normalizeTrackSlug).includes('ges-promotion')),
          ]
        : activeTrack
        ? subjects.filter((s) => subjectBelongsToTrack(s, activeTrack.slug))
        : subjects;
    const itemSingularLabel = isGesPromoPortal ? 'Promotion Rank' : 'Subject';
    const itemPluralLabel = isGesPromoPortal ? 'Promotion Ranks' : 'Subjects';
    const activeSubject = portalItems.find((s) => s.id === selectedSubjectId) || null;

    const openTrackSubjects = (slug: string) => {
        const track = TRACKS.find((t) => t.slug === slug);
        if (!track) return;
        setSelectedTrackSlug(slug);
        setSelectedSubjectId(null);
        setEditingId(null);
        setBulkNotice(null);
        if (track.code === null) {
            setLevel(4);
            setFLevel('all');
        } else if (track.code === 'SHS') {
            setLevel('SHS 1');
            setFLevel('all');
        } else {
            setLevel(track.code);
            setFLevel(track.code);
        }
    };

    const openSubjectPortal = (subjId: string) => {
        setSelectedSubjectId(subjId);
        setSubjectId(subjId);
        setEditingId(null);
        setBulkNotice(null);
        if (activeTrack) {
            if (activeTrack.code === null) {
                setLevel(4);
                setFLevel(4);
            } else if (activeTrack.code === 'SHS') {
                setLevel('SHS 1');
                setFLevel('SHS 1');
            } else {
                setLevel(activeTrack.code);
                setFLevel(activeTrack.code);
            }
        }
    };

    const downloadBlankTemplate = (format: 'word' | 'csv' | 'json') => {
        if (!activeTrack || !activeSubject) return;
        const safeSubj = activeSubject.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
        const safeTrack = activeTrack.label.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
        const lvlDisplay = levelLabel(level);

        const triggerDownload = (content: string, mime: string, ext: string) => {
            const blob = new Blob([content], { type: mime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `ExamHub_${safeTrack}_${safeSubj}_Template.${ext}`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        };

        if (isGesPromoPortal) {
            const rankCode = PROMOTION_RANK_CODE_BY_ID[activeSubject.id] || 'AD_II';

            if (format === 'json') {
                const sample = [
                    {
                        year: '2021 December',
                        rank: rankCode,
                        category: 'Educational Law & Policy',
                        question: 'Under Act 1023, which body is legally empowered to license professional teachers in Ghana?',
                        options: [
                            'National Council for Curriculum and Assessment (NaCCA)',
                            'National Teaching Council (NTC)',
                            'National Inspectorate Authority (NaSIA)',
                            'Ghana Education Service Council (GESC)',
                        ],
                        correctAnswer: 'B',
                        explanation: 'Act 1023 established the NTC to regulate and issue teaching licenses in Ghana.',
                    },
                    {
                        year: '2022 February',
                        rank: rankCode,
                        category: 'School Management & Administration',
                        question: `Sample second question for ${activeSubject.name}?`,
                        options: ['First choice', 'Second choice', 'Third choice', 'Fourth choice'],
                        correctAnswer: 'A',
                        explanation: 'Optional explanation for question 2.',
                    },
                ];
                triggerDownload(JSON.stringify(sample, null, 2), 'application/json;charset=utf-8', 'json');
                return;
            }

            if (format === 'csv') {
                const rows = [
                    ['Year', 'Rank', 'Category', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Explanation'],
                    [
                        '2021 December',
                        rankCode,
                        'Educational Law & Policy',
                        'Under Act 1023, which body is legally empowered to license professional teachers in Ghana?',
                        'National Council for Curriculum and Assessment (NaCCA)',
                        'National Teaching Council (NTC)',
                        'National Inspectorate Authority (NaSIA)',
                        'Ghana Education Service Council (GESC)',
                        'B',
                        'Act 1023 established the NTC to regulate and issue teaching licenses in Ghana.',
                    ],
                    [
                        '2022 February',
                        rankCode,
                        'School Management & Administration',
                        `Sample second question for ${activeSubject.name}?`,
                        'First choice',
                        'Second choice',
                        'Third choice',
                        'Fourth choice',
                        'A',
                        'Optional explanation for question 2.',
                    ],
                ];
                const csvText =
                    '\uFEFF' +
                    rows
                        .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
                        .join('\r\n');
                triggerDownload(csvText, 'text/csv;charset=utf-8', 'csv');
                return;
            }

            // Word (.doc / .txt) template exactly matching user specification
            const wordContent = [
                'Instructions for Administrators:',
                '1. Fill in your questions following the structured blocks below.',
                '2. Separate each question with three dashes: ---',
                '3. Valid Ranks: AD_II (Assistant Director II), AD_I (Assistant Director I), DD (Deputy Director), DIR_II (Director II), DIR_I (Director I).',
                '4. Correct choices: A, B, C, or D.',
                '',
                '---',
                'Year: 2021 December',
                `Rank: ${rankCode}`,
                'Category: Educational Law & Policy',
                'Question: Under Act 1023, which body is legally empowered to license professional teachers in Ghana?',
                'A) National Council for Curriculum and Assessment (NaCCA)',
                'B) National Teaching Council (NTC)',
                'C) National Inspectorate Authority (NaSIA)',
                'D) Ghana Education Service Council (GESC)',
                'Correct: B',
                'Explanation: Act 1023 established the NTC to regulate and issue teaching licenses in Ghana.',
                '',
                '---',
                'Year: 2022 February',
                `Rank: ${rankCode}`,
                'Category: School Management & Administration',
                `Question: Sample second question for ${activeSubject.name}?`,
                'A) First choice',
                'B) Second choice',
                'C) Third choice',
                'D) Fourth choice',
                'Correct: A',
                'Explanation: Optional explanation for question 2.',
                '',
            ].join('\r\n');

            triggerDownload(wordContent, 'application/msword;charset=utf-8', 'doc');
            return;
        }

        if (format === 'json') {
            const sample = [
                {
                    question: `Sample ${activeSubject.name} (${lvlDisplay}) Question 1: Replace this with your question text?`,
                    options: ['Option A text', 'Option B text', 'Option C text', 'Option D text'],
                    correctAnswer: 'B',
                    explanation: 'Optional explanation shown to the candidate after submitting the exam.',
                    level: String(level),
                    passageType: 'passage',
                    passageTitle: 'Optional Passage / Story / Poem Title',
                    passage: 'Optional reading passage, story, or poem text. Repeat the same Passage Title & Passage on all questions (e.g. 4 questions) belonging to it.',
                },
                {
                    question: `Sample ${activeSubject.name} (${lvlDisplay}) Question 2: Replace this with your second question?`,
                    options: ['First choice', 'Second choice', 'Third choice', 'Fourth choice'],
                    correctAnswer: 'A',
                    explanation: 'Optional explanation for question 2.',
                    level: String(level),
                    passageType: 'passage',
                    passageTitle: 'Optional Passage / Story / Poem Title',
                    passage: 'Optional reading passage, story, or poem text. Repeat the same Passage Title & Passage on all questions (e.g. 4 questions) belonging to it.',
                },
            ];
            triggerDownload(JSON.stringify(sample, null, 2), 'application/json;charset=utf-8', 'json');
            return;
        }

        if (format === 'csv') {
            const isEnglishTemplate = activeSubject.name.toLowerCase().includes('english');
            const samplePassageTitle = isEnglishTemplate ? 'The Wise Farmer' : '';
            const samplePassage = isEnglishTemplate
                ? 'Kofi woke up early every morning to tend his maize farm before the sun grew hot. Because he worked steadily each day, his harvest was always plentiful.'
                : '';
            const rows = [
                ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Explanation', 'Level', 'Passage Type', 'Passage Title', 'Passage / Story / Poem'],
                [
                    isEnglishTemplate
                        ? 'Why did Kofi wake up early every morning?'
                        : `Sample ${activeSubject.name} (${lvlDisplay}) Question 1: Replace with your question?`,
                    isEnglishTemplate ? 'To travel to the city' : 'Option A text',
                    isEnglishTemplate ? 'To tend his maize farm before it got hot' : 'Option B text',
                    isEnglishTemplate ? 'To visit his friends' : 'Option C text',
                    isEnglishTemplate ? 'To sell firewood' : 'Option D text',
                    'B',
                    'Optional explanation for question 1',
                    String(level),
                    isEnglishTemplate ? 'story' : '',
                    samplePassageTitle,
                    samplePassage,
                ],
                [
                    isEnglishTemplate
                        ? 'What was the result of Kofi working steadily each day?'
                        : `Sample ${activeSubject.name} (${lvlDisplay}) Question 2: Replace with your second question?`,
                    isEnglishTemplate ? 'His harvest was always plentiful' : 'First choice',
                    isEnglishTemplate ? 'He lost his tools' : 'Second choice',
                    isEnglishTemplate ? 'The rain stopped falling' : 'Third choice',
                    isEnglishTemplate ? 'His farm dried up' : 'Fourth choice',
                    'A',
                    'Optional explanation for question 2',
                    String(level),
                    isEnglishTemplate ? 'story' : '',
                    samplePassageTitle,
                    samplePassage,
                ],
            ];
            const csvText =
                '\uFEFF' +
                rows
                    .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
                    .join('\r\n');
            triggerDownload(csvText, 'text/csv;charset=utf-8', 'csv');
            return;
        }

        // Word (.doc) template with clean --- separators
        const wordContent = [
            `Instructions for Administrators:`,
            `1. Fill in your questions following the structured blocks below.`,
            `2. Separate each question with three dashes: ---`,
            `3. Correct choices: A, B, C, or D.`,
            ``,
            `---`,
            `Question: Sample ${activeSubject.name} (${lvlDisplay}) question — replace this line with your first question?`,
            `A) Option A text`,
            `B) Option B text`,
            `C) Option C text`,
            `D) Option D text`,
            `Correct: B`,
            `Explanation: Optional explanation shown after the exam.`,
            `Level: ${lvlDisplay}`,
            ``,
            `---`,
            `Question: Sample ${activeSubject.name} (${lvlDisplay}) question — replace this line with your second question?`,
            `A) First choice`,
            `B) Second choice`,
            `C) Third choice`,
            `D) Fourth choice`,
            `Correct: A`,
            `Explanation: Optional explanation for question 2.`,
            `Level: ${lvlDisplay}`,
            ``,
        ].join('\r\n');

        triggerDownload(wordContent, 'application/msword;charset=utf-8', 'doc');
    };

    const handleBulkFileUpload = async (file: File | null | undefined) => {
        if (!file || !activeSubject) return;
        setUploadingBulk(true);
        setBulkNotice(null);
        try {
            const fileBase64 = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => {
                    const res = String(reader.result || '');
                    const commaIdx = res.indexOf(',');
                    resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
                };
                reader.onerror = () => reject(new Error('Could not read the selected file.'));
                reader.readAsDataURL(file);
            });

            const res = await api.post('/api/admin/questions/bulk', {
                passcode: authPasscode,
                subjectId: activeSubject.id,
                level,
                fileName: file.name,
                fileBase64,
            });
            const count = Number(res.data?.imported || 0);
            const updatedCount = Number(res.data?.updated || 0);
            const skipOpts = Number(res.data?.skippedDuplicateOptions || 0);
            const skipQs = Number(res.data?.skippedDuplicateQuestions || 0);
            await reload();
            const extraParts: string[] = [];
            if (updatedCount > 0) extraParts.push(`${updatedCount} existing question${updatedCount === 1 ? '' : 's'} updated with passage`);
            if (skipOpts > 0) extraParts.push(`${skipOpts} skipped due to duplicate/blank options`);
            if (skipQs > 0) extraParts.push(`${skipQs} already existed in bank`);
            const msg = `Successfully imported ${count} question${count === 1 ? '' : 's'} from "${file.name}" into ${activeSubject.name}.${
                extraParts.length > 0 ? ` (${extraParts.join('; ')})` : ''
            }`;
            setBulkNotice({ ok: true, msg });
            flash(true, msg);
        } catch (e2) {
            const msg = errMsg(e2, 'Could not import questions from file.');
            setBulkNotice({ ok: false, msg });
            flash(false, msg);
        } finally {
            setUploadingBulk(false);
        }
    };

    const startEditing = (q: AdminQ) => {
        setEditingId(q.id);
        const targetSubId = q.subjectId || activeSubject?.id || (subjects[0]?.id ?? '');
        setEditSubjectId(targetSubId);
        setEditLevel(q.level);
        setEditYear(q.year || '');
        setEditCategory(q.category || '');
        setEditText(q.text || '');
        setEditOptions(Array.isArray(q.options) ? [...q.options] : ['', '', '', '']);
        setEditCorrect(typeof q.correctIndex === 'number' ? q.correctIndex : 0);
        setEditExplanation(q.explanation || '');
        const pType = String(q.passageType || 'passage').toLowerCase();
        setEditPassageType(pType === 'story' || pType === 'poem' ? pType : 'passage');
        setEditPassageTitle(q.passageTitle || '');
        setEditPassage(q.passage || '');
    };

    const cancelEditing = () => {
        setEditingId(null);
    };

    const save = async (e: FormEvent) => {
        e.preventDefault();
        const targetSubjectId = activeSubject ? activeSubject.id : subjectId;
        if (!targetSubjectId || !text.trim() || options.some((o) => !o.trim())) {
            flash(false, 'Fill in the question and all four answer options.');
            return;
        }
        const isProfStudies = activeSubject?.name.toLowerCase().includes('professional studies') ||
            subjects.find((s) => s.id === targetSubjectId)?.name.toLowerCase().includes('professional studies');
        const finalLevel = isProfStudies ? 'GTLE' : level;

        setSaving(true);
        try {
            await api.post('/api/admin/questions', {
                passcode: authPasscode,
                subjectId: targetSubjectId,
                level: finalLevel,
                text: text.trim(),
                options: options.map((o) => o.trim()),
                correctIndex: correct,
                explanation: explanation.trim(),
                passage: passage.trim() || undefined,
                passageTitle: passageTitle.trim() || undefined,
                passageType: passage.trim() || passageTitle.trim() ? passageType : undefined,
                year: year.trim() || undefined,
                category: category.trim() || undefined,
                rank: isGesPromoPortal ? (PROMOTION_RANK_CODE_BY_ID[targetSubjectId] || undefined) : undefined,
            });
            setText('');
            setOptions(['', '', '', '']);
            setCorrect(0);
            setExplanation('');
            // Keep passage & passageTitle filled if adding multiple questions under the same passage/poem/story
            setYear('');
            setCategory('');
            await reload();
            flash(true, 'Question added.');
        } catch (e2) {
            flash(false, errMsg(e2, 'Could not add question.'));
        } finally {
            setSaving(false);
        }
    };

    const handleUpdateQuestion = async (e: FormEvent, qId: string) => {
        e.preventDefault();
        const trimmedText = editText.trim();
        const trimmedOpts = editOptions.map((o) => o.trim());

        if (!editSubjectId || !trimmedText || trimmedOpts.some((o) => !o)) {
            flash(false, 'Fill in the question and all four answer options.');
            return;
        }

        // Validate duplicate options
        const lowerOpts = trimmedOpts.map((o) => o.toLowerCase());
        const unique = new Set(lowerOpts);
        if (unique.size < lowerOpts.length) {
            flash(false, 'Duplicate options detected. All 4 choices must be distinct before updating.');
            return;
        }

        const isProfStudies = subjects.find((s) => s.id === editSubjectId)?.name.toLowerCase().includes('professional studies');
        const finalEditLevel = isProfStudies ? 'GTLE' : editLevel;

        setUpdating(true);
        try {
            await api.post(`/api/admin/questions/${encodeURIComponent(qId)}/update`, {
                passcode: authPasscode,
                subjectId: editSubjectId,
                level: finalEditLevel,
                text: trimmedText,
                options: trimmedOpts,
                correctIndex: editCorrect,
                explanation: editExplanation.trim(),
                passage: editPassage.trim(),
                passageTitle: editPassageTitle.trim(),
                passageType: editPassage.trim() || editPassageTitle.trim() ? editPassageType : '',
                year: editYear.trim() || undefined,
                category: editCategory.trim() || undefined,
                rank: finalEditLevel === 'GES-PROMO' ? (PROMOTION_RANK_CODE_BY_ID[editSubjectId] || undefined) : undefined,
            });

            // Optimistic update
            if (setQuestions) {
                setQuestions((prev) =>
                    prev.map((item) =>
                        item.id === qId
                            ? {
                                  ...item,
                                  subjectId: editSubjectId,
                                  level: finalEditLevel,
                                  text: trimmedText,
                                  options: trimmedOpts,
                                  correctIndex: editCorrect,
                                  explanation: editExplanation.trim(),
                                  passage: editPassage.trim() || undefined,
                                  passageTitle: editPassageTitle.trim() || undefined,
                                  passageType: editPassage.trim() || editPassageTitle.trim() ? editPassageType : undefined,
                                  year: editYear.trim() || undefined,
                                  category: editCategory.trim() || undefined,
                                  rank: finalEditLevel === 'GES-PROMO' ? (PROMOTION_RANK_CODE_BY_ID[editSubjectId] || undefined) : undefined,
                              }
                            : item
                    )
                );
            }

            setEditingId(null);
            setLastUpdatedNotice(`Question "${trimmedText.slice(0, 45)}..." updated successfully.`);
            await reload();
            flash(true, 'Question updated successfully and saved to database!');
        } catch (e2) {
            flash(false, errMsg(e2, 'Could not update question.'));
        } finally {
            setUpdating(false);
        }
    };

    const remove = async (q: AdminQ) => {
        if (!window.confirm('Delete this question?')) return;
        try {
            await api.post(`/api/admin/questions/${encodeURIComponent(q.id)}/delete`, { passcode: authPasscode });
            if (editingId === q.id) setEditingId(null);
            setSelectedQuestionIds((prev) => prev.filter((id) => id !== q.id));
            if (setQuestions) {
                setQuestions((prev) => prev.filter((item) => item.id !== q.id));
            }
            await reload();
            flash(true, 'Question deleted.');
        } catch (e2) {
            flash(false, errMsg(e2, 'Could not delete question.'));
        }
    };

    const bulkRemoveQuestions = async (targetIds: string[], contextLabel: string) => {
        const uniqueIds = Array.from(new Set(targetIds.filter(Boolean)));
        if (uniqueIds.length === 0) return;
        const confirmed = window.confirm(
            `Delete ${uniqueIds.length} ${uniqueIds.length === 1 ? 'question' : 'questions'} (${contextLabel})?\n\nThis action cannot be undone.`
        );
        if (!confirmed) return;

        setBulkDeleting(true);
        try {
            await api.post('/api/admin/questions/bulk-delete', {
                passcode: authPasscode,
                ids: uniqueIds,
            });
            const deletedSet = new Set(uniqueIds);
            if (editingId && deletedSet.has(editingId)) setEditingId(null);
            setSelectedQuestionIds((prev) => prev.filter((id) => !deletedSet.has(id)));
            if (setQuestions) {
                setQuestions((prev) => prev.filter((item) => !deletedSet.has(item.id)));
            }
            await reload();
            flash(true, `Deleted ${uniqueIds.length} ${uniqueIds.length === 1 ? 'question' : 'questions'} successfully.`);
        } catch (e2) {
            flash(false, errMsg(e2, 'Could not delete selected questions.'));
        } finally {
            setBulkDeleting(false);
        }
    };

    const downloadUploadedQuestions = (format: 'csv' | 'json' | 'word', targetList: AdminQ[]) => {
        if (!activeTrack || !activeSubject || targetList.length === 0) {
            flash(false, 'No questions available to download.');
            return;
        }
        const safeSubj = activeSubject.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
        const safeTrack = activeTrack.label.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
        const levelSuffix = fLevel === 'all' ? 'All_Levels' : String(levelLabel(fLevel)).replace(/[^a-zA-Z0-9]+/g, '_');

        const triggerDownload = (content: string, mime: string, ext: string) => {
            const blob = new Blob([content], { type: mime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `ExamHub_${safeTrack}_${safeSubj}_${levelSuffix}_Questions.${ext}`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        };

        const letterOf = (idx: number) => LETTERS[idx] || 'A';

        if (isGesPromoPortal) {
            const defaultRank = PROMOTION_RANK_CODE_BY_ID[activeSubject.id] || 'AD_II';
            if (format === 'json') {
                const payload = targetList.map((q) => ({
                    year: q.year || '',
                    rank: q.rank || defaultRank,
                    category: q.category || '',
                    question: q.text,
                    options: Array.isArray(q.options) ? q.options : ['', '', '', ''],
                    correctAnswer: letterOf(q.correctIndex),
                    explanation: q.explanation || '',
                }));
                triggerDownload(JSON.stringify(payload, null, 2), 'application/json;charset=utf-8', 'json');
                flash(true, `Downloaded ${targetList.length} questions as JSON.`);
                return;
            }
            if (format === 'csv') {
                const rows: string[][] = [
                    ['Year', 'Rank', 'Category', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Explanation'],
                    ...targetList.map((q) => {
                        const opts = Array.isArray(q.options) ? q.options : ['', '', '', ''];
                        return [
                            q.year || '',
                            q.rank || defaultRank,
                            q.category || '',
                            q.text || '',
                            opts[0] || '',
                            opts[1] || '',
                            opts[2] || '',
                            opts[3] || '',
                            letterOf(q.correctIndex),
                            q.explanation || '',
                        ];
                    }),
                ];
                const csvText =
                    '\uFEFF' +
                    rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
                triggerDownload(csvText, 'text/csv;charset=utf-8', 'csv');
                flash(true, `Downloaded ${targetList.length} questions as CSV.`);
                return;
            }
            const blocks = targetList.map((q) => {
                const opts = Array.isArray(q.options) ? q.options : ['', '', '', ''];
                const lines = [
                    '---',
                    ...(q.year ? [`Year: ${q.year}`] : []),
                    `Rank: ${q.rank || defaultRank}`,
                    ...(q.category ? [`Category: ${q.category}`] : []),
                    `Question: ${q.text || ''}`,
                    `A) ${opts[0] || ''}`,
                    `B) ${opts[1] || ''}`,
                    `C) ${opts[2] || ''}`,
                    `D) ${opts[3] || ''}`,
                    `Correct: ${letterOf(q.correctIndex)}`,
                    ...(q.explanation ? [`Explanation: ${q.explanation}`] : []),
                    '',
                ];
                return lines.join('\r\n');
            });
            triggerDownload(blocks.join('\r\n'), 'application/msword;charset=utf-8', 'doc');
            flash(true, `Downloaded ${targetList.length} questions as Word (.doc).`);
            return;
        }

        if (format === 'json') {
            const payload = targetList.map((q) => ({
                question: q.text,
                options: Array.isArray(q.options) ? q.options : ['', '', '', ''],
                correctAnswer: letterOf(q.correctIndex),
                explanation: q.explanation || '',
                level: String(q.level),
                ...(q.passageType ? { passageType: q.passageType } : {}),
                ...(q.passageTitle ? { passageTitle: q.passageTitle } : {}),
                ...(q.passage ? { passage: q.passage } : {}),
            }));
            triggerDownload(JSON.stringify(payload, null, 2), 'application/json;charset=utf-8', 'json');
            flash(true, `Downloaded ${targetList.length} questions as JSON.`);
            return;
        }

        if (format === 'csv') {
            const rows: string[][] = [
                ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Explanation', 'Level', 'Passage Type', 'Passage Title', 'Passage / Story / Poem'],
                ...targetList.map((q) => {
                    const opts = Array.isArray(q.options) ? q.options : ['', '', '', ''];
                    return [
                        q.text || '',
                        opts[0] || '',
                        opts[1] || '',
                        opts[2] || '',
                        opts[3] || '',
                        letterOf(q.correctIndex),
                        q.explanation || '',
                        String(q.level),
                        q.passageType || '',
                        q.passageTitle || '',
                        q.passage || '',
                    ];
                }),
            ];
            const csvText =
                '\uFEFF' +
                rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
            triggerDownload(csvText, 'text/csv;charset=utf-8', 'csv');
            flash(true, `Downloaded ${targetList.length} questions as CSV.`);
            return;
        }

        const blocks = targetList.map((q) => {
            const opts = Array.isArray(q.options) ? q.options : ['', '', '', ''];
            const lines = [
                '---',
                `Level: ${levelLabel(q.level)}`,
                `Question: ${q.text || ''}`,
                `A) ${opts[0] || ''}`,
                `B) ${opts[1] || ''}`,
                `C) ${opts[2] || ''}`,
                `D) ${opts[3] || ''}`,
                `Correct: ${letterOf(q.correctIndex)}`,
                ...(q.explanation ? [`Explanation: ${q.explanation}`] : []),
                '',
            ];
            return lines.join('\r\n');
        });
        triggerDownload(blocks.join('\r\n'), 'application/msword;charset=utf-8', 'doc');
        flash(true, `Downloaded ${targetList.length} questions as Word (.doc).`);
    };

    const subjectName = (id: string) =>
        subjects.find((s) => s.id === id)?.name ||
        PROMOTION_RANK_ITEMS.find((r) => r.id === id)?.name ||
        'Unknown';

    /* ---------------- Step 1: Exam Category Cards View ---------------- */
    if (!activeTrack) {
        return (
            <div className="space-y-5">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 className="text-base font-bold text-slate-900">Select an Exam Category ({questions.length} total questions)</h2>
                        <p className="mt-1 text-xs text-slate-500">
                            Choose an examination category card below to view its subject or promotion rank cards, then open any portal to set and update questions.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => reload()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                        <RotateCcw size={13} />
                        Refresh Questions
                    </button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {TRACKS.map((t) => {
                        const catQuestions = questions.filter((q) => belongsToCategory(q.level, t.code));
                        const badgeText =
                            t.code === null ? 'Basic 4 – Basic 9' : t.code === 'SHS' ? 'SHS 1 – SHS 3' : t.code;
                        const isGesCard = t.code === 'GES-PROMO';
                        const cardCount = isGesCard
                            ? PROMOTION_RANK_ITEMS.length +
                              subjects.filter((s) => Array.isArray(s.categories) && s.categories.map(normalizeTrackSlug).includes('ges-promotion')).length
                            : subjects.filter((s) => subjectBelongsToTrack(s, t.slug)).length;
                        const cardUnit = isGesCard ? 'promotion rank card' : 'subject card';

                        return (
                            <button
                                key={t.slug}
                                type="button"
                                onClick={() => openTrackSubjects(t.slug)}
                                className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-[#364c83] hover:shadow-md"
                            >
                                <div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83] transition-colors group-hover:bg-[#364c83] group-hover:text-white">
                                            {t.slug === 'basic' ? (
                                                <School size={20} />
                                            ) : t.slug === 'gtle' || t.slug === 'ges-promotion' ? (
                                                <ClipboardCheck size={20} />
                                            ) : (
                                                <GraduationCap size={20} />
                                            )}
                                        </span>
                                        <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                                            {badgeText}
                                        </span>
                                    </div>

                                    <h3 className="mt-4 text-base font-bold text-slate-900 group-hover:text-[#364c83]">
                                        {t.label}
                                    </h3>
                                    <p className="mt-1 text-xs leading-relaxed text-slate-500">{t.lead}</p>
                                </div>

                                <div className="mt-5 border-t border-slate-100 pt-3.5">
                                    <div className="flex items-center justify-between text-xs text-slate-500">
                                        <span>
                                            <strong className="font-semibold text-slate-800">{cardCount}</strong>{' '}
                                            {cardUnit}{cardCount === 1 ? '' : 's'}
                                        </span>
                                        <span>
                                            <strong className="font-semibold text-slate-800">{catQuestions.length}</strong>{' '}
                                            question{catQuestions.length === 1 ? '' : 's'}
                                        </span>
                                    </div>
                                    <div className="mt-3 flex items-center justify-between text-xs font-semibold text-[#364c83]">
                                        <span>{isGesCard ? 'View GES Promotion ranks' : `View ${t.label} subjects`}</span>
                                        <ChevronRight
                                            size={15}
                                            className="transition-transform group-hover:translate-x-1"
                                        />
                                    </div>
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }

    const isBasicPortal = activeTrack.code === null;
    const isShsPortal = activeTrack.code === 'SHS';
    const isMultiLevelPortal = isBasicPortal || isShsPortal;
    const multiLevelList: Level[] = isBasicPortal ? [...SCHOOL_LEVELS, 'BECE'] : [...SHS_LEVELS, 'WASSCE'];
    const categoryQuestions = questions.filter((q) => belongsToCategory(q.level, activeTrack.code));

    /* ---------------- Step 2: Subject / Promotion Rank Cards View under Selected Exam Category ---------------- */
    if (!activeSubject) {
        const badgeText =
            activeTrack.code === null
                ? 'Basic 4 – Basic 9'
                : activeTrack.code === 'SHS'
                  ? 'SHS 1 – SHS 3'
                  : activeTrack.code;

        return (
            <div className="space-y-5">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedTrackSlug(null);
                                setSelectedSubjectId(null);
                                setEditingId(null);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#364c83] hover:bg-white hover:text-[#364c83]"
                        >
                            <ArrowLeft size={14} />
                            All Exam Categories
                        </button>

                        <div className="flex flex-wrap gap-1.5">
                            {TRACKS.map((t) => {
                                const active = t.slug === activeTrack.slug;
                                return (
                                    <button
                                        key={t.slug}
                                        type="button"
                                        onClick={() => openTrackSubjects(t.slug)}
                                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                                            active
                                                ? 'bg-[#364c83] text-white'
                                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                        }`}
                                    >
                                        {t.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                                {activeTrack.label} &middot; Select a {itemSingularLabel}
                            </span>
                            <h2 className="mt-0.5 text-lg font-bold text-slate-900">
                                {activeTrack.label} {itemPluralLabel} Cards
                            </h2>
                            <p className="mt-0.5 text-xs text-slate-500">
                                Click any {itemSingularLabel.toLowerCase()} card below to open its dedicated {activeTrack.label} portal to set new questions and update existing questions.
                            </p>
                        </div>
                        <div className="rounded-lg bg-indigo-50 px-3.5 py-2 text-right">
                            <span className="block text-lg font-bold text-[#364c83]">{categoryQuestions.length}</span>
                            <span className="block text-[11px] font-medium text-slate-600">
                                Total {activeTrack.label} Questions
                            </span>
                        </div>
                    </div>
                </div>

                {portalItems.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                        No subjects available yet. Add a subject in the <strong>Subjects</strong> tab first.
                    </div>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {portalItems.map((s) => {
                            const subjQuestions = categoryQuestions.filter((q) => q.subjectId === s.id);
                            return (
                                <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => openSubjectPortal(s.id)}
                                    className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-[#364c83] hover:shadow-md"
                                >
                                    <div>
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83] transition-colors group-hover:bg-[#364c83] group-hover:text-white">
                                                <SubjectIcon name={s.name} size={20} />
                                            </span>
                                            <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                                                {badgeText}
                                            </span>
                                        </div>

                                        <h3 className="mt-4 text-base font-bold text-slate-900 group-hover:text-[#364c83]">
                                            {s.name}
                                        </h3>
                                        <p className="mt-1 text-xs leading-relaxed text-slate-500">
                                            Manage {activeTrack.label} questions, answer options, and explanations for {s.name}.
                                        </p>
                                    </div>

                                    <div className="mt-5 border-t border-slate-100 pt-3.5">
                                        <div className="flex items-center justify-between text-xs text-slate-500">
                                            <span>
                                                <strong className="font-semibold text-slate-800">{subjQuestions.length}</strong>{' '}
                                                question{subjQuestions.length === 1 ? '' : 's'} in {activeTrack.label}
                                            </span>
                                        </div>
                                        <div className="mt-3 flex items-center justify-between text-xs font-semibold text-[#364c83]">
                                            <span>Open portal to set &amp; update questions</span>
                                            <ChevronRight
                                                size={15}
                                                className="transition-transform group-hover:translate-x-1"
                                            />
                                        </div>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    }

    /* ---------------- Step 3: Dedicated Subject / Promotion Rank + Category Portal View ---------------- */
    const subjectCategoryQuestions = categoryQuestions.filter((q) => q.subjectId === activeSubject.id);
    const shown = subjectCategoryQuestions.filter((q) =>
        isMultiLevelPortal ? fLevel === 'all' || q.level === fLevel : true
    );
    const issueQuestions = shown.filter((q) => getQuestionIssue(q) !== null);
    const displayedQuestions = filterIssuesOnly ? issueQuestions : shown;
    const displayedIdSet = new Set(displayedQuestions.map((q) => q.id));
    const selectedDisplayedIds = selectedQuestionIds.filter((id) => displayedIdSet.has(id));
    const selectedDisplayedSet = new Set(selectedDisplayedIds);
    const selectedDisplayedQuestions = displayedQuestions.filter((q) => selectedDisplayedSet.has(q.id));
    const allDisplayedSelected = displayedQuestions.length > 0 && selectedDisplayedIds.length === displayedQuestions.length;
    const downloadTargetList = selectedDisplayedQuestions.length > 0 ? selectedDisplayedQuestions : displayedQuestions;
    const toggleSelectQuestion = (id: string) => {
        setSelectedQuestionIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
    };
    const toggleSelectAllDisplayed = () => {
        if (allDisplayedSelected) {
            setSelectedQuestionIds((prev) => prev.filter((id) => !displayedIdSet.has(id)));
        } else {
            setSelectedQuestionIds((prev) => Array.from(new Set([...prev, ...displayedQuestions.map((q) => q.id)])));
        }
    };

    return (
        <div className="space-y-6">
            {/* Portal Header & Subject / Rank Switcher */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedSubjectId(null);
                                setEditingId(null);
                                setBulkNotice(null);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#364c83] hover:bg-white hover:text-[#364c83]"
                        >
                            <ArrowLeft size={14} />
                            {activeTrack.label} {itemPluralLabel} Cards
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedTrackSlug(null);
                                setSelectedSubjectId(null);
                                setEditingId(null);
                                setBulkNotice(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:border-slate-300 hover:text-slate-800"
                        >
                            All Exam Categories
                        </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                        {portalItems.map((s) => {
                            const active = s.id === activeSubject.id;
                            return (
                                <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => openSubjectPortal(s.id)}
                                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                                        active
                                            ? 'bg-[#364c83] text-white'
                                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                    }`}
                                >
                                    {s.name}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-[#364c83]">
                            <SubjectIcon name={activeSubject.name} size={22} />
                        </span>
                        <div>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                                {activeTrack.label} &middot; Dedicated {itemSingularLabel} Portal
                            </span>
                            <h2 className="mt-0.5 text-lg font-bold text-slate-900">
                                {activeSubject.name} ({activeTrack.label})
                            </h2>
                            <p className="mt-0.5 text-xs text-slate-500">
                                Set new {activeSubject.name} questions, bulk import from templates, and update existing questions for {activeTrack.label}.
                            </p>
                        </div>
                    </div>
                    <div className="rounded-lg bg-indigo-50 px-3.5 py-2 text-right">
                        <span className="block text-lg font-bold text-[#364c83]">{subjectCategoryQuestions.length}</span>
                        <span className="block text-[11px] font-medium text-slate-600">
                            {activeSubject.name} Questions
                        </span>
                    </div>
                </div>
            </div>

            {/* Bulk Question Templates & Instant File Upload */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                            <Upload size={12} />
                            Bulk Import
                        </span>
                        <h2 className="mt-1 text-sm font-semibold text-slate-900">
                            Bulk Question Templates &amp; File Upload
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                            Download a blank template in <strong>Word (.doc)</strong>, <strong>Excel / CSV (.csv)</strong>, or <strong>JSON (.json)</strong>, fill in your {activeSubject.name} questions, and upload the file to import all questions instantly.
                        </p>
                    </div>
                    {isMultiLevelPortal && (
                        <div className="w-full sm:w-48">
                            <Field label={isShsPortal ? 'Default SHS Form for Upload' : 'Default Class Level for Upload'}>
                                <select
                                    value={String(level)}
                                    onChange={(e) => {
                                        const nextLevel = parseLevel(e.target.value);
                                        setLevel(nextLevel);
                                        setFLevel(nextLevel);
                                    }}
                                    className="input"
                                >
                                    {multiLevelList.map((l) => (
                                        <option key={String(l)} value={String(l)}>
                                            {levelLabel(l)}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                        </div>
                    )}
                </div>

                {/* Step A: Download Blank Templates */}
                <div className="mt-4">
                    <span className="mb-2 block text-xs font-semibold text-slate-600">
                        1. Download a blank template ({activeSubject.name} &middot; {levelLabel(level)})
                    </span>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <button
                            type="button"
                            onClick={() => downloadBlankTemplate('word')}
                            className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left transition hover:border-[#364c83] hover:bg-indigo-50/40"
                        >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#364c83] shadow-sm ring-1 ring-slate-200">
                                <FileText size={18} />
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1 text-xs font-bold text-slate-900">
                                    Word Template
                                    <Download size={12} className="text-[#364c83]" />
                                </span>
                                <span className="block text-[11px] text-slate-500">Download .doc (Word / Text)</span>
                            </span>
                        </button>

                        <button
                            type="button"
                            onClick={() => downloadBlankTemplate('csv')}
                            className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left transition hover:border-[#364c83] hover:bg-indigo-50/40"
                        >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#364c83] shadow-sm ring-1 ring-slate-200">
                                <FileSpreadsheet size={18} />
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1 text-xs font-bold text-slate-900">
                                    Excel / CSV Template
                                    <Download size={12} className="text-[#364c83]" />
                                </span>
                                <span className="block text-[11px] text-slate-500">Download .csv (Excel / Calc)</span>
                            </span>
                        </button>

                        <button
                            type="button"
                            onClick={() => downloadBlankTemplate('json')}
                            className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left transition hover:border-[#364c83] hover:bg-indigo-50/40"
                        >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#364c83] shadow-sm ring-1 ring-slate-200">
                                <FileCode size={18} />
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1 text-xs font-bold text-slate-900">
                                    JSON Template
                                    <Download size={12} className="text-[#364c83]" />
                                </span>
                                <span className="block text-[11px] text-slate-500">Download .json (Structured)</span>
                            </span>
                        </button>
                    </div>
                </div>

                {/* Step B: Upload Completed File */}
                <div className="mt-4">
                    <span className="mb-2 block text-xs font-semibold text-slate-600">
                        2. Upload filled file to import all questions instantly
                    </span>
                    <label
                        onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverBulk(true);
                        }}
                        onDragLeave={() => setDragOverBulk(false)}
                        onDrop={(e) => {
                            e.preventDefault();
                            setDragOverBulk(false);
                            const file = e.dataTransfer?.files?.[0];
                            if (file) handleBulkFileUpload(file);
                        }}
                        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition ${
                            dragOverBulk
                                ? 'border-[#364c83] bg-indigo-50/60'
                                : 'border-slate-300 bg-slate-50/50 hover:border-[#364c83] hover:bg-indigo-50/20'
                        } ${uploadingBulk ? 'pointer-events-none opacity-60' : ''}`}
                    >
                        <input
                            type="file"
                            accept=".doc,.docx,.txt,.csv,.tsv,.xlsx,.xls,.json"
                            disabled={uploadingBulk}
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) handleBulkFileUpload(file);
                                e.target.value = '';
                            }}
                            className="hidden"
                        />
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-[#364c83]">
                            {uploadingBulk ? <Loader2 className="animate-spin" size={20} /> : <Upload size={20} />}
                        </span>
                        <span className="mt-2 text-xs font-semibold text-slate-800">
                            {uploadingBulk
                                ? 'Importing questions...'
                                : 'Click to select a file or drag & drop it here'}
                        </span>
                        <span className="mt-1 text-[11px] text-slate-500">
                            Supports Word (<strong>.doc, .docx, .txt</strong>), Excel / CSV (<strong>.csv, .xlsx</strong>), and JSON (<strong>.json</strong>)
                        </span>
                    </label>

                    {bulkNotice && (
                        <div
                            className={`mt-3 flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-xs font-medium ${
                                bulkNotice.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'
                            }`}
                            role="status"
                        >
                            {bulkNotice.ok ? (
                                <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
                            ) : (
                                <XCircle size={15} className="shrink-0 text-red-500" />
                            )}
                            <span>{bulkNotice.msg}</span>
                        </div>
                    )}
                </div>

                {/* Step C: Format Reference / Sample Preview */}
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                        <span>Structured Format Guidelines (Text / Word &amp; Uploads)</span>
                        <span className="text-[11px] font-normal text-slate-500">Separate each question with <code>---</code></span>
                    </div>
                    <pre className="mt-2 overflow-x-auto rounded border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-700">
{isGesPromoPortal
    ? `Instructions for Administrators:
1. Fill in your questions following the structured blocks below.
2. Separate each question with three dashes: ---
3. Valid Ranks: AD_II (Assistant Director II), AD_I (Assistant Director I), DD (Deputy Director), DIR_II (Director II), DIR_I (Director I).
4. Correct choices: A, B, C, or D.

---
Year: 2021 December
Rank: ${PROMOTION_RANK_CODE_BY_ID[activeSubject.id] || 'AD_II'}
Category: Educational Law & Policy
Question: Under Act 1023, which body is legally empowered to license professional teachers in Ghana?
A) National Council for Curriculum and Assessment (NaCCA)
B) National Teaching Council (NTC)
C) National Inspectorate Authority (NaSIA)
D) Ghana Education Service Council (GESC)
Correct: B
Explanation: Act 1023 established the NTC to regulate and issue teaching licenses in Ghana.`
    : `Instructions for Administrators:
1. Fill in your questions following the structured blocks below.
2. Separate each question with three dashes: ---
3. Correct choices: A, B, C, or D.

---
Question: Sample ${activeSubject.name} (${levelLabel(level)}) question?
A) Option A text
B) Option B text
C) Option C text
D) Option D text
Correct: B
Explanation: Optional explanation shown after the exam.
Level: ${levelLabel(level)}`}
                    </pre>
                </div>
            </section>

            {/* Set / Add a Question Form */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-slate-900">
                    Set a new {activeSubject.name} question ({activeTrack.label})
                </h2>
                <form onSubmit={save} className="mt-4 space-y-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Field label={itemSingularLabel}>
                            <input
                                type="text"
                                value={activeSubject.name}
                                disabled
                                className="input cursor-not-allowed bg-slate-50 font-medium text-slate-600"
                            />
                        </Field>
                        {isMultiLevelPortal ? (
                            <Field label={isShsPortal ? 'SHS Form (SHS 1 to 3)' : 'Class Level (Basic 4 to 9)'}>
                                <select
                                    value={String(level)}
                                    onChange={(e) => {
                                        const nextLevel = parseLevel(e.target.value);
                                        setLevel(nextLevel);
                                        setFLevel(nextLevel);
                                    }}
                                    className="input"
                                >
                                    {multiLevelList.map((l) => (
                                        <option key={String(l)} value={String(l)}>
                                            {levelLabel(l)}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                        ) : (
                            <Field label="Exam Section">
                                <input
                                    type="text"
                                    value={activeTrack.label}
                                    disabled
                                    className="input cursor-not-allowed bg-slate-50 font-medium text-slate-600"
                                />
                            </Field>
                        )}
                    </div>
                    {isGesPromoPortal && (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <Field label="Year / Exam Sitting (e.g. 2021 December)">
                                <input
                                    value={year}
                                    onChange={(e) => setYear(e.target.value)}
                                    placeholder="e.g. 2021 December"
                                    className="input"
                                />
                            </Field>
                            <Field label="Category / Topic (e.g. Educational Law & Policy)">
                                <input
                                    value={category}
                                    onChange={(e) => setCategory(e.target.value)}
                                    placeholder="e.g. Educational Law & Policy"
                                    className="input"
                                />
                            </Field>
                        </div>
                    )}
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#364c83] flex items-center gap-1.5">
                                <BookOpen size={14} />
                                Reading Passage / Story / Poem (Optional — for English Comprehension &amp; Literature)
                            </span>
                            {(passage || passageTitle) && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPassage('');
                                        setPassageTitle('');
                                    }}
                                    className="text-[11px] font-semibold text-rose-600 hover:underline"
                                >
                                    Clear Passage
                                </button>
                            )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                            Tip: Leave the passage filled in when adding multiple questions (e.g. Q1–Q4) under the same passage, story, or poem so students see all of them together.
                        </p>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <select
                                value={passageType}
                                onChange={(e) => setPassageType(e.target.value as 'passage' | 'story' | 'poem')}
                                className="input bg-white text-xs"
                            >
                                <option value="passage">Reading Passage</option>
                                <option value="story">Story</option>
                                <option value="poem">Poem</option>
                            </select>
                            <input
                                value={passageTitle}
                                onChange={(e) => setPassageTitle(e.target.value)}
                                placeholder="Title (e.g. The Wise Farmer / Poem Title)"
                                className="input bg-white text-xs sm:col-span-2"
                            />
                        </div>
                        <textarea
                            value={passage}
                            onChange={(e) => setPassage(e.target.value)}
                            rows={4}
                            placeholder="Paste or type the full passage, story, or poem here (stanzas and line breaks are preserved)..."
                            className="input bg-white text-xs leading-relaxed"
                        />
                    </div>
                    <Field label="Question">
                        <textarea
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            rows={2}
                            placeholder={`Type the ${activeSubject.name} (${activeTrack.label}) question here`}
                            className="input"
                        />
                    </Field>
                    <div>
                        <span className="mb-1.5 block text-xs font-medium text-slate-600">
                            Answer options (select the correct one)
                        </span>
                        <div className="space-y-2">
                            {options.map((o, i) => (
                                <div key={i} className="flex items-center gap-2">
                                    <input
                                        type="radio"
                                        name="correct-option"
                                        checked={correct === i}
                                        onChange={() => setCorrect(i)}
                                        aria-label={`Option ${LETTERS[i]} is correct`}
                                        className="h-4 w-4 accent-[#364c83]"
                                    />
                                    <span className="w-4 text-xs font-semibold text-slate-400">{LETTERS[i]}</span>
                                    <input
                                        value={o}
                                        onChange={(e) =>
                                            setOptions((prev) => prev.map((p, pi) => (pi === i ? e.target.value : p)))
                                        }
                                        placeholder={`Option ${LETTERS[i]}`}
                                        className="input"
                                    />
                                </div>
                            ))}
                        </div>
                    </div>
                    <Field label="Explanation (optional, shown after the exam)">
                        <input value={explanation} onChange={(e) => setExplanation(e.target.value)} className="input" />
                    </Field>
                    <button
                        type="submit"
                        disabled={saving}
                        className="flex items-center gap-2 rounded-lg bg-[#364c83] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f2d57] disabled:opacity-50"
                    >
                        {saving ? <Loader2 className="animate-spin" size={15} /> : <Plus size={15} />}
                        Add question
                    </button>
                </form>
            </section>

            {/* Question Bank with Edit / Update, Delete & AI Auto-Resolve */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-sm font-semibold text-slate-900">
                                {activeSubject.name} &middot; {activeTrack.label} Question Bank ({shown.length})
                            </h2>
                            {issueQuestions.length > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-300">
                                    <AlertCircle size={10} />
                                    {issueQuestions.length} need review
                                </span>
                            )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                            Click <strong>Edit</strong> on any question below to update, or use <strong>AI Auto-Resolve</strong> to fix duplicate options automatically.
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setFilterIssuesOnly(false)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                                !filterIssuesOnly
                                    ? 'bg-[#364c83] text-white shadow-xs'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                        >
                            All ({shown.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setFilterIssuesOnly(true)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                                filterIssuesOnly
                                    ? 'bg-amber-600 text-white shadow-xs'
                                    : issueQuestions.length > 0
                                    ? 'bg-amber-100 text-amber-900 hover:bg-amber-200 ring-1 ring-amber-300'
                                    : 'bg-slate-100 text-slate-400'
                            }`}
                        >
                            <AlertCircle size={12} />
                            Duplicates ({issueQuestions.length})
                        </button>
                        {isMultiLevelPortal && (
                            <select
                                value={String(fLevel)}
                                onChange={(e) => setFLevel(e.target.value === 'all' ? 'all' : parseLevel(e.target.value))}
                                className="input !w-auto"
                            >
                                <option value="all">
                                    {isShsPortal ? 'All SHS 1–3 levels' : 'All Basic 4–9 levels'}
                                </option>
                                {multiLevelList.map((l) => (
                                    <option key={String(l)} value={String(l)}>
                                        {levelLabel(l)}
                                    </option>
                                ))}
                            </select>
                        )}
                    </div>
                </div>

                {displayedQuestions.length > 0 && (
                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={allDisplayedSelected}
                                    onChange={toggleSelectAllDisplayed}
                                    className="h-4 w-4 rounded border-slate-300 text-[#364c83] focus:ring-[#364c83]"
                                />
                                <span>
                                    {allDisplayedSelected
                                        ? `All ${displayedQuestions.length} selected`
                                        : `Select all (${displayedQuestions.length})`}
                                </span>
                            </label>
                            {selectedDisplayedIds.length > 0 && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-[#364c83]">
                                    {selectedDisplayedIds.length} selected
                                    <button
                                        type="button"
                                        onClick={() => setSelectedQuestionIds([])}
                                        className="ml-0.5 text-[#364c83] hover:text-[#1f2d57] underline font-semibold"
                                    >
                                        Clear
                                    </button>
                                </span>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-semibold text-slate-500 mr-0.5">
                                {selectedDisplayedIds.length > 0
                                    ? `Download Selected (${selectedDisplayedIds.length}):`
                                    : `Download (${displayedQuestions.length}):`}
                            </span>
                            <button
                                type="button"
                                onClick={() => downloadUploadedQuestions('csv', downloadTargetList)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#364c83] hover:bg-indigo-50 hover:text-[#364c83] transition"
                                title="Download questions as CSV (Excel-ready)"
                            >
                                <Download size={12} />
                                CSV
                            </button>
                            <button
                                type="button"
                                onClick={() => downloadUploadedQuestions('json', downloadTargetList)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#364c83] hover:bg-indigo-50 hover:text-[#364c83] transition"
                                title="Download questions as JSON"
                            >
                                <Download size={12} />
                                JSON
                            </button>
                            <button
                                type="button"
                                onClick={() => downloadUploadedQuestions('word', downloadTargetList)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#364c83] hover:bg-indigo-50 hover:text-[#364c83] transition"
                                title="Download questions as Word (.doc)"
                            >
                                <Download size={12} />
                                Word
                            </button>

                            <div className="h-4 w-px bg-slate-200 mx-0.5 hidden sm:block" />

                            {selectedDisplayedIds.length > 0 && (
                                <button
                                    type="button"
                                    disabled={bulkDeleting}
                                    onClick={() =>
                                        bulkRemoveQuestions(
                                            selectedDisplayedIds,
                                            `selected from ${activeSubject.name} · ${activeTrack.label}`
                                        )
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 transition shadow-2xs"
                                >
                                    {bulkDeleting ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                                    Delete Selected ({selectedDisplayedIds.length})
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={bulkDeleting}
                                onClick={() =>
                                    bulkRemoveQuestions(
                                        displayedQuestions.map((q) => q.id),
                                        `${filterIssuesOnly ? 'all flagged ' : ''}${activeSubject.name} · ${activeTrack.label}${
                                            isMultiLevelPortal && fLevel !== 'all' ? ` · ${levelLabel(fLevel)}` : ''
                                        }`
                                    )
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 hover:border-red-300 disabled:opacity-50 transition"
                                title="Delete all currently shown questions in this filter"
                            >
                                {bulkDeleting ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                                Delete All Shown ({displayedQuestions.length})
                            </button>
                        </div>
                    </div>
                )}

                {lastUpdatedNotice && (
                    <div className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                            <span>{lastUpdatedNotice}</span>
                        </div>
                        {filterIssuesOnly && (
                            <button
                                type="button"
                                onClick={() => setFilterIssuesOnly(false)}
                                className="font-bold text-[#364c83] underline hover:text-[#1f2d57] cursor-pointer"
                            >
                                View in All Questions &rarr;
                            </button>
                        )}
                    </div>
                )}

                <div className="mt-4 space-y-3">
                    {displayedQuestions.map((q) => {
                        const isEditing = editingId === q.id;
                        const editItems = editLevel === 'GES-PROMO'
                            ? PROMOTION_RANK_ITEMS
                            : editLevel === 'GTLE'
                              ? subjects.filter((s) => s.name.toLowerCase().includes('professional studies'))
                              : subjects.filter((s) => !s.name.toLowerCase().includes('professional studies'));
                        const issue = getQuestionIssue(q);

                        if (isEditing) {
                            return (
                                <form
                                    key={q.id}
                                    onSubmit={(e) => handleUpdateQuestion(e, q.id)}
                                    className="rounded-xl border-2 border-[#364c83] bg-indigo-50/30 p-4 space-y-4"
                                >
                                    <div className="flex items-center justify-between">
                                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#364c83]">
                                            <Pencil size={13} />
                                            Updating Question
                                        </span>
                                        <button
                                            type="button"
                                            onClick={cancelEditing}
                                            className="text-xs font-medium text-slate-500 hover:text-slate-800"
                                        >
                                            Cancel
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                        <Field label={editLevel === 'GES-PROMO' ? 'Promotion Rank' : 'Subject'}>
                                            <select
                                                value={editSubjectId}
                                                onChange={(e) => {
                                                    const nextId = e.target.value;
                                                    setEditSubjectId(nextId);
                                                    const match = subjects.find((s) => s.id === nextId);
                                                    if (match && match.name.toLowerCase().includes('professional studies')) {
                                                        setEditLevel('GTLE');
                                                    }
                                                }}
                                                className="input bg-white"
                                            >
                                                {editItems.map((s) => (
                                                    <option key={s.id} value={s.id}>
                                                        {s.name}
                                                    </option>
                                                ))}
                                            </select>
                                        </Field>
                                        <Field label="Level or exam section">
                                            <select
                                                value={String(editLevel)}
                                                onChange={(e) => {
                                                    const nextLevel = parseLevel(e.target.value);
                                                    setEditLevel(nextLevel);
                                                    if (nextLevel === 'GES-PROMO') {
                                                        if (!PROMOTION_RANK_ITEMS.some((r) => r.id === editSubjectId)) {
                                                            setEditSubjectId(PROMOTION_RANK_ITEMS[0].id);
                                                        }
                                                    } else if (nextLevel === 'GTLE') {
                                                        const ps = subjects.find((s) => s.name.toLowerCase().includes('professional studies'));
                                                        if (ps) setEditSubjectId(ps.id);
                                                    } else {
                                                        const nonPs = subjects.filter((s) => !s.name.toLowerCase().includes('professional studies'));
                                                        if (nonPs.length > 0 && !nonPs.some((s) => s.id === editSubjectId)) {
                                                            setEditSubjectId(nonPs[0].id);
                                                        }
                                                    }
                                                }}
                                                className="input bg-white"
                                            >
                                                <LevelOptions />
                                            </select>
                                        </Field>
                                    </div>

                                    {editLevel === 'GES-PROMO' && (
                                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                            <Field label="Year / Exam Sitting (e.g. 2021 December)">
                                                <input
                                                    value={editYear}
                                                    onChange={(e) => setEditYear(e.target.value)}
                                                    placeholder="e.g. 2021 December"
                                                    className="input bg-white"
                                                />
                                            </Field>
                                            <Field label="Category / Topic (e.g. Educational Law & Policy)">
                                                <input
                                                    value={editCategory}
                                                    onChange={(e) => setEditCategory(e.target.value)}
                                                    placeholder="e.g. Educational Law & Policy"
                                                    className="input bg-white"
                                                />
                                            </Field>
                                        </div>
                                    )}

                                    <div className="rounded-xl border border-indigo-200 bg-white/80 p-3 space-y-2">
                                        <span className="block text-[11px] font-bold text-[#364c83]">
                                            Reading Passage / Story / Poem (Optional)
                                        </span>
                                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                            <select
                                                value={editPassageType}
                                                onChange={(e) => setEditPassageType(e.target.value as 'passage' | 'story' | 'poem')}
                                                className="input bg-white text-xs"
                                            >
                                                <option value="passage">Reading Passage</option>
                                                <option value="story">Story</option>
                                                <option value="poem">Poem</option>
                                            </select>
                                            <input
                                                value={editPassageTitle}
                                                onChange={(e) => setEditPassageTitle(e.target.value)}
                                                placeholder="Passage / Story / Poem Title"
                                                className="input bg-white text-xs sm:col-span-2"
                                            />
                                        </div>
                                        <textarea
                                            value={editPassage}
                                            onChange={(e) => setEditPassage(e.target.value)}
                                            rows={4}
                                            placeholder="Full passage, story, or poem text..."
                                            className="input bg-white text-xs leading-relaxed"
                                        />
                                    </div>

                                    <Field label="Question">
                                        <textarea
                                            value={editText}
                                            onChange={(e) => setEditText(e.target.value)}
                                            rows={2}
                                            className="input bg-white"
                                        />
                                    </Field>

                                    <div>
                                        <span className="mb-1.5 block text-xs font-medium text-slate-600">
                                            Answer options (select the correct one)
                                        </span>
                                        <div className="space-y-2">
                                            {editOptions.map((o, i) => (
                                                <div key={i} className="flex items-center gap-2">
                                                    <input
                                                        type="radio"
                                                        name={`edit-correct-${q.id}`}
                                                        checked={editCorrect === i}
                                                        onChange={() => setEditCorrect(i)}
                                                        className="h-4 w-4 accent-[#364c83]"
                                                    />
                                                    <span className="w-4 text-xs font-semibold text-slate-500">
                                                        {LETTERS[i]}
                                                    </span>
                                                    <input
                                                        value={o}
                                                        onChange={(e) =>
                                                            setEditOptions((prev) =>
                                                                prev.map((p, pi) => (pi === i ? e.target.value : p))
                                                            )
                                                        }
                                                        className="input bg-white"
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    <Field label="Explanation (optional, shown after the exam)">
                                        <input
                                            value={editExplanation}
                                            onChange={(e) => setEditExplanation(e.target.value)}
                                            className="input bg-white"
                                        />
                                    </Field>

                                    <div className="flex items-center gap-2 pt-1">
                                        <button
                                            type="submit"
                                            disabled={updating}
                                            className="flex items-center gap-1.5 rounded-lg bg-[#364c83] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                        >
                                            {updating ? <Loader2 className="animate-spin" size={14} /> : <CheckCircle2 size={14} />}
                                            Update question
                                        </button>
                                        <button
                                            type="button"
                                            onClick={cancelEditing}
                                            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </form>
                            );
                        }

                        return (
                            <div
                                key={q.id}
                                className={`rounded-lg border p-3.5 transition ${
                                    selectedDisplayedSet.has(q.id)
                                        ? 'border-[#364c83] bg-indigo-50/25'
                                        : 'border-slate-200 hover:border-slate-300'
                                }`}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-start gap-2.5 min-w-0">
                                        <input
                                            type="checkbox"
                                            checked={selectedDisplayedSet.has(q.id)}
                                            onChange={() => toggleSelectQuestion(q.id)}
                                            aria-label="Select question"
                                            className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-[#364c83] focus:ring-[#364c83] cursor-pointer"
                                        />
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="text-xs font-medium text-[#364c83]">
                                                    {subjectName(q.subjectId)} &middot; {levelLabel(q.level)}
                                                </span>
                                                {q.year && (
                                                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#364c83]">
                                                        {q.year}
                                                    </span>
                                                )}
                                                {q.category && (
                                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                                        {q.category}
                                                    </span>
                                                )}
                                                {(q.passage || q.passageTitle) && (
                                                    <span className="inline-flex items-center gap-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-[#364c83]">
                                                        <BookOpen size={10} />
                                                        {q.passageType === 'poem' ? 'Poem' : q.passageType === 'story' ? 'Story' : 'Passage'}
                                                        {q.passageTitle ? `: ${q.passageTitle}` : ''}
                                                    </span>
                                                )}
                                            </div>
                                            {q.passage && (
                                                <p className="mt-1 text-xs text-slate-500 italic line-clamp-2 border-l-2 border-indigo-200 pl-2">
                                                    {q.passage}
                                                </p>
                                            )}
                                            <p className="mt-1 text-sm font-medium text-slate-900">{q.text}</p>
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                        <button
                                            type="button"
                                            onClick={() => handleAuditQuestion(q)}
                                            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-1 text-xs font-semibold text-[#364c83] hover:border-[#364c83] hover:bg-indigo-100 transition shadow-2xs"
                                            title="Run AI audit & check for duplicate options"
                                        >
                                            <Sparkles size={12} className="text-purple-600" />
                                            AI Fix
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => startEditing(q)}
                                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-[#364c83] hover:bg-indigo-50 hover:text-[#364c83]"
                                            aria-label="Edit question"
                                        >
                                            <Pencil size={13} />
                                            Edit
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => remove(q)}
                                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300"
                                            aria-label="Delete question"
                                        >
                                            <Trash2 size={13} />
                                            Delete
                                        </button>
                                    </div>
                                </div>
                                <div className="mt-2 grid gap-1 sm:grid-cols-2">
                                    {(Array.isArray(q.options) ? q.options : []).map((o, i) => (
                                        <p
                                            key={i}
                                            className={`rounded px-2 py-1 text-xs ${
                                                i === q.correctIndex
                                                    ? 'bg-emerald-50 font-medium text-emerald-800'
                                                    : 'text-slate-500'
                                            }`}
                                        >
                                            {LETTERS[i]}. {o}
                                        </p>
                                    ))}
                                </div>
                                {q.explanation && (
                                    <p className="mt-2 text-xs text-slate-500">
                                        <strong className="font-medium text-slate-600">Explanation:</strong> {q.explanation}
                                    </p>
                                )}
                                {issue && (
                                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-900">
                                        <div className="flex items-center gap-1.5 font-semibold">
                                            <AlertCircle size={14} className="shrink-0 text-amber-600" />
                                            <span><strong>Attention:</strong> {issue}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleAuditQuestion(q)}
                                            className="inline-flex items-center gap-1 rounded-md bg-linear-to-r from-indigo-600 to-purple-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs hover:from-indigo-700 hover:to-purple-700 transition"
                                        >
                                            <Sparkles size={12} />
                                            <span>AI Auto-Resolve</span>
                                        </button>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {filterIssuesOnly && displayedQuestions.length === 0 && shown.length > 0 && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 text-center">
                            <CheckCircle2 size={32} className="mx-auto text-emerald-600 mb-2" />
                            <h3 className="text-sm font-bold text-emerald-900">All questions verified!</h3>
                            <p className="text-xs text-emerald-700 mt-1 max-w-md mx-auto">
                                No duplicate options, duplicate questions, or formatting issues found for {activeSubject.name} in {activeTrack.label}.
                            </p>
                            <button
                                type="button"
                                onClick={() => setFilterIssuesOnly(false)}
                                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#364c83] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1f2d57] transition cursor-pointer"
                            >
                                View All ({shown.length}) Questions
                            </button>
                        </div>
                    )}
                    {shown.length === 0 && (
                        <p className="text-sm text-slate-400">
                            No {activeSubject.name} questions in {activeTrack.label} yet. Use the form above to add one.
                        </p>
                    )}
                </div>
            </section>

            {/* AI Question Audit & Fix Modal */}
            {auditingQuestion && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
                    <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
                        {/* Header */}
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 bg-gradient-to-r from-indigo-50/80 to-purple-50/80 rounded-t-2xl">
                            <div className="flex items-center gap-2.5">
                                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white shadow-xs">
                                    <Sparkles size={18} />
                                </span>
                                <div>
                                    <h3 className="text-sm font-bold text-slate-900">
                                        AI Question Audit &amp; Auto-Fix
                                    </h3>
                                    <p className="text-[11px] text-slate-500">
                                        Detects duplicate options, resolves answer key mismatches, and allows direct editing
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setAuditingQuestion(null);
                                    setAuditResult(null);
                                }}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-600 transition"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Body */}
                        <div className="flex-1 overflow-y-auto p-5 space-y-4">
                            {auditLoading ? (
                                <div className="flex flex-col items-center justify-center py-12 text-center text-slate-500">
                                    <Loader2 className="animate-spin text-purple-600 mb-3" size={28} />
                                    <p className="text-sm font-semibold text-slate-800">Auditing question with AI...</p>
                                    <p className="text-xs text-slate-500 mt-1">
                                        Checking option uniqueness, syllabus accuracy, and generating resolution...
                                    </p>
                                </div>
                            ) : auditResult ? (
                                <>
                                    {/* Issue summary banner */}
                                    <div
                                        className={`rounded-xl border p-4 text-xs ${
                                            auditResult.hasIssue
                                                ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                                                : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                        }`}
                                    >
                                        <div className="flex items-start gap-2.5">
                                            {auditResult.hasIssue ? (
                                                <AlertCircle size={18} className="shrink-0 text-amber-600 mt-0.5" />
                                            ) : (
                                                <CheckCircle2 size={18} className="shrink-0 text-emerald-600 mt-0.5" />
                                            )}
                                            <div>
                                                <span className="font-bold">
                                                    {auditResult.hasIssue ? 'Flaw Detected & Resolution Ready' : 'Question Audit Passed'}
                                                </span>
                                                <p className="mt-0.5 leading-relaxed font-medium">
                                                    {auditResult.issueSummary}
                                                </p>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Admin Direct Manual Edit Notice */}
                                    <div className="rounded-lg bg-indigo-50/70 border border-indigo-100 p-3 text-xs text-indigo-900 flex items-start gap-2">
                                        <Pencil size={15} className="text-[#364c83] shrink-0 mt-0.5" />
                                        <div>
                                            <span className="font-bold text-[#364c83]">Admin Direct Editing:</span>
                                            <p className="mt-0.5 text-slate-600 leading-relaxed text-[11px]">
                                                If you are not satisfied with the AI suggestion, you can type your own corrections directly into any box below, change the correct answer radio button, and save.
                                            </p>
                                        </div>
                                    </div>

                                    {/* Question Text */}
                                    <div>
                                        <div className="flex items-center justify-between mb-1">
                                            <label className="block text-xs font-bold text-slate-700">
                                                Question Text
                                            </label>
                                            <span className="text-[11px] text-slate-400">Directly editable</span>
                                        </div>
                                        <textarea
                                            value={auditEditableText}
                                            onChange={(e) => setAuditEditableText(e.target.value)}
                                            rows={2}
                                            className="input text-xs bg-white font-medium border border-slate-200 focus:border-[#364c83]"
                                        />
                                    </div>

                                    {/* Options comparison / editable */}
                                    <div>
                                        <div className="flex items-center justify-between mb-1.5">
                                            <label className="block text-xs font-bold text-slate-700">
                                                Answer Options (Select the correct choice below):
                                            </label>
                                            <button
                                                type="button"
                                                onClick={resetToOriginal}
                                                className="text-[11px] text-[#364c83] hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                                                title="Restore original choices from question before audit"
                                            >
                                                <RotateCcw size={11} /> Reset to Original
                                            </button>
                                        </div>
                                        <div className="space-y-2.5">
                                            {auditEditableOptions.map((opt, i) => {
                                                const isCorrect = auditEditableCorrect === i;
                                                return (
                                                    <div
                                                        key={i}
                                                        className={`flex items-center gap-2.5 rounded-xl border p-2 transition ${
                                                            isCorrect
                                                                ? 'border-emerald-300 bg-emerald-50/40 ring-1 ring-emerald-300'
                                                                : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                                                        }`}
                                                    >
                                                        <label className="flex items-center gap-2 cursor-pointer shrink-0 pl-1">
                                                            <input
                                                                type="radio"
                                                                name="audit-correct-choice"
                                                                checked={isCorrect}
                                                                onChange={() => setAuditEditableCorrect(i)}
                                                                className="h-4 w-4 accent-[#364c83] cursor-pointer"
                                                            />
                                                            <span className={`w-5 text-xs font-bold ${isCorrect ? 'text-emerald-800' : 'text-slate-600'}`}>
                                                                {LETTERS[i]}.
                                                            </span>
                                                        </label>
                                                        <input
                                                            type="text"
                                                            value={opt}
                                                            onChange={(e) =>
                                                                setAuditEditableOptions((prev) =>
                                                                    prev.map((p, idx) => (idx === i ? e.target.value : p))
                                                                )
                                                            }
                                                            placeholder={`Option ${LETTERS[i]} text...`}
                                                            className="input text-xs bg-white flex-1 border border-slate-200 focus:border-[#364c83] font-medium"
                                                        />
                                                        {isCorrect ? (
                                                            <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold text-emerald-800 flex items-center gap-1">
                                                                <CheckCircle2 size={11} /> Correct
                                                            </span>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => setAuditEditableCorrect(i)}
                                                                className="shrink-0 text-[11px] font-medium text-slate-400 hover:text-emerald-700 px-1 cursor-pointer"
                                                            >
                                                                Mark Correct
                                                            </button>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {/* Explanation */}
                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 mb-1">
                                            Explanation (Shown to candidate after completing exam)
                                        </label>
                                        <textarea
                                            value={auditEditableExplanation}
                                            onChange={(e) => setAuditEditableExplanation(e.target.value)}
                                            rows={2}
                                            className="input text-xs bg-white border border-slate-200 focus:border-[#364c83]"
                                        />
                                    </div>
                                </>
                            ) : null}
                        </div>

                        {/* Footer */}
                        <div className="border-t border-slate-100 px-5 py-3.5 flex items-center justify-between bg-slate-50/50 rounded-b-2xl">
                            <button
                                type="button"
                                onClick={() => {
                                    setAuditingQuestion(null);
                                    setAuditResult(null);
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                            >
                                Cancel
                            </button>

                            {auditResult && (
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => auditingQuestion && handleAuditQuestion(auditingQuestion)}
                                        disabled={applyingFix || auditLoading}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-[#364c83] hover:bg-indigo-100 transition disabled:opacity-50 cursor-pointer"
                                    >
                                        <Sparkles size={13} className="text-purple-600" />
                                        <span>Re-run AI</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={applyAuditFix}
                                        disabled={applyingFix}
                                        className="inline-flex items-center gap-2 rounded-lg bg-[#364c83] hover:bg-[#1f2d57] text-white px-5 py-2 text-xs font-bold transition shadow-md disabled:opacity-50 cursor-pointer"
                                    >
                                        {applyingFix ? (
                                            <>
                                                <Loader2 size={13} className="animate-spin" />
                                                <span>Saving Fix to Database...</span>
                                            </>
                                        ) : (
                                            <>
                                                <CheckCircle2 size={13} />
                                                <span>Apply Fix &amp; Save Question</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function ResultsAdmin({
    results,
    reload,
    flash,
}: {
    results: ResultRow[];
    reload: () => Promise<void>;
    flash: Flash;
}) {
    const refresh = async () => {
        try {
            await reload();
        } catch (e) {
            flash(false, errMsg(e, 'Could not refresh results.'));
        }
    };

    return (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Student results ({results.length})</h2>
                <button
                    type="button"
                    onClick={refresh}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                    <RotateCcw size={13} />
                    Refresh
                </button>
            </div>
            {results.length === 0 ? (
                <p className="mt-4 text-sm text-slate-400">No exams have been taken yet.</p>
            ) : (
                <div className="mt-4 w-full overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                        <thead>
                            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
                                <th className="py-2 pr-3 font-medium">Student</th>
                                <th className="py-2 pr-3 font-medium">School</th>
                                <th className="py-2 pr-3 font-medium">Level</th>
                                <th className="py-2 pr-3 font-medium">Subject</th>
                                <th className="py-2 pr-3 font-medium">Score</th>
                                <th className="py-2 pr-3 font-medium">%</th>
                                <th className="py-2 pr-3 font-medium">Date</th>
                            </tr>
                        </thead>
                        <tbody>
                            {results.map((r) => (
                                <tr key={r.id} className="border-b border-slate-100 last:border-0">
                                    <td className="py-2.5 pr-3 font-medium text-slate-900">{r.studentName}</td>
                                    <td className="py-2.5 pr-3 text-slate-500">{r.schoolName || '—'}</td>
                                    <td className="py-2.5 pr-3 text-slate-500">{levelLabel(r.level)}</td>
                                    <td className="py-2.5 pr-3 text-slate-500">{r.subjectName}</td>
                                    <td className="py-2.5 pr-3 text-slate-500">
                                        {r.score}/{r.total}
                                    </td>
                                    <td className="py-2.5 pr-3 text-slate-500">{r.percent}%</td>
                                    <td className="py-2.5 pr-3 text-slate-500">{new Date(r.createdAt).toLocaleDateString()}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

function MessagesAdmin({
    code,
    messages,
    reload,
    flash,
    isMariaDb,
}: {
    code: string;
    messages: ContactMsg[];
    reload: () => Promise<void>;
    flash: Flash;
    isMariaDb: boolean;
}) {
    const [search, setSearch] = useState('');
    const [topicFilter, setTopicFilter] = useState('all');
    const [selectedMsg, setSelectedMsg] = useState<ContactMsg | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    const handleRefresh = async () => {
        setRefreshing(true);
        try {
            await reload();
            flash(true, 'Inquiries refreshed.');
        } catch (e) {
            flash(false, errMsg(e, 'Could not refresh messages.'));
        } finally {
            setRefreshing(false);
        }
    };

    const handleDelete = async (msg: ContactMsg) => {
        if (!window.confirm(`Delete message from "${msg.name}"?`)) return;
        setDeletingId(msg.id);
        try {
            await api.post(`/api/admin/messages/${msg.id}/delete`, { passcode: code });
            if (selectedMsg?.id === msg.id) setSelectedMsg(null);
            await reload();
            flash(true, 'Message deleted.');
        } catch (e) {
            flash(false, errMsg(e, 'Could not delete message.'));
        } finally {
            setDeletingId(null);
        }
    };

    const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
    const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);

    const insertTemplate = (msg: ContactMsg, type: 'thankyou' | 'reviewing' | 'meeting' | 'ai' | 'formal') => {
        let body = '';
        if (type === 'thankyou') {
            body = `Dear ${msg.name},\n\nThank you for reaching out to Codecastic GH regarding "${msg.topic || 'your inquiry'}".\n\nWe have received your message and our team is currently attending to it. We will get back to you with full details shortly.\n\nWarm regards,\nCodecastic GH Team\ninfo@codecasticgh.com\nhttps://codecasticgh.com`;
        } else if (type === 'reviewing') {
            body = `Dear ${msg.name},\n\nThank you for your inquiry regarding "${msg.topic || 'Codecastic GH'}".\n\nWe have reviewed your request:\n"${msg.message.slice(0, 140)}${msg.message.length > 140 ? '...' : ''}"\n\nWe would be glad to assist you. Could you share any additional requirements, timeline, or preferred start date?\n\nBest regards,\nCodecastic GH Team\ninfo@codecasticgh.com`;
        } else if (type === 'meeting') {
            body = `Dear ${msg.name},\n\nThank you for getting in touch with Codecastic GH.\n\nWe would love to invite you for a brief discovery call or WhatsApp consultation to discuss your "${msg.topic || 'project'}" in detail.\n\nPlease let us know what day and time works best for you, or reach us on WhatsApp at +233 24 459 7593.\n\nBest regards,\nCodecastic GH Team\ninfo@codecasticgh.com\nhttps://codecasticgh.com`;
        } else if (type === 'ai') {
            body = `Dear ${msg.name},\n\nThank you for contacting Codecastic GH regarding "${msg.topic || 'your inquiry'}".\n\nWe appreciate your interest in our digital solutions and educational technology platforms. Regarding your note:\n"${msg.message}"\n\nOur team is prepared to assist you promptly. A dedicated specialist will follow up with the requested information shortly.\n\nPlease feel free to reply directly to this email or reach us at info@codecasticgh.com for any immediate updates.\n\nSincerely,\nCodecastic GH Team\nhttps://codecasticgh.com`;
        } else if (type === 'formal') {
            const curr = replyTexts[msg.id] || '';
            body = `Dear ${msg.name},\n\n${curr.trim() || 'Thank you for contacting Codecastic GH.'}\n\nWarm regards,\nCodecastic GH Team\ninfo@codecasticgh.com\nhttps://codecasticgh.com`;
        }

        setReplyTexts((prev) => ({
            ...prev,
            [msg.id]: body,
        }));
    };

    const clearReply = (id: string) => {
        setReplyTexts((prev) => {
            const copy = { ...prev };
            delete copy[id];
            return copy;
        });
    };

    const handleSendDirectReply = async (msg: ContactMsg) => {
        const text = (replyTexts[msg.id] || '').trim();
        if (!text) {
            flash(false, 'Please write a reply message before sending.');
            return;
        }
        setSendingReplyId(msg.id);
        try {
            await api.post(`/api/admin/messages/${msg.id}/reply`, {
                passcode: code,
                replyMessage: text,
            });
            flash(true, `Direct reply sent successfully from info@codecasticgh.com to ${msg.email}!`);
            await reload();
            clearReply(msg.id);
        } catch (e: any) {
            flash(
                false,
                errMsg(e, 'Could not send reply email. Verify that SMTP_PASS is configured in cPanel Node.js environment variables.')
            );
        } finally {
            setSendingReplyId(null);
        }
    };

    const topics = Array.from(new Set(messages.map((m) => m.topic).filter(Boolean)));

    const filtered = messages.filter((m) => {
        const matchesTopic = topicFilter === 'all' || m.topic === topicFilter;
        const q = search.toLowerCase().trim();
        const matchesSearch =
            !q ||
            (m.name || '').toLowerCase().includes(q) ||
            (m.email || '').toLowerCase().includes(q) ||
            (m.phone || '').toLowerCase().includes(q) ||
            (m.topic || '').toLowerCase().includes(q) ||
            (m.message || '').toLowerCase().includes(q);
        return matchesTopic && matchesSearch;
    });

    const formatGhanaDate = (ts?: number) => {
        if (!ts) return 'Unknown';
        try {
            return new Date(ts).toLocaleString('en-GH', {
                dateStyle: 'medium',
                timeStyle: 'short',
            });
        } catch {
            return new Date(ts).toLocaleString();
        }
    };

    return (
        <section className="space-y-4">
            {/* Top Toolbar */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-[#364c83]">
                                <Mail size={16} />
                            </span>
                            <h2 className="text-base font-bold text-slate-900">
                                Contact &amp; Inquiries Inbox ({messages.length})
                            </h2>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                            All messages submitted through the website contact forms are saved securely and listed below.
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {isMariaDb ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 border border-emerald-200">
                                <Database size={13} />
                                MariaDB Enterprise Active
                            </span>
                        ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                                <Database size={13} />
                                JSON Flat-File Storage
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={handleRefresh}
                            disabled={refreshing}
                            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                            <RotateCcw size={13} className={refreshing ? 'animate-spin' : ''} />
                            Refresh
                        </button>
                        <a
                            href="/inbox"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-[#364c83] hover:bg-indigo-100 transition"
                        >
                            Open Dedicated Inbox
                            <ExternalLink size={12} />
                        </a>
                    </div>
                </div>

                {/* Filters */}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[220px]">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search by name, email, phone, topic, or content..."
                            className="input pl-9 text-xs"
                        />
                    </div>
                    {topics.length > 0 && (
                        <div className="w-full sm:w-56">
                            <select
                                value={topicFilter}
                                onChange={(e) => setTopicFilter(e.target.value)}
                                className="input text-xs"
                            >
                                <option value="all">All Topics ({messages.length})</option>
                                {topics.map((t) => (
                                    <option key={t} value={t}>
                                        {t} ({messages.filter((m) => m.topic === t).length})
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                </div>
            </div>

            {/* Messages List */}
            {filtered.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
                    <Mail size={32} className="mx-auto text-slate-300" />
                    <p className="mt-3 text-sm font-semibold text-slate-700">No messages found</p>
                    <p className="mt-1 text-xs text-slate-400">
                        {messages.length === 0
                            ? 'Contact form submissions will appear here once visitors submit messages.'
                            : 'No inquiries match your current search or topic filter.'}
                    </p>
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-3">
                    {filtered.map((msg) => {
                        const isExpanded = selectedMsg?.id === msg.id;
                        return (
                            <div
                                key={msg.id}
                                className={`rounded-xl border transition-all duration-200 bg-white ${
                                    isExpanded
                                        ? 'border-[#364c83] ring-1 ring-[#364c83] shadow-md'
                                        : 'border-slate-200 shadow-sm hover:border-slate-300'
                                }`}
                            >
                                <div className="p-4 sm:p-5">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <h3 className="text-sm font-bold text-slate-900">{msg.name}</h3>
                                                {msg.topic && (
                                                    <span className="inline-block rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#364c83]">
                                                        {msg.topic}
                                                    </span>
                                                )}
                                                {msg.repliedAt && (
                                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                                                        <CheckCircle2 size={11} className="text-emerald-600" />
                                                        Replied
                                                    </span>
                                                )}
                                                <span className="text-[11px] text-slate-400">
                                                    {formatGhanaDate(msg.createdAt)}
                                                </span>
                                            </div>

                                            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                                {msg.email && (
                                                    <a
                                                        href={`mailto:${encodeURIComponent(msg.email)}?subject=Re: ${encodeURIComponent(msg.topic || 'Inquiry on Codecastic GH')}`}
                                                        className="inline-flex items-center gap-1 hover:text-[#364c83] hover:underline"
                                                    >
                                                        <Mail size={12} />
                                                        {msg.email}
                                                    </a>
                                                )}
                                                {msg.phone && (
                                                    <a
                                                        href={`tel:${msg.phone}`}
                                                        className="inline-flex items-center gap-1 hover:text-[#364c83] hover:underline"
                                                    >
                                                        <Phone size={12} />
                                                        {msg.phone}
                                                    </a>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => setSelectedMsg(isExpanded ? null : msg)}
                                                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                                            >
                                                {isExpanded ? 'Hide' : 'View'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(msg)}
                                                disabled={deletingId === msg.id}
                                                className="rounded-lg border border-red-200 p-1.5 text-xs text-red-600 hover:bg-red-50 transition disabled:opacity-50"
                                                title="Delete message"
                                            >
                                                <Trash2 size={13} />
                                            </button>
                                        </div>
                                    </div>

                                    {/* Message Body */}
                                    <div className="mt-3">
                                        <p
                                            className={`text-xs text-slate-700 leading-relaxed whitespace-pre-wrap ${
                                                isExpanded ? '' : 'line-clamp-2'
                                            }`}
                                        >
                                            {msg.message}
                                        </p>
                                    </div>

                                    {/* Collapsed Quick Actions */}
                                    {!isExpanded && (
                                        <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedMsg(msg);
                                                        if (!replyTexts[msg.id]) insertTemplate(msg, 'thankyou');
                                                    }}
                                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#364c83] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1f2d57] transition shadow-xs"
                                                >
                                                    <CornerUpLeft size={12} />
                                                    Reply by Email
                                                </button>
                                                {msg.phone && (
                                                    <a
                                                        href={`https://wa.me/${msg.phone.replace(/[^0-9]/g, '')}?text=Hello%20${encodeURIComponent(msg.name)},%20thank%20you%20for%20contacting%20Codecastic%20GH.`}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                                                    >
                                                        <Phone size={12} />
                                                        WhatsApp Reply
                                                    </a>
                                                )}
                                            </div>
                                            <span className="text-[11px] text-slate-400">ID: {msg.id}</span>
                                        </div>
                                    )}

                                    {/* Expanded: Previous Reply & Gmail-Style Direct Reply Composer */}
                                    {isExpanded && (
                                        <div className="mt-4 pt-3 border-t border-slate-100 space-y-3.5">
                                            {/* Previous Sent Reply Banner (if available) */}
                                            {msg.lastReply && (
                                                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs space-y-1">
                                                    <div className="flex items-center justify-between text-emerald-800 font-semibold">
                                                        <span className="flex items-center gap-1.5">
                                                            <CheckCircle2 size={13} className="text-emerald-600" />
                                                            Last Reply Sent from info@codecasticgh.com
                                                        </span>
                                                        <span className="text-[11px] text-emerald-600 font-normal">
                                                            {formatGhanaDate(msg.repliedAt)}
                                                        </span>
                                                    </div>
                                                    <p className="text-slate-700 whitespace-pre-wrap text-[11px] leading-relaxed bg-white/70 rounded-lg p-2 border border-emerald-100">
                                                        {msg.lastReply}
                                                    </p>
                                                </div>
                                            )}

                                            {/* Gmail-Style Direct Reply Composer Box (matching user reference) */}
                                            <div className="flex items-start gap-3 pt-1">
                                                {/* Left Sender Avatar (orange circle with initial matching image 2) */}
                                                <div
                                                    className="w-9 h-9 rounded-full bg-[#f97316] text-white flex items-center justify-center font-bold text-sm shadow-xs flex-shrink-0 select-none"
                                                    title="Admin (Codecastic GH)"
                                                >
                                                    {msg.name ? msg.name.charAt(0).toLowerCase() : 'm'}
                                                </div>

                                                {/* Main Composer Box */}
                                                <div className="flex-1 rounded-2xl border border-slate-200 bg-white shadow-xs hover:border-slate-300 transition-all focus-within:border-[#1a73e8] focus-within:ring-2 focus-within:ring-[#1a73e8]/20 overflow-hidden">
                                                    {/* Header: Recipients & Popout */}
                                                    <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1.5 text-xs border-b border-slate-100 bg-slate-50/60">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                                                                <CornerUpLeft size={13} className="text-slate-600" />
                                                                <ChevronDown size={11} className="-ml-0.5 text-slate-400" />
                                                                <span className="font-semibold text-slate-700">Recipients</span>
                                                            </span>
                                                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-800">
                                                                {msg.name} &lt;{msg.email}&gt;
                                                            </span>
                                                            <span className="text-[11px] text-slate-400 hidden sm:inline">
                                                                &bull; From: <strong className="text-[#364c83]">info@codecasticgh.com</strong>
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 text-slate-400">
                                                            <a
                                                                href="https://codecasticgh.com/webmail"
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                title="Open official cPanel Webmail in new tab"
                                                                className="p-1 hover:text-slate-700 hover:bg-slate-200/70 rounded transition"
                                                            >
                                                                <ExternalLink size={13} />
                                                            </a>
                                                        </div>
                                                    </div>

                                                    {/* Textarea Body */}
                                                    <div className="px-3.5 py-2.5">
                                                        <textarea
                                                            value={replyTexts[msg.id] ?? ''}
                                                            onChange={(e) =>
                                                                setReplyTexts((prev) => ({ ...prev, [msg.id]: e.target.value }))
                                                            }
                                                            rows={3}
                                                            placeholder={`Write your reply to ${msg.name}... (Press Send to deliver from info@codecasticgh.com)`}
                                                            className="w-full text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none resize-y min-h-[85px] leading-relaxed bg-transparent"
                                                        />
                                                    </div>

                                                    {/* Smart Templates Bar (matching image 2 "Describe your message" bar) */}
                                                    <div className="mx-3 mb-2 flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-slate-100/70 border border-slate-200/60 px-2.5 py-1 text-xs">
                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                                                                <Sparkles size={12} className="text-amber-500" />
                                                                <span className="hidden sm:inline">Templates:</span>
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => insertTemplate(msg, 'thankyou')}
                                                                className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-700 border border-slate-200 hover:bg-slate-50 hover:text-indigo-600 transition shadow-2xs"
                                                            >
                                                                &ldquo;Thank you for reaching out&rdquo;
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => insertTemplate(msg, 'reviewing')}
                                                                className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-700 border border-slate-200 hover:bg-slate-50 hover:text-indigo-600 transition shadow-2xs"
                                                            >
                                                                &ldquo;Under review&rdquo;
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => insertTemplate(msg, 'meeting')}
                                                                className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-700 border border-slate-200 hover:bg-slate-50 hover:text-indigo-600 transition shadow-2xs"
                                                            >
                                                                &ldquo;Schedule consultation&rdquo;
                                                            </button>
                                                        </div>
                                                        <div className="flex items-center gap-1 text-slate-400">
                                                            <button
                                                                type="button"
                                                                onClick={() => clearReply(msg.id)}
                                                                className="p-1 hover:text-slate-600 hover:bg-slate-200/60 rounded text-[11px]"
                                                                title="Clear / Undo draft"
                                                            >
                                                                <RotateCcw size={11} />
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Bottom Action Bar matching image 2 */}
                                                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1 border-t border-slate-100 bg-white">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            {/* Blue Send Pill Button */}
                                                            <div className="inline-flex rounded-full shadow-xs">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleSendDirectReply(msg)}
                                                                    disabled={
                                                                        sendingReplyId === msg.id ||
                                                                        !(replyTexts[msg.id] || '').trim()
                                                                    }
                                                                    className="inline-flex items-center gap-1.5 rounded-l-full bg-[#1a73e8] hover:bg-[#1557b0] text-white px-4 py-1.5 text-xs font-semibold disabled:opacity-50 transition active:scale-95"
                                                                >
                                                                    {sendingReplyId === msg.id ? (
                                                                        <>
                                                                            <Loader2 size={12} className="animate-spin" />
                                                                            <span>Sending...</span>
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <Send size={12} />
                                                                            <span>Send</span>
                                                                        </>
                                                                    )}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleSendDirectReply(msg)}
                                                                    disabled={
                                                                        sendingReplyId === msg.id ||
                                                                        !(replyTexts[msg.id] || '').trim()
                                                                    }
                                                                    title="Send options"
                                                                    aria-label="Send options"
                                                                    className="rounded-r-full bg-[#1557b0] hover:bg-[#0d47a1] text-white px-2 py-1.5 text-xs border-l border-white/20 disabled:opacity-50"
                                                                >
                                                                    <ChevronDown size={11} />
                                                                </button>
                                                            </div>

                                                            {/* AI Reply Chip */}
                                                            <button
                                                                type="button"
                                                                onClick={() => insertTemplate(msg, 'ai')}
                                                                className="inline-flex items-center gap-1 rounded-full bg-slate-100 hover:bg-indigo-50 hover:text-[#364c83] px-2.5 py-1 text-xs font-medium text-slate-600 transition"
                                                                title="Generate smart reply based on visitor's inquiry"
                                                            >
                                                                <Sparkles size={11} className="text-amber-500" />
                                                                <span>AI reply</span>
                                                            </button>

                                                            {/* Formatting Tools: Aa, 📎, 🔗 */}
                                                            <div className="hidden sm:flex items-center gap-1 text-slate-400 pl-1">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => insertTemplate(msg, 'formal')}
                                                                    className="p-1 hover:text-slate-700 hover:bg-slate-100 rounded text-xs font-serif font-bold"
                                                                    title="Format formal greeting & sign-off"
                                                                >
                                                                    Aa
                                                                </button>
                                                                <a
                                                                    href="https://codecasticgh.com/webmail"
                                                                    target="_blank"
                                                                    rel="noreferrer"
                                                                    className="p-1 hover:text-slate-700 hover:bg-slate-100 rounded"
                                                                    title="Attach files (opens cPanel Webmail)"
                                                                >
                                                                    <Paperclip size={13} />
                                                                </a>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setReplyTexts((prev) => ({
                                                                            ...prev,
                                                                            [msg.id]:
                                                                                (prev[msg.id] || '') +
                                                                                '\nhttps://codecasticgh.com',
                                                                        }));
                                                                    }}
                                                                    className="p-1 hover:text-slate-700 hover:bg-slate-100 rounded"
                                                                    title="Insert website link"
                                                                >
                                                                    <ExternalLink size={13} />
                                                                </button>
                                                            </div>
                                                        </div>

                                                        {/* Right Actions: Discard Trash */}
                                                        <div className="flex items-center gap-2">
                                                            <button
                                                                type="button"
                                                                onClick={() => clearReply(msg.id)}
                                                                className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition"
                                                                title="Clear draft"
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* External Alternate Channels & Info */}
                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-slate-400 border-t border-slate-100">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-slate-500 font-medium">Alternate reply options:</span>
                                                    {msg.email && (
                                                        <a
                                                            href={`mailto:${encodeURIComponent(msg.email)}?cc=info@codecasticgh.com&subject=Re: ${encodeURIComponent(msg.topic || 'Inquiry on Codecastic GH')}`}
                                                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                                        >
                                                            <Mail size={11} />
                                                            Open Mail App
                                                        </a>
                                                    )}
                                                    <a
                                                        href="https://codecasticgh.com/webmail"
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50/50 px-2 py-0.5 text-[#364c83] hover:bg-indigo-100"
                                                    >
                                                        <ExternalLink size={11} />
                                                        cPanel Webmail
                                                    </a>
                                                    {msg.phone && (
                                                        <a
                                                            href={`https://wa.me/${msg.phone.replace(/[^0-9]/g, '')}?text=Hello%20${encodeURIComponent(msg.name)},%20thank%20you%20for%20contacting%20Codecastic%20GH.`}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-800 hover:bg-emerald-100"
                                                        >
                                                            <Phone size={11} />
                                                            WhatsApp
                                                        </a>
                                                    )}
                                                </div>
                                                <span>ID: {msg.id}</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

/* ------------------------------------------------------------------ */
/* Candidates & Performance Monitoring Dashboard                      */
/* ------------------------------------------------------------------ */

type CardKey = 'candidates' | 'exams' | 'average' | 'pass' | 'distinction';

function CandidatesAdmin({
    code,
    candidates,
    stats,
    reload,
    flash,
    isSuperAdmin,
}: {
    code: string;
    candidates: CandidateRow[];
    stats: CandidatesStats | null;
    reload: () => Promise<void>;
    flash: Flash;
    isSuperAdmin?: boolean;
}) {
    const [search, setSearch] = useState('');
    const [trackFilter, setTrackFilter] = useState<'all' | string>('all');
    const [statusFilter, setStatusFilter] = useState<'all' | 'Distinction' | 'Pass' | 'Remedial' | 'Pending'>('all');
    const [selectedCandidate, setSelectedCandidate] = useState<CandidateRow | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [activeCard, setActiveCard] = useState<CardKey | null>(null);
    const [rolePromotingEmail, setRolePromotingEmail] = useState<string | null>(null);
    const [showRecoveryPanel, setShowRecoveryPanel] = useState(false);
    const [scanningBackups, setScanningBackups] = useState(false);
    const [recoveringBackups, setRecoveringBackups] = useState(false);
    const [scanResult, setScanResult] = useState<{
        foundFiles: { path: string; file: string; size: number; modifiedAt: number; isDbShape: boolean; usersCount: number; resultsCount: number; questionsCount: number; schoolsCount: number }[];
        currentCounts?: { users: number; results: number; questions: number; subjects: number; schools: number };
    } | null>(null);

    const handleScanBackups = async () => {
        setScanningBackups(true);
        try {
            const res = await api.post('/api/admin/scan-server', { passcode: code });
            setScanResult(res.data);
            setShowRecoveryPanel(true);
            flash(true, `Scanned server storage: found ${res.data?.foundFiles?.length || 0} JSON/backup file(s).`);
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not scan server backups.'));
        } finally {
            setScanningBackups(false);
        }
    };

    const handleRecoverAllBackups = async (backupData?: any) => {
        setRecoveringBackups(true);
        try {
            const res = await api.post('/api/admin/recover-backups', {
                passcode: code,
                ...(backupData ? { backupData } : {}),
            });
            const r = res.data?.recovered || {};
            flash(
                true,
                `Recovery complete! Restored ${r.users || 0} users, ${r.results || 0} exam results, ${r.questions || 0} questions, ${r.subjects || 0} subjects, ${r.schools || 0} schools.`
            );
            await reload();
            await handleScanBackups();
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not recover backup data.'));
        } finally {
            setRecoveringBackups(false);
        }
    };

    const handleUploadBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                const parsed = JSON.parse(String(reader.result || '{}'));
                await handleRecoverAllBackups(parsed);
            } catch {
                flash(false, 'Invalid JSON backup file.');
            }
        };
        reader.readAsText(file);
        e.target.value = '';
    };

    const handleDownloadFullBackup = async () => {
        try {
            const res = await api.post('/api/admin/export-backup', { passcode: code });
            const blob = new Blob([JSON.stringify(res.data?.backup || {}, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `ExamHub_Full_Backup_${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            flash(true, 'Full database backup downloaded! Keep this file safe.');
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not export database backup.'));
        }
    };

    const handleCreateServerSnapshot = async () => {
        setScanningBackups(true);
        try {
            const res = await api.post('/api/admin/create-backup', { passcode: code });
            flash(true, `Server snapshot saved: ${res.data?.file}`);
            await handleScanBackups();
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not create server snapshot.'));
        } finally {
            setScanningBackups(false);
        }
    };

    const handlePromoteCandidate = async (c: CandidateRow, newRole: 'admin' | 'editor' | 'candidate') => {
        setRolePromotingEmail(c.email);
        try {
            const res = await api.post('/api/admin/roles/promote', {
                passcode: code,
                targetEmail: c.email,
                targetUserId: c.id,
                newRole,
            });
            flash(true, res.data?.message || 'Candidate role successfully updated!');
            await reload();
        } catch (e: any) {
            flash(false, errMsg(e, 'Could not update candidate role.'));
        } finally {
            setRolePromotingEmail(null);
        }
    };

    const handleRefresh = async () => {
        setRefreshing(true);
        try {
            await reload();
            flash(true, 'Candidate monitoring records refreshed.');
        } catch (e) {
            flash(false, errMsg(e, 'Could not refresh candidates.'));
        } finally {
            setRefreshing(false);
        }
    };

    const gesCount = candidates.filter((c) => c.accountType === 'ges-promo').length;
    const studentCount = candidates.filter((c) => c.accountType !== 'ges-promo').length;

    // Detailed analytics for revealed card panels
    const trackCounts = {
        gesPromo: candidates.filter((c) => c.accountType === 'ges-promo').length,
        basic: candidates.filter((c) => c.accountType !== 'ges-promo' && (c.gradeLevel === 'BECE' || (typeof c.gradeLevel === 'number' && c.gradeLevel >= 4 && c.gradeLevel <= 9))).length,
        shs: candidates.filter((c) => c.accountType !== 'ges-promo' && (c.gradeLevel === 'WASSCE' || SHS_LEVELS.includes(String(c.gradeLevel)))).length,
        gtle: candidates.filter((c) => c.accountType !== 'ges-promo' && c.gradeLevel === 'GTLE').length,
    };

    const regionsMap: Record<string, number> = {};
    candidates.forEach((c) => {
        if (c.region) regionsMap[c.region] = (regionsMap[c.region] || 0) + 1;
    });

    const distinctionCandidates = candidates.filter((c) => c.performanceStatus === 'Distinction');
    const passCandidates = candidates.filter((c) => c.performanceStatus === 'Pass');
    const remedialCandidates = candidates.filter((c) => c.performanceStatus === 'Remedial');
    const pendingCandidates = candidates.filter((c) => c.performanceStatus === 'Pending');

    const allRecentExams = candidates
        .flatMap((c) => c.recentResults.map((r) => ({ ...r, candidateName: c.name, candidateEmail: c.email })))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const subjectAttemptMap: Record<string, number> = {};
    allRecentExams.forEach((e) => {
        const key = e.subjectName || 'General';
        subjectAttemptMap[key] = (subjectAttemptMap[key] || 0) + 1;
    });

    const scoreBrackets = {
        mastery: allRecentExams.filter((e) => e.percent >= 90).length,
        distinction: allRecentExams.filter((e) => e.percent >= 75 && e.percent < 90).length,
        pass: allRecentExams.filter((e) => e.percent >= 50 && e.percent < 75).length,
        remedial: allRecentExams.filter((e) => e.percent < 50).length,
    };

    const toggleCard = (key: CardKey) => {
        setActiveCard((curr) => (curr === key ? null : key));
    };

    const filtered = candidates.filter((c) => {
        if (search.trim()) {
            const q = search.toLowerCase();
            const matchName = c.name.toLowerCase().includes(q);
            const matchEmail = c.email.toLowerCase().includes(q);
            const matchSchool = (c.schoolName || '').toLowerCase().includes(q);
            const matchRank = (c.promotionRank || '').toLowerCase().includes(q);
            if (!matchName && !matchEmail && !matchSchool && !matchRank) return false;
        }

        if (trackFilter !== 'all') {
            if (trackFilter === 'ges-promo' && c.accountType !== 'ges-promo') return false;
            if (trackFilter === 'basic' && (c.accountType === 'ges-promo' || (c.gradeLevel !== 'BECE' && (typeof c.gradeLevel !== 'number' || c.gradeLevel < 4 || c.gradeLevel > 9)))) {
                return false;
            }
            if (trackFilter === 'shs' && (c.accountType === 'ges-promo' || (c.gradeLevel !== 'WASSCE' && !SHS_LEVELS.includes(String(c.gradeLevel))))) return false;
            if (trackFilter === 'gtle' && (c.accountType === 'ges-promo' || c.gradeLevel !== 'GTLE')) return false;
        }

        if (statusFilter !== 'all' && c.performanceStatus !== statusFilter) {
            return false;
        }

        return true;
    });

    const formatRelativeOrDate = (ts: number | null) => {
        if (!ts) return 'Not scheduled / Pending';
        const diffMs = Date.now() - ts;
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);
        if (diffMins < 2) return 'Just now';
        if (diffMins < 60) return `${diffMins} mins ago`;
        if (diffHours < 24) return `${diffHours} hr${diffHours === 1 ? '' : 's'} ago`;
        if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? '' : 's'} ago`;
        return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    return (
        <div className="space-y-6 w-full max-w-full min-w-0">
            {/* Header & Refresh */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                        <Activity size={12} />
                        Admin Monitoring Hub
                    </span>
                    <h2 className="mt-1 text-lg font-bold text-slate-900">
                        Registered Candidates &amp; Performance Dashboard
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                        Click on any metric card below to reveal detailed candidate breakdowns, score distributions, and performance logs.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => (scanResult ? setShowRecoveryPanel((v) => !v) : handleScanBackups())}
                        disabled={scanningBackups}
                        className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 shadow-sm transition hover:bg-amber-100 disabled:opacity-50"
                    >
                        {scanningBackups ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />}
                        {showRecoveryPanel ? 'Hide Recovery Tool' : 'Recover Omitted Data'}
                    </button>
                    <button
                        type="button"
                        onClick={handleRefresh}
                        disabled={refreshing}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
                    >
                        <RotateCcw size={13} className={refreshing ? 'animate-spin text-[#364c83]' : ''} />
                        Refresh Monitoring
                    </button>
                </div>
            </div>

            {showRecoveryPanel && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50/60 p-5 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h3 className="text-sm font-extrabold text-amber-950 flex items-center gap-1.5">
                                <Database size={15} className="text-amber-700" />
                                Database Backup Scanner &amp; Omitted Record Recovery
                            </h3>
                            <p className="text-xs text-amber-900/80 mt-0.5">
                                Scans daily rolling backups (<code className="bg-white/80 px-1 rounded">data/backups/</code>), <code className="bg-white/80 px-1 rounded">seed.json</code>, and server storage to restore any omitted users, exam results, questions, or schools without overwriting current records.
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={handleDownloadFullBackup}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                            >
                                <Download size={12} />
                                Download Full Backup (.json)
                            </button>
                            <button
                                type="button"
                                onClick={handleCreateServerSnapshot}
                                disabled={scanningBackups}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
                            >
                                Save Server Snapshot
                            </button>
                            <button
                                type="button"
                                onClick={handleScanBackups}
                                disabled={scanningBackups}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                            >
                                {scanningBackups ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                                Re-Scan Server
                            </button>
                            <button
                                type="button"
                                onClick={() => handleRecoverAllBackups()}
                                disabled={recoveringBackups}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#364c83] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                            >
                                {recoveringBackups ? <Loader2 size={12} className="animate-spin" /> : <Database size={12} />}
                                Merge &amp; Recover All Server Backups
                            </button>
                            <label className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-bold text-[#364c83] hover:bg-indigo-50 cursor-pointer">
                                <Upload size={12} />
                                Restore From Local .json
                                <input type="file" accept=".json,application/json" onChange={handleUploadBackupFile} className="hidden" />
                            </label>
                        </div>
                    </div>

                    {scanResult && (
                        <div className="space-y-2">
                            {scanResult.currentCounts && (
                                <div className="flex flex-wrap gap-2 text-[11px] font-bold text-slate-700">
                                    <span className="rounded-md bg-white px-2.5 py-1 border border-slate-200">Live Users: {scanResult.currentCounts.users}</span>
                                    <span className="rounded-md bg-white px-2.5 py-1 border border-slate-200">Live Results: {scanResult.currentCounts.results}</span>
                                    <span className="rounded-md bg-white px-2.5 py-1 border border-slate-200">Live Questions: {scanResult.currentCounts.questions}</span>
                                    <span className="rounded-md bg-white px-2.5 py-1 border border-slate-200">Live Schools: {scanResult.currentCounts.schools}</span>
                                </div>
                            )}
                            <div className="max-h-56 overflow-y-auto rounded-xl border border-amber-200 bg-white divide-y divide-slate-100 text-xs">
                                {scanResult.foundFiles.length === 0 ? (
                                    <div className="p-4 text-center text-slate-500">No backup JSON files found on server.</div>
                                ) : (
                                    scanResult.foundFiles.map((f, idx) => (
                                        <div key={`${f.path}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                                            <div>
                                                <div className="font-bold text-slate-900">{f.file}</div>
                                                <div className="text-[10px] text-slate-500 font-mono">{f.path}</div>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                                <span className="rounded bg-indigo-50 px-2 py-0.5 font-bold text-[#364c83]">Users: {f.usersCount}</span>
                                                <span className="rounded bg-emerald-50 px-2 py-0.5 font-bold text-emerald-800">Results: {f.resultsCount}</span>
                                                <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">Questions: {f.questionsCount}</span>
                                                <span className="text-slate-400">{Math.round(f.size / 1024)} KB</span>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Responsive, Clickable KPI Metric Overview Cards */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 w-full">
                {/* 1. Total Candidates Card */}
                <button
                    type="button"
                    onClick={() => toggleCard('candidates')}
                    aria-expanded={activeCard === 'candidates'}
                    className={`group rounded-xl border p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                        activeCard === 'candidates'
                            ? 'border-[#364c83] bg-indigo-50/50 ring-2 ring-[#364c83]/20 shadow-md'
                            : 'border-slate-200 bg-white hover:border-[#364c83]'
                    }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-500 group-hover:text-slate-800">
                            Total Candidates
                        </span>
                        <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                                activeCard === 'candidates'
                                    ? 'bg-[#364c83] text-white'
                                    : 'bg-indigo-50 text-[#364c83] group-hover:bg-[#364c83] group-hover:text-white'
                            }`}
                        >
                            <Users size={14} />
                        </span>
                    </div>
                    <p className="mt-2 text-2xl font-bold text-slate-900">
                        {stats?.totalCandidates ?? candidates.length}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span>{gesCount} GES &middot; {studentCount} School</span>
                        <span className="flex items-center gap-0.5 font-bold text-[#364c83]">
                            {activeCard === 'candidates' ? (
                                <>
                                    <span>Hide</span>
                                    <ChevronUp size={12} />
                                </>
                            ) : (
                                <>
                                    <span>Reveal</span>
                                    <ChevronDown size={12} />
                                </>
                            )}
                        </span>
                    </div>
                </button>

                {/* 2. Exams Taken Card */}
                <button
                    type="button"
                    onClick={() => toggleCard('exams')}
                    aria-expanded={activeCard === 'exams'}
                    className={`group rounded-xl border p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                        activeCard === 'exams'
                            ? 'border-[#364c83] bg-indigo-50/50 ring-2 ring-[#364c83]/20 shadow-md'
                            : 'border-slate-200 bg-white hover:border-[#364c83]'
                    }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-500 group-hover:text-slate-800">
                            Exams Taken
                        </span>
                        <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                                activeCard === 'exams'
                                    ? 'bg-[#364c83] text-white'
                                    : 'bg-indigo-50 text-[#364c83] group-hover:bg-[#364c83] group-hover:text-white'
                            }`}
                        >
                            <BarChart3 size={14} />
                        </span>
                    </div>
                    <p className="mt-2 text-2xl font-bold text-slate-900">{stats?.totalExams ?? 0}</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span>Total attempts</span>
                        <span className="flex items-center gap-0.5 font-bold text-[#364c83]">
                            {activeCard === 'exams' ? (
                                <>
                                    <span>Hide</span>
                                    <ChevronUp size={12} />
                                </>
                            ) : (
                                <>
                                    <span>Reveal</span>
                                    <ChevronDown size={12} />
                                </>
                            )}
                        </span>
                    </div>
                </button>

                {/* 3. Overall Average Card */}
                <button
                    type="button"
                    onClick={() => toggleCard('average')}
                    aria-expanded={activeCard === 'average'}
                    className={`group rounded-xl border p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                        activeCard === 'average'
                            ? 'border-[#364c83] bg-indigo-50/50 ring-2 ring-[#364c83]/20 shadow-md'
                            : 'border-slate-200 bg-white hover:border-[#364c83]'
                    }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-500 group-hover:text-slate-800">
                            Overall Average
                        </span>
                        <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                                activeCard === 'average'
                                    ? 'bg-[#364c83] text-white'
                                    : 'bg-indigo-50 text-[#364c83] group-hover:bg-[#364c83] group-hover:text-white'
                            }`}
                        >
                            <TrendingUp size={14} />
                        </span>
                    </div>
                    <p className="mt-2 text-2xl font-bold text-[#364c83]">{stats?.overallAverage ?? 0}%</p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                            className="h-full rounded-full bg-[#364c83]"
                            style={{ width: `${Math.min(100, stats?.overallAverage ?? 0)}%` }}
                        />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span>Score analysis</span>
                        <span className="flex items-center gap-0.5 font-bold text-[#364c83]">
                            {activeCard === 'average' ? (
                                <>
                                    <span>Hide</span>
                                    <ChevronUp size={12} />
                                </>
                            ) : (
                                <>
                                    <span>Reveal</span>
                                    <ChevronDown size={12} />
                                </>
                            )}
                        </span>
                    </div>
                </button>

                {/* 4. Pass Rate Card */}
                <button
                    type="button"
                    onClick={() => toggleCard('pass')}
                    aria-expanded={activeCard === 'pass'}
                    className={`group rounded-xl border p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                        activeCard === 'pass'
                            ? 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-500/20 shadow-md'
                            : 'border-slate-200 bg-white hover:border-emerald-500'
                    }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-500 group-hover:text-slate-800">
                            Pass Rate
                        </span>
                        <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                                activeCard === 'pass'
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-emerald-50 text-emerald-600 group-hover:bg-emerald-600 group-hover:text-white'
                            }`}
                        >
                            <CheckCircle2 size={14} />
                        </span>
                    </div>
                    <p className="mt-2 text-2xl font-bold text-emerald-700">{stats?.passRate ?? 0}%</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span>&ge; 50% score</span>
                        <span className="flex items-center gap-0.5 font-bold text-emerald-700">
                            {activeCard === 'pass' ? (
                                <>
                                    <span>Hide</span>
                                    <ChevronUp size={12} />
                                </>
                            ) : (
                                <>
                                    <span>Reveal</span>
                                    <ChevronDown size={12} />
                                </>
                            )}
                        </span>
                    </div>
                </button>

                {/* 5. Distinction Rate Card */}
                <button
                    type="button"
                    onClick={() => toggleCard('distinction')}
                    aria-expanded={activeCard === 'distinction'}
                    className={`group rounded-xl border p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md cursor-pointer col-span-2 sm:col-span-1 ${
                        activeCard === 'distinction'
                            ? 'border-amber-500 bg-amber-50/40 ring-2 ring-amber-500/20 shadow-md'
                            : 'border-slate-200 bg-white hover:border-amber-500'
                    }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-500 group-hover:text-slate-800">
                            Distinction Rate
                        </span>
                        <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                                activeCard === 'distinction'
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-amber-50 text-amber-600 group-hover:bg-amber-600 group-hover:text-white'
                            }`}
                        >
                            <Award size={14} />
                        </span>
                    </div>
                    <p className="mt-2 text-2xl font-bold text-amber-700">{stats?.distinctionRate ?? 0}%</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span>&ge; 75% honors</span>
                        <span className="flex items-center gap-0.5 font-bold text-amber-700">
                            {activeCard === 'distinction' ? (
                                <>
                                    <span>Hide</span>
                                    <ChevronUp size={12} />
                                </>
                            ) : (
                                <>
                                    <span>Reveal</span>
                                    <ChevronDown size={12} />
                                </>
                            )}
                        </span>
                    </div>
                </button>
            </div>

            {/* Revealed Card Details & Interactive Insights Panel */}
            {activeCard && (
                <div className="rounded-2xl border-2 border-[#364c83] bg-gradient-to-b from-indigo-50/50 to-white p-4 sm:p-5 shadow-lg transition-all w-full max-w-full min-w-0 overflow-hidden">
                    {/* Header of Revealed Panel */}
                    <div className="flex items-start justify-between gap-3 border-b border-indigo-100 pb-3">
                        <div className="flex items-center gap-2.5">
                            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#364c83] text-white shadow-sm">
                                {activeCard === 'candidates' && <Users size={18} />}
                                {activeCard === 'exams' && <BarChart3 size={18} />}
                                {activeCard === 'average' && <TrendingUp size={18} />}
                                {activeCard === 'pass' && <CheckCircle2 size={18} />}
                                {activeCard === 'distinction' && <Award size={18} />}
                            </span>
                            <div>
                                <h3 className="text-base font-bold text-slate-900">
                                    {activeCard === 'candidates' && 'Candidate Demographics & Track Distribution'}
                                    {activeCard === 'exams' && 'Examination Activity & Subject Breakdown'}
                                    {activeCard === 'average' && 'Score Distribution & Performance Benchmarks'}
                                    {activeCard === 'pass' && 'Pass Rate Analytics & Candidates Meeting Benchmark (≥ 50%)'}
                                    {activeCard === 'distinction' && 'Distinction Honors & Top Performers (≥ 75%)'}
                                </h3>
                                <p className="text-xs text-slate-500">
                                    {activeCard === 'candidates' && 'Breakdown of registered candidates across examination categories and Ghana regions.'}
                                    {activeCard === 'exams' && 'Subject volume, attempt counts, and recent completed assessment sessions.'}
                                    {activeCard === 'average' && 'Distribution across high mastery, distinction, proficient pass, and remedial brackets.'}
                                    {activeCard === 'pass' && 'Success metrics and candidates who met the 50% pass threshold.'}
                                    {activeCard === 'distinction' && 'Honor roll of candidates performing at the 75% distinction level.'}
                                </p>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => setActiveCard(null)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                        >
                            <X size={14} />
                            <span>Close</span>
                        </button>
                    </div>

                    {/* Content 1: Candidates Breakdown */}
                    {activeCard === 'candidates' && (
                        <div className="mt-4 space-y-4">
                            <div>
                                <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-600">
                                    Candidates by Examination Track
                                </span>
                                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                                    <div className="rounded-xl border border-indigo-100 bg-white p-3 text-center shadow-xs">
                                        <span className="block text-[11px] font-semibold text-slate-500">GES Promotion</span>
                                        <span className="mt-1 block text-lg font-bold text-[#364c83]">{trackCounts.gesPromo}</span>
                                        <button
                                            type="button"
                                            onClick={() => setTrackFilter('ges-promo')}
                                            className="mt-1.5 text-[10px] font-bold text-[#364c83] hover:underline"
                                        >
                                            Filter table →
                                        </button>
                                    </div>
                                    <div className="rounded-xl border border-indigo-100 bg-white p-3 text-center shadow-xs">
                                        <span className="block text-[11px] font-semibold text-slate-500">Basic 4 – 9 (BECE)</span>
                                        <span className="mt-1 block text-lg font-bold text-[#364c83]">{trackCounts.basic}</span>
                                        <button
                                            type="button"
                                            onClick={() => setTrackFilter('basic')}
                                            className="mt-1.5 text-[10px] font-bold text-[#364c83] hover:underline"
                                        >
                                            Filter table →
                                        </button>
                                    </div>
                                    <div className="rounded-xl border border-indigo-100 bg-white p-3 text-center shadow-xs">
                                        <span className="block text-[11px] font-semibold text-slate-500">WASSCE (SHS 1 – 3)</span>
                                        <span className="mt-1 block text-lg font-bold text-[#364c83]">{trackCounts.shs}</span>
                                        <button
                                            type="button"
                                            onClick={() => setTrackFilter('shs')}
                                            className="mt-1.5 text-[10px] font-bold text-[#364c83] hover:underline"
                                        >
                                            Filter table →
                                        </button>
                                    </div>
                                    <div className="rounded-xl border border-indigo-100 bg-white p-3 text-center shadow-xs">
                                        <span className="block text-[11px] font-semibold text-slate-500">GTLE</span>
                                        <span className="mt-1 block text-lg font-bold text-[#364c83]">{trackCounts.gtle}</span>
                                        <button
                                            type="button"
                                            onClick={() => setTrackFilter('gtle')}
                                            className="mt-1.5 text-[10px] font-bold text-[#364c83] hover:underline"
                                        >
                                            Filter table →
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Regional breakdown for GES Promotion */}
                            <div>
                                <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-600">
                                    Regional Representation (GES Promotion Candidates)
                                </span>
                                {Object.keys(regionsMap).length === 0 ? (
                                    <p className="text-xs text-slate-500">No regional data recorded yet.</p>
                                ) : (
                                    <div className="flex flex-wrap gap-2">
                                        {Object.entries(regionsMap).map(([reg, count]) => (
                                            <span
                                                key={reg}
                                                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs"
                                            >
                                                <span className="h-2 w-2 rounded-full bg-[#364c83]" />
                                                <strong>{reg}:</strong> {count} candidate{count === 1 ? '' : 's'}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Content 2: Exams Activity Breakdown */}
                    {activeCard === 'exams' && (
                        <div className="mt-4 space-y-4">
                            <div>
                                <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-600">
                                    Attempts per Subject / Rank
                                </span>
                                {Object.keys(subjectAttemptMap).length === 0 ? (
                                    <p className="text-xs text-slate-500">No examination attempts logged yet.</p>
                                ) : (
                                    <div className="flex flex-wrap gap-2">
                                        {Object.entries(subjectAttemptMap).map(([subj, count]) => (
                                            <span
                                                key={subj}
                                                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs"
                                            >
                                                <SubjectIcon name={subj} size={14} />
                                                <strong className="text-slate-900">{subj}:</strong> {count} exam{count === 1 ? '' : 's'}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Recent completions list */}
                            <div>
                                <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-600">
                                    Recent Examination Submissions
                                </span>
                                {allRecentExams.length === 0 ? (
                                    <p className="text-xs text-slate-500">No recent submissions recorded.</p>
                                ) : (
                                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                                        {allRecentExams.slice(0, 5).map((e) => (
                                            <div
                                                key={e.id}
                                                className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs"
                                            >
                                                <div>
                                                    <span className="font-semibold text-slate-900">{e.candidateName}</span>
                                                    <span className="block text-[11px] text-slate-500">
                                                        {e.subjectName} &middot; {formatRelativeOrDate(e.createdAt)}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-bold text-slate-900">
                                                        {e.score}/{e.total} ({e.percent}%)
                                                    </span>
                                                    <span
                                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                                            e.percent >= 50
                                                                ? 'bg-emerald-50 text-emerald-700'
                                                                : 'bg-rose-50 text-rose-700'
                                                        }`}
                                                    >
                                                        {e.percent >= 75 ? 'Distinction' : e.percent >= 50 ? 'Pass' : 'Remedial'}
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Content 3: Overall Average Score Breakdown */}
                    {activeCard === 'average' && (
                        <div className="mt-4 space-y-4">
                            <span className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                                Score Brackets Distribution Across All Completed Exams
                            </span>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                                    <span className="block text-[11px] font-bold uppercase text-emerald-700">
                                        High Mastery (90–100%)
                                    </span>
                                    <span className="mt-1 block text-2xl font-bold text-emerald-800">
                                        {scoreBrackets.mastery}
                                    </span>
                                    <span className="text-[11px] text-slate-500">Exemplary performance</span>
                                </div>

                                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                                    <span className="block text-[11px] font-bold uppercase text-amber-700">
                                        Distinction (75–89%)
                                    </span>
                                    <span className="mt-1 block text-2xl font-bold text-amber-800">
                                        {scoreBrackets.distinction}
                                    </span>
                                    <span className="text-[11px] text-slate-500">Honors standard</span>
                                </div>

                                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                                    <span className="block text-[11px] font-bold uppercase text-[#364c83]">
                                        Proficient Pass (50–74%)
                                    </span>
                                    <span className="mt-1 block text-2xl font-bold text-[#364c83]">
                                        {scoreBrackets.pass}
                                    </span>
                                    <span className="text-[11px] text-slate-500">Meets benchmark</span>
                                </div>

                                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                                    <span className="block text-[11px] font-bold uppercase text-rose-700">
                                        Needs Remediation (&lt;50%)
                                    </span>
                                    <span className="mt-1 block text-2xl font-bold text-rose-800">
                                        {scoreBrackets.remedial}
                                    </span>
                                    <span className="text-[11px] text-slate-500">Below threshold</span>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Content 4: Pass Rate Analytics */}
                    {activeCard === 'pass' && (
                        <div className="mt-4 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <span className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                                        Passing Candidate Performance (&ge; 50%)
                                    </span>
                                    <p className="text-xs text-slate-500">
                                        <strong>{passCandidates.length + distinctionCandidates.length}</strong> candidate(s) currently hold a passing or distinction average.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setStatusFilter('Pass')}
                                    className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
                                >
                                    Filter Table to Passing Candidates
                                </button>
                            </div>

                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                <div className="rounded-xl border border-emerald-200 bg-white p-4">
                                    <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
                                        <span>Candidate Pass Threshold</span>
                                        <span>{stats?.passRate ?? 0}%</span>
                                    </div>
                                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-emerald-100">
                                        <div
                                            className="h-full rounded-full bg-emerald-600"
                                            style={{ width: `${Math.min(100, stats?.passRate ?? 0)}%` }}
                                        />
                                    </div>
                                    <p className="mt-2 text-[11px] text-slate-500">
                                        Percentage of completed tests scoring at least 50%.
                                    </p>
                                </div>

                                <div className="rounded-xl border border-slate-200 bg-white p-4">
                                    <span className="block text-xs font-semibold text-slate-700">Status Summary</span>
                                    <div className="mt-2 flex items-center justify-between text-xs">
                                        <span className="text-slate-500">Pass/Distinction candidates:</span>
                                        <strong className="text-emerald-700">{passCandidates.length + distinctionCandidates.length}</strong>
                                    </div>
                                    <div className="mt-1 flex items-center justify-between text-xs">
                                        <span className="text-slate-500">Remedial status (&lt;50%):</span>
                                        <strong className="text-rose-600">{remedialCandidates.length}</strong>
                                    </div>
                                    <div className="mt-1 flex items-center justify-between text-xs">
                                        <span className="text-slate-500">Pending exam attempts:</span>
                                        <strong className="text-slate-600">{pendingCandidates.length}</strong>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Content 5: Distinction Honors & Leaderboard */}
                    {activeCard === 'distinction' && (
                        <div className="mt-4 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <span className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                                        Distinction Honors Roll (&ge; 75%)
                                    </span>
                                    <p className="text-xs text-slate-500">
                                        <strong>{distinctionCandidates.length}</strong> candidate(s) have earned Distinction rank with 75%+ performance.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setStatusFilter('Distinction')}
                                    className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
                                >
                                    Filter Table to Distinction Candidates
                                </button>
                            </div>

                            {distinctionCandidates.length === 0 ? (
                                <p className="rounded-xl border border-slate-200 bg-white p-4 text-center text-xs text-slate-500">
                                    No candidates have achieved 75%+ Distinction yet.
                                </p>
                            ) : (
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    {distinctionCandidates.map((c) => (
                                        <div
                                            key={c.id}
                                            className="flex items-center justify-between rounded-xl border border-amber-200 bg-white p-3.5 shadow-xs"
                                        >
                                            <div>
                                                <span className="font-bold text-slate-900">{c.name}</span>
                                                <span className="block text-[11px] text-slate-500">
                                                    {c.accountType === 'ges-promo' ? c.promotionRank : levelLabel(c.gradeLevel)}
                                                    {c.region ? ` (${c.region})` : ''}
                                                </span>
                                            </div>
                                            <div className="text-right">
                                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">
                                                    <Award size={12} />
                                                    {c.avgPercent}% Avg
                                                </span>
                                                <span className="block text-[10px] text-slate-500">
                                                    Best: {c.bestPercent}%
                                                </span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Filter and Search Bar */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="relative">
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search candidate, email, rank, region..."
                            className="input pl-9"
                        />
                    </div>

                    <div>
                        <select
                            value={trackFilter}
                            onChange={(e) => setTrackFilter(e.target.value)}
                            className="input"
                        >
                            <option value="all">All Exam Categories</option>
                            <option value="ges-promo">GES Promotion Candidates</option>
                            <option value="basic">Basic 4 to 9 (BECE)</option>
                            <option value="shs">WASSCE (SHS 1 – 3)</option>
                            <option value="gtle">GTLE</option>
                        </select>
                    </div>

                    <div>
                        <select
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value as any)}
                            className="input"
                        >
                            <option value="all">All Performance Statuses</option>
                            <option value="Distinction">Distinction (≥75%)</option>
                            <option value="Pass">Pass (50–74%)</option>
                            <option value="Remedial">Remedial (&lt;50%)</option>
                            <option value="Pending">Pending (No exams taken yet)</option>
                        </select>
                    </div>
                </div>

                {/* Category Quick Filter Chips */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] font-semibold text-slate-400 mr-1">Quick Filter:</span>
                    {[
                        { id: 'all', label: 'All Candidates', count: candidates.length },
                        { id: 'ges-promo', label: 'GES Promotion', count: trackCounts.gesPromo },
                        { id: 'basic', label: 'Basic 4 to 9 (BECE)', count: trackCounts.basic },
                        { id: 'shs', label: 'WASSCE (SHS 1–3)', count: trackCounts.shs },
                        { id: 'gtle', label: 'GTLE', count: trackCounts.gtle },
                    ].map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => setTrackFilter(item.id)}
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                                trackFilter === item.id
                                    ? 'bg-[#364c83] text-white shadow-xs'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                        >
                            <span>{item.label}</span>
                            <span
                                className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                                    trackFilter === item.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                                }`}
                            >
                                {item.count}
                            </span>
                        </button>
                    ))}
                </div>

                <div className="flex flex-wrap items-center justify-between text-xs text-slate-500 pt-1 border-t border-slate-100">
                    <span>
                        Showing <strong>{filtered.length}</strong> of <strong>{candidates.length}</strong> candidates
                    </span>
                    {(search || trackFilter !== 'all' || statusFilter !== 'all') && (
                        <button
                            type="button"
                            onClick={() => {
                                setSearch('');
                                setTrackFilter('all');
                                setStatusFilter('all');
                            }}
                            className="font-semibold text-[#364c83] hover:underline"
                        >
                            Clear all filters
                        </button>
                    )}
                </div>
            </div>

            {/* Filter Warning Banner if any candidate is hidden */}
            {filtered.length < candidates.length && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 shadow-xs">
                    <div className="flex items-center gap-2">
                        <AlertCircle size={15} className="text-amber-600 shrink-0" />
                        <span>
                            Filter Active: Showing <strong>{filtered.length}</strong> of <strong>{candidates.length}</strong> total candidates ({candidates.length - filtered.length} candidate{candidates.length - filtered.length === 1 ? '' : 's'} hidden by current filter).
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            setSearch('');
                            setTrackFilter('all');
                            setStatusFilter('all');
                        }}
                        className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white shadow-xs hover:bg-amber-700 transition"
                    >
                        Show All {candidates.length} Candidates
                    </button>
                </div>
            )}

            {/* Candidates Monitoring Table */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden w-full max-w-full">
                {filtered.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                        No registered candidates found matching your search or filters.
                    </div>
                ) : (
                    <div className="w-full overflow-x-auto">
                        <table className="w-full min-w-[760px] text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs uppercase tracking-wide text-slate-500">
                                    <th className="py-3 px-4 font-semibold">Candidate</th>
                                    <th className="py-3 px-3 font-semibold">Level / Promotion Rank</th>
                                    <th className="py-3 px-3 font-semibold">Registered</th>
                                    <th className="py-3 px-3 font-semibold">Exam Schedule &amp; Activity</th>
                                    <th className="py-3 px-3 font-semibold text-center">Exams</th>
                                    <th className="py-3 px-3 font-semibold">Average</th>
                                    <th className="py-3 px-3 font-semibold">Performance</th>
                                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {filtered.map((c) => {
                                    let statusPillClass = 'bg-slate-100 text-slate-700';
                                    if (c.performanceStatus === 'Distinction') {
                                        statusPillClass = 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/20';
                                    } else if (c.performanceStatus === 'Pass') {
                                        statusPillClass = 'bg-indigo-50 text-[#364c83] ring-1 ring-[#364c83]/20';
                                    } else if (c.performanceStatus === 'Remedial') {
                                        statusPillClass = 'bg-rose-50 text-rose-800 ring-1 ring-rose-600/20';
                                    }

                                    const isGes = c.accountType === 'ges-promo';
                                    const rankDisplay = isGes
                                        ? `${c.promotionRank || 'GES Promotion'} ${c.region ? `(${c.region})` : ''}`
                                        : `${levelLabel(c.gradeLevel)} ${c.schoolName ? `· ${c.schoolName}` : ''}`;

                                    return (
                                        <tr key={c.id} className="transition hover:bg-slate-50/60">
                                            <td className="py-3 px-4">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="font-semibold text-slate-900">{c.name}</span>
                                                    {c.email?.toLowerCase() === 'anibrikamark@gmail.com' ? (
                                                        <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-200">
                                                            <Crown size={10} className="text-amber-600" />
                                                            Super Admin
                                                        </span>
                                                    ) : c.adminRole === 'admin' ? (
                                                        <span className="inline-flex items-center gap-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900 border border-indigo-200">
                                                            <ShieldCheck size={10} className="text-[#364c83]" />
                                                            Quiz Admin
                                                        </span>
                                                    ) : c.adminRole === 'editor' ? (
                                                        <span className="inline-flex items-center gap-1 rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-900 border border-purple-200">
                                                            <Pencil size={10} className="text-purple-600" />
                                                            Quiz Editor
                                                        </span>
                                                    ) : null}
                                                </div>
                                                <div className="text-xs text-slate-500">{c.email}</div>
                                            </td>

                                            <td className="py-3 px-3">
                                                <span className="block text-xs font-semibold text-slate-800">
                                                    {rankDisplay}
                                                </span>
                                                <span className="inline-block mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-600">
                                                    {isGes ? 'GES Promotion' : 'Student Candidate'}
                                                </span>
                                            </td>

                                            <td className="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">
                                                <div className="flex items-center gap-1.5">
                                                    <Calendar size={13} className="text-slate-400" />
                                                    {c.registeredAt
                                                        ? new Date(c.registeredAt).toLocaleDateString('en-GB', {
                                                              day: 'numeric',
                                                              month: 'short',
                                                              year: 'numeric',
                                                          })
                                                        : '—'}
                                                </div>
                                            </td>

                                            <td className="py-3 px-3">
                                                {c.lastExamAt ? (
                                                    <div>
                                                        <span className="flex items-center gap-1 text-xs font-medium text-slate-900">
                                                            <Clock size={12} className="text-[#364c83]" />
                                                            {c.lastSubject || 'Exam Taken'}
                                                        </span>
                                                        <span className="text-[11px] text-slate-500">
                                                            {formatRelativeOrDate(c.lastExamAt)}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                                                        <Clock size={12} />
                                                        Pending / No exams yet
                                                    </span>
                                                )}
                                            </td>

                                            <td className="py-3 px-3 text-center">
                                                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-slate-100 px-2 text-xs font-bold text-slate-700">
                                                    {c.examsTaken}
                                                </span>
                                            </td>

                                            <td className="py-3 px-3">
                                                {c.examsTaken > 0 ? (
                                                    <div>
                                                        <span className="text-xs font-bold text-slate-900">
                                                            {c.avgPercent}%
                                                        </span>
                                                        <span className="block text-[10px] text-slate-500">
                                                            Best: {c.bestPercent}%
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="text-xs text-slate-400">—</span>
                                                )}
                                            </td>

                                            <td className="py-3 px-3">
                                                <span
                                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${statusPillClass}`}
                                                >
                                                    {c.performanceStatus}
                                                </span>
                                            </td>

                                            <td className="py-3 px-4 text-right">
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {isSuperAdmin && c.email?.toLowerCase() !== 'anibrikamark@gmail.com' && (
                                                        <div className="inline-flex items-center gap-1">
                                                            {c.adminRole === 'admin' ? (
                                                                <button
                                                                    type="button"
                                                                    disabled={rolePromotingEmail === c.email}
                                                                    onClick={() => handlePromoteCandidate(c, 'candidate')}
                                                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 transition"
                                                                    title="Demote to standard candidate"
                                                                >
                                                                    {rolePromotingEmail === c.email ? <Loader2 size={11} className="animate-spin" /> : <ShieldAlert size={11} />}
                                                                    Revoke
                                                                </button>
                                                            ) : c.adminRole === 'editor' ? (
                                                                <button
                                                                    type="button"
                                                                    disabled={rolePromotingEmail === c.email}
                                                                    onClick={() => handlePromoteCandidate(c, 'candidate')}
                                                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 transition"
                                                                    title="Demote to standard candidate"
                                                                >
                                                                    {rolePromotingEmail === c.email ? <Loader2 size={11} className="animate-spin" /> : <ShieldAlert size={11} />}
                                                                    Revoke
                                                                </button>
                                                            ) : (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        disabled={rolePromotingEmail === c.email}
                                                                        onClick={() => handlePromoteCandidate(c, 'admin')}
                                                                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-[#364c83] hover:bg-indigo-100 transition"
                                                                        title="Promote to Quiz Admin"
                                                                    >
                                                                        {rolePromotingEmail === c.email ? <Loader2 size={11} className="animate-spin" /> : <ShieldCheck size={11} />}
                                                                        + Admin
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        disabled={rolePromotingEmail === c.email}
                                                                        onClick={() => handlePromoteCandidate(c, 'editor')}
                                                                        className="inline-flex items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 py-1 text-[11px] font-semibold text-purple-700 hover:bg-purple-100 transition"
                                                                        title="Promote to Quiz Editor"
                                                                    >
                                                                        {rolePromotingEmail === c.email ? <Loader2 size={11} className="animate-spin" /> : <Pencil size={11} />}
                                                                        + Editor
                                                                    </button>
                                                                </>
                                                            )}
                                                        </div>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedCandidate(c)}
                                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#364c83] transition hover:border-[#364c83] hover:bg-indigo-50"
                                                    >
                                                        <span>View History</span>
                                                        <ChevronRight size={13} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Candidate Detailed Exam History Modal */}
            {selectedCandidate && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm animate-fadeIn"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`Performance history for ${selectedCandidate.name}`}
                >
                    <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
                        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                            <div>
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                                    Candidate Transcript
                                </span>
                                <h3 className="mt-1 text-lg font-bold text-slate-900">{selectedCandidate.name}</h3>
                                <p className="text-xs text-slate-500">
                                    {selectedCandidate.email} &middot;{' '}
                                    {selectedCandidate.accountType === 'ges-promo'
                                        ? selectedCandidate.promotionRank
                                        : levelLabel(selectedCandidate.gradeLevel)}
                                    {selectedCandidate.region ? ` (${selectedCandidate.region})` : ''}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedCandidate(null)}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                aria-label="Close dialog"
                            >
                                <XCircle size={18} />
                            </button>
                        </div>

                        {/* Candidate Summary Stats */}
                        <div className="grid grid-cols-3 gap-3">
                            <div className="rounded-lg bg-slate-50 p-3 text-center">
                                <span className="block text-xs text-slate-500 font-medium">Exams Taken</span>
                                <span className="text-lg font-bold text-slate-900">{selectedCandidate.examsTaken}</span>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 text-center">
                                <span className="block text-xs text-slate-500 font-medium">Average Score</span>
                                <span className="text-lg font-bold text-[#364c83]">{selectedCandidate.avgPercent}%</span>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3 text-center">
                                <span className="block text-xs text-slate-500 font-medium">Performance</span>
                                <span
                                    className={`inline-block mt-1 text-xs font-bold px-2 py-0.5 rounded-full ${
                                        selectedCandidate.performanceStatus === 'Distinction'
                                            ? 'bg-emerald-100 text-emerald-800'
                                            : selectedCandidate.performanceStatus === 'Pass'
                                            ? 'bg-indigo-100 text-[#364c83]'
                                            : selectedCandidate.performanceStatus === 'Remedial'
                                            ? 'bg-rose-100 text-rose-800'
                                            : 'bg-slate-200 text-slate-700'
                                    }`}
                                >
                                    {selectedCandidate.performanceStatus}
                                </span>
                            </div>
                        </div>

                        {/* Recent Exam Attempts List */}
                        <div>
                            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                                Examination Log ({selectedCandidate.recentResults.length})
                            </h4>
                            {selectedCandidate.recentResults.length === 0 ? (
                                <p className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-4 text-center text-xs text-slate-500">
                                    This candidate has not attempted any exams yet.
                                </p>
                            ) : (
                                <div className="mt-2.5 divide-y divide-slate-100 rounded-lg border border-slate-200">
                                    {selectedCandidate.recentResults.map((r) => {
                                        const isPass = r.percent >= 50;
                                        return (
                                            <div
                                                key={r.id}
                                                className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs"
                                            >
                                                <div>
                                                    <span className="font-semibold text-slate-900">{r.subjectName}</span>
                                                    <span className="block text-[11px] text-slate-500">
                                                        {new Date(r.createdAt).toLocaleString('en-GB', {
                                                            day: 'numeric',
                                                            month: 'short',
                                                            year: 'numeric',
                                                            hour: '2-digit',
                                                            minute: '2-digit',
                                                        })}{' '}
                                                        &middot; {levelLabel(r.level)}
                                                    </span>
                                                </div>

                                                <div className="flex items-center gap-3">
                                                    <div className="text-right">
                                                        <span className="font-bold text-slate-900">
                                                            {r.score} / {r.total}
                                                        </span>
                                                        <span
                                                            className={`block text-[11px] font-bold ${
                                                                isPass ? 'text-emerald-700' : 'text-rose-600'
                                                            }`}
                                                        >
                                                            {r.percent}%
                                                        </span>
                                                    </div>
                                                    <span
                                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                                            isPass ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                                                        }`}
                                                    >
                                                        {isPass ? 'Passed' : 'Failed'}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="pt-2 text-right">
                            <button
                                type="button"
                                onClick={() => setSelectedCandidate(null)}
                                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
