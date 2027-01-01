import { useEffect, useState, useCallback, useMemo } from 'react';
import type { FormEvent } from 'react';
import { api } from '../lib/client';
import { TRACKS } from '../exams';
import { navigate } from '../ui';
import { GHANA_REGIONS, getDistrictsForRegion } from '../lib/ghanaRegions';
import PlayAndPrizesHub from './PlayAndPrizesHub';
import {
    CatalogSubjectItem,
    mergeSchoolSubjects,
    emitSystemSync,
    subscribeSystemSync,
    getSchoolAvailableLevels,
    isShsSchoolOnly,
    isBasicSchoolOnly,
    SCHOOL_CLASSIFICATIONS,
} from './SchoolTeacherPortal';
import {
    School,
    LayoutDashboard,
    Users,
    ClipboardCheck,
    BookOpen,
    Wallet,
    MessageSquare,
    Settings,
    GraduationCap,
    LogOut,
    Plus,
    Trash2,
    Printer,
    Bell,
    CheckCircle2,
    AlertCircle,
    Loader2,
    Calendar,
    FileText,
    Send,
    Sparkles,
    ArrowLeft,
    Download,
    ShieldCheck,
    UserCheck,
    HeartPulse,
    Receipt,
    Clock,
    X,
    Edit3,
    Eye,
    EyeOff,
} from 'lucide-react';

const TOKEN_KEY = 'codecastic_examhub_token';

type HubRole = 'principal' | 'teacher' | 'student' | 'parent';
type HubModule =
    | 'dashboard'
    | 'sis'
    | 'attendance'
    | 'academics'
    | 'lessons'
    | 'finance'
    | 'communication'
    | 'play'
    | 'settings'
    | 'examhub';

const ROLE_LABELS: Record<HubRole, string> = {
    principal: 'Super Admin / Principal',
    teacher: 'Teacher',
    student: 'Student',
    parent: 'Parent / Guardian',
};

const ROLE_BADGE_CLASSES: Record<HubRole, string> = {
    principal: 'bg-indigo-100 text-[#364c83] border-indigo-200',
    teacher: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    student: 'bg-sky-100 text-sky-800 border-sky-200',
    parent: 'bg-amber-100 text-amber-800 border-amber-200',
};

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const SUBJECT_LIST = [
    'English Language',
    'Mathematics',
    'Science',
    'History',
    'Computing',
    'Social Studies',
    'Career Technology',
    'Religious & Moral Education (RME)',
    'French',
    'Creative Arts',
    'Ghanaian Language',
    'ICT',
];

function inferHubRole(u: any): HubRole {
    if (!u) return 'student';
    const r = String(u.role || '').toLowerCase();
    const at = String(u.accountType || '').toLowerCase();
    const ar = String(u.adminRole || '').toLowerCase();
    if (
        r === 'school_admin' ||
        r === 'principal' ||
        r === 'admin' ||
        r === 'superadmin' ||
        at === 'school_admin' ||
        ar === 'superadmin' ||
        ar === 'admin' ||
        u.isSuperAdmin
    ) {
        return 'principal';
    }
    if (r === 'teacher' || at === 'teacher' || u.isTeacher || u.gradeLevel === 'TEACHER' || u.teacherCode) {
        return 'teacher';
    }
    if (r === 'parent' || at === 'parent') {
        return 'parent';
    }
    return 'student';
}

function fmtMoney(n: number) {
    return `GHS ${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(ts?: number | string) {
    if (!ts) return '—';
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleDateString();
}

function errMsg(e: any, fallback: string) {
    return e?.response?.data?.error || e?.message || fallback;
}

export default function SchoolHubPortal() {
    const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_KEY) || '');
    const [user, setUser] = useState<any | null>(null);
    const [checkingAuth, setCheckingAuth] = useState(true);

    // Auth gate state
    const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
    const [loginEmail, setLoginEmail] = useState('');
    const [loginPassword, setLoginPassword] = useState('');
    const [loginMethod, setLoginMethod] = useState<'credentials' | 'parent_phone'>('credentials');
    const [parentPhoneLogin, setParentPhoneLogin] = useState('');
    const [showLoginPassword, setShowLoginPassword] = useState(false);
    const [showRegPassword, setShowRegPassword] = useState(false);
    const [regSchoolName, setRegSchoolName] = useState('');
    const [regSchoolCode, setRegSchoolCode] = useState('');
    const [regCategory, setRegCategory] = useState<string>('basic_full');
    const [regRegion, setRegRegion] = useState('Greater Accra');
    const [regDistrict, setRegDistrict] = useState(() => getDistrictsForRegion('Greater Accra')[0] || '');
    const [regTown, setRegTown] = useState('');
    const [regAdminName, setRegAdminName] = useState('');
    const [regAdminEmail, setRegAdminEmail] = useState('');
    const [regAdminPassword, setRegAdminPassword] = useState('');
    const [authBusy, setAuthBusy] = useState(false);
    const [authErr, setAuthErr] = useState('');
    const [demoAccounts, setDemoAccounts] = useState<{ role: string; email: string; password: string }[]>([]);

    // Active module & data
    const [activeModule, setActiveModule] = useState<HubModule>('dashboard');
    const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
    const [loadingData, setLoadingData] = useState(false);

    const [dashboard, setDashboard] = useState<any>(null);
    const [sisData, setSisData] = useState<{ students: any[]; teachers: any[]; parents: any[] }>({
        students: [],
        teachers: [],
        parents: [],
    });
    const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
    const [timetable, setTimetable] = useState<any[]>([]);
    const [grades, setGrades] = useState<any[]>([]);
    const [reportMeta, setReportMeta] = useState<any[]>([]);
    const [materials, setMaterials] = useState<any[]>([]);
    const [submissions, setSubmissions] = useState<any[]>([]);
    const [lessons, setLessons] = useState<any[]>([]);
    const [specialLessons, setSpecialLessons] = useState<any[]>([]);
    const [feesData, setFeesData] = useState<{ structures: any[]; invoices: any[]; summary: any }>({
        structures: [],
        invoices: [],
        summary: null,
    });
    const [announcements, setAnnouncements] = useState<any[]>([]);
    const [messages, setMessages] = useState<any[]>([]);
    const [contacts, setContacts] = useState<any[]>([]);

    // Printable modals
    const [reportCardStudentId, setReportCardStudentId] = useState<string | null>(null);
    const [receiptModal, setReceiptModal] = useState<{ invoice: any; payment: any } | null>(null);

    const flash = useCallback((ok: boolean, text: string) => {
        setNotice({ ok, text });
        setTimeout(() => setNotice(null), 4500);
    }, []);

    const hubRole: HubRole = useMemo(() => inferHubRole(user), [user]);
    const isSystemSuperAdmin = useMemo(
        () =>
            Boolean(
                user?.isSuperAdmin ||
                    user?.role === 'superadmin' ||
                    user?.adminRole === 'superadmin' ||
                    String(user?.email || '').trim().toLowerCase() === 'anibrikamark@gmail.com'
            ),
        [user]
    );

    // Check saved session
    useEffect(() => {
        const saved = localStorage.getItem(TOKEN_KEY);
        if (!saved) {
            setCheckingAuth(false);
            return;
        }
        api.post('/api/auth/me', { token: saved })
            .then((r) => {
                setUser(r.data.user);
                setToken(saved);
            })
            .catch(() => {
                localStorage.removeItem(TOKEN_KEY);
                setUser(null);
                setToken('');
            })
            .finally(() => setCheckingAuth(false));
    }, []);

    // Strict role-based navigation items
    const navItems = useMemo(() => {
        const all: { id: HubModule; label: string; icon: any; roles: HubRole[] }[] = [
            { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['principal', 'teacher', 'student', 'parent'] },
            {
                id: 'sis',
                label: hubRole === 'parent' ? 'My Children' : hubRole === 'student' ? 'My Profile' : 'SIS & People',
                icon: Users,
                roles: ['principal', 'teacher', 'student', 'parent'],
            },
            { id: 'attendance', label: 'Attendance', icon: ClipboardCheck, roles: ['principal', 'teacher', 'student', 'parent'] },
            {
                id: 'academics',
                label: hubRole === 'parent' ? 'Report Cards & Schedule' : 'Academics & Gradebook',
                icon: BookOpen,
                roles: ['principal', 'teacher', 'student', 'parent'],
            },
            {
                id: 'lessons',
                label: 'Lesson Hub',
                icon: FileText,
                roles: ['principal', 'teacher'],
            },
            {
                id: 'finance',
                label: hubRole === 'principal' ? 'Fees & Finance' : 'Fees & Receipts',
                icon: Wallet,
                roles: ['principal', 'parent'], // Strictly hidden from Teachers & Students
            },
            { id: 'communication', label: 'Communication Hub', icon: MessageSquare, roles: ['principal', 'teacher', 'student', 'parent'] },
            {
                id: 'play',
                label: hubRole === 'student' ? 'Play & Prizes' : 'Prizes & Rewards',
                icon: Sparkles,
                roles: ['principal', 'teacher', 'student'],
            },
            { id: 'settings', label: 'School Setup', icon: Settings, roles: ['principal'] }, // Principal only!
            { id: 'examhub', label: 'ExamHub', icon: GraduationCap, roles: ['principal', 'teacher', 'student', 'parent'] },
        ];
        return all.filter((item) => item.roles.includes(hubRole));
    }, [hubRole]);

    // Ensure active module is always allowed for current role
    useEffect(() => {
        if (user && !navItems.some((n) => n.id === activeModule)) {
            setActiveModule('dashboard');
        }
    }, [user, navItems, activeModule]);

    const [catalogSubjects, setCatalogSubjects] = useState<CatalogSubjectItem[]>([]);
    const availableSubjects = useMemo(() => {
        const merged = mergeSchoolSubjects(
            catalogSubjects,
            dashboard?.school?.name || user?.schoolName,
            dashboard?.school?.category || user?.schoolCategory
        );
        return merged.length > 0 ? merged : SUBJECT_LIST;
    }, [catalogSubjects, dashboard?.school?.name, dashboard?.school?.category, user?.schoolName, user?.schoolCategory]);

    const loadAllData = useCallback(async (tok: string, role: HubRole, silent = false) => {
        if (!tok) return;
        if (!silent) setLoadingData(true);
        try {
            const reqs: Promise<any>[] = [
                api.get('/api/subjects').then((r) => {
                    if (Array.isArray(r.data?.subjects)) setCatalogSubjects(r.data.subjects);
                }),
                api.post('/api/schoolhub/dashboard', { token: tok }).then((r) => setDashboard(r.data)),
                api.post('/api/schoolhub/sis/list', { token: tok }).then((r) =>
                    setSisData({ students: r.data.students || [], teachers: r.data.teachers || [], parents: r.data.parents || [] })
                ),
                api.post('/api/schoolhub/attendance/list', { token: tok }).then((r) => setAttendanceRecords(r.data.records || [])),
                api.post('/api/schoolhub/timetable/list', { token: tok }).then((r) => setTimetable(r.data.timetable || [])),
                api.post('/api/schoolhub/grades/list', { token: tok }).then((r) => {
                    setGrades(r.data.grades || []);
                    setReportMeta(r.data.reportMeta || []);
                }),
                api.post('/api/schoolhub/materials/list', { token: tok }).then((r) => {
                    setMaterials(r.data.materials || []);
                    setSubmissions(r.data.submissions || []);
                }),
                api.post('/api/schoolhub/lessons/list', { token: tok }).then((r) => setLessons(r.data.lessons || [])),
                api.post('/api/schoolhub/special-lessons/list', { token: tok }).then((r) => setSpecialLessons(r.data.notes || [])),
                api.post('/api/schoolhub/announcements/list', { token: tok }).then((r) => setAnnouncements(r.data.announcements || [])),
            ];
            if (role !== 'teacher') {
                reqs.push(
                    api.post('/api/schoolhub/fees/overview', { token: tok }).then((r) =>
                        setFeesData({ structures: r.data.structures || [], invoices: r.data.invoices || [], summary: r.data.summary || null })
                    )
                );
            }
            if (role !== 'student') {
                reqs.push(
                    api.post('/api/schoolhub/messages/list', { token: tok }).then((r) => {
                        setMessages(r.data.messages || []);
                        setContacts(r.data.contacts || []);
                    })
                );
            }
            await Promise.allSettled(reqs);
        } finally {
            if (!silent) setLoadingData(false);
        }
    }, []);

    useEffect(() => {
        if (user && token) {
            loadAllData(token, hubRole);
            return subscribeSystemSync(() => loadAllData(token, hubRole, true));
        }
    }, [user, token, hubRole, loadAllData]);

    const handleLogin = async (e?: FormEvent, overrideEmail?: string, overridePassword?: string) => {
        if (e) e.preventDefault();
        setAuthErr('');
        setAuthBusy(true);
        try {
            const payload =
                !overrideEmail && loginMethod === 'parent_phone'
                    ? { parentPhone: parentPhoneLogin.trim() }
                    : {
                          email: (overrideEmail ?? loginEmail).trim(),
                          password: overridePassword ?? loginPassword,
                      };
            const res = await api.post('/api/auth/login', payload);
            localStorage.setItem(TOKEN_KEY, res.data.token);
            setToken(res.data.token);
            setUser(res.data.user);
            setActiveModule('dashboard');
        } catch (e2) {
            setAuthErr(errMsg(e2, 'Invalid email, phone number, or password.'));
        } finally {
            setAuthBusy(false);
        }
    };

    const handleRegisterSchool = async (e: FormEvent) => {
        e.preventDefault();
        setAuthErr('');
        setAuthBusy(true);
        try {
            const res = await api.post('/api/school/register', {
                schoolName: regSchoolName.trim(),
                schoolCode: regSchoolCode.trim(),
                category: regCategory,
                region: regRegion,
                district: regDistrict,
                town: regTown.trim(),
                adminName: regAdminName.trim(),
                adminEmail: regAdminEmail.trim(),
                adminPassword: regAdminPassword,
            });
            localStorage.setItem(TOKEN_KEY, res.data.token);
            setToken(res.data.token);
            setUser(res.data.user);
            setActiveModule('dashboard');
        } catch (e2) {
            setAuthErr(errMsg(e2, 'Could not register school.'));
        } finally {
            setAuthBusy(false);
        }
    };

    const handleLoadDemoSchool = async () => {
        setAuthErr('');
        setAuthBusy(true);
        try {
            const res = await api.post('/api/schoolhub/demo-bootstrap', {});
            setDemoAccounts(res.data.demoAccounts || []);
        } catch (e2) {
            setAuthErr(errMsg(e2, 'Could not load demo school.'));
        } finally {
            setAuthBusy(false);
        }
    };

    const handleLogout = async () => {
        try {
            if (token) await api.post('/api/auth/logout', { token });
        } catch {
            // ignore
        }
        localStorage.removeItem(TOKEN_KEY);
        setUser(null);
        setToken('');
        setDashboard(null);
    };

    if (checkingAuth) {
        return (
            <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-500 gap-2">
                <Loader2 className="animate-spin" size={20} />
                <span>Loading School Hub...</span>
            </div>
        );
    }

    /* -------------------------------------------------------------- */
    /* Auth Screen (Sign In, Register School, Demo Accounts, ExamHub) */
    /* -------------------------------------------------------------- */
    if (!user) {
        return (
            <div className="min-h-screen bg-slate-50 py-10 px-4">
                <div className="mx-auto max-w-5xl space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <a
                            href="/"
                            onClick={(e) => {
                                e.preventDefault();
                                navigate('/');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                            <ArrowLeft size={14} />
                            Back to Website
                        </a>
                        <a
                            href="/exams"
                            onClick={(e) => {
                                e.preventDefault();
                                navigate('/exams');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-bold text-[#364c83] hover:bg-indigo-100"
                        >
                            <GraduationCap size={14} />
                            Go directly to ExamHub Practice
                        </a>
                    </div>

                    <div className="grid gap-6 lg:grid-cols-12">
                        {/* Left: Intro + Demo Testing */}
                        <div className="lg:col-span-6 space-y-5">
                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                                <div className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-[#364c83]">
                                    <School size={14} />
                                    School Hub · Complete School Management System
                                </div>
                                <h1 className="mt-3 text-2xl font-extrabold text-slate-900">
                                    Manage your entire school &amp; ExamHub in one unified platform
                                </h1>
                                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                                    Strict role-based workspaces for <strong>Principals</strong>, <strong>Teachers</strong>,{' '}
                                    <strong>Students</strong>, and <strong>Parents</strong> — covering SIS, Attendance,
                                    Academics &amp; Gradebook, Fees &amp; Receipts, Communication Hub, and full ExamHub practice.
                                </p>

                                <div className="mt-5 grid grid-cols-2 gap-2.5 text-xs">
                                    {[
                                        { title: 'Super Admin / Principal', desc: 'Finance, staff, SIS, setup & analytics' },
                                        { title: 'Teachers', desc: 'Attendance, grades, materials & parent chat' },
                                        { title: 'Students', desc: 'Timetable, assignments, grades & ExamHub' },
                                        { title: 'Parents', desc: 'Child attendance, report cards & fees' },
                                    ].map((r) => (
                                        <div key={r.title} className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                                            <div className="font-bold text-slate-900">{r.title}</div>
                                            <div className="mt-0.5 text-slate-500">{r.desc}</div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Localhost Testing Helper: 1-Click Demo School */}
                            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 shadow-xs">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <h2 className="text-sm font-bold text-[#364c83] flex items-center gap-1.5">
                                            <Sparkles size={15} />
                                            Test All 4 Roles Instantly (Demo School)
                                        </h2>
                                        <p className="text-xs text-slate-600 mt-0.5">
                                            Seed <strong>Codecastic Model Academy</strong> with sample students, attendance, grades, fees &amp; messages.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={authBusy}
                                        onClick={handleLoadDemoSchool}
                                        className="shrink-0 rounded-lg bg-[#364c83] px-3 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                    >
                                        {demoAccounts.length > 0 ? 'Refresh Demo' : 'Load Demo School'}
                                    </button>
                                </div>

                                {demoAccounts.length > 0 && (
                                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                                        {demoAccounts.map((acc) => (
                                            <button
                                                key={acc.email}
                                                type="button"
                                                disabled={authBusy}
                                                onClick={() => handleLogin(undefined, acc.email, acc.password)}
                                                className="flex flex-col items-start rounded-xl border border-indigo-200 bg-white p-3 text-left hover:border-[#364c83] hover:shadow-xs transition"
                                            >
                                                <span className="text-xs font-bold text-[#364c83]">{acc.role}</span>
                                                <span className="text-[11px] text-slate-600 mt-0.5">{acc.email}</span>
                                                <span className="text-[10px] font-semibold text-emerald-700 mt-1">
                                                    Click to sign in →
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Right: Sign In / Mount School Card */}
                        <div className="lg:col-span-6">
                            <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
                                <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setAuthMode('login');
                                            setAuthErr('');
                                        }}
                                        className={`flex-1 rounded-md py-2 transition ${
                                            authMode === 'login' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'
                                        }`}
                                    >
                                        Sign In to School Hub
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setAuthMode('register');
                                            setAuthErr('');
                                        }}
                                        className={`flex-1 rounded-md py-2 transition ${
                                            authMode === 'register' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'
                                        }`}
                                    >
                                        Register / Mount School
                                    </button>
                                </div>

                                {authErr && (
                                    <div className="mt-4 rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                                        {authErr}
                                    </div>
                                )}

                                {authMode === 'login' ? (
                                    <>
                                        <div className="mt-4 flex rounded-lg bg-slate-100 p-1 text-[11px] font-bold">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setLoginMethod('credentials');
                                                    setAuthErr('');
                                                }}
                                                className={`flex-1 rounded-md py-1.5 transition ${
                                                    loginMethod === 'credentials'
                                                        ? 'bg-white text-[#364c83] shadow-xs'
                                                        : 'text-slate-600'
                                                }`}
                                            >
                                                Staff, Student &amp; Email
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setLoginMethod('parent_phone');
                                                    setAuthErr('');
                                                }}
                                                className={`flex-1 rounded-md py-1.5 transition ${
                                                    loginMethod === 'parent_phone'
                                                        ? 'bg-white text-[#364c83] shadow-xs'
                                                        : 'text-slate-600'
                                                }`}
                                            >
                                                Parent (Phone Only)
                                            </button>
                                        </div>

                                        {loginMethod === 'parent_phone' ? (
                                            <form onSubmit={handleLogin} className="mt-4 space-y-4">
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                                                        Registered Parent Phone Number
                                                    </label>
                                                    <input
                                                        required
                                                        type="tel"
                                                        value={parentPhoneLogin}
                                                        onChange={(e) => setParentPhoneLogin(e.target.value)}
                                                        placeholder="e.g. 024 123 4567"
                                                        className="input"
                                                    />
                                                    <span className="mt-1 block text-[11px] text-slate-400">
                                                        No email or password needed — enter the phone number linked to your ward.
                                                    </span>
                                                </div>
                                                <button
                                                    type="submit"
                                                    disabled={authBusy}
                                                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#364c83] py-2.5 text-sm font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                                >
                                                    {authBusy && <Loader2 size={16} className="animate-spin" />}
                                                    Sign In as Parent
                                                </button>
                                            </form>
                                        ) : (
                                            <form onSubmit={handleLogin} className="mt-4 space-y-4">
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                                                        Email Address, Account ID, or Parent Phone Number
                                                    </label>
                                                    <input
                                                        required
                                                        type="text"
                                                        value={loginEmail}
                                                        onChange={(e) => setLoginEmail(e.target.value)}
                                                        placeholder="Email, Student Code (e.g. 1033250077-001), or Parent Phone (e.g. 024...)"
                                                        className="input"
                                                    />
                                                    <span className="mt-1 block text-[11px] text-slate-500">
                                                        Parents: enter your registered phone number to verify and gain access (no password needed).
                                                    </span>
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                                                        Password {loginEmail.replace(/\D/g, '').length >= 9 ? '(Optional for Parents)' : ''}
                                                    </label>
                                                    <div className="relative">
                                                        <input
                                                            required={loginEmail.replace(/\D/g, '').length < 9}
                                                            type={showLoginPassword ? 'text' : 'password'}
                                                            value={loginPassword}
                                                            onChange={(e) => setLoginPassword(e.target.value)}
                                                            placeholder="••••••••"
                                                            className="input pr-20"
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowLoginPassword((v) => !v)}
                                                            aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                                                            title={showLoginPassword ? 'Hide password' : 'Show password'}
                                                            className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                                                        >
                                                            {showLoginPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                                            {showLoginPassword ? 'Hide' : 'Show'}
                                                        </button>
                                                    </div>
                                                </div>
                                                <button
                                                    type="submit"
                                                    disabled={authBusy}
                                                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#364c83] py-2.5 text-sm font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                                >
                                                    {authBusy && <Loader2 size={16} className="animate-spin" />}
                                                    Sign In to School Hub
                                                </button>
                                            </form>
                                        )}

                                        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-[11px] text-slate-600 space-y-1.5">
                                            <div className="font-bold text-slate-800">One-Time Sign In (School Hub &amp; ExamHub)</div>
                                            <div>
                                                <strong className="text-slate-800">Students:</strong> Sign in once with your{' '}
                                                <span className="font-semibold">Student Code</span> (e.g. <code className="font-mono text-[#364c83]">1033250077-001</code>) and password (default:{' '}
                                                <code className="font-mono text-slate-800">Student2026#</code>) — accesses both School Hub &amp; ExamHub.
                                            </div>
                                            <div>
                                                <strong className="text-slate-800">Parents / Guardians:</strong> Switch to{' '}
                                                <span className="font-semibold">Parent (Phone Only)</span> above and enter your{' '}
                                                <span className="font-semibold">Phone Number</span> (no email or password required).
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <form onSubmit={handleRegisterSchool} className="mt-5 space-y-3.5">
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-700 mb-1">School Name</label>
                                            <input
                                                required
                                                value={regSchoolName}
                                                onChange={(e) => setRegSchoolName(e.target.value)}
                                                placeholder="e.g. Achimota Model Academy"
                                                className="input"
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                                    School Code (Optional)
                                                </label>
                                                <input
                                                    value={regSchoolCode}
                                                    onChange={(e) => setRegSchoolCode(e.target.value.toUpperCase())}
                                                    placeholder="e.g. AMA-2026"
                                                    className="input font-mono"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-semibold text-slate-700 mb-1">School Classification</label>
                                                <select
                                                    value={regCategory}
                                                    onChange={(e) => setRegCategory(e.target.value)}
                                                    className="input"
                                                >
                                                    {SCHOOL_CLASSIFICATIONS.map((c) => (
                                                        <option key={c.value} value={c.value}>
                                                            {c.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-700 mb-1">Town / City</label>
                                            <input
                                                value={regTown}
                                                onChange={(e) => setRegTown(e.target.value)}
                                                placeholder="e.g. Accra"
                                                className="input"
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="block text-xs font-semibold text-slate-700 mb-1">Region</label>
                                                <select
                                                    required
                                                    value={regRegion}
                                                    onChange={(e) => {
                                                        const nextReg = e.target.value;
                                                        setRegRegion(nextReg);
                                                        const dists = getDistrictsForRegion(nextReg);
                                                        setRegDistrict(dists[0] || '');
                                                    }}
                                                    className="input"
                                                >
                                                    {GHANA_REGIONS.map((r) => (
                                                        <option key={r} value={r}>
                                                            {r}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="block text-xs font-semibold text-slate-700 mb-1">District / Municipal / Metro</label>
                                                <select
                                                    required
                                                    value={regDistrict}
                                                    onChange={(e) => setRegDistrict(e.target.value)}
                                                    className="input"
                                                >
                                                    {getDistrictsForRegion(regRegion).map((d) => (
                                                        <option key={d} value={d}>
                                                            {d}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-700 mb-1">Principal Full Name</label>
                                            <input
                                                required
                                                value={regAdminName}
                                                onChange={(e) => setRegAdminName(e.target.value)}
                                                placeholder="e.g. Mr. Kofi Mensah"
                                                className="input"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-700 mb-1">Principal Email</label>
                                            <input
                                                required
                                                type="email"
                                                value={regAdminEmail}
                                                onChange={(e) => setRegAdminEmail(e.target.value)}
                                                placeholder="principal@school.edu.gh"
                                                className="input"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-700 mb-1">Password (min 6 chars)</label>
                                            <div className="relative">
                                                <input
                                                    required
                                                    type={showRegPassword ? 'text' : 'password'}
                                                    minLength={6}
                                                    value={regAdminPassword}
                                                    onChange={(e) => setRegAdminPassword(e.target.value)}
                                                    placeholder="••••••••"
                                                    className="input pr-10"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowRegPassword((v) => !v)}
                                                    aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                                                    title={showRegPassword ? 'Hide password' : 'Show password'}
                                                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700"
                                                >
                                                    {showRegPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                                </button>
                                            </div>
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={authBusy}
                                            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#364c83] py-2.5 text-sm font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                        >
                                            {authBusy && <Loader2 size={16} className="animate-spin" />}
                                            Register School &amp; Open Principal Portal
                                        </button>
                                    </form>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    const school = dashboard?.school;
    const metrics = dashboard?.metrics || {};

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
            {/* Top Header */}
            <header className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-2xs print:hidden">
                <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                    <div className="flex items-center gap-3">
                        <a
                            href="/"
                            onClick={(e) => {
                                e.preventDefault();
                                navigate('/');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                            <ArrowLeft size={13} />
                            Website
                        </a>
                        <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#364c83] text-white">
                                <School size={19} />
                            </div>
                            <div>
                                <div className="text-sm font-extrabold text-slate-900 leading-tight">
                                    {school?.name || user.schoolName || 'School Hub'}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                    {school?.academicYear || '2026/2027'} · {school?.activeTerm || 'Term 1'}
                                    {school?.code ? ` · Code: ${school.code}` : ''}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${ROLE_BADGE_CLASSES[hubRole]}`}>
                            <ShieldCheck size={12} />
                            {ROLE_LABELS[hubRole]}
                        </span>
                        <span className="hidden sm:inline text-xs font-semibold text-slate-700">{user.name}</span>
                        <button
                            type="button"
                            onClick={handleLogout}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                            <LogOut size={13} />
                            Sign out
                        </button>
                    </div>
                </div>
            </header>

            <div className={`mx-auto flex w-full max-w-7xl flex-1 gap-6 px-4 py-6 sm:px-6 ${reportCardStudentId ? 'print:hidden' : ''}`}>
                {/* Role-Enforced Sidebar */}
                <aside className="hidden lg:block w-60 shrink-0 print:hidden">
                    <nav className="sticky top-20 space-y-1 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-2xs">
                        {navItems.map((item) => {
                            const Icon = item.icon;
                            const active = activeModule === item.id;
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => setActiveModule(item.id)}
                                    className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold transition ${
                                        active
                                            ? 'bg-[#364c83] text-white shadow-xs'
                                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                                    }`}
                                >
                                    <Icon size={16} />
                                    <span>{item.label}</span>
                                </button>
                            );
                        })}
                    </nav>
                </aside>

                {/* Main Content */}
                <main className="min-w-0 flex-1 space-y-5">
                    {/* Mobile Module Strip */}
                    <div className="flex lg:hidden gap-1.5 overflow-x-auto pb-1 print:hidden">
                        {navItems.map((item) => {
                            const Icon = item.icon;
                            const active = activeModule === item.id;
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => setActiveModule(item.id)}
                                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
                                        active ? 'bg-[#364c83] text-white' : 'bg-white border border-slate-200 text-slate-600'
                                    }`}
                                >
                                    <Icon size={14} />
                                    {item.label}
                                </button>
                            );
                        })}
                    </div>

                    {notice && (
                        <div
                            className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center gap-2 print:hidden ${
                                notice.ok
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-rose-200 bg-rose-50 text-rose-700'
                            }`}
                        >
                            {notice.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                            {notice.text}
                        </div>
                    )}

                    {loadingData && !dashboard && (
                        <div className="flex items-center justify-center gap-2 py-16 text-slate-400">
                            <Loader2 className="animate-spin" size={18} />
                            Loading workspace...
                        </div>
                    )}

                    {/* MODULE 1: DASHBOARD & ANALYTICS */}
                    {activeModule === 'dashboard' && (
                        <DashboardModule
                            hubRole={hubRole}
                            user={user}
                            school={school}
                            metrics={metrics}
                            sisData={sisData}
                            attendanceRecords={attendanceRecords}
                            grades={grades}
                            timetable={timetable}
                            materials={materials}
                            feesData={feesData}
                            messages={messages}
                            announcements={dashboard?.recentAnnouncements || announcements.slice(0, 4)}
                            notifications={dashboard?.notifications || []}
                            onMarkNotificationsRead={async () => {
                                await api.post('/api/schoolhub/notifications/read', { token });
                                loadAllData(token, hubRole);
                            }}
                            onNavigateModule={setActiveModule}
                        />
                    )}

                    {/* MODULE 2: SIS & PEOPLE */}
                    {activeModule === 'sis' && (
                        <SisModule
                            hubRole={hubRole}
                            token={token}
                            user={user}
                            school={school}
                            sisData={sisData}
                            availableSubjects={availableSubjects}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 3: ATTENDANCE TRACKING */}
                    {activeModule === 'attendance' && (
                        <AttendanceModule
                            hubRole={hubRole}
                            token={token}
                            students={sisData.students}
                            records={attendanceRecords}
                            notifications={dashboard?.notifications || []}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 4: ACADEMICS & GRADEBOOK */}
                    {activeModule === 'academics' && (
                        <AcademicsModule
                            hubRole={hubRole}
                            token={token}
                            user={user}
                            school={school}
                            students={sisData.students}
                            teachers={sisData.teachers}
                            timetable={timetable}
                            grades={grades}
                            materials={materials}
                            submissions={submissions}
                            onOpenReportCard={(sid: string) => setReportCardStudentId(sid)}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 4B: LESSON HUB */}
                    {activeModule === 'lessons' && (
                        <LessonHubModule
                            hubRole={hubRole}
                            isSystemSuperAdmin={isSystemSuperAdmin}
                            user={user}
                            token={token}
                            school={school}
                            lessons={lessons}
                            specialLessons={specialLessons}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 5: FEE & FINANCE MANAGEMENT */}
                    {activeModule === 'finance' && hubRole !== 'teacher' && (
                        <FinanceModule
                            hubRole={hubRole}
                            token={token}
                            school={school}
                            students={sisData.students}
                            feesData={feesData}
                            onOpenReceipt={(invoice: any, payment: any) => setReceiptModal({ invoice, payment })}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 6: COMMUNICATION HUB */}
                    {activeModule === 'communication' && (
                        <CommunicationModule
                            hubRole={hubRole}
                            token={token}
                            user={user}
                            announcements={announcements}
                            messages={messages}
                            contacts={contacts}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 6B: PLAY, PRIZES & SUPPORT HUB */}
                    {activeModule === 'play' && (hubRole === 'principal' || hubRole === 'teacher' || hubRole === 'student') && (
                        <PlayAndPrizesHub
                            hubRole={hubRole}
                            token={token}
                            user={user}
                            availableSubjects={availableSubjects}
                            onNavigateCommunication={() => setActiveModule('communication')}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 7: SCHOOL SETUP (PRINCIPAL ONLY) */}
                    {activeModule === 'settings' && hubRole === 'principal' && (
                        <SchoolSetupModule
                            token={token}
                            user={user}
                            school={school}
                            onRefresh={() => loadAllData(token, hubRole)}
                            flash={flash}
                        />
                    )}

                    {/* MODULE 8: EXAMHUB (SCOPED TO SCHOOL LEVEL ONLY; PARENTS VIEW WARD PERFORMANCE) */}
                    {activeModule === 'examhub' && (
                        <ExamHubModule
                            school={school}
                            hubRole={hubRole}
                            token={token}
                        />
                    )}
                </main>
            </div>

            {/* Printable Report Card Modal */}
            {reportCardStudentId && (
                <ReportCardModal
                    student={sisData.students.find((s) => s.id === reportCardStudentId) || user}
                    school={school}
                    grades={grades.filter((g) => g.studentId === reportCardStudentId)}
                    allGrades={grades}
                    allStudents={sisData.students}
                    attendance={attendanceRecords.filter((a) => a.studentId === reportCardStudentId)}
                    reportMeta={reportMeta.find((m) => m.studentId === reportCardStudentId && (!m.term || m.term === (school?.activeTerm || 'Term 1'))) || null}
                    hubRole={hubRole}
                    token={token}
                    onSavedMeta={() => loadAllData(token, hubRole, true)}
                    onClose={() => setReportCardStudentId(null)}
                />
            )}

            {/* Printable Digital Receipt Modal */}
            {receiptModal && (
                <ReceiptModal
                    school={school}
                    invoice={receiptModal.invoice}
                    payment={receiptModal.payment}
                    onClose={() => setReceiptModal(null)}
                />
            )}
        </div>
    );
}

/* ================================================================== */
/* MODULE 1: Dashboard & Analytics                                    */
/* ================================================================== */
function DashboardModule({
    hubRole,
    user,
    school,
    metrics,
    sisData,
    attendanceRecords,
    grades,
    timetable,
    materials,
    feesData,
    announcements,
    notifications,
    onMarkNotificationsRead,
    onNavigateModule,
}: any) {
    const unreadNotifs = (notifications || []).filter((n: any) => !n.read);

    // Date & Time-of-day Greeting
    const now = new Date();
    const formattedDate = now
        .toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        .toUpperCase();
    const hour = now.getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const todayIso = now.toISOString().slice(0, 10);

    const allStudents: any[] = sisData?.students || [];
    const allTeachers: any[] = sisData?.teachers || [];
    const allAttendance: any[] = attendanceRecords || [];
    const allGrades: any[] = grades || [];
    const allInvoices: any[] = feesData?.invoices || [];
    const allTimetable: any[] = timetable || [];
    const allMaterials: any[] = materials || [];

    // Helper: normalize class label for grouping registers
    const getClassLabel = (s: any) => {
        if (s?.classSection) return String(s.classSection);
        const lvl = String(s?.gradeLevel || '').trim();
        if (!lvl) return 'Unassigned';
        const low = lvl.toLowerCase();
        return low.startsWith('shs') || low.startsWith('basic') || low.startsWith('kg')
            ? lvl
            : `Basic ${lvl}`;
    };

    // Teacher scoping by assignedLevels / classSections / assignedSubjects
    const teacherAssignedLevels: string[] = (user?.assignedLevels || []).map((l: any) => String(l).toLowerCase());
    const teacherAssignedSections: string[] = (user?.classSections || []).map((c: any) => String(c).toLowerCase());
    const teacherAssignedSubjects: string[] = user?.assignedSubjects || [];

    const isStudentInTeacherScope = (s: any) => {
        if (teacherAssignedLevels.length === 0 && teacherAssignedSections.length === 0) return true;
        const lvl = String(s?.gradeLevel || '').toLowerCase();
        const sec = String(s?.classSection || '').toLowerCase();
        return (
            teacherAssignedLevels.some((al) => lvl === al || `basic ${al}` === sec || sec.includes(al)) ||
            teacherAssignedSections.includes(sec)
        );
    };

    const scopedStudents = hubRole === 'teacher' ? allStudents.filter(isStudentInTeacherScope) : allStudents;
    const scopedStudentIds = new Set(scopedStudents.map((s: any) => String(s.id)));

    const scopedAttendance =
        hubRole === 'teacher'
            ? allAttendance.filter((a: any) => scopedStudentIds.has(String(a.studentId)))
            : allAttendance;

    // Gender breakdown
    const countGender = (list: any[]) => {
        let boys = 0;
        let girls = 0;
        for (const s of list) {
            const g = String(s?.gender || '').toLowerCase();
            if (g === 'male' || g === 'm' || g === 'boy') boys += 1;
            else if (g === 'female' || g === 'f' || g === 'girl') girls += 1;
        }
        return { boys, girls };
    };
    const { boys, girls } = countGender(scopedStudents);

    // Group scoped students into classes for Today's Registers
    const classMap = new Map<string, { name: string; subLabel: string; students: any[]; teacherName: string }>();
    for (const s of scopedStudents) {
        const clsName = getClassLabel(s);
        if (!classMap.has(clsName)) {
            const matchedTeacher = allTeachers.find((t: any) => {
                const tSecs = (t.classSections || []).map((x: any) => String(x).toLowerCase());
                const tLvls = (t.assignedLevels || []).map((x: any) => String(x).toLowerCase());
                const sLvl = String(s.gradeLevel || '').toLowerCase();
                return tSecs.includes(clsName.toLowerCase()) || tLvls.includes(sLvl);
            });
            const lvl = String(s.gradeLevel || '');
            const lowLvl = lvl.toLowerCase();
            const stageTag = lowLvl.includes('kg')
                ? 'Pre-School'
                : lowLvl.includes('shs')
                  ? lvl
                  : ['1', '2', '3'].includes(lvl)
                    ? 'Lower Primary'
                    : ['4', '5', '6'].includes(lvl)
                      ? 'Upper Primary'
                      : ['7', '8', '9'].includes(lvl)
                        ? `JHS ${Number(lvl) - 6}`
                        : lvl
                          ? `Basic ${lvl}`
                          : 'Class';
            classMap.set(clsName, {
                name: clsName,
                subLabel: stageTag,
                students: [],
                teacherName: matchedTeacher?.name || (hubRole === 'teacher' ? user.name : 'Unassigned'),
            });
        }
        classMap.get(clsName)!.students.push(s);
    }

    const todayRecords = scopedAttendance.filter((a: any) => String(a.date || '').slice(0, 10) === todayIso);
    const todayByStudent = new Map<string, any>();
    for (const r of todayRecords) {
        todayByStudent.set(String(r.studentId), r);
    }

    const registerRows = Array.from(classMap.values()).map((cls) => {
        let p = 0;
        let l = 0;
        let ab = 0;
        let ex = 0;
        let markedInClass = 0;
        for (const st of cls.students) {
            const rec = todayByStudent.get(String(st.id));
            if (rec) {
                markedInClass += 1;
                const status = String(rec.status || '').toLowerCase();
                if (status === 'present') p += 1;
                else if (status === 'late') l += 1;
                else if (status === 'absent') ab += 1;
                else if (status === 'excused') ex += 1;
            }
        }
        return {
            name: cls.name,
            subLabel: cls.subLabel,
            learnerCount: cls.students.length,
            teacherName: cls.teacherName,
            marked: markedInClass > 0,
            p,
            l,
            a: ab,
            e: ex,
        };
    });

    const totalClassesCount = registerRows.length;
    const markedClassesCount = registerRows.filter((r) => r.marked).length;
    const todayPresentOrLate = todayRecords.filter((r: any) =>
        ['present', 'late'].includes(String(r.status || '').toLowerCase()),
    ).length;
    const todayNonExcused = todayRecords.filter(
        (r: any) => String(r.status || '').toLowerCase() !== 'excused',
    ).length;
    const todayRateDisplay =
        markedClassesCount > 0 && todayNonExcused > 0
            ? `${Math.round((todayPresentOrLate / todayNonExcused) * 100)}%`
            : '—';

    // Absent or late today
    const absentOrLateToday = todayRecords
        .filter((r: any) => ['absent', 'late'].includes(String(r.status || '').toLowerCase()))
        .map((r: any) => {
            const st = scopedStudents.find((s: any) => String(s.id) === String(r.studentId));
            return {
                id: r.id || r.studentId,
                name: r.studentName || st?.name || 'Learner',
                className: st ? getClassLabel(st) : 'Class',
                status: String(r.status || 'Absent'),
            };
        });

    // 10-day Daily Attendance Series + 5-day average
    const uniqueDatesDesc = Array.from(
        new Set(scopedAttendance.map((a: any) => String(a.date || '').slice(0, 10)).filter(Boolean)),
    )
        .sort()
        .reverse();

    const last5Dates = new Set(uniqueDatesDesc.slice(0, 5));
    const last5Records = scopedAttendance.filter((a: any) => last5Dates.has(String(a.date || '').slice(0, 10)));
    const last5NonExcused = last5Records.filter(
        (a: any) => String(a.status || '').toLowerCase() !== 'excused',
    );
    const last5PresentOrLate = last5NonExcused.filter((a: any) =>
        ['present', 'late'].includes(String(a.status || '').toLowerCase()),
    );
    const fiveDayAvg =
        last5NonExcused.length > 0
            ? `${((last5PresentOrLate.length / last5NonExcused.length) * 100).toFixed(1)}%`
            : metrics?.attendanceRate != null && scopedAttendance.length > 0
              ? `${metrics.attendanceRate}%`
              : '—';

    const last10DatesAsc = uniqueDatesDesc.slice(0, 10).reverse();
    const dailySeries = last10DatesAsc.map((d) => {
        const recs = scopedAttendance.filter(
            (a: any) =>
                String(a.date || '').slice(0, 10) === d &&
                String(a.status || '').toLowerCase() !== 'excused',
        );
        const present = recs.filter((a: any) =>
            ['present', 'late'].includes(String(a.status || '').toLowerCase()),
        ).length;
        const pct = recs.length > 0 ? Math.round((present / recs.length) * 100) : 0;
        const dt = new Date(d + 'T00:00:00');
        const label = isNaN(dt.getTime())
            ? d
            : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        return { date: d, label, pct, count: recs.length };
    });

    // Fee status breakdown (for Principal & Parent)
    const relevantInvoices =
        hubRole === 'parent'
            ? allInvoices.filter((inv: any) =>
                  allStudents.some((s: any) => String(s.id) === String(inv.studentId)),
              )
            : allInvoices;

    let paidInFullCount = 0;
    let partPaidCount = 0;
    let unpaidCount = 0;
    let calcBilled = 0;
    let calcCollected = 0;
    for (const inv of relevantInvoices) {
        const amt = Number(inv.amount || 0);
        const paid = Number(inv.paidAmount || 0);
        calcBilled += amt;
        calcCollected += paid;
        const st = String(inv.status || '').toLowerCase();
        if (st === 'paid' || (amt > 0 && paid >= amt)) paidInFullCount += 1;
        else if (st === 'partial' || paid > 0) partPaidCount += 1;
        else unpaidCount += 1;
    }
    const invoiceDenominator = Math.max(
        relevantInvoices.length,
        hubRole === 'principal' ? allStudents.length : relevantInvoices.length,
        1,
    );
    const totalBilled = hubRole === 'principal' ? (metrics?.totalBilled ?? calcBilled) : calcBilled;
    const totalCollected = hubRole === 'principal' ? (metrics?.totalCollected ?? calcCollected) : calcCollected;
    const feePct = totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : metrics?.feeProgress ?? 0;
    const outstandingTotal = Math.max(0, totalBilled - totalCollected);

    // Teacher Subject Performance Summary
    const teacherGrades =
        teacherAssignedSubjects.length > 0
            ? allGrades.filter((g: any) =>
                  teacherAssignedSubjects.some(
                      (sub) => sub.toLowerCase() === String(g.subject || '').toLowerCase(),
                  ),
              )
            : allGrades;

    const subjectPerfMap = new Map<string, { subject: string; total: number; count: number }>();
    for (const g of hubRole === 'teacher' ? teacherGrades : allGrades) {
        const sub = String(g.subject || 'Subject');
        const score = Number(g.total ?? Number(g.caScore || 0) + Number(g.examScore || 0));
        if (!subjectPerfMap.has(sub)) subjectPerfMap.set(sub, { subject: sub, total: 0, count: 0 });
        const entry = subjectPerfMap.get(sub)!;
        entry.total += score;
        entry.count += 1;
    }
    const subjectPerfList = Array.from(subjectPerfMap.values())
        .map((x) => ({ subject: x.subject, avg: Math.round(x.total / Math.max(1, x.count)), count: x.count }))
        .sort((a, b) => b.avg - a.avg)
        .slice(0, 6);

    // Parent ward aggregates
    const wards: any[] = metrics?.children || [];
    const avgWardAtt =
        wards.length > 0
            ? Math.round(wards.reduce((acc, w) => acc + Number(w.attendanceRate || 0), 0) / wards.length)
            : 100;
    const avgWardScore =
        wards.length > 0
            ? Math.round(wards.reduce((acc, w) => acc + Number(w.avgScore || 0), 0) / wards.length)
            : 0;
    const avgWardGpa =
        wards.length > 0
            ? (wards.reduce((acc, w) => acc + Number(w.gpa || 0), 0) / wards.length).toFixed(2)
            : '0.00';
    const totalWardBalance = wards.reduce((acc, w) => acc + Number(w.feeBalance || 0), 0);

    return (
        <div className="space-y-5">
            {/* Executive Greeting Header */}
            <div className="flex flex-wrap items-end justify-between gap-4 pt-1">
                <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {formattedDate}
                    </p>
                    <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
                        {greeting}, {user.name}
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                        {school?.name || user.schoolName || 'School Hub'} · {school?.academicYear || '2026/2027'} ·{' '}
                        {school?.activeTerm || 'Term 1'} · {ROLE_LABELS[hubRole as HubRole]}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                    {hubRole === 'principal' && (
                        <>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('attendance')}
                                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800"
                            >
                                <Calendar size={14} />
                                Take attendance
                            </button>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('sis')}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                            >
                                <Users size={14} />
                                Admit learner
                            </button>
                        </>
                    )}
                    {hubRole === 'teacher' && (
                        <>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('attendance')}
                                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800"
                            >
                                <Calendar size={14} />
                                Take attendance
                            </button>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('academics')}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                            >
                                <BookOpen size={14} />
                                Enter scores
                            </button>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('lessons')}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                            >
                                <FileText size={14} />
                                Lesson Hub
                            </button>
                        </>
                    )}
                    {hubRole === 'parent' && (
                        <>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('examhub')}
                                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800"
                            >
                                <GraduationCap size={14} />
                                Ward ExamHub
                            </button>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('communication')}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                            >
                                <MessageSquare size={14} />
                                Message Teacher
                            </button>
                        </>
                    )}
                    {hubRole === 'student' && (
                        <>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('examhub')}
                                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800"
                            >
                                <GraduationCap size={14} />
                                Open ExamHub
                            </button>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('academics')}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                            >
                                <BookOpen size={14} />
                                My Grades & Timetable
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Top 4 Executive KPI Cards */}
            {hubRole === 'principal' && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <ExecKpiCard
                        label="Enrolled learners"
                        value={metrics.totalStudents ?? allStudents.length}
                        sub={
                            boys + girls > 0
                                ? `${boys} boys · ${girls} girls`
                                : `${metrics.totalTeachers ?? allTeachers.length} staff · ${metrics.totalParents ?? 0} parents`
                        }
                    />
                    <ExecKpiCard
                        label="Attendance today"
                        value={todayRateDisplay}
                        sub={`${markedClassesCount} of ${totalClassesCount} registers taken`}
                        progress={
                            totalClassesCount > 0 ? Math.round((markedClassesCount / totalClassesCount) * 100) : 0
                        }
                    />
                    <ExecKpiCard
                        label="5-day average"
                        value={fiveDayAvg}
                        sub="Present or late, excused excluded"
                    />
                    <ExecKpiCard
                        label="Term fees collected"
                        value={`${feePct}%`}
                        sub={`${fmtMoney(totalCollected)} of ${fmtMoney(totalBilled)}`}
                        progress={feePct}
                    />
                </div>
            )}

            {hubRole === 'teacher' && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <ExecKpiCard
                        label="Students in my classes"
                        value={scopedStudents.length}
                        sub={
                            boys + girls > 0
                                ? `${boys} boys · ${girls} girls`
                                : `${totalClassesCount} class section(s) in scope`
                        }
                    />
                    <ExecKpiCard
                        label="Attendance today"
                        value={todayRateDisplay}
                        sub={`${markedClassesCount} of ${totalClassesCount} registers taken`}
                        progress={
                            totalClassesCount > 0 ? Math.round((markedClassesCount / totalClassesCount) * 100) : 0
                        }
                    />
                    <ExecKpiCard
                        label="5-day average"
                        value={fiveDayAvg}
                        sub="Present or late in your classes"
                    />
                    <ExecKpiCard
                        label="My subjects & grades"
                        value={teacherAssignedSubjects.length || subjectPerfList.length || 0}
                        sub={`${teacherGrades.length} score entries · ${allMaterials.length} resources`}
                    />
                </div>
            )}

            {hubRole === 'parent' && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <ExecKpiCard
                        label="Linked wards"
                        value={wards.length}
                        sub={wards.map((w) => w.classSection || `Basic ${w.gradeLevel}`).join(', ') || 'No wards linked'}
                    />
                    <ExecKpiCard
                        label="Ward attendance"
                        value={`${avgWardAtt}%`}
                        sub={`${allAttendance.length} recorded attendance entries`}
                        progress={avgWardAtt}
                    />
                    <ExecKpiCard
                        label="Academic average"
                        value={`${avgWardScore}%`}
                        sub={`Term GPA: ${avgWardGpa}`}
                    />
                    <ExecKpiCard
                        label="Term fee balance"
                        value={fmtMoney(totalWardBalance)}
                        sub={totalWardBalance === 0 ? 'All ward fees settled' : `${feePct}% settled this term`}
                        progress={feePct}
                    />
                </div>
            )}

            {hubRole === 'student' && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <ExecKpiCard
                        label="My attendance rate"
                        value={`${metrics.attendanceRate ?? 100}%`}
                        sub={`${metrics.attendanceDays ?? allAttendance.length} recorded days`}
                        progress={metrics.attendanceRate ?? 100}
                    />
                    <ExecKpiCard
                        label="Term average / GPA"
                        value={`${metrics.avgScore ?? 0}%`}
                        sub={`${metrics.gpa ?? '0.00'} GPA (${metrics.subjectsGraded ?? allGrades.length} subjects)`}
                    />
                    <ExecKpiCard
                        label="Learning resources"
                        value={metrics.materialsCount ?? allMaterials.length}
                        sub={`${metrics.assignmentsCount ?? 0} assignments posted`}
                    />
                    <ExecKpiCard
                        label="Weekly timetable"
                        value={`${metrics.scheduleCount ?? allTimetable.length} periods`}
                        sub="Scheduled classes this week"
                    />
                </div>
            )}

            {/* Middle Analytics Row */}
            {(hubRole === 'principal' || hubRole === 'teacher') && (
                <div className="grid gap-4 lg:grid-cols-12">
                    {/* 10-Day Attendance Bar Chart */}
                    <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                        <div className="flex items-start justify-between gap-2 mb-4">
                            <div>
                                <h2 className="text-sm font-bold text-slate-900">Daily attendance rate</h2>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    {hubRole === 'principal'
                                        ? 'Last 10 school days, all classes in your scope'
                                        : 'Last 10 school days, classes in your scope'}
                                </p>
                            </div>
                        </div>

                        {dailySeries.length === 0 ? (
                            <div className="h-52 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-center px-4">
                                <ClipboardCheck size={24} className="text-slate-300 mb-2" />
                                <p className="text-xs font-semibold text-slate-600">No attendance history yet</p>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    Daily attendance percentages for the last 10 school days will appear here once registers are taken.
                                </p>
                            </div>
                        ) : (
                            <div className="relative pt-2">
                                <div className="flex">
                                    {/* Y-axis labels */}
                                    <div className="flex flex-col justify-between h-48 pr-3 text-[11px] text-slate-400 font-medium select-none">
                                        <span>100%</span>
                                        <span>75%</span>
                                        <span>50%</span>
                                        <span>25%</span>
                                        <span>0%</span>
                                    </div>
                                    {/* Chart area */}
                                    <div className="flex-1 relative h-48 border-b border-slate-200">
                                        {/* Horizontal gridlines */}
                                        {[0, 25, 50, 75].map((line) => (
                                            <div
                                                key={line}
                                                className="absolute inset-x-0 border-t border-slate-100"
                                                style={{ top: `${line}%` }}
                                            />
                                        ))}
                                        {/* Bars */}
                                        <div className="relative z-10 h-full flex items-end justify-around gap-2 px-2">
                                            {dailySeries.map((pt) => (
                                                <div
                                                    key={pt.date}
                                                    className="group relative flex-1 max-w-[44px] h-full flex flex-col justify-end items-center"
                                                >
                                                    <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-6 rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white whitespace-nowrap pointer-events-none">
                                                        {pt.pct}% ({pt.count})
                                                    </div>
                                                    <div
                                                        className="w-full rounded-t-md bg-emerald-700 hover:bg-emerald-600 transition-all"
                                                        style={{ height: `${Math.max(4, pt.pct)}%` }}
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                                {/* X-axis labels */}
                                <div className="flex pl-9 mt-2 justify-around gap-2 px-2">
                                    {dailySeries.map((pt) => (
                                        <div
                                            key={pt.date}
                                            className="flex-1 max-w-[44px] text-center text-[11px] text-slate-500 truncate"
                                        >
                                            {pt.label}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Right Card: Fee Status (Principal) or Subject Overview (Teacher) */}
                    {hubRole === 'principal' ? (
                        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between">
                            <div>
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <h2 className="text-sm font-bold text-slate-900">Fee status</h2>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            Current term invoices by payment state
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => onNavigateModule('finance')}
                                        className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
                                    >
                                        {school?.activeTerm || 'Term 1'}
                                    </button>
                                </div>

                                <div className="mt-5 space-y-3.5">
                                    <div className="flex items-center justify-between">
                                        <span className="rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                                            Paid in full
                                        </span>
                                        <span className="text-sm font-bold text-slate-900">
                                            {paidInFullCount}{' '}
                                            <span className="text-xs font-normal text-slate-400">
                                                / {relevantInvoices.length > 0 ? relevantInvoices.length : invoiceDenominator}
                                            </span>
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                                            Part payment
                                        </span>
                                        <span className="text-sm font-bold text-slate-900">
                                            {partPaidCount}{' '}
                                            <span className="text-xs font-normal text-slate-400">
                                                / {relevantInvoices.length > 0 ? relevantInvoices.length : invoiceDenominator}
                                            </span>
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="rounded-md bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
                                            Nothing paid
                                        </span>
                                        <span className="text-sm font-bold text-slate-900">
                                            {unpaidCount}{' '}
                                            <span className="text-xs font-normal text-slate-400">
                                                / {relevantInvoices.length > 0 ? relevantInvoices.length : invoiceDenominator}
                                            </span>
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between">
                                <span className="text-xs text-slate-500">
                                    Outstanding:{' '}
                                    <strong className="text-slate-900">{fmtMoney(outstandingTotal)}</strong>
                                </span>
                                <button
                                    type="button"
                                    onClick={() => onNavigateModule('finance')}
                                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                                >
                                    Open fees →
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between">
                            <div>
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <h2 className="text-sm font-bold text-slate-900">Subject performance</h2>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            Average scores in your assigned subjects
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => onNavigateModule('academics')}
                                        className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                                    >
                                        Gradebook →
                                    </button>
                                </div>
                                {subjectPerfList.length === 0 ? (
                                    <p className="mt-6 text-xs text-slate-400">
                                        No continuous assessment or exam scores recorded yet.
                                    </p>
                                ) : (
                                    <div className="mt-4 space-y-3">
                                        {subjectPerfList.map((sp) => (
                                            <div key={sp.subject}>
                                                <div className="flex items-center justify-between text-xs mb-1">
                                                    <span className="font-semibold text-slate-800 truncate pr-2">
                                                        {sp.subject}
                                                    </span>
                                                    <span className="font-bold text-slate-900">{sp.avg}%</span>
                                                </div>
                                                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                                    <div
                                                        className="h-full rounded-full bg-emerald-600"
                                                        style={{ width: `${Math.min(100, sp.avg)}%` }}
                                                    />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                                <span>
                                    Assigned: <strong className="text-slate-900">{teacherAssignedSubjects.length || subjectPerfList.length} subjects</strong>
                                </span>
                                <button
                                    type="button"
                                    onClick={() => onNavigateModule('lessons')}
                                    className="font-semibold text-slate-600 hover:text-slate-900"
                                >
                                    Lesson Hub →
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Bottom Operational Row for Principal & Teacher */}
            {(hubRole === 'principal' || hubRole === 'teacher') && (
                <div className="grid gap-4 lg:grid-cols-12">
                    {/* Today's Registers */}
                    <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                        <div className="flex items-center justify-between mb-4">
                            <div>
                                <h2 className="text-sm font-bold text-slate-900">Today&apos;s registers</h2>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    {markedClassesCount} of {totalClassesCount} classes marked
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('attendance')}
                                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                            >
                                Open attendance →
                            </button>
                        </div>

                        {registerRows.length === 0 ? (
                            <p className="text-xs text-slate-400 py-6 text-center">
                                No classes or learners enrolled yet.
                            </p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-400">
                                            <th className="pb-2.5 pr-3">Class</th>
                                            <th className="pb-2.5 pr-3">Class teacher</th>
                                            <th className="pb-2.5 pr-3">Register</th>
                                            <th className="pb-2.5 text-right">P / L / A / E</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-xs">
                                        {registerRows.map((row) => (
                                            <tr key={row.name} className="hover:bg-slate-50/70">
                                                <td className="py-3 pr-3">
                                                    <div className="font-bold text-slate-900">{row.name}</div>
                                                    <div className="text-[11px] text-slate-400">
                                                        {row.subLabel} · {row.learnerCount} learners
                                                    </div>
                                                </td>
                                                <td className="py-3 pr-3 text-slate-600">{row.teacherName}</td>
                                                <td className="py-3 pr-3">
                                                    {row.marked ? (
                                                        <span className="inline-flex rounded-md bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                                            Marked
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex rounded-md bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                                                            Pending
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-3 text-right font-medium text-slate-600">
                                                    {row.marked ? `${row.p} / ${row.l} / ${row.a} / ${row.e}` : '—'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    {/* Absent or Late Today */}
                    <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col">
                        <div>
                            <h2 className="text-sm font-bold text-slate-900">Absent or late today</h2>
                            <p className="text-xs text-slate-500 mt-0.5">
                                Parents with portal accounts are alerted automatically
                            </p>
                        </div>

                        {absentOrLateToday.length === 0 ? (
                            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-3">
                                <p className="text-xs font-bold text-slate-800">Nobody flagged yet</p>
                                <p className="text-xs text-slate-400 mt-1 max-w-[230px]">
                                    Learners marked absent or late on today&apos;s registers will appear here.
                                </p>
                            </div>
                        ) : (
                            <div className="mt-4 space-y-2.5 max-h-64 overflow-y-auto pr-1">
                                {absentOrLateToday.map((item) => (
                                    <div
                                        key={item.id}
                                        className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 text-xs"
                                    >
                                        <div>
                                            <div className="font-bold text-slate-900">{item.name}</div>
                                            <div className="text-[11px] text-slate-500">{item.className}</div>
                                        </div>
                                        <span
                                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                                item.status.toLowerCase() === 'absent'
                                                    ? 'bg-rose-50 text-rose-700'
                                                    : 'bg-amber-50 text-amber-700'
                                            }`}
                                        >
                                            {item.status}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Parent Tailored Analytics & Ward Cards */}
            {hubRole === 'parent' && (
                <div className="grid gap-4 lg:grid-cols-12">
                    <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                        <div className="flex items-center justify-between mb-4">
                            <div>
                                <h2 className="text-sm font-bold text-slate-900">Ward academic & attendance overview</h2>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Performance snapshot for each linked ward
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('academics')}
                                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                            >
                                Report cards →
                            </button>
                        </div>
                        {wards.length === 0 ? (
                            <p className="text-xs text-slate-400 py-6 text-center">
                                No wards linked to your parent account yet.
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {wards.map((c: any) => (
                                    <div
                                        key={c.id}
                                        className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 flex flex-wrap items-center justify-between gap-3"
                                    >
                                        <div>
                                            <div className="text-sm font-bold text-slate-900">{c.name}</div>
                                            <div className="text-xs text-slate-500">
                                                {c.classSection || `Basic ${c.gradeLevel}`} · {c.studentCode}
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                            <span className="rounded-md bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
                                                Att: {c.attendanceRate}%
                                            </span>
                                            <span className="rounded-md bg-indigo-50 px-2.5 py-1 font-semibold text-[#364c83]">
                                                Avg: {c.avgScore}% ({c.gpa} GPA)
                                            </span>
                                            <span className="rounded-md bg-amber-50 px-2.5 py-1 font-semibold text-amber-700">
                                                Bal: {fmtMoney(c.feeBalance)}
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between">
                        <div>
                            <div className="flex items-center justify-between mb-4">
                                <div>
                                    <h2 className="text-sm font-bold text-slate-900">Fee status</h2>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Current term invoices for your wards
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => onNavigateModule('finance')}
                                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                                >
                                    View receipts →
                                </button>
                            </div>
                            <div className="space-y-3">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="rounded-md bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
                                        Paid in full
                                    </span>
                                    <span className="font-bold text-slate-900">{paidInFullCount}</span>
                                </div>
                                <div className="flex items-center justify-between text-xs">
                                    <span className="rounded-md bg-amber-50 px-2.5 py-1 font-semibold text-amber-700">
                                        Part payment
                                    </span>
                                    <span className="font-bold text-slate-900">{partPaidCount}</span>
                                </div>
                                <div className="flex items-center justify-between text-xs">
                                    <span className="rounded-md bg-rose-50 px-2.5 py-1 font-semibold text-rose-700">
                                        Nothing paid
                                    </span>
                                    <span className="font-bold text-slate-900">{unpaidCount}</span>
                                </div>
                            </div>
                        </div>
                        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                            <span className="text-slate-500">
                                Outstanding: <strong className="text-slate-900">{fmtMoney(totalWardBalance)}</strong>
                            </span>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('examhub')}
                                className="font-semibold text-[#364c83] hover:underline"
                            >
                                Ward ExamHub stats →
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Student Tailored Subject & Attendance Overview */}
            {hubRole === 'student' && (
                <div className="grid gap-4 lg:grid-cols-12">
                    <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                        <div className="flex items-center justify-between mb-4">
                            <div>
                                <h2 className="text-sm font-bold text-slate-900">My subject performance</h2>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Continuous assessment & exam averages this term
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('academics')}
                                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                            >
                                Full report card →
                            </button>
                        </div>
                        {subjectPerfList.length === 0 ? (
                            <p className="text-xs text-slate-400 py-6 text-center">
                                No subject grades recorded for this term yet.
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {subjectPerfList.map((sp) => (
                                    <div key={sp.subject}>
                                        <div className="flex items-center justify-between text-xs mb-1">
                                            <span className="font-semibold text-slate-800">{sp.subject}</span>
                                            <span className="font-bold text-slate-900">{sp.avg}%</span>
                                        </div>
                                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                            <div
                                                className="h-full rounded-full bg-emerald-600"
                                                style={{ width: `${Math.min(100, sp.avg)}%` }}
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                        <div className="flex items-center justify-between mb-4">
                            <div>
                                <h2 className="text-sm font-bold text-slate-900">Recent attendance</h2>
                                <p className="text-xs text-slate-500 mt-0.5">Your latest daily register entries</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => onNavigateModule('attendance')}
                                className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                            >
                                View all →
                            </button>
                        </div>
                        {allAttendance.length === 0 ? (
                            <p className="text-xs text-slate-400 py-6 text-center">
                                No attendance entries recorded yet.
                            </p>
                        ) : (
                            <div className="space-y-2">
                                {allAttendance.slice(0, 6).map((rec: any, idx: number) => {
                                    const st = String(rec.status || 'Present');
                                    const badgeCls =
                                        st.toLowerCase() === 'present'
                                            ? 'bg-emerald-50 text-emerald-700'
                                            : st.toLowerCase() === 'late'
                                              ? 'bg-amber-50 text-amber-700'
                                              : st.toLowerCase() === 'absent'
                                                ? 'bg-rose-50 text-rose-700'
                                                : 'bg-sky-50 text-sky-700';
                                    return (
                                        <div
                                            key={rec.id || idx}
                                            className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                                        >
                                            <span className="font-medium text-slate-700">
                                                {fmtDate(rec.date)}
                                            </span>
                                            <span className={`rounded-md px-2.5 py-0.5 text-[11px] font-semibold ${badgeCls}`}>
                                                {st}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Automated Parent Alerts / Notifications */}
            {unreadNotifs.length > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                            <Bell size={14} />
                            Recent Automated Alerts ({unreadNotifs.length})
                        </h3>
                        <button
                            type="button"
                            onClick={onMarkNotificationsRead}
                            className="text-[11px] font-bold text-[#364c83] underline"
                        >
                            Mark all read
                        </button>
                    </div>
                    {unreadNotifs.slice(0, 4).map((n: any) => (
                        <div key={n.id} className="rounded-xl bg-white border border-amber-200/80 px-3 py-2 text-xs">
                            <div className="font-bold text-slate-900">{n.title}</div>
                            <div className="text-slate-600 mt-0.5">{n.message}</div>
                        </div>
                    ))}
                </div>
            )}

            {/* Recent Announcements */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-bold text-slate-900">Recent School Announcements</h2>
                    <button
                        type="button"
                        onClick={() => onNavigateModule('communication')}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                        Open Notice Board →
                    </button>
                </div>
                {announcements.length === 0 ? (
                    <p className="text-xs text-slate-400">No announcements posted yet.</p>
                ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                        {announcements.map((a: any) => (
                            <div key={a.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-slate-900">{a.title}</span>
                                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-[#364c83]">
                                        {a.audience}
                                    </span>
                                </div>
                                <p className="mt-1 text-xs text-slate-600">{a.body}</p>
                                <div className="mt-1.5 text-[10px] text-slate-400">
                                    By {a.authorName} ({a.authorRole}) · {fmtDate(a.createdAt)}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

function ExecKpiCard({
    label,
    value,
    sub,
    progress,
}: {
    label: string;
    value: string | number;
    sub: string;
    progress?: number;
}) {
    return (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between">
            <div>
                <div className="text-xs font-medium text-slate-500">{label}</div>
                <div className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{value}</div>
                <div className="mt-1.5 text-xs text-slate-500">{sub}</div>
            </div>
            {progress !== undefined && (
                <div className="mt-3 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                        className="h-full rounded-full bg-emerald-700 transition-all"
                        style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
                    />
                </div>
            )}
        </div>
    );
}

function StatCard({
    label,
    value,
    sub,
    accent = 'slate',
}: {
    label: string;
    value: string | number;
    sub: string;
    accent?: 'slate' | 'emerald' | 'indigo' | 'amber';
}) {
    const color =
        accent === 'emerald'
            ? 'text-emerald-700'
            : accent === 'indigo'
            ? 'text-[#364c83]'
            : accent === 'amber'
            ? 'text-amber-700'
            : 'text-slate-900';
    return (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</div>
            <div className={`mt-1.5 text-2xl font-extrabold ${color}`}>{value}</div>
            <div className="mt-1 text-xs text-slate-500">{sub}</div>
        </div>
    );
}

/* ================================================================== */
/* MODULE 2: Student Information System (SIS) & People                */
/* ================================================================== */
function SisModule({ hubRole, token, user, school, sisData, availableSubjects = SUBJECT_LIST, onRefresh, flash }: any) {
    const [tab, setTab] = useState<'students' | 'teachers' | 'parents'>('students');
    const [search, setSearch] = useState('');
    const [busy, setBusy] = useState(false);

    const schoolNameStr = school?.name || user?.schoolName;
    const schoolCatStr = school?.category || user?.schoolCategory;
    const isShsSchool = isShsSchoolOnly(schoolNameStr, schoolCatStr);
    const isBasicSchool = isBasicSchoolOnly(schoolNameStr, schoolCatStr);
    const availableLevels = useMemo(
        () => getSchoolAvailableLevels(schoolNameStr, schoolCatStr),
        [schoolNameStr, schoolCatStr]
    );
    const defaultLevelId = isShsSchool ? 'SHS 1' : '8';
    const defaultSectionStr = isShsSchool ? 'SHS 1A' : 'Basic 8A';

    // Admit student form (Principal only)
    const [sName, setSName] = useState('');
    const [sLevel, setSLevel] = useState(defaultLevelId);
    const [sSection, setSSection] = useState(defaultSectionStr);
    const [sGender, setSGender] = useState('Male');
    const [sDob, setSDob] = useState('');
    const [sGuardianName, setSGuardianName] = useState('');
    const [sGuardianEmail, setSGuardianEmail] = useState('');
    const [sGuardianPhone, setSGuardianPhone] = useState('');
    const [sMedical, setSMedical] = useState('');
    const [sEmergency, setSEmergency] = useState('');

    // Edit student form (Principal only)
    const [editingStudent, setEditingStudent] = useState<any | null>(null);
    const [editSName, setEditSName] = useState('');
    const [editSLevel, setEditSLevel] = useState(defaultLevelId);
    const [editSSection, setEditSSection] = useState('');
    const [editSGender, setEditSGender] = useState('Male');
    const [editSCode, setEditSCode] = useState('');
    const [editSDob, setEditSDob] = useState('');
    const [editSGuardianName, setEditSGuardianName] = useState('');
    const [editSGuardianEmail, setEditSGuardianEmail] = useState('');
    const [editSGuardianPhone, setEditSGuardianPhone] = useState('');
    const [editSMedical, setEditSMedical] = useState('');
    const [editSEmergency, setEditSEmergency] = useState('');
    const [editSPassword, setEditSPassword] = useState('');
    const [savingStudentEdit, setSavingStudentEdit] = useState(false);

    // Add teacher form (Principal only)
    const [tName, setTName] = useState('');
    const [tEmail, setTEmail] = useState('');
    const [tPhone, setTPhone] = useState('');
    const [tSubjects, setTSubjects] = useState<string[]>(['Mathematics']);
    const [tLevels, setTLevels] = useState<(number | string)[]>([isShsSchool ? 'SHS 1' : 8]);

    useEffect(() => {
        if (isShsSchool) {
            setSLevel((prev) => (['4', '5', '6', '7', '8', '9'].includes(String(prev)) ? 'SHS 1' : prev));
            setSSection((prev) => (prev === 'Basic 8A' ? 'SHS 1A' : prev));
            setTLevels((prev) => (prev.length === 1 && String(prev[0]) === '8' ? ['SHS 1'] : prev));
        } else if (isBasicSchool) {
            setSLevel((prev) => (String(prev).startsWith('SHS') ? '8' : prev));
            setSSection((prev) => (prev === 'SHS 1A' ? 'Basic 8A' : prev));
            setTLevels((prev) => (prev.length === 1 && String(prev[0]) === 'SHS 1' ? [8] : prev));
        }
    }, [isShsSchool, isBasicSchool]);

    // Edit teacher form (Principal only)
    const [editingTeacher, setEditingTeacher] = useState<any | null>(null);
    const [editTName, setEditTName] = useState('');
    const [editTEmail, setEditTEmail] = useState('');
    const [editTPhone, setEditTPhone] = useState('');
    const [editTSubjects, setEditTSubjects] = useState<string[]>([]);
    const [editTLevels, setEditTLevels] = useState<(number | string)[]>([]);
    const [editTPassword, setEditTPassword] = useState('');
    const [savingTeacherEdit, setSavingTeacherEdit] = useState(false);

    // Add parent form (Principal only)
    const [pName, setPName] = useState('');
    const [pEmail, setPEmail] = useState('');
    const [pPhone, setPPhone] = useState('');
    const [pLinkedIds, setPLinkedIds] = useState<string[]>([]);

    const admitStudent = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/sis/admit-student', {
                token,
                name: sName,
                gradeLevel: sLevel,
                classSection: sSection,
                gender: sGender,
                dob: sDob,
                guardianName: sGuardianName,
                guardianEmail: sGuardianEmail,
                guardianPhone: sGuardianPhone,
                medicalNotes: sMedical,
                emergencyContact: sEmergency,
            });
            setSName('');
            setSGuardianName('');
            setSGuardianEmail('');
            setSGuardianPhone('');
            setSMedical('');
            setSEmergency('');
            flash(true, 'Student admitted! Guardian account automatically linked if email was provided.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not admit student.'));
        } finally {
            setBusy(false);
        }
    };

    const startEditStudent = (s: any) => {
        setEditingStudent(s);
        setEditSName(s.name || '');
        const rawLvl = String(s.gradeLevel ?? '');
        const validLvl = availableLevels.some((l) => l.id === rawLvl) ? rawLvl : defaultLevelId;
        setEditSLevel(validLvl);
        setEditSSection(s.classSection || '');
        setEditSGender(s.gender === 'Female' ? 'Female' : 'Male');
        setEditSCode(s.studentCode || '');
        setEditSDob(s.dob || '');
        setEditSGuardianName(s.guardianName || '');
        setEditSGuardianEmail(s.guardianEmail || '');
        setEditSGuardianPhone(s.guardianPhone || '');
        setEditSMedical(s.medicalNotes || '');
        setEditSEmergency(s.emergencyContact || '');
        setEditSPassword('');
    };

    const saveEditStudent = async (e: FormEvent) => {
        e.preventDefault();
        if (!editingStudent) return;
        setSavingStudentEdit(true);
        try {
            await api.post('/api/school/students/update', {
                token,
                studentId: editingStudent.id,
                name: editSName.trim(),
                gender: editSGender,
                gradeLevel: editSLevel,
                classSection: editSSection.trim(),
                studentCode: editSCode.trim(),
                dob: editSDob,
                guardianName: editSGuardianName.trim(),
                guardianEmail: editSGuardianEmail.trim(),
                guardianPhone: editSGuardianPhone.trim(),
                medicalNotes: editSMedical.trim(),
                emergencyContact: editSEmergency.trim(),
                newPassword: editSPassword.trim() || undefined,
            });
            flash(true, `Student "${editSName.trim()}" updated successfully.`);
            setEditingStudent(null);
            emitSystemSync('student');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not update student details.'));
        } finally {
            setSavingStudentEdit(false);
        }
    };

    const deleteStudent = async (s: any) => {
        if (!confirm(`Remove student "${s.name}" from your school?`)) return;
        try {
            await api.post('/api/school/students/delete', { token, studentId: s.id });
            flash(true, `Student "${s.name}" removed.`);
            emitSystemSync('student');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not remove student.'));
        }
    };

    const addStaff = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/sis/add-staff', {
                token,
                name: tName,
                email: tEmail,
                phone: tPhone,
                assignedSubjects: tSubjects,
                assignedLevels: tLevels,
            });
            setTName('');
            setTEmail('');
            setTPhone('');
            flash(true, 'Teacher added successfully (default password: Teacher2026#).');
            emitSystemSync('teacher');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not add teacher.'));
        } finally {
            setBusy(false);
        }
    };

    const startEditTeacher = (t: any) => {
        setEditingTeacher(t);
        setEditTName(t.name || '');
        setEditTEmail(t.email || '');
        setEditTPhone(t.phone || '');
        setEditTSubjects(Array.isArray(t.assignedSubjects) ? t.assignedSubjects : []);
        setEditTLevels(
            Array.isArray(t.assignedLevels)
                ? t.assignedLevels.map((l: any) => (/^\d+$/.test(String(l)) ? Number(l) : String(l)))
                : []
        );
        setEditTPassword('');
    };

    const saveEditTeacher = async (e: FormEvent) => {
        e.preventDefault();
        if (!editingTeacher) return;
        setSavingTeacherEdit(true);
        try {
            await api.post('/api/school/teachers/update', {
                token,
                teacherId: editingTeacher.id,
                name: editTName.trim(),
                email: editTEmail.trim(),
                phone: editTPhone.trim(),
                assignedSubjects: editTSubjects,
                assignedLevels: editTLevels.map((l) => String(l)),
                newPassword: editTPassword.trim() || undefined,
            });
            flash(true, `Teacher "${editTName.trim()}" updated successfully.`);
            setEditingTeacher(null);
            emitSystemSync('teacher');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not update teacher details.'));
        } finally {
            setSavingTeacherEdit(false);
        }
    };

    const deleteTeacher = async (t: any) => {
        if (!confirm(`Remove teacher "${t.name}" from your school?`)) return;
        try {
            await api.post('/api/school/teachers/delete', { token, teacherId: t.id });
            flash(true, `Teacher "${t.name}" removed.`);
            emitSystemSync('teacher');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not remove teacher.'));
        }
    };

    const addParent = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/sis/add-parent', {
                token,
                name: pName,
                email: pEmail,
                phone: pPhone,
                linkedStudentIds: pLinkedIds,
            });
            setPName('');
            setPEmail('');
            setPPhone('');
            setPLinkedIds([]);
            flash(true, 'Parent account created and linked (default password: Parent2026#).');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not create parent account.'));
        } finally {
            setBusy(false);
        }
    };

    const filteredStudents = (sisData.students || []).filter((s: any) =>
        `${s.name} ${s.studentCode} ${s.classSection} ${s.guardianName}`.toLowerCase().includes(search.toLowerCase())
    );

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                        {hubRole === 'parent'
                            ? 'Linked Children — Student Information'
                            : hubRole === 'student'
                            ? 'My Student Profile & Emergency Info'
                            : 'Student Information System (SIS) & Staff Directory'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Admissions, class/section enrollment, guardian linking, and medical/emergency notes.
                    </p>
                </div>
                {(hubRole === 'principal' || hubRole === 'teacher') && (
                    <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
                        <button
                            type="button"
                            onClick={() => setTab('students')}
                            className={`rounded-md px-3 py-1.5 ${tab === 'students' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}
                        >
                            Students ({sisData.students.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setTab('teachers')}
                            className={`rounded-md px-3 py-1.5 ${tab === 'teachers' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}
                        >
                            Teachers ({sisData.teachers.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setTab('parents')}
                            className={`rounded-md px-3 py-1.5 ${tab === 'parents' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}
                        >
                            Parents ({sisData.parents.length})
                        </button>
                    </div>
                )}
            </div>

            {/* Principal Admission / Staff / Parent Creation Forms */}
            {hubRole === 'principal' && tab === 'students' && (
                <form onSubmit={admitStudent} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Plus size={15} className="text-[#364c83]" />
                        Admit New Student
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <input required value={sName} onChange={(e) => setSName(e.target.value)} placeholder="Student Full Name *" className="input" />
                        <select value={sLevel} onChange={(e) => setSLevel(e.target.value)} className="input">
                            {availableLevels.map((lvl) => (
                                <option key={lvl.id} value={lvl.id}>{lvl.label}</option>
                            ))}
                        </select>
                        <input value={sSection} onChange={(e) => setSSection(e.target.value)} placeholder={`Class / Section (e.g. ${defaultSectionStr})`} className="input" />
                        <select value={sGender} onChange={(e) => setSGender(e.target.value)} className="input">
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                        </select>
                        <input type="date" value={sDob} onChange={(e) => setSDob(e.target.value)} className="input" title="Date of Birth" />
                        <input value={sGuardianName} onChange={(e) => setSGuardianName(e.target.value)} placeholder="Guardian Full Name" className="input" />
                        <input type="email" value={sGuardianEmail} onChange={(e) => setSGuardianEmail(e.target.value)} placeholder="Guardian Email (auto-links parent)" className="input" />
                        <input value={sGuardianPhone} onChange={(e) => setSGuardianPhone(e.target.value)} placeholder="Guardian Phone" className="input" />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <input value={sMedical} onChange={(e) => setSMedical(e.target.value)} placeholder="Medical notes / allergies (e.g. Asthma, Peanut allergy)" className="input" />
                        <input value={sEmergency} onChange={(e) => setSEmergency(e.target.value)} placeholder="Emergency contact name & phone" className="input" />
                    </div>
                    <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                    >
                        {busy && <Loader2 size={14} className="animate-spin" />}
                        Admit Student &amp; Link Guardian
                    </button>
                </form>
            )}

            {hubRole === 'principal' && tab === 'teachers' && (
                <form onSubmit={addStaff} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">Add Teaching Staff</h3>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <input required value={tName} onChange={(e) => setTName(e.target.value)} placeholder="Teacher Full Name *" className="input" />
                        <input required type="email" value={tEmail} onChange={(e) => setTEmail(e.target.value)} placeholder="Teacher Email *" className="input" />
                        <input value={tPhone} onChange={(e) => setTPhone(e.target.value)} placeholder="Phone Number" className="input" />
                    </div>
                    <div className="text-[11px] font-semibold text-slate-600">Assigned Subjects (auto-synced with system subjects):</div>
                    <div className="flex flex-wrap gap-1.5">
                        {availableSubjects.map((sub: string) => {
                            const active = tSubjects.includes(sub);
                            return (
                                <button
                                    key={sub}
                                    type="button"
                                    onClick={() => setTSubjects((prev) => (active ? prev.filter((x) => x !== sub) : [...prev, sub]))}
                                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                                        active ? 'bg-[#364c83] text-white border-[#364c83]' : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                >
                                    {sub}
                                </button>
                            );
                        })}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-600">Assigned Grade Levels (controls Special Lesson Notes access):</div>
                    <div className="flex flex-wrap gap-1.5">
                        {availableLevels.map((lvl) => {
                            const active = tLevels.map(String).includes(lvl.id);
                            return (
                                <button
                                    key={lvl.id}
                                    type="button"
                                    onClick={() => setTLevels((prev) => (active ? prev.filter((x) => String(x) !== lvl.id) : [...prev, lvl.id]))}
                                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                                        active ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                >
                                    {lvl.label}
                                </button>
                            );
                        })}
                    </div>
                    <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                        Add Teacher
                    </button>
                </form>
            )}

            {hubRole === 'principal' && tab === 'parents' && (
                <form onSubmit={addParent} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">Add Parent / Guardian &amp; Link Children</h3>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <input required value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Parent Full Name *" className="input" />
                        <input required type="email" value={pEmail} onChange={(e) => setPEmail(e.target.value)} placeholder="Parent Email *" className="input" />
                        <input value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="Phone Number" className="input" />
                    </div>
                    <div className="text-xs font-semibold text-slate-600">Link Children:</div>
                    <div className="flex flex-wrap gap-2">
                        {sisData.students.map((s: any) => {
                            const checked = pLinkedIds.includes(s.id);
                            return (
                                <label key={s.id} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                            setPLinkedIds((prev) => (checked ? prev.filter((x) => x !== s.id) : [...prev, s.id]))
                                        }
                                    />
                                    {s.name} ({s.classSection})
                                </label>
                            );
                        })}
                    </div>
                    <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                        Create Parent Account
                    </button>
                </form>
            )}

            {/* Lists */}
            {tab === 'students' && (
                <div className="space-y-4">
                    {hubRole === 'principal' && editingStudent && (
                        <form
                            onSubmit={saveEditStudent}
                            className="rounded-2xl border-2 border-[#364c83]/30 bg-indigo-50/30 p-5 shadow-2xs space-y-3"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-bold text-slate-900">
                                    Edit Student: {editingStudent.name}
                                </h3>
                                <button
                                    type="button"
                                    onClick={() => setEditingStudent(null)}
                                    className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-800"
                                    title="Cancel editing"
                                >
                                    <X size={16} />
                                </button>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <input required value={editSName} onChange={(e) => setEditSName(e.target.value)} placeholder="Student Full Name *" className="input bg-white" />
                                <select value={editSLevel} onChange={(e) => setEditSLevel(e.target.value)} className="input bg-white">
                                    {availableLevels.map((lvl) => (
                                        <option key={lvl.id} value={lvl.id}>{lvl.label}</option>
                                    ))}
                                </select>
                                <input value={editSSection} onChange={(e) => setEditSSection(e.target.value)} placeholder={`Class / Section (e.g. ${defaultSectionStr})`} className="input bg-white" />
                                <select value={editSGender} onChange={(e) => setEditSGender(e.target.value)} className="input bg-white">
                                    <option value="Male">Male</option>
                                    <option value="Female">Female</option>
                                </select>
                                <input value={editSCode} onChange={(e) => setEditSCode(e.target.value)} placeholder="Student ID / Code" className="input bg-white font-mono" />
                                <input type="date" value={editSDob} onChange={(e) => setEditSDob(e.target.value)} className="input bg-white" title="Date of Birth" />
                                <input value={editSGuardianName} onChange={(e) => setEditSGuardianName(e.target.value)} placeholder="Guardian Full Name" className="input bg-white" />
                                <input type="email" value={editSGuardianEmail} onChange={(e) => setEditSGuardianEmail(e.target.value)} placeholder="Guardian Email" className="input bg-white" />
                                <input value={editSGuardianPhone} onChange={(e) => setEditSGuardianPhone(e.target.value)} placeholder="Guardian Phone" className="input bg-white" />
                                <input value={editSMedical} onChange={(e) => setEditSMedical(e.target.value)} placeholder="Medical notes / allergies" className="input bg-white" />
                                <input value={editSEmergency} onChange={(e) => setEditSEmergency(e.target.value)} placeholder="Emergency contact" className="input bg-white" />
                                <input value={editSPassword} onChange={(e) => setEditSPassword(e.target.value)} placeholder="New Password (optional)" className="input bg-white" />
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                                <button
                                    type="submit"
                                    disabled={savingStudentEdit}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                >
                                    {savingStudentEdit && <Loader2 size={13} className="animate-spin" />}
                                    Save Student Changes
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setEditingStudent(null)}
                                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                                >
                                    Cancel
                                </button>
                            </div>
                        </form>
                    )}

                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                        {sisData.students.length > 1 && (
                            <input
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Search students by name, ID, class, or guardian..."
                                className="input max-w-md"
                            />
                        )}
                        <div className="grid gap-3 md:grid-cols-2">
                            {filteredStudents.map((s: any) => (
                                <div key={s.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="text-sm font-bold text-slate-900 truncate">{s.name}</div>
                                            <div className="text-xs text-slate-500">
                                                {s.classSection || (/^\d+$/.test(String(s.gradeLevel || '')) ? `Basic ${s.gradeLevel}` : String(s.gradeLevel || defaultLevelId))} · ID: <span className="font-mono font-semibold">{s.studentCode || '—'}</span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                                {s.gender || 'Student'}
                                            </span>
                                            {hubRole === 'principal' && (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => startEditStudent(s)}
                                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#364c83] hover:border-indigo-200"
                                                        title="Edit student details"
                                                    >
                                                        <Edit3 size={12} />
                                                        Edit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => deleteStudent(s)}
                                                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                                        title="Remove student"
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                                        <div><strong>Guardian:</strong> {s.guardianName || '—'}</div>
                                        <div><strong>Guardian Phone:</strong> {s.guardianPhone || '—'}</div>
                                        <div><strong>DOB:</strong> {s.dob || '—'}</div>
                                        <div><strong>Admitted:</strong> {s.admissionDate || fmtDate(s.createdAt)}</div>
                                    </div>
                                    {(s.medicalNotes || s.emergencyContact) && (
                                        <div className="rounded-lg bg-rose-50/70 border border-rose-200/70 p-2.5 text-[11px] text-rose-900 space-y-0.5">
                                            <div className="font-bold flex items-center gap-1">
                                                <HeartPulse size={12} /> Medical &amp; Emergency Notes
                                            </div>
                                            {s.medicalNotes && <div><strong>Medical:</strong> {s.medicalNotes}</div>}
                                            {s.emergencyContact && <div><strong>Emergency:</strong> {s.emergencyContact}</div>}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {tab === 'teachers' && (
                <div className="space-y-4">
                    {hubRole === 'principal' && editingTeacher && (
                        <form
                            onSubmit={saveEditTeacher}
                            className="rounded-2xl border-2 border-[#364c83]/30 bg-indigo-50/30 p-5 shadow-2xs space-y-3"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-bold text-slate-900">
                                    Edit Teacher: {editingTeacher.name}
                                </h3>
                                <button
                                    type="button"
                                    onClick={() => setEditingTeacher(null)}
                                    className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-800"
                                    title="Cancel editing"
                                >
                                    <X size={16} />
                                </button>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <input
                                    required
                                    value={editTName}
                                    onChange={(e) => setEditTName(e.target.value)}
                                    placeholder="Teacher Full Name *"
                                    className="input bg-white"
                                />
                                <input
                                    required
                                    type="email"
                                    value={editTEmail}
                                    onChange={(e) => setEditTEmail(e.target.value)}
                                    placeholder="Teacher Email *"
                                    className="input bg-white"
                                />
                                <input
                                    value={editTPhone}
                                    onChange={(e) => setEditTPhone(e.target.value)}
                                    placeholder="Phone Number"
                                    className="input bg-white"
                                />
                                <input
                                    value={editTPassword}
                                    onChange={(e) => setEditTPassword(e.target.value)}
                                    placeholder="New Password (optional)"
                                    className="input bg-white"
                                />
                            </div>
                            <div className="text-[11px] font-semibold text-slate-600">Assigned Subjects:</div>
                            <div className="flex flex-wrap gap-1.5">
                                {availableSubjects.map((sub: string) => {
                                    const active = editTSubjects.includes(sub);
                                    return (
                                        <button
                                            key={sub}
                                            type="button"
                                            onClick={() =>
                                                setEditTSubjects((prev) =>
                                                    active ? prev.filter((x) => x !== sub) : [...prev, sub]
                                                )
                                            }
                                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                                                active
                                                    ? 'bg-[#364c83] text-white border-[#364c83]'
                                                    : 'bg-white text-slate-600 border-slate-200'
                                            }`}
                                        >
                                            {sub}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="text-[11px] font-semibold text-slate-600">Assigned Grade Levels:</div>
                            <div className="flex flex-wrap gap-1.5">
                                {availableLevels.map((lvl) => {
                                    const active = editTLevels.map(String).includes(lvl.id);
                                    return (
                                        <button
                                            key={lvl.id}
                                            type="button"
                                            onClick={() =>
                                                setEditTLevels((prev) =>
                                                    active
                                                        ? prev.filter((x) => String(x) !== lvl.id)
                                                        : [...prev, lvl.id]
                                                )
                                            }
                                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                                                active
                                                    ? 'bg-emerald-700 text-white border-emerald-700'
                                                    : 'bg-white text-slate-600 border-slate-200'
                                            }`}
                                        >
                                            {lvl.label}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                                <button
                                    type="submit"
                                    disabled={savingTeacherEdit}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                                >
                                    {savingTeacherEdit && <Loader2 size={13} className="animate-spin" />}
                                    Save Changes
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setEditingTeacher(null)}
                                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                                >
                                    Cancel
                                </button>
                            </div>
                        </form>
                    )}

                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs grid gap-3 md:grid-cols-2">
                        {sisData.teachers.map((t: any) => (
                            <div key={t.id} className="rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-2">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="text-sm font-bold text-slate-900 truncate">{t.name}</div>
                                        <div className="text-xs text-slate-500 truncate">{t.email} · {t.phone || 'No phone'}</div>
                                    </div>
                                    {hubRole === 'principal' && (
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => startEditTeacher(t)}
                                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#364c83] hover:border-indigo-200"
                                                title="Edit teacher details"
                                            >
                                                <Edit3 size={12} />
                                                Edit
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => deleteTeacher(t)}
                                                className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                                title="Remove teacher"
                                            >
                                                <Trash2 size={13} />
                                            </button>
                                        </div>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-1">
                                    {(t.assignedSubjects || []).map((sub: string) => (
                                        <span key={sub} className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-[#364c83]">
                                            {sub}
                                        </span>
                                    ))}
                                    {(t.assignedLevels || []).map((lvl: any) => (
                                        <span key={String(lvl)} className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                            {/^\d+$/.test(String(lvl)) ? `Basic ${lvl}` : String(lvl)}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {tab === 'parents' && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs grid gap-3 md:grid-cols-2">
                    {sisData.parents.map((p: any) => (
                        <div key={p.id} className="rounded-xl border border-slate-200 p-4">
                            <div className="text-sm font-bold text-slate-900">{p.name}</div>
                            <div className="text-xs text-slate-500">{p.email} · {p.phone || 'No phone'}</div>
                            <div className="mt-2 text-[11px] text-slate-600">
                                <strong>Linked Children:</strong> {(p.linkedStudentIds || []).length}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

/* ================================================================== */
/* MODULE 3: Attendance Tracking                                      */
/* ================================================================== */
function AttendanceModule({ hubRole, token, students, records, onRefresh, flash }: any) {
    const canMark = hubRole === 'principal' || hubRole === 'teacher';
    const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [period, setPeriod] = useState('Full Day');
    const [statuses, setStatuses] = useState<Record<string, { status: string; note: string }>>({});
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!canMark) return;
        const map: Record<string, { status: string; note: string }> = {};
        for (const s of students) {
            const existing = records.find((r: any) => r.studentId === s.id && r.date === date && r.period === period);
            map[s.id] = { status: existing?.status || 'Present', note: existing?.note || '' };
        }
        setStatuses(map);
    }, [students, records, date, period, canMark]);

    const saveAttendance = async () => {
        setSaving(true);
        try {
            const entries = students.map((s: any) => ({
                studentId: s.id,
                status: statuses[s.id]?.status || 'Present',
                note: statuses[s.id]?.note || '',
            }));
            const res = await api.post('/api/schoolhub/attendance/mark', { token, date, period, entries });
            flash(
                true,
                `Saved attendance for ${res.data.savedCount} students (${res.data.notificationsSent} parent alert${res.data.notificationsSent === 1 ? '' : 's'} sent).`
            );
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not save attendance.'));
        } finally {
            setSaving(false);
        }
    };

    const statusBadge = (st: string) => {
        if (st === 'Present') return 'bg-emerald-100 text-emerald-800';
        if (st === 'Absent') return 'bg-rose-100 text-rose-800';
        if (st === 'Late') return 'bg-amber-100 text-amber-800';
        return 'bg-sky-100 text-sky-800';
    };

    return (
        <div className="space-y-5">
            {canMark && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h2 className="text-base font-extrabold text-slate-900">Fast Daily / Period Attendance Marking</h2>
                            <p className="text-xs text-slate-500">
                                Marking a student <strong>Absent</strong> or <strong>Late</strong> automatically alerts their linked parent.
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input !w-auto text-xs" />
                            <select value={period} onChange={(e) => setPeriod(e.target.value)} className="input !w-auto text-xs">
                                <option value="Full Day">Full Day</option>
                                <option value="Morning Assembly">Morning Assembly</option>
                                <option value="Period 1">Period 1</option>
                                <option value="Period 2">Period 2</option>
                                <option value="Period 3">Period 3</option>
                                <option value="Afternoon">Afternoon</option>
                            </select>
                            <button
                                type="button"
                                disabled={saving || students.length === 0}
                                onClick={saveAttendance}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                            >
                                {saving ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />}
                                Save Attendance
                            </button>
                        </div>
                    </div>

                    <div className="space-y-2">
                        {students.map((s: any) => {
                            const cur = statuses[s.id] || { status: 'Present', note: '' };
                            return (
                                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
                                    <div>
                                        <div className="text-xs font-bold text-slate-900">{s.name}</div>
                                        <div className="text-[11px] text-slate-500">{s.classSection} · {s.studentCode}</div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {(['Present', 'Absent', 'Late', 'Excused'] as const).map((flag) => (
                                            <button
                                                key={flag}
                                                type="button"
                                                onClick={() =>
                                                    setStatuses((prev) => ({ ...prev, [s.id]: { ...cur, status: flag } }))
                                                }
                                                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                                                    cur.status === flag
                                                        ? flag === 'Present'
                                                            ? 'bg-emerald-600 text-white'
                                                            : flag === 'Absent'
                                                            ? 'bg-rose-600 text-white'
                                                            : flag === 'Late'
                                                            ? 'bg-amber-500 text-white'
                                                            : 'bg-sky-600 text-white'
                                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                                }`}
                                            >
                                                {flag}
                                            </button>
                                        ))}
                                        <input
                                            value={cur.note}
                                            onChange={(e) =>
                                                setStatuses((prev) => ({ ...prev, [s.id]: { ...cur, note: e.target.value } }))
                                            }
                                            placeholder="Optional note..."
                                            className="input !w-36 !py-1 text-xs"
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Attendance History Table */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Attendance Records ({records.length})</h3>
                {records.length === 0 ? (
                    <p className="text-xs text-slate-400">No attendance records yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 text-slate-500">
                                <tr>
                                    <th className="py-2 pr-3">Date</th>
                                    <th className="py-2 pr-3">Period</th>
                                    <th className="py-2 pr-3">Student</th>
                                    <th className="py-2 pr-3">Class</th>
                                    <th className="py-2 pr-3">Status</th>
                                    <th className="py-2">Note</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {records.slice(0, 60).map((r: any) => (
                                    <tr key={r.id}>
                                        <td className="py-2 pr-3 font-medium">{r.date}</td>
                                        <td className="py-2 pr-3 text-slate-500">{r.period}</td>
                                        <td className="py-2 pr-3 font-bold text-slate-900">{r.studentName}</td>
                                        <td className="py-2 pr-3 text-slate-600">{r.classSection}</td>
                                        <td className="py-2 pr-3">
                                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadge(r.status)}`}>
                                                {r.status}
                                            </span>
                                        </td>
                                        <td className="py-2 text-slate-500">{r.note || '—'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

/* ================================================================== */
/* MODULE 4: Academics & Gradebook (Grades, Timetable, Materials)     */
/* ================================================================== */
function AcademicsModule({
    hubRole,
    token,
    user,
    school,
    students,
    timetable,
    grades,
    materials,
    submissions,
    onOpenReportCard,
    onRefresh,
    flash,
}: any) {
    const canManage = hubRole === 'principal' || hubRole === 'teacher';
    const [subTab, setSubTab] = useState<'gradebook' | 'timetable' | 'materials'>('gradebook');
    const [busy, setBusy] = useState(false);
    const isShsAcad = isShsSchoolOnly(school?.name || user?.schoolName, school?.category || user?.schoolCategory);
    const defaultAcadClass = isShsAcad ? 'SHS 1A' : 'Basic 8A';

    // Grade entry
    const [gStudentId, setGStudentId] = useState(students[0]?.id || '');
    const [gSubject, setGSubject] = useState('Mathematics');
    const [gCa, setGCa] = useState('30');
    const [gExam, setGExam] = useState('45');
    const [gComment, setGComment] = useState('');

    // Timetable entry
    const [ttDay, setTtDay] = useState('Monday');
    const [ttStart, setTtStart] = useState('08:00');
    const [ttEnd, setTtEnd] = useState('09:00');
    const [ttSubj, setTtSubj] = useState('Mathematics');
    const [ttClass, setTtClass] = useState(defaultAcadClass);
    const [ttRoom, setTtRoom] = useState('Room 101');

    // Material / assignment entry
    const [mType, setMType] = useState<'material' | 'assignment'>('material');
    const [mTitle, setMTitle] = useState('');
    const [mSubj, setMSubj] = useState('Mathematics');
    const [mClass, setMClass] = useState(defaultAcadClass);

    useEffect(() => {
        if (isShsAcad) {
            setTtClass((prev) => (prev === 'Basic 8A' ? 'SHS 1A' : prev));
            setMClass((prev) => (prev === 'Basic 8A' ? 'SHS 1A' : prev));
        }
    }, [isShsAcad]);
    const [mDesc, setMDesc] = useState('');
    const [mUrl, setMUrl] = useState('');
    const [mDue, setMDue] = useState('');

    // Student assignment submission
    const [submittingId, setSubmittingId] = useState<string | null>(null);
    const [subText, setSubText] = useState('');

    useEffect(() => {
        if (!gStudentId && students.length > 0) setGStudentId(students[0].id);
    }, [students, gStudentId]);

    const saveGrade = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/grades/save', {
                token,
                studentId: gStudentId,
                subject: gSubject,
                term: school?.activeTerm || 'Term 1',
                academicYear: school?.academicYear || '2026/2027',
                caScore: Number(gCa),
                examScore: Number(gExam),
                comment: gComment,
            });
            setGComment('');
            flash(true, 'Grade saved and GPA/percentage automatically calculated.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not save grade.'));
        } finally {
            setBusy(false);
        }
    };

    const saveTimetable = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/timetable/save', {
                token,
                day: ttDay,
                startTime: ttStart,
                endTime: ttEnd,
                subject: ttSubj,
                classSection: ttClass,
                room: ttRoom,
            });
            flash(true, 'Timetable slot added.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not save timetable.'));
        } finally {
            setBusy(false);
        }
    };

    const saveMaterial = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/materials/add', {
                token,
                type: mType,
                title: mTitle,
                subject: mSubj,
                classSection: mClass,
                description: mDesc,
                resourceUrl: mUrl,
                dueDate: mDue,
            });
            setMTitle('');
            setMDesc('');
            setMUrl('');
            flash(true, mType === 'assignment' ? 'Assignment published!' : 'Study material uploaded!');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not save item.'));
        } finally {
            setBusy(false);
        }
    };

    const submitAssignment = async (assignmentId: string) => {
        if (!subText.trim()) return;
        setBusy(true);
        try {
            await api.post('/api/schoolhub/assignments/submit', {
                token,
                assignmentId,
                content: subText.trim(),
            });
            setSubmittingId(null);
            setSubText('');
            flash(true, 'Assignment submitted to your teacher!');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not submit assignment.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div>
                    <h2 className="text-base font-extrabold text-slate-900">Academics, Gradebook &amp; Timetable</h2>
                    <p className="text-xs text-slate-500">Continuous assessment, exam scores, GPA report cards, schedules, and study resources.</p>
                </div>
                <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
                    <button type="button" onClick={() => setSubTab('gradebook')} className={`rounded-md px-3 py-1.5 ${subTab === 'gradebook' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}>
                        Gradebook &amp; Reports
                    </button>
                    <button type="button" onClick={() => setSubTab('timetable')} className={`rounded-md px-3 py-1.5 ${subTab === 'timetable' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}>
                        Timetable ({timetable.length})
                    </button>
                    <button type="button" onClick={() => setSubTab('materials')} className={`rounded-md px-3 py-1.5 ${subTab === 'materials' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}>
                        Materials &amp; Assignments ({materials.length})
                    </button>
                </div>
            </div>

            {subTab === 'gradebook' && (
                <div className="space-y-4">
                    {canManage && (
                        <form onSubmit={saveGrade} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                            <h3 className="text-sm font-bold text-slate-900">Enter / Update Student Score (CA /40 + Exam /60)</h3>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                                <select value={gStudentId} onChange={(e) => setGStudentId(e.target.value)} className="input">
                                    {students.map((s: any) => (
                                        <option key={s.id} value={s.id}>{s.name} ({s.classSection})</option>
                                    ))}
                                </select>
                                <select value={gSubject} onChange={(e) => setGSubject(e.target.value)} className="input">
                                    {SUBJECT_LIST.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                                </select>
                                <input type="number" min={0} max={40} value={gCa} onChange={(e) => setGCa(e.target.value)} placeholder="CA (/40)" className="input" />
                                <input type="number" min={0} max={60} value={gExam} onChange={(e) => setGExam(e.target.value)} placeholder="Exam (/60)" className="input" />
                                <input value={gComment} onChange={(e) => setGComment(e.target.value)} placeholder="Teacher remark" className="input" />
                            </div>
                            <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                                Save Score &amp; Calculate GPA
                            </button>
                        </form>
                    )}

                    {/* Printable Report Card Launcher */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-bold text-slate-900">Gradebook &amp; Report Cards</h3>
                            <div className="flex flex-wrap gap-1.5">
                                {(hubRole === 'student' ? [user] : students).map((s: any) => (
                                    <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => onOpenReportCard(s.id)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-[#364c83] hover:bg-indigo-100"
                                    >
                                        <Printer size={12} />
                                        Report Card: {s.name}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="border-b border-slate-200 text-slate-500">
                                    <tr>
                                        <th className="py-2 pr-3">Student</th>
                                        <th className="py-2 pr-3">Subject</th>
                                        <th className="py-2 pr-3">CA (/40)</th>
                                        <th className="py-2 pr-3">Exam (/60)</th>
                                        <th className="py-2 pr-3">Total (%)</th>
                                        <th className="py-2 pr-3">Grade / GPA</th>
                                        <th className="py-2">Remark</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {grades.map((g: any) => (
                                        <tr key={g.id}>
                                            <td className="py-2 pr-3 font-bold text-slate-900">{g.studentName}</td>
                                            <td className="py-2 pr-3">{g.subject}</td>
                                            <td className="py-2 pr-3">{g.caScore}</td>
                                            <td className="py-2 pr-3">{g.examScore}</td>
                                            <td className="py-2 pr-3 font-extrabold text-[#364c83]">{g.total}%</td>
                                            <td className="py-2 pr-3">
                                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-bold text-emerald-800">
                                                    {g.letter} ({g.gpa})
                                                </span>
                                            </td>
                                            <td className="py-2 text-slate-500">{g.comment || g.remark}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {subTab === 'timetable' && (
                <div className="space-y-4">
                    {canManage && (
                        <form onSubmit={saveTimetable} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                            <h3 className="text-sm font-bold text-slate-900">Add Class Timetable Slot</h3>
                            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                                <select value={ttDay} onChange={(e) => setTtDay(e.target.value)} className="input">
                                    {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
                                </select>
                                <input type="time" value={ttStart} onChange={(e) => setTtStart(e.target.value)} className="input" />
                                <input type="time" value={ttEnd} onChange={(e) => setTtEnd(e.target.value)} className="input" />
                                <select value={ttSubj} onChange={(e) => setTtSubj(e.target.value)} className="input">
                                    {SUBJECT_LIST.map((s) => <option key={s} value={s}>{s}</option>)}
                                </select>
                                <input value={ttClass} onChange={(e) => setTtClass(e.target.value)} placeholder="Class (e.g. Basic 8A)" className="input" />
                                <input value={ttRoom} onChange={(e) => setTtRoom(e.target.value)} placeholder="Room / Lab" className="input" />
                            </div>
                            <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                                Add to Timetable
                            </button>
                        </form>
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                        {DAYS.map((day) => {
                            const slots = timetable.filter((t: any) => t.day === day);
                            return (
                                <div key={day} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#364c83] mb-2 flex items-center gap-1.5">
                                        <Calendar size={13} /> {day}
                                    </h4>
                                    {slots.length === 0 ? (
                                        <p className="text-xs text-slate-400">No periods scheduled.</p>
                                    ) : (
                                        <div className="space-y-2">
                                            {slots.map((slot: any) => (
                                                <div key={slot.id} className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                                                    <div>
                                                        <div className="font-bold text-slate-900">{slot.subject} · {slot.classSection}</div>
                                                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                                                            <Clock size={11} /> {slot.startTime}–{slot.endTime} · {slot.room} · {slot.teacherName}
                                                        </div>
                                                    </div>
                                                    {canManage && (
                                                        <button
                                                            type="button"
                                                            onClick={async () => {
                                                                await api.post('/api/schoolhub/timetable/delete', { token, id: slot.id });
                                                                onRefresh();
                                                            }}
                                                            className="text-slate-400 hover:text-rose-600 p-1"
                                                        >
                                                            <Trash2 size={13} />
                                                        </button>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {subTab === 'materials' && (
                <div className="space-y-4">
                    {canManage && (
                        <form onSubmit={saveMaterial} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                            <h3 className="text-sm font-bold text-slate-900">Upload Study Material or Assignment</h3>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <select value={mType} onChange={(e) => setMType(e.target.value as any)} className="input">
                                    <option value="material">Study Material / Notes</option>
                                    <option value="assignment">Graded Assignment</option>
                                </select>
                                <input required value={mTitle} onChange={(e) => setMTitle(e.target.value)} placeholder="Title *" className="input" />
                                <select value={mSubj} onChange={(e) => setMSubj(e.target.value)} className="input">
                                    {SUBJECT_LIST.map((s) => <option key={s} value={s}>{s}</option>)}
                                </select>
                                <input value={mClass} onChange={(e) => setMClass(e.target.value)} placeholder="Class (e.g. Basic 8A)" className="input" />
                            </div>
                            <textarea value={mDesc} onChange={(e) => setMDesc(e.target.value)} rows={2} placeholder="Instructions or notes..." className="input" />
                            <div className="grid gap-3 sm:grid-cols-2">
                                <input value={mUrl} onChange={(e) => setMUrl(e.target.value)} placeholder="Resource / PDF Link (optional)" className="input" />
                                {mType === 'assignment' && (
                                    <input type="date" value={mDue} onChange={(e) => setMDue(e.target.value)} className="input" title="Due Date" />
                                )}
                            </div>
                            <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                                Publish {mType === 'assignment' ? 'Assignment' : 'Material'}
                            </button>
                        </form>
                    )}

                    <div className="space-y-3">
                        {materials.map((m: any) => {
                            const itemSubs = submissions.filter((s: any) => s.assignmentId === m.id);
                            return (
                                <div key={m.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2">
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${m.type === 'assignment' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-50 text-[#364c83]'}`}>
                                                {m.type}
                                            </span>
                                            <h4 className="mt-1 text-sm font-bold text-slate-900">{m.title}</h4>
                                            <div className="text-[11px] text-slate-500">
                                                {m.subject} · {m.classSection} · By {m.authorName}
                                                {m.dueDate ? ` · Due ${m.dueDate}` : ''}
                                            </div>
                                        </div>
                                        {m.resourceUrl && (
                                            <a
                                                href={m.resourceUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-[#364c83] hover:bg-indigo-50"
                                            >
                                                <FileText size={12} /> Open Resource
                                            </a>
                                        )}
                                    </div>
                                    {m.description && <p className="text-xs text-slate-600">{m.description}</p>}

                                    {hubRole === 'student' && m.type === 'assignment' && (
                                        <div className="pt-2 border-t border-slate-100">
                                            {itemSubs.length > 0 ? (
                                                <div className="text-xs font-semibold text-emerald-700">
                                                    ✓ Submitted on {fmtDate(itemSubs[0].submittedAt)}
                                                    {itemSubs[0].score !== null && ` · Score: ${itemSubs[0].score}/${m.maxScore || 20}`}
                                                </div>
                                            ) : submittingId === m.id ? (
                                                <div className="space-y-2">
                                                    <textarea
                                                        value={subText}
                                                        onChange={(e) => setSubText(e.target.value)}
                                                        rows={2}
                                                        placeholder="Type your assignment answer or paste your link..."
                                                        className="input text-xs"
                                                    />
                                                    <div className="flex gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => submitAssignment(m.id)}
                                                            className="rounded-lg bg-[#364c83] px-3 py-1.5 text-xs font-bold text-white"
                                                        >
                                                            Submit Answer
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setSubmittingId(null)}
                                                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600"
                                                        >
                                                            Cancel
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => setSubmittingId(m.id)}
                                                    className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-bold text-[#364c83] hover:bg-indigo-100"
                                                >
                                                    Submit Assignment
                                                </button>
                                            )}
                                        </div>
                                    )}

                                    {canManage && m.type === 'assignment' && itemSubs.length > 0 && (
                                        <div className="pt-2 border-t border-slate-100 text-xs space-y-1">
                                            <div className="font-bold text-slate-700">Submissions ({itemSubs.length}):</div>
                                            {itemSubs.map((sub: any) => (
                                                <div key={sub.id} className="rounded-lg bg-slate-50 p-2 flex items-center justify-between gap-2">
                                                    <div>
                                                        <strong>{sub.studentName}:</strong> {sub.content}
                                                    </div>
                                                    <span className="text-[11px] font-bold text-emerald-700">
                                                        {sub.score !== null ? `${sub.score}/${m.maxScore || 20}` : 'Submitted'}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}

/* ================================================================== */
/* MODULE 5: Fee & Finance Management                                 */
/* ================================================================== */
function FinanceModule({ hubRole, token, school, students, feesData, onOpenReceipt, onRefresh, flash }: any) {
    const isPrincipal = hubRole === 'principal';
    const [busy, setBusy] = useState(false);

    // Fee Structure form
    const [fName, setFName] = useState('');
    const [fCat, setFCat] = useState('Tuition');
    const [fAmount, setFAmount] = useState('');

    // Invoice generation
    const [invStudentId, setInvStudentId] = useState(students[0]?.id || '');
    const [invDue, setInvDue] = useState('2026-12-20');
    const [selectedStructIds, setSelectedStructIds] = useState<string[]>([]);

    // Record payment
    const [payInvoiceId, setPayInvoiceId] = useState<string | null>(null);
    const [payAmount, setPayAmount] = useState('');
    const [payMethod, setPayMethod] = useState('Mobile Money (MTN MoMo)');
    const [payRef, setPayRef] = useState('');

    useEffect(() => {
        if (!invStudentId && students.length > 0) setInvStudentId(students[0].id);
    }, [students, invStudentId]);

    const addStructure = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/fees/structures/save', {
                token,
                name: fName,
                category: fCat,
                amount: Number(fAmount),
                term: school?.activeTerm || 'Term 1',
            });
            setFName('');
            setFAmount('');
            flash(true, 'Fee structure item added.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not add fee structure.'));
        } finally {
            setBusy(false);
        }
    };

    const generateInvoice = async (e: FormEvent) => {
        e.preventDefault();
        const items = feesData.structures
            .filter((s: any) => selectedStructIds.includes(s.id))
            .map((s: any) => ({ name: s.name, category: s.category, amount: s.amount }));
        if (items.length === 0) {
            flash(false, 'Select at least one fee item to include in the invoice.');
            return;
        }
        setBusy(true);
        try {
            await api.post('/api/schoolhub/fees/invoices/generate', {
                token,
                studentId: invStudentId,
                term: school?.activeTerm || 'Term 1',
                academicYear: school?.academicYear || '2026/2027',
                dueDate: invDue,
                items,
            });
            setSelectedStructIds([]);
            flash(true, 'Student fee invoice generated!');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not generate invoice.'));
        } finally {
            setBusy(false);
        }
    };

    const recordPayment = async (e: FormEvent) => {
        e.preventDefault();
        if (!payInvoiceId) return;
        setBusy(true);
        try {
            const res = await api.post('/api/schoolhub/fees/payments/record', {
                token,
                invoiceId: payInvoiceId,
                amount: Number(payAmount),
                method: payMethod,
                reference: payRef,
            });
            setPayInvoiceId(null);
            setPayAmount('');
            setPayRef('');
            flash(true, `Payment recorded! Receipt ${res.data.receipt?.receiptNumber} generated.`);
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not record payment.'));
        } finally {
            setBusy(false);
        }
    };

    const statusBadge = (st: string) => {
        if (st === 'Paid') return 'bg-emerald-100 text-emerald-800';
        if (st === 'Partial') return 'bg-amber-100 text-amber-800';
        if (st === 'Overdue') return 'bg-rose-100 text-rose-800';
        return 'bg-slate-100 text-slate-700';
    };

    return (
        <div className="space-y-5">
            {feesData.summary && (
                <div className="grid gap-4 sm:grid-cols-3">
                    <StatCard label="Total Billed" value={fmtMoney(feesData.summary.totalBilled)} sub={`${feesData.invoices.length} invoices`} />
                    <StatCard label="Total Collected" value={fmtMoney(feesData.summary.totalCollected)} sub={`${feesData.summary.paidCount} fully paid`} accent="emerald" />
                    <StatCard label="Outstanding Balance" value={fmtMoney(feesData.summary.outstanding)} sub={`${feesData.summary.overdueCount} overdue`} accent="amber" />
                </div>
            )}

            {isPrincipal && (
                <div className="grid gap-4 lg:grid-cols-2">
                    <form onSubmit={addStructure} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                        <h3 className="text-sm font-bold text-slate-900">1. Setup Fee Structure</h3>
                        <div className="grid gap-2.5 sm:grid-cols-3">
                            <input required value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Fee Name *" className="input" />
                            <select value={fCat} onChange={(e) => setFCat(e.target.value)} className="input">
                                <option value="Tuition">Tuition</option>
                                <option value="Transport">Transport</option>
                                <option value="Lab">Lab / ICT</option>
                                <option value="Library">Library</option>
                                <option value="PTA">PTA / Other</option>
                            </select>
                            <input required type="number" min={1} value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="Amount (GHS)" className="input" />
                        </div>
                        <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                            Add Fee Item
                        </button>
                    </form>

                    <form onSubmit={generateInvoice} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                        <h3 className="text-sm font-bold text-slate-900">2. Generate Student Invoice</h3>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                            <select value={invStudentId} onChange={(e) => setInvStudentId(e.target.value)} className="input">
                                {students.map((s: any) => (
                                    <option key={s.id} value={s.id}>{s.name} ({s.classSection})</option>
                                ))}
                            </select>
                            <input type="date" value={invDue} onChange={(e) => setInvDue(e.target.value)} className="input" />
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {feesData.structures.map((st: any) => {
                                const checked = selectedStructIds.includes(st.id);
                                return (
                                    <label key={st.id} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                                setSelectedStructIds((prev) => (checked ? prev.filter((x) => x !== st.id) : [...prev, st.id]))
                                            }
                                        />
                                        {st.name} ({fmtMoney(st.amount)})
                                    </label>
                                );
                            })}
                        </div>
                        <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                            Generate Invoice
                        </button>
                    </form>
                </div>
            )}

            {/* Invoices & Digital Receipts */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Fee Invoices &amp; Digital Receipts</h3>
                {feesData.invoices.length === 0 ? (
                    <p className="text-xs text-slate-400">No invoices found.</p>
                ) : (
                    <div className="space-y-3">
                        {feesData.invoices.map((inv: any) => (
                            <div key={inv.id} className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <div className="text-sm font-bold text-slate-900">
                                            {inv.studentName} · <span className="font-mono text-xs text-[#364c83]">{inv.invoiceNumber}</span>
                                        </div>
                                        <div className="text-xs text-slate-500">
                                            {inv.classSection} · {inv.term} {inv.academicYear} · Due: {inv.dueDate || '—'}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${statusBadge(inv.status)}`}>
                                            {inv.status}
                                        </span>
                                        {isPrincipal && inv.balance > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setPayInvoiceId(inv.id);
                                                    setPayAmount(String(inv.balance));
                                                }}
                                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700"
                                            >
                                                Record Payment
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                                    <div><span className="text-slate-500">Total:</span> <strong>{fmtMoney(inv.totalAmount)}</strong></div>
                                    <div><span className="text-slate-500">Paid:</span> <strong className="text-emerald-700">{fmtMoney(inv.amountPaid)}</strong></div>
                                    <div><span className="text-slate-500">Balance:</span> <strong className="text-rose-700">{fmtMoney(inv.balance)}</strong></div>
                                </div>

                                {payInvoiceId === inv.id && (
                                    <form onSubmit={recordPayment} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 grid gap-2 sm:grid-cols-4">
                                        <input required type="number" min={1} max={inv.balance} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="Amount (GHS)" className="input bg-white text-xs" />
                                        <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="input bg-white text-xs">
                                            <option value="Mobile Money (MTN MoMo)">Mobile Money (MTN MoMo)</option>
                                            <option value="Telecel Cash">Telecel Cash</option>
                                            <option value="Bank Transfer">Bank Transfer</option>
                                            <option value="Cash">Cash</option>
                                        </select>
                                        <input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Transaction Ref" className="input bg-white text-xs" />
                                        <div className="flex gap-1.5">
                                            <button type="submit" disabled={busy} className="flex-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">Save</button>
                                            <button type="button" onClick={() => setPayInvoiceId(null)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">Cancel</button>
                                        </div>
                                    </form>
                                )}

                                {Array.isArray(inv.payments) && inv.payments.length > 0 && (
                                    <div className="flex flex-wrap gap-2 pt-1">
                                        {inv.payments.map((p: any) => (
                                            <button
                                                key={p.id}
                                                type="button"
                                                onClick={() => onOpenReceipt(inv, p)}
                                                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-[#364c83] hover:bg-indigo-100"
                                            >
                                                <Receipt size={12} />
                                                Receipt {p.receiptNumber} ({fmtMoney(p.amount)})
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

/* ================================================================== */
/* MODULE 6: Communication Hub (Notice Board & Direct Messaging)      */
/* ================================================================== */
function CommunicationModule({ hubRole, token, user, announcements, messages, contacts, onRefresh, flash }: any) {
    const canPostNotice = hubRole === 'principal' || hubRole === 'teacher';
    const canMessage = hubRole === 'principal' || hubRole === 'teacher' || hubRole === 'parent';

    const [aTitle, setATitle] = useState('');
    const [aBody, setABody] = useState('');
    const [aAudience, setAAudience] = useState('All');

    const [mRecipient, setMRecipient] = useState(contacts[0]?.id || '');
    const [mSubject, setMSubject] = useState('');
    const [mBody, setMBody] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!mRecipient && contacts.length > 0) setMRecipient(contacts[0].id);
    }, [contacts, mRecipient]);

    const postAnnouncement = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/announcements/create', { token, title: aTitle, body: aBody, audience: aAudience });
            setATitle('');
            setABody('');
            flash(true, 'Announcement posted to the school notice board.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not post announcement.'));
        } finally {
            setBusy(false);
        }
    };

    const sendMessage = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/messages/send', {
                token,
                recipientId: mRecipient,
                subject: mSubject || 'School Hub Message',
                body: mBody,
            });
            setMSubject('');
            setMBody('');
            flash(true, 'Direct message sent!');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not send message.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="grid gap-5 lg:grid-cols-2">
            {/* Notice Board */}
            <div className="space-y-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                    <h2 className="text-sm font-extrabold text-slate-900">School Notice Board</h2>
                    {canPostNotice && (
                        <form onSubmit={postAnnouncement} className="space-y-2.5 border-b border-slate-100 pb-4">
                            <div className="grid gap-2 sm:grid-cols-3">
                                <input required value={aTitle} onChange={(e) => setATitle(e.target.value)} placeholder="Notice title *" className="input sm:col-span-2" />
                                <select value={aAudience} onChange={(e) => setAAudience(e.target.value)} className="input">
                                    <option value="All">All School</option>
                                    <option value="Parents">Parents Only</option>
                                    <option value="Teachers">Teachers Only</option>
                                    <option value="Students">Students Only</option>
                                </select>
                            </div>
                            <textarea required value={aBody} onChange={(e) => setABody(e.target.value)} rows={2} placeholder="Write announcement..." className="input" />
                            <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                                Post Announcement
                            </button>
                        </form>
                    )}

                    <div className="space-y-2.5">
                        {announcements.map((a: any) => (
                            <div key={a.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-slate-900">{a.title}</span>
                                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-[#364c83]">{a.audience}</span>
                                </div>
                                <p className="mt-1 text-xs text-slate-600">{a.body}</p>
                                <div className="mt-1.5 text-[10px] text-slate-400">
                                    {a.authorName} ({a.authorRole}) · {fmtDate(a.createdAt)}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            {/* Direct Messaging (Teachers <-> Parents <-> Principal) */}
            {canMessage && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                    <h2 className="text-sm font-extrabold text-slate-900">Direct Teacher–Parent Messaging</h2>
                    <form onSubmit={sendMessage} className="space-y-2.5 border-b border-slate-100 pb-4">
                        <select value={mRecipient} onChange={(e) => setMRecipient(e.target.value)} className="input">
                            {contacts.map((c: any) => (
                                <option key={c.id} value={c.id}>{c.name} ({ROLE_LABELS[c.role as HubRole] || c.role})</option>
                            ))}
                        </select>
                        <input value={mSubject} onChange={(e) => setMSubject(e.target.value)} placeholder="Subject" className="input" />
                        <textarea required value={mBody} onChange={(e) => setMBody(e.target.value)} rows={2} placeholder="Write a direct message..." className="input" />
                        <button type="submit" disabled={busy || contacts.length === 0} className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                            <Send size={13} /> Send Message
                        </button>
                    </form>

                    <div className="space-y-2.5 max-h-96 overflow-y-auto">
                        {messages.length === 0 ? (
                            <p className="text-xs text-slate-400">No messages yet.</p>
                        ) : (
                            messages.map((m: any) => {
                                const mine = m.senderId === user.id;
                                return (
                                    <div key={m.id} className={`rounded-xl border p-3 text-xs ${mine ? 'border-indigo-200 bg-indigo-50/40' : 'border-slate-200 bg-white'}`}>
                                        <div className="flex items-center justify-between">
                                            <span className="font-bold text-slate-900">{m.subject}</span>
                                            <span className="text-[10px] text-slate-400">{fmtDate(m.createdAt)}</span>
                                        </div>
                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                            {mine ? `To: ${m.recipientName}` : `From: ${m.senderName}`}
                                        </div>
                                        <p className="mt-1.5 text-slate-700">{m.body}</p>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

/* ================================================================== */
/* MODULE 7: School Setup (Principal Only)                            */
/* ================================================================== */
function SchoolSetupModule({ token, user, school, onRefresh, flash }: any) {
    const normalizeCategory = (cat?: string) => {
        const c = String(cat || 'basic_full').toLowerCase();
        if (c === 'basic') return 'basic_full';
        if (c === 'combined') return 'basic_full';
        return SCHOOL_CLASSIFICATIONS.some((x) => x.value === c) ? c : 'basic_full';
    };
    const [name, setName] = useState(school?.name || '');
    const [logoUrl, setLogoUrl] = useState(school?.logoUrl || '');
    const [category, setCategory] = useState(normalizeCategory(school?.category));
    const [academicYear, setAcademicYear] = useState(school?.academicYear || '2026/2027');
    const [activeTerm, setActiveTerm] = useState(school?.activeTerm || 'Term 1');
    const [termsMap, setTermsMap] = useState<Record<string, { startDate: string; vacationDate: string; nextTermDate: string }>>(() => {
        const saved = school?.terms || {};
        const t1Next = saved['Term 1']?.nextTermDate || (school?.activeTerm === 'Term 1' || !school?.activeTerm ? school?.nextTermDate || '' : '');
        const t2Next = saved['Term 2']?.nextTermDate || (school?.activeTerm === 'Term 2' ? school?.nextTermDate || '' : '');
        return {
            'Term 1': {
                startDate: saved['Term 1']?.startDate || '',
                vacationDate: saved['Term 1']?.vacationDate || (school?.activeTerm === 'Term 1' || !school?.activeTerm ? school?.vacationDate || '' : ''),
                nextTermDate: t1Next,
            },
            'Term 2': {
                startDate: saved['Term 2']?.startDate || t1Next || '',
                vacationDate: saved['Term 2']?.vacationDate || (school?.activeTerm === 'Term 2' ? school?.vacationDate || '' : ''),
                nextTermDate: t2Next,
            },
            'Term 3': {
                startDate: saved['Term 3']?.startDate || t2Next || '',
                vacationDate: saved['Term 3']?.vacationDate || (school?.activeTerm === 'Term 3' ? school?.vacationDate || '' : ''),
                nextTermDate: saved['Term 3']?.nextTermDate || (school?.activeTerm === 'Term 3' ? school?.nextTermDate || '' : ''),
            },
        };
    });
    const [headteacherName, setHeadteacherName] = useState(school?.headteacherName || user?.name || '');
    const [region, setRegion] = useState(school?.region || 'Greater Accra');
    const [district, setDistrict] = useState(school?.district || getDistrictsForRegion(school?.region || 'Greater Accra')[0] || '');
    const [town, setTown] = useState(school?.town || '');
    const [motto, setMotto] = useState(school?.motto || '');
    const [phone, setPhone] = useState(school?.phone || '');
    const [address, setAddress] = useState(school?.address || '');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!school) return;
        if (school.name && !name) setName(school.name);
        if (school.logoUrl && !logoUrl) setLogoUrl(school.logoUrl);
        if (!headteacherName && (school.headteacherName || user?.name)) {
            setHeadteacherName(school.headteacherName || user?.name || '');
        }
    }, [school, user?.name]);

    const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            flash(false, 'Please select a valid image file (PNG, JPG, WebP, or SVG) for the school logo.');
            e.target.value = '';
            return;
        }
        if (file.size > 1024 * 1024) {
            flash(false, 'Logo image is too large. Please upload an image under 1MB.');
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') setLogoUrl(reader.result);
        };
        reader.readAsDataURL(file);
    };

    const activeTermDates = termsMap[activeTerm] || { startDate: '', vacationDate: '', nextTermDate: '' };
    const updateTermField = (termKey: string, field: 'startDate' | 'vacationDate' | 'nextTermDate', val: string) => {
        setTermsMap((prev) => {
            const next = {
                ...prev,
                [termKey]: {
                    ...(prev[termKey] || { startDate: '', vacationDate: '', nextTermDate: '' }),
                    [field]: val,
                },
            };
            // Automatically carry "Next Term Begins" into the following term's Start Date
            if (field === 'nextTermDate') {
                if (termKey === 'Term 1') {
                    next['Term 2'] = { ...(next['Term 2'] || { startDate: '', vacationDate: '', nextTermDate: '' }), startDate: val };
                } else if (termKey === 'Term 2') {
                    next['Term 3'] = { ...(next['Term 3'] || { startDate: '', vacationDate: '', nextTermDate: '' }), startDate: val };
                }
            }
            return next;
        });
    };

    const save = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/settings/save', {
                token,
                name,
                logoUrl,
                category,
                academicYear,
                activeTerm,
                vacationDate: activeTermDates.vacationDate,
                nextTermDate: activeTermDates.nextTermDate,
                terms: termsMap,
                headteacherName,
                region,
                district,
                town,
                motto,
                phone,
                address,
            });
            flash(true, 'School, logo, classification & academic term settings saved.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not save settings.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5 max-w-3xl">
            <h2 className="text-base font-extrabold text-slate-900">Academic Terms &amp; School Configuration</h2>

            {/* School Logo Capture */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                    <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-slate-200 bg-white overflow-hidden shrink-0">
                        {logoUrl ? (
                            <img src={logoUrl} alt="School Logo" className="h-full w-full object-contain p-1" />
                        ) : (
                            <School size={24} className="text-slate-300" />
                        )}
                    </div>
                    <div>
                        <div className="text-xs font-bold text-slate-800">School Logo (Printed on Report Cards)</div>
                        <div className="text-[11px] text-slate-500">Upload your school crest or badge (PNG/JPG, max 1MB).</div>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <label className="cursor-pointer rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-[#364c83] hover:bg-indigo-100">
                        {logoUrl ? 'Change Logo' : 'Upload Logo'}
                        <input type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                    </label>
                    {logoUrl && (
                        <button
                            type="button"
                            onClick={() => setLogoUrl('')}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                        >
                            Remove
                        </button>
                    )}
                </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">School Name</label>
                    <input value={name} onChange={(e) => setName(e.target.value)} className="input" />
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">School Classification (Controls Classes &amp; ExamHub)</label>
                    <select value={category} onChange={(e) => setCategory(e.target.value)} className="input">
                        {SCHOOL_CLASSIFICATIONS.map((c) => (
                            <option key={c.value} value={c.value}>
                                {c.label}
                            </option>
                        ))}
                    </select>
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Academic Year</label>
                    <input value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} className="input" />
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Active Term</label>
                    <select value={activeTerm} onChange={(e) => setActiveTerm(e.target.value)} className="input">
                        <option value="Term 1">Term 1</option>
                        <option value="Term 2">Term 2</option>
                        <option value="Term 3">Term 3</option>
                    </select>
                </div>
            </div>

            {/* 3-Term Academic Calendar Setup */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-800">Academic Terms Calendar (Term 1 – Term 3)</h3>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-[#364c83]">
                        Active: {activeTerm}
                    </span>
                </div>
                <div className="space-y-2.5">
                    {(['Term 1', 'Term 2', 'Term 3'] as const).map((tKey) => {
                        const tVals = termsMap[tKey] || { startDate: '', vacationDate: '', nextTermDate: '' };
                        return (
                            <div
                                key={tKey}
                                className={`grid gap-2 sm:grid-cols-4 items-end rounded-lg border p-2.5 ${
                                    activeTerm === tKey ? 'border-[#364c83] bg-white' : 'border-slate-200 bg-white/60'
                                }`}
                            >
                                <div className="text-xs font-bold text-slate-800 self-center">
                                    {tKey} {activeTerm === tKey && <span className="text-[10px] text-[#364c83]">(Active)</span>}
                                </div>
                                <div>
                                    <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Start Date</label>
                                    <input
                                        type="date"
                                        value={tVals.startDate}
                                        onChange={(e) => updateTermField(tKey, 'startDate', e.target.value)}
                                        className="input text-xs"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Vacation Date</label>
                                    <input
                                        type="date"
                                        value={tVals.vacationDate}
                                        onChange={(e) => updateTermField(tKey, 'vacationDate', e.target.value)}
                                        className="input text-xs"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Next Term Begins</label>
                                    <input
                                        type="date"
                                        value={tVals.nextTermDate}
                                        onChange={(e) => updateTermField(tKey, 'nextTermDate', e.target.value)}
                                        className="input text-xs"
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Headteacher / Principal Name</label>
                    <input value={headteacherName} onChange={(e) => setHeadteacherName(e.target.value)} placeholder="e.g. Dr. Kwame Mensah" className="input" />
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">School Phone</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} className="input" />
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Region</label>
                    <select
                        value={region}
                        onChange={(e) => {
                            const nextReg = e.target.value;
                            setRegion(nextReg);
                            const dists = getDistrictsForRegion(nextReg);
                            setDistrict(dists[0] || '');
                        }}
                        className="input"
                    >
                        {GHANA_REGIONS.map((r) => (
                            <option key={r} value={r}>
                                {r}
                            </option>
                        ))}
                    </select>
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">District / Municipal / Metro</label>
                    <select value={district} onChange={(e) => setDistrict(e.target.value)} className="input">
                        {getDistrictsForRegion(region).map((d) => (
                            <option key={d} value={d}>
                                {d}
                            </option>
                        ))}
                    </select>
                </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Town / City</label>
                    <input value={town} onChange={(e) => setTown(e.target.value)} className="input" />
                </div>
                <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Address</label>
                    <input value={address} onChange={(e) => setAddress(e.target.value)} className="input" />
                </div>
            </div>
            <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">School Motto</label>
                <input value={motto} onChange={(e) => setMotto(e.target.value)} className="input" />
            </div>
            <button type="submit" disabled={busy} className="rounded-xl bg-[#364c83] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1f2d57]">
                Save School Settings
            </button>
        </form>
    );
}

/* ================================================================== */
/* MODULE 4B: Lesson Hub (Weekly Lesson Plans + Special Lesson Notes) */
/* ================================================================== */
function LessonHubModule({ hubRole, isSystemSuperAdmin, user, token, school, lessons, specialLessons, onRefresh, flash }: any) {
    const canAuthor = hubRole === 'teacher' || hubRole === 'principal';
    const isPrincipal = hubRole === 'principal';
    const canSeeSpecialNotes = Boolean(isSystemSuperAdmin || hubRole === 'teacher');

    const [hubView, setHubView] = useState<'school' | 'special'>(isSystemSuperAdmin ? 'special' : 'school');
    const [filterSubject, setFilterSubject] = useState('All');
    const [filterSpecialLevel, setFilterSpecialLevel] = useState('All');
    const [busy, setBusy] = useState(false);
    const isShsLesson = isShsSchoolOnly(school?.name || user?.schoolName, school?.category || user?.schoolCategory);

    // Lesson plan form state
    const [week, setWeek] = useState('Week 6');
    const [subject, setSubject] = useState('Mathematics');
    const [classSection, setClassSection] = useState(isShsLesson ? 'SHS 1A' : 'Basic 8A');
    const [duration, setDuration] = useState('60 mins');
    const [strand, setStrand] = useState('');
    const [subStrand, setSubStrand] = useState('');
    const [indicator, setIndicator] = useState('');
    const [topic, setTopic] = useState('');
    const [objectives, setObjectives] = useState('');
    const [tlms, setTlms] = useState('');
    const [activities, setActivities] = useState('');
    const [assessment, setAssessment] = useState('');
    const [homework, setHomework] = useState('');
    const [status, setStatus] = useState<'Draft' | 'Submitted'>('Submitted');

    // Special Lesson Note upload state (System Super Admin ONLY)
    const [spTitle, setSpTitle] = useState('');
    const [spSubject, setSpSubject] = useState('Mathematics');
    const [spGradeLevel, setSpGradeLevel] = useState('8');
    const [spWeek, setSpWeek] = useState('Week 1');
    const [spTerm, setSpTerm] = useState('Term 1');
    const [spStrand, setSpStrand] = useState('');
    const [spSubStrand, setSpSubStrand] = useState('');
    const [spIndicator, setSpIndicator] = useState('');
    const [spSummary, setSpSummary] = useState('');
    const [spContent, setSpContent] = useState('');
    const [spFileName, setSpFileName] = useState('');
    const [spFileDataUrl, setSpFileDataUrl] = useState('');

    const [previewLesson, setPreviewLesson] = useState<any | null>(null);
    const [previewSpecial, setPreviewSpecial] = useState<any | null>(null);
    const [aiDraftingLesson, setAiDraftingLesson] = useState(false);

    const draftLessonWithAi = async () => {
        if (!topic.trim()) {
            flash(false, 'Enter a Lesson Topic first so AI can draft the lesson plan.');
            return;
        }
        setAiDraftingLesson(true);
        try {
            const res = await api.post('/api/ai/draft-lesson', {
                token,
                subject,
                classSection,
                week,
                topic,
                strand,
                subStrand,
                indicator,
                duration,
            });
            const d = res.data?.draft;
            if (d) {
                if (d.objectives) setObjectives(d.objectives);
                if (d.tlms) setTlms(d.tlms);
                if (d.activities) setActivities(d.activities);
                if (d.assessment) setAssessment(d.assessment);
                if (d.homework) setHomework(d.homework);
                flash(true, 'AI drafted your lesson plan! Review and adjust before saving.');
            }
        } catch (err) {
            flash(false, errMsg(err, 'Could not draft lesson plan with AI.'));
        } finally {
            setAiDraftingLesson(false);
        }
    };

    const handleSpecialFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) {
            setSpFileName('');
            setSpFileDataUrl('');
            return;
        }
        if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
            flash(false, 'Only PDF (.pdf) files are allowed for Special Lesson Notes.');
            e.target.value = '';
            return;
        }
        if (file.size > 12 * 1024 * 1024) {
            flash(false, 'PDF file is too large. Please upload a PDF under 12MB.');
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            setSpFileName(file.name);
            setSpFileDataUrl(typeof reader.result === 'string' ? reader.result : '');
        };
        reader.readAsDataURL(file);
    };

    // Block Ctrl+S / Ctrl+P while viewing a protected Special Lesson Note PDF
    useEffect(() => {
        if (!previewSpecial) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'p')) {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [previewSpecial]);

    const uploadSpecialNote = async (e: FormEvent) => {
        e.preventDefault();
        if (!spFileDataUrl) {
            flash(false, 'Please attach a PDF (.pdf) lesson note file before publishing.');
            return;
        }
        setBusy(true);
        try {
            await api.post('/api/schoolhub/special-lessons/save', {
                token,
                title: spTitle,
                subject: spSubject,
                gradeLevel: spGradeLevel,
                week: spWeek,
                term: spTerm,
                strand: spStrand,
                subStrand: spSubStrand,
                indicator: spIndicator,
                summary: spSummary,
                content: spContent,
                attachmentName: spFileName,
                attachmentDataUrl: spFileDataUrl,
            });
            setSpTitle('');
            setSpStrand('');
            setSpSubStrand('');
            setSpIndicator('');
            setSpSummary('');
            setSpContent('');
            setSpFileName('');
            setSpFileDataUrl('');
            flash(true, `Special PDF Lesson Note published for ${spSubject} (${/^\d+$/.test(spGradeLevel) ? `Basic ${spGradeLevel}` : spGradeLevel}) teachers!`);
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not upload special lesson note.'));
        } finally {
            setBusy(false);
        }
    };

    const deleteSpecialNote = async (noteId: string) => {
        if (!window.confirm('Delete this Special Lesson Note from all teachers?')) return;
        setBusy(true);
        try {
            await api.post('/api/schoolhub/special-lessons/delete', { token, id: noteId });
            flash(true, 'Special Lesson Note deleted.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not delete special lesson note.'));
        } finally {
            setBusy(false);
        }
    };

    const fmtLevel = (lvl: any) => (/^\d+$/.test(String(lvl)) ? `Basic ${lvl}` : String(lvl || ''));

    const filteredSpecialNotes = (specialLessons || []).filter((n: any) => {
        if (filterSubject !== 'All' && n.subject !== filterSubject) return false;
        if (filterSpecialLevel !== 'All' && String(n.gradeLevel) !== filterSpecialLevel) return false;
        return true;
    });

    const saveLesson = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        try {
            await api.post('/api/schoolhub/lessons/save', {
                token,
                week,
                term: school?.activeTerm || 'Term 1',
                academicYear: school?.academicYear || '2026/2027',
                subject,
                classSection,
                duration,
                strand,
                subStrand,
                indicator,
                topic,
                objectives,
                tlms,
                activities,
                assessment,
                homework,
                status,
            });
            setStrand('');
            setSubStrand('');
            setIndicator('');
            setTopic('');
            setObjectives('');
            setTlms('');
            setActivities('');
            setAssessment('');
            setHomework('');
            flash(true, status === 'Submitted' ? 'Lesson plan submitted for review!' : 'Lesson plan saved as draft.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not save lesson plan.'));
        } finally {
            setBusy(false);
        }
    };

    const handleApprove = async (lessonId: string, nextStatus: 'Approved' | 'Revision Requested') => {
        const remarks = window.prompt(
            nextStatus === 'Approved'
                ? 'Optional approval remarks for the teacher:'
                : 'Enter revision notes for the teacher:',
            nextStatus === 'Approved' ? 'Approved for classroom delivery.' : ''
        );
        if (remarks === null) return;
        setBusy(true);
        try {
            await api.post('/api/schoolhub/lessons/approve', {
                token,
                id: lessonId,
                status: nextStatus,
                principalRemarks: remarks,
            });
            flash(true, `Lesson plan marked as ${nextStatus}.`);
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not update lesson status.'));
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (lessonId: string) => {
        if (!window.confirm('Delete this lesson plan?')) return;
        setBusy(true);
        try {
            await api.post('/api/schoolhub/lessons/delete', { token, id: lessonId });
            flash(true, 'Lesson plan deleted.');
            onRefresh();
        } catch (err) {
            flash(false, errMsg(err, 'Could not delete lesson plan.'));
        } finally {
            setBusy(false);
        }
    };

    const visibleLessons = (lessons || []).filter((l: any) =>
        filterSubject === 'All' ? true : l.subject === filterSubject
    );

    const statusBadge = (st: string) => {
        if (st === 'Approved' || st === 'Published') return 'bg-emerald-100 text-emerald-800';
        if (st === 'Submitted') return 'bg-indigo-100 text-[#364c83]';
        if (st === 'Revision Requested') return 'bg-rose-100 text-rose-800';
        return 'bg-slate-100 text-slate-700';
    };

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#364c83]">Lesson Hub · NaCCA / GES Lesson Planner</span>
                    <h2 className="mt-0.5 text-base font-extrabold text-slate-900">Weekly Lesson Plans &amp; Special Lesson Notes</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                        {isSystemSuperAdmin
                            ? 'Upload Special Lesson Notes distributed automatically to registered teachers matching the exact subject and grade level.'
                            : hubRole === 'teacher'
                            ? 'Prepare weekly lesson plans and access Special Lesson Notes curated by System Super Admin for your assigned subject(s) and grade level(s).'
                            : canAuthor
                            ? 'Prepare structured lesson notes and review teacher submissions.'
                            : 'Read approved lesson notes and weekly topics prepared by your teachers.'}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {canSeeSpecialNotes && (
                        <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
                            <button
                                type="button"
                                onClick={() => setHubView('school')}
                                className={`rounded-md px-3 py-1.5 transition ${hubView === 'school' ? 'bg-white text-[#364c83] shadow-xs' : 'text-slate-600'}`}
                            >
                                School Lesson Plans ({(lessons || []).length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setHubView('special')}
                                className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 transition ${hubView === 'special' ? 'bg-[#364c83] text-white shadow-xs' : 'text-slate-600'}`}
                            >
                                <Sparkles size={12} />
                                Special Lesson Notes ({(specialLessons || []).length})
                            </button>
                        </div>
                    )}
                    <select value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)} className="input !w-auto text-xs">
                        <option value="All">All Subjects</option>
                        {SUBJECT_LIST.map((s) => (
                            <option key={s} value={s}>{s}</option>
                        ))}
                    </select>
                </div>
            </div>

            {/* SPECIAL LESSON NOTES VIEW (System Super Admin Upload + Teacher Grade/Subject Scoped Access) */}
            {hubView === 'special' && canSeeSpecialNotes && (
                <div className="space-y-4">
                    {!isSystemSuperAdmin && (
                        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-[#364c83] flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <strong className="font-bold">Strict Subject, Grade &amp; Term Access:</strong> Showing only{' '}
                                <strong>{school?.activeTerm || 'Term 1'}</strong> Special Lesson Notes (set by your school&apos;s academic calendar) matching your registered subjects (
                                <strong>{(user?.assignedSubjects || []).join(', ') || 'None assigned'}</strong>) and grade levels (
                                <strong>{(user?.assignedLevels || []).map(fmtLevel).join(', ') || 'None assigned'}</strong>).
                            </div>
                            <span className="shrink-0 rounded-full bg-[#364c83] px-3 py-1 text-[11px] font-bold text-white">
                                Active Term: {school?.activeTerm || 'Term 1'}
                            </span>
                        </div>
                    )}

                    {isSystemSuperAdmin && (
                        <form onSubmit={uploadSpecialNote} className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-2xs space-y-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-sm font-bold text-[#364c83] flex items-center gap-1.5">
                                    <Sparkles size={15} />
                                    Upload Special Lesson Note (System Super Admin)
                                </h3>
                                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-[#364c83]">
                                    Visible to matching Subject &amp; Grade Level teachers only
                                </span>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <input required value={spTitle} onChange={(e) => setSpTitle(e.target.value)} placeholder="Lesson Note Title *" className="input sm:col-span-2" />
                                <select value={spSubject} onChange={(e) => setSpSubject(e.target.value)} className="input">
                                    {SUBJECT_LIST.map((s) => <option key={s} value={s}>{s}</option>)}
                                </select>
                                <select value={spGradeLevel} onChange={(e) => setSpGradeLevel(e.target.value)} className="input">
                                    {[4, 5, 6, 7, 8, 9].map((n) => (
                                        <option key={n} value={String(n)}>Basic {n}</option>
                                    ))}
                                    <option value="SHS 1">SHS 1</option>
                                    <option value="SHS 2">SHS 2</option>
                                    <option value="SHS 3">SHS 3</option>
                                </select>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                                <select value={spWeek} onChange={(e) => setSpWeek(e.target.value)} className="input">
                                    {Array.from({ length: 14 }, (_, i) => `Week ${i + 1}`).map((w) => (
                                        <option key={w} value={w}>{w}</option>
                                    ))}
                                </select>
                                <select value={spTerm} onChange={(e) => setSpTerm(e.target.value)} className="input">
                                    <option value="Term 1">Term 1</option>
                                    <option value="Term 2">Term 2</option>
                                    <option value="Term 3">Term 3</option>
                                </select>
                                <input value={spStrand} onChange={(e) => setSpStrand(e.target.value)} placeholder="Strand" className="input" />
                                <input value={spSubStrand} onChange={(e) => setSpSubStrand(e.target.value)} placeholder="Sub-Strand" className="input" />
                                <input value={spIndicator} onChange={(e) => setSpIndicator(e.target.value)} placeholder="Indicator (e.g. B8.2.2.1.1)" className="input" />
                            </div>
                            <input value={spSummary} onChange={(e) => setSpSummary(e.target.value)} placeholder="Short summary for teachers..." className="input" />
                            <div>
                                <label className="block text-[11px] font-bold text-[#364c83] mb-1">
                                    Upload PDF Lesson Material * (.pdf only, max 12MB — View-Only, Download Disabled)
                                </label>
                                <input required type="file" accept="application/pdf,.pdf" onChange={handleSpecialFileChange} className="input text-xs" />
                                {spFileName && <span className="text-[11px] text-emerald-700 font-semibold mt-1 block">Selected PDF: {spFileName}</span>}
                            </div>
                            <textarea value={spContent} onChange={(e) => setSpContent(e.target.value)} rows={3} placeholder="Optional accompanying notes / teacher delivery outline..." className="input" />
                            <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50">
                                {busy && <Loader2 size={14} className="animate-spin" />}
                                Publish Protected PDF Lesson Note
                            </button>
                        </form>
                    )}

                    {isSystemSuperAdmin && (
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-500">Filter by Grade:</span>
                            <select value={filterSpecialLevel} onChange={(e) => setFilterSpecialLevel(e.target.value)} className="input !w-auto text-xs">
                                <option value="All">All Grade Levels</option>
                                {[4, 5, 6, 7, 8, 9].map((n) => (
                                    <option key={n} value={String(n)}>Basic {n}</option>
                                ))}
                                <option value="SHS 1">SHS 1</option>
                                <option value="SHS 2">SHS 2</option>
                                <option value="SHS 3">SHS 3</option>
                            </select>
                        </div>
                    )}

                    <div className="space-y-3">
                        {filteredSpecialNotes.length === 0 ? (
                            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                                {isSystemSuperAdmin
                                    ? 'No Special Lesson Notes uploaded for this filter yet.'
                                    : 'No Special Lesson Notes currently match your assigned subject(s) and grade level(s).'}
                            </div>
                        ) : (
                            filteredSpecialNotes.map((n: any) => (
                                <div key={n.id} className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-2xs space-y-2.5">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div>
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-bold text-[#364c83]">
                                                    <Sparkles size={10} /> Super Admin Special Note
                                                </span>
                                                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                                    {n.subject} · {fmtLevel(n.gradeLevel)}
                                                </span>
                                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                                    {n.week} · {n.term}
                                                </span>
                                            </div>
                                            <h4 className="mt-1.5 text-sm font-extrabold text-slate-900">{n.title}</h4>
                                            <div className="text-[11px] text-slate-500">
                                                {n.strand ? `Strand: ${n.strand}` : ''}
                                                {n.subStrand ? ` · Sub-Strand: ${n.subStrand}` : ''}
                                                {n.indicator ? ` · Indicator: ${n.indicator}` : ''}
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => setPreviewSpecial(n)}
                                                className="inline-flex items-center gap-1 rounded-lg bg-[#364c83] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1f2d57]"
                                            >
                                                <FileText size={12} /> {n.hasPdf ? 'View Protected PDF' : 'Read Protected Note'}
                                            </button>
                                            <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500">
                                                View-Only · No Download
                                            </span>
                                            {isSystemSuperAdmin && (
                                                <button
                                                    type="button"
                                                    onClick={() => deleteSpecialNote(n.id)}
                                                    className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                                                    title="Delete special lesson note"
                                                >
                                                    <Trash2 size={13} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    {n.summary && <p className="text-xs text-slate-600">{n.summary}</p>}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}

            {/* SCHOOL LESSON PLANS VIEW */}
            {hubView === 'school' && canAuthor && (
                <form onSubmit={saveLesson} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                            <Plus size={15} className="text-[#364c83]" />
                            Create New Lesson Plan / Notes
                        </h3>
                        <button
                            type="button"
                            onClick={draftLessonWithAi}
                            disabled={aiDraftingLesson}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-[#364c83] hover:bg-indigo-100 disabled:opacity-50"
                        >
                            {aiDraftingLesson ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                            {aiDraftingLesson ? 'Drafting with AI...' : 'Draft Lesson Plan with AI'}
                        </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <select value={week} onChange={(e) => setWeek(e.target.value)} className="input">
                            {Array.from({ length: 14 }, (_, i) => `Week ${i + 1}`).map((w) => (
                                <option key={w} value={w}>{w}</option>
                            ))}
                        </select>
                        <select value={subject} onChange={(e) => setSubject(e.target.value)} className="input">
                            {SUBJECT_LIST.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                        <input value={classSection} onChange={(e) => setClassSection(e.target.value)} placeholder="Class (e.g. Basic 8A)" className="input" />
                        <input value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="Duration (e.g. 60 mins)" className="input" />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <input value={strand} onChange={(e) => setStrand(e.target.value)} placeholder="Strand (e.g. Algebra)" className="input" />
                        <input value={subStrand} onChange={(e) => setSubStrand(e.target.value)} placeholder="Sub-Strand (e.g. Linear Equations)" className="input" />
                        <input value={indicator} onChange={(e) => setIndicator(e.target.value)} placeholder="Content Standard / Indicator (e.g. B8.2.2.1.1)" className="input" />
                    </div>
                    <input required value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Lesson Topic *" className="input" />
                    <div className="grid gap-3 sm:grid-cols-2">
                        <textarea value={objectives} onChange={(e) => setObjectives(e.target.value)} rows={2} placeholder="Learning Objectives (what learners should achieve)..." className="input" />
                        <textarea value={tlms} onChange={(e) => setTlms(e.target.value)} rows={2} placeholder="Teaching & Learning Materials (TLMs)..." className="input" />
                    </div>
                    <textarea value={activities} onChange={(e) => setActivities(e.target.value)} rows={3} placeholder="Lesson Delivery Steps (Starter, Main Activity, Plenary)..." className="input" />
                    <div className="grid gap-3 sm:grid-cols-2">
                        <input value={assessment} onChange={(e) => setAssessment(e.target.value)} placeholder="Class Assessment / Evaluation" className="input" />
                        <input value={homework} onChange={(e) => setHomework(e.target.value)} placeholder="Homework / Take-Home Activity" className="input" />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <select value={status} onChange={(e) => setStatus(e.target.value as any)} className="input !w-auto text-xs">
                            <option value="Submitted">Submit to Principal for Approval</option>
                            <option value="Draft">Save as Draft</option>
                        </select>
                        <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50">
                            {busy && <Loader2 size={14} className="animate-spin" />}
                            Save Lesson Plan
                        </button>
                    </div>
                </form>
            )}

            {/* Lesson List */}
            {hubView === 'school' && (
            <div className="space-y-3">
                {visibleLessons.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
                        No lesson plans found for this filter yet.
                    </div>
                ) : (
                    visibleLessons.map((l: any) => (
                        <div key={l.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-[#364c83]">
                                            {l.week} · {l.subject}
                                        </span>
                                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                            {l.classSection} · {l.duration}
                                        </span>
                                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadge(l.status)}`}>
                                            {l.status}
                                        </span>
                                    </div>
                                    <h4 className="mt-1.5 text-sm font-extrabold text-slate-900">{l.topic}</h4>
                                    <div className="text-[11px] text-slate-500">
                                        {l.strand ? `Strand: ${l.strand}` : ''}
                                        {l.subStrand ? ` · Sub-Strand: ${l.subStrand}` : ''}
                                        {l.teacherName ? ` · Teacher: ${l.teacherName}` : ''}
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => setPreviewLesson(l)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                        <Printer size={12} /> View / Print
                                    </button>
                                    {isPrincipal && l.status !== 'Approved' && (
                                        <button
                                            type="button"
                                            onClick={() => handleApprove(l.id, 'Approved')}
                                            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700"
                                        >
                                            Approve
                                        </button>
                                    )}
                                    {isPrincipal && l.status === 'Submitted' && (
                                        <button
                                            type="button"
                                            onClick={() => handleApprove(l.id, 'Revision Requested')}
                                            className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 hover:bg-amber-100"
                                        >
                                            Request Revision
                                        </button>
                                    )}
                                    {canAuthor && (
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(l.id)}
                                            className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                                            title="Delete lesson plan"
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {l.indicator && (
                                <div className="text-xs text-slate-700">
                                    <strong className="text-slate-900">Indicator:</strong> {l.indicator}
                                </div>
                            )}
                            {l.objectives && (
                                <div className="text-xs text-slate-600">
                                    <strong className="text-slate-800">Objectives:</strong> {l.objectives}
                                </div>
                            )}
                            {l.principalRemarks && (
                                <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-xs text-emerald-900">
                                    <strong>Principal Remarks:</strong> {l.principalRemarks}
                                </div>
                            )}
                        </div>
                    ))
                )}
            </div>
            )}

            {/* Printable Lesson Plan Modal */}
            {previewLesson && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
                    <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
                        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                            <div>
                                <h3 className="text-base font-extrabold text-[#364c83]">{school?.name || 'School Hub'} — Weekly Lesson Plan</h3>
                                <p className="text-xs text-slate-500">
                                    {previewLesson.week} · {previewLesson.term} ({previewLesson.academicYear}) · {previewLesson.subject} · {previewLesson.classSection}
                                </p>
                            </div>
                            <button type="button" onClick={() => setPreviewLesson(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 print:hidden">
                                <X size={18} />
                            </button>
                        </div>

                        <div className="space-y-2.5 text-xs">
                            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3">
                                <div><span className="text-slate-500 block">Topic</span><strong>{previewLesson.topic}</strong></div>
                                <div><span className="text-slate-500 block">Teacher / Duration</span><strong>{previewLesson.teacherName} ({previewLesson.duration})</strong></div>
                                <div><span className="text-slate-500 block">Strand</span><strong>{previewLesson.strand || '—'}</strong></div>
                                <div><span className="text-slate-500 block">Sub-Strand</span><strong>{previewLesson.subStrand || '—'}</strong></div>
                            </div>
                            {previewLesson.indicator && <div><strong>Content Standard / Indicator:</strong> {previewLesson.indicator}</div>}
                            {previewLesson.objectives && <div><strong>Learning Objectives:</strong> {previewLesson.objectives}</div>}
                            {previewLesson.tlms && <div><strong>Teaching &amp; Learning Materials (TLMs):</strong> {previewLesson.tlms}</div>}
                            {previewLesson.activities && (
                                <div>
                                    <strong>Lesson Delivery &amp; Activities:</strong>
                                    <div className="mt-1 whitespace-pre-line rounded-lg border border-slate-200 bg-slate-50/70 p-3">{previewLesson.activities}</div>
                                </div>
                            )}
                            {previewLesson.assessment && <div><strong>Assessment:</strong> {previewLesson.assessment}</div>}
                            {previewLesson.homework && <div><strong>Homework:</strong> {previewLesson.homework}</div>}
                        </div>

                        <div className="flex justify-end gap-2 pt-2 print:hidden">
                            <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                                <Printer size={13} /> Print Lesson Plan
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Protected View-Only Special Lesson Note PDF Modal (No Download / No Print) */}
            {previewSpecial && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 select-none print:hidden"
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <div className="w-full max-w-4xl rounded-2xl bg-white p-5 sm:p-6 shadow-2xl max-h-[92vh] flex flex-col gap-3">
                        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                            <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-[#364c83]">
                                        <Sparkles size={10} /> System Super Admin Special Lesson Note
                                    </span>
                                    <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                        Protected View-Only · Downloading Disabled
                                    </span>
                                </div>
                                <h3 className="mt-1 text-base font-extrabold text-[#364c83]">{previewSpecial.title}</h3>
                                <p className="text-xs text-slate-500">
                                    {previewSpecial.subject} · {fmtLevel(previewSpecial.gradeLevel)} · {previewSpecial.week} ({previewSpecial.term})
                                </p>
                            </div>
                            <button type="button" onClick={() => setPreviewSpecial(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                                <X size={18} />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto space-y-3 text-xs">
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3">
                                <div><span className="text-slate-500 block">Strand</span><strong>{previewSpecial.strand || '—'}</strong></div>
                                <div><span className="text-slate-500 block">Sub-Strand</span><strong>{previewSpecial.subStrand || '—'}</strong></div>
                                <div><span className="text-slate-500 block">Indicator</span><strong>{previewSpecial.indicator || '—'}</strong></div>
                            </div>

                            {previewSpecial.summary && (
                                <div className="rounded-xl bg-indigo-50/60 border border-indigo-200/70 p-3 text-slate-700">
                                    <strong>Summary:</strong> {previewSpecial.summary}
                                </div>
                            )}

                            {previewSpecial.hasPdf && (
                                <div
                                    className="relative rounded-xl border border-slate-300 bg-slate-100 overflow-hidden"
                                    style={{ height: '58vh' }}
                                    onContextMenu={(e) => e.preventDefault()}
                                >
                                    <iframe
                                        title={previewSpecial.title}
                                        src={`/api/schoolhub/special-lessons/view?id=${encodeURIComponent(previewSpecial.id)}&token=${encodeURIComponent(token)}#toolbar=0&navpanes=0&scrollbar=1`}
                                        className="h-full w-full border-0"
                                    />
                                    <div className="pointer-events-none absolute bottom-2 right-3 rounded-md bg-slate-900/70 px-2.5 py-1 text-[10px] font-bold text-white/90">
                                        Read-Only · Licensed to {user?.name} ({user?.email})
                                    </div>
                                </div>
                            )}

                            {previewSpecial.content && (
                                <div>
                                    <strong className="text-slate-900">Accompanying Notes &amp; Delivery Guide:</strong>
                                    <div className="mt-1.5 whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50/70 p-4 leading-relaxed text-slate-800">
                                        {previewSpecial.content}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                            <span>This material is protected for in-portal viewing only. Downloading and printing are disabled.</span>
                            <button
                                type="button"
                                onClick={() => setPreviewSpecial(null)}
                                className="rounded-xl bg-slate-100 px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
                            >
                                Close Viewer
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

/* ================================================================== */
/* MODULE 8: ExamHub (Scoped Strictly to School Level Only)           */
/* ================================================================== */
function ExamHubModule({ school, hubRole, token }: { school?: any; hubRole?: HubRole; token?: string }) {
    const [wardPerf, setWardPerf] = useState<any[]>([]);
    const [loadingWardPerf, setLoadingWardPerf] = useState(false);
    const [selectedWardId, setSelectedWardId] = useState<string>('');

    useEffect(() => {
        if (hubRole !== 'parent' || !token) return;
        setLoadingWardPerf(true);
        api.post('/api/schoolhub/parent/examhub-performance', { token })
            .then((r) => {
                const list = Array.isArray(r.data?.wards) ? r.data.wards : [];
                setWardPerf(list);
                if (list.length > 0 && !selectedWardId) {
                    setSelectedWardId(String(list[0].id));
                }
            })
            .catch(() => setWardPerf([]))
            .finally(() => setLoadingWardPerf(false));
    }, [hubRole, token]);

    if (hubRole === 'parent') {
        const activeWard = wardPerf.find((w) => String(w.id) === selectedWardId) || wardPerf[0] || null;

        return (
            <div className="space-y-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#364c83]">
                            Parent Portal · Ward ExamHub Tracking
                        </span>
                        <h2 className="mt-1 text-xl font-extrabold text-slate-900">
                            Wards&apos; ExamHub Performance &amp; Challenges
                        </h2>
                        <p className="mt-1 text-xs text-slate-600">
                            Track your children&apos;s ExamHub tests taken, subject scores, pass rates, and areas where they need extra support. Parent accounts are view-only and cannot sit for student exams.
                        </p>
                    </div>
                    {wardPerf.length > 1 && (
                        <select
                            value={selectedWardId}
                            onChange={(e) => setSelectedWardId(e.target.value)}
                            className="input !w-auto text-xs font-semibold"
                        >
                            {wardPerf.map((w) => (
                                <option key={w.id} value={w.id}>
                                    {w.name} ({w.classSection || `Basic ${w.gradeLevel}`})
                                </option>
                            ))}
                        </select>
                    )}
                </div>

                {loadingWardPerf ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                        <Loader2 size={16} className="animate-spin text-[#364c83]" />
                        Loading your wards&apos; ExamHub performance...
                    </div>
                ) : !activeWard ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                        No linked wards found on your parent account yet. Contact your school administrator to link your child.
                    </div>
                ) : (
                    <>
                        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <div className="text-sm font-extrabold text-slate-900">{activeWard.name}</div>
                                <div className="text-xs text-slate-600">
                                    {activeWard.classSection || `Basic ${activeWard.gradeLevel}`} · Student ID:{' '}
                                    <span className="font-mono font-semibold">{activeWard.studentCode || '—'}</span>
                                </div>
                            </div>
                            <span className="rounded-full bg-white border border-indigo-200 px-3 py-1 text-xs font-bold text-[#364c83]">
                                {activeWard.testsTaken} ExamHub {activeWard.testsTaken === 1 ? 'Test' : 'Tests'} Taken
                            </span>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <StatCard
                                label="Tests Taken"
                                value={activeWard.testsTaken}
                                sub="Completed ExamHub quizzes"
                            />
                            <StatCard
                                label="Overall Average"
                                value={`${activeWard.averagePercent}%`}
                                sub="Across all attempts"
                                accent="indigo"
                            />
                            <StatCard
                                label="Best Score"
                                value={`${activeWard.bestPercent}%`}
                                sub="Highest ExamHub result"
                                accent="emerald"
                            />
                            <StatCard
                                label="Pass Rate"
                                value={`${activeWard.passRate}%`}
                                sub="Tests scored 50% or above"
                                accent={activeWard.passRate >= 50 ? 'emerald' : 'amber'}
                            />
                        </div>

                        {/* Challenges & Areas Needing Support */}
                        <div className="grid gap-5 lg:grid-cols-2">
                            <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-2xs space-y-3">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                                        <AlertCircle size={15} className="text-amber-600" />
                                        Challenges &amp; Areas Needing Support
                                    </h3>
                                </div>
                                {activeWard.weakSubjects.length === 0 && activeWard.challenges.length === 0 ? (
                                    <p className="text-xs text-slate-500">
                                        {activeWard.testsTaken === 0
                                            ? 'Your ward has not taken any ExamHub quizzes yet.'
                                            : 'Great progress! No weak subjects (< 60%) or flagged challenges detected.'}
                                    </p>
                                ) : (
                                    <div className="space-y-3">
                                        {activeWard.weakSubjects.length > 0 && (
                                            <div className="space-y-1.5">
                                                <div className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                                                    Subjects Below 60% Average
                                                </div>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {activeWard.weakSubjects.map((ws: any) => (
                                                        <span
                                                            key={ws.subjectName}
                                                            className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900"
                                                        >
                                                            {ws.subjectName}: {ws.avgPercent}% ({ws.attempts} {ws.attempts === 1 ? 'test' : 'tests'})
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                        {activeWard.challenges.length > 0 && (
                                            <div className="space-y-1.5">
                                                <div className="text-[11px] font-bold uppercase tracking-wide text-rose-700">
                                                    Recent Missed Questions to Review Together
                                                </div>
                                                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                                                    {activeWard.challenges.map((ch: any, idx: number) => (
                                                        <div key={idx} className="rounded-lg border border-rose-100 bg-rose-50/50 p-2.5 text-xs">
                                                            <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-rose-700">
                                                                <span>{ch.subjectName}{ch.category ? ` · ${ch.category}` : ''}</span>
                                                                <span>{fmtDate(ch.createdAt)}</span>
                                                            </div>
                                                            <p className="mt-0.5 text-slate-800 line-clamp-2">{ch.questionText}</p>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Subject Performance Breakdown */}
                            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                                <h3 className="text-sm font-bold text-slate-900">Subject Performance Breakdown</h3>
                                {activeWard.subjectBreakdown.length === 0 ? (
                                    <p className="text-xs text-slate-500">No subject results recorded yet.</p>
                                ) : (
                                    <div className="space-y-3">
                                        {activeWard.subjectBreakdown.map((sb: any) => (
                                            <div key={sb.subjectName} className="space-y-1">
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="font-bold text-slate-800">{sb.subjectName}</span>
                                                    <span className="text-slate-600">
                                                        Avg: <strong>{sb.avgPercent}%</strong> · Best: {sb.bestPercent}% ({sb.attempts}{' '}
                                                        {sb.attempts === 1 ? 'attempt' : 'attempts'})
                                                    </span>
                                                </div>
                                                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                                                    <div
                                                        className={`h-full rounded-full ${
                                                            sb.avgPercent >= 70
                                                                ? 'bg-emerald-500'
                                                                : sb.avgPercent >= 50
                                                                ? 'bg-[#364c83]'
                                                                : 'bg-rose-500'
                                                        }`}
                                                        style={{ width: `${Math.min(100, Math.max(4, sb.avgPercent))}%` }}
                                                    />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Recent Tests Taken Table */}
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
                            <h3 className="text-sm font-bold text-slate-900">Recent ExamHub Tests Taken</h3>
                            {activeWard.recentTests.length === 0 ? (
                                <p className="text-xs text-slate-500">No ExamHub tests have been submitted by this ward yet.</p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs">
                                        <thead className="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                                            <tr>
                                                <th className="py-2 pr-3">Date</th>
                                                <th className="py-2 pr-3">Subject</th>
                                                <th className="py-2 pr-3">Level</th>
                                                <th className="py-2 pr-3">Score</th>
                                                <th className="py-2 pr-3">Percentage</th>
                                                <th className="py-2">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {activeWard.recentTests.map((t: any) => (
                                                <tr key={t.id}>
                                                    <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{fmtDate(t.createdAt)}</td>
                                                    <td className="py-2.5 pr-3 font-bold text-slate-900">{t.subjectName}</td>
                                                    <td className="py-2.5 pr-3 text-slate-600">
                                                        {/^\d+$/.test(String(t.level)) ? `Basic ${t.level}` : String(t.level || '—')}
                                                    </td>
                                                    <td className="py-2.5 pr-3 font-semibold text-slate-800">
                                                        {t.score}/{t.total}
                                                    </td>
                                                    <td className="py-2.5 pr-3 font-extrabold text-[#364c83]">{t.percent}%</td>
                                                    <td className="py-2.5">
                                                        <span
                                                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                                                t.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
                                                            }`}
                                                        >
                                                            {t.beceGrade || (t.passed ? 'Passed' : 'Needs Review')}
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        );
    }

    const rawCat = String(school?.category || 'basic_full').trim().toLowerCase();
    const isShsOnly = rawCat === 'shs';
    const isPreschoolOnly = rawCat === 'preschool';

    // Strictly limit to school-level exam tracks (exclude GTLE & GES Promotion)
    const allowedTracks = TRACKS.filter((t) => {
        if (t.slug === 'gtle' || t.slug === 'ges-promotion') return false;
        if (isPreschoolOnly) return false;
        if (isShsOnly) return t.slug === 'shs' || t.slug === 'wassce';
        return t.slug === 'basic' || t.slug === 'bece';
    });

    const matchedClass = SCHOOL_CLASSIFICATIONS.find((c) => c.value === rawCat);
    const levelSummary = matchedClass
        ? matchedClass.label
        : isShsOnly
        ? 'Senior High School Only (SHS 1 – SHS 3)'
        : 'Full Basic School (KG 1 – Basic 9)';

    return (
        <div className="space-y-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#364c83]">ExamHub · School Level Examinations</span>
                <h2 className="mt-1 text-xl font-extrabold text-slate-900">
                    {school?.name ? `${school.name} — ExamHub` : 'School ExamHub Portal'}
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                    Configured school level: <strong>{levelSummary}</strong>. Only examinations matching your school&apos;s level are displayed below.
                </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                {allowedTracks.map((t) => (
                    <div key={t.slug} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs hover:border-[#364c83] transition">
                        <div>
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-[#364c83]">
                                <GraduationCap size={20} />
                            </div>
                            <h3 className="mt-3 text-base font-bold text-slate-900">{t.label}</h3>
                            <p className="mt-1 text-xs text-slate-500">{t.lead}</p>
                            <p className="mt-2 text-xs text-slate-600 leading-relaxed">{t.about}</p>
                        </div>
                        <a
                            href={`/exams/${t.slug}`}
                            onClick={(e) => {
                                e.preventDefault();
                                navigate(`/exams/${t.slug}`);
                            }}
                            className="mt-4 inline-flex items-center justify-center rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]"
                        >
                            Open {t.label} Portal →
                        </a>
                    </div>
                ))}
            </div>
        </div>
    );
}

/* ================================================================== */
/* Printable Report Card Modal (WAEC Standard Terminal Report)        */
/* ================================================================== */
const WAEC_GRADE_SCALE = [
    { grade: 1, label: 'Grade 1', range: '90–100%', remark: 'Highest' },
    { grade: 2, label: 'Grade 2', range: '80–89%', remark: 'Higher' },
    { grade: 3, label: 'Grade 3', range: '70–79%', remark: 'High' },
    { grade: 4, label: 'Grade 4', range: '60–69%', remark: 'High Average' },
    { grade: 5, label: 'Grade 5', range: '55–59%', remark: 'Average' },
    { grade: 6, label: 'Grade 6', range: '50–54%', remark: 'Low Average' },
    { grade: 7, label: 'Grade 7', range: '40–49%', remark: 'Low' },
    { grade: 8, label: 'Grade 8', range: '35–39%', remark: 'Lower' },
    { grade: 9, label: 'Grade 9', range: '0–34%', remark: 'Lowest' },
];

const REPORT_REQUIRED_SUBJECTS = [
    'English Language',
    'Mathematics',
    'Science',
    'History',
    'Computing',
    'Social Studies',
    'Career Technology',
    'Religious & Moral Education (RME)',
    'French',
    'Creative Arts',
    'Ghanaian Language',
];

function getWaecGradeInfo(score: number) {
    const s = Math.round(Number(score) || 0);
    if (s >= 90) return { gradeNum: 1, label: 'Grade 1', remark: 'Highest' };
    if (s >= 80) return { gradeNum: 2, label: 'Grade 2', remark: 'Higher' };
    if (s >= 70) return { gradeNum: 3, label: 'Grade 3', remark: 'High' };
    if (s >= 60) return { gradeNum: 4, label: 'Grade 4', remark: 'High Average' };
    if (s >= 55) return { gradeNum: 5, label: 'Grade 5', remark: 'Average' };
    if (s >= 50) return { gradeNum: 6, label: 'Grade 6', remark: 'Low Average' };
    if (s >= 40) return { gradeNum: 7, label: 'Grade 7', remark: 'Low' };
    if (s >= 35) return { gradeNum: 8, label: 'Grade 8', remark: 'Lower' };
    return { gradeNum: 9, label: 'Grade 9', remark: 'Lowest' };
}

function getPerformanceDescriptor(score: number) {
    const s = Number(score) || 0;
    if (s >= 80) return { label: 'Advanced', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
    if (s >= 60) return { label: 'Proficient', badgeClass: 'bg-indigo-100 text-[#364c83] border-indigo-200' };
    if (s >= 50) return { label: 'Basic', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' };
    return { label: 'Below Basic', badgeClass: 'bg-rose-100 text-rose-800 border-rose-200' };
}

function normalizeReportSubjectKey(raw: string): string {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'english' || s === 'english language') return 'english language';
    if (s === 'mathematics' || s === 'maths') return 'mathematics';
    if (s === 'science' || s === 'integrated science') return 'science';
    if (s === 'history') return 'history';
    if (s === 'rme' || s.includes('religious')) return 'religious & moral education (rme)';
    if (s.includes('creative arts')) return 'creative arts';
    if (s.includes('ghanaian language')) return 'ghanaian language';
    return s;
}

function computeCorePlusTwoStats(studentGrades: any[]) {
    if (!studentGrades || studentGrades.length === 0) {
        return { classAverage: 0, aggregateSixBest: null as number | null, usedCount: 0 };
    }
    const coreKeys = ['mathematics', 'science', 'english language', 'history'];
    const byKey = new Map<string, any>();
    for (const g of studentGrades) {
        const k = normalizeReportSubjectKey(g.subject);
        const existing = byKey.get(k);
        if (!existing || Number(g.total || 0) > Number(existing.total || 0)) {
            byKey.set(k, g);
        }
    }

    const chosen: any[] = [];
    const chosenKeys = new Set<string>();
    for (const ck of coreKeys) {
        const found = byKey.get(ck);
        if (found) {
            chosen.push(found);
            chosenKeys.add(ck);
        }
    }

    const electives = Array.from(byKey.entries())
        .filter(([k]) => !chosenKeys.has(k))
        .map(([, g]) => g)
        .sort((a, b) => Number(b.total || 0) - Number(a.total || 0));

    const slotsRemaining = Math.max(0, 6 - chosen.length);
    for (const el of electives.slice(0, slotsRemaining)) {
        chosen.push(el);
    }

    if (chosen.length === 0) {
        return { classAverage: 0, aggregateSixBest: null, usedCount: 0 };
    }

    const avg = chosen.reduce((sum, g) => sum + (Number(g.total) || 0), 0) / chosen.length;
    const agg = chosen.reduce((sum, g) => sum + getWaecGradeInfo(Number(g.total) || 0).gradeNum, 0);
    return {
        classAverage: Number(avg.toFixed(1)),
        aggregateSixBest: chosen.length >= 6 ? agg : agg,
        usedCount: chosen.length,
    };
}

function formatOrdinal(n: number): string {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    const mod10 = n % 10;
    if (mod10 === 1) return `${n}st`;
    if (mod10 === 2) return `${n}nd`;
    if (mod10 === 3) return `${n}rd`;
    return `${n}th`;
}

function ReportCardModal({
    student,
    school,
    grades,
    allGrades = [],
    allStudents = [],
    attendance,
    reportMeta,
    hubRole,
    token,
    onSavedMeta,
    onClose,
}: any) {
    const presentDays = attendance.filter((a: any) => a.status === 'Present' || a.status === 'Late').length;
    const { classAverage, aggregateSixBest, usedCount } = computeCorePlusTwoStats(grades);
    const overallPerf = getPerformanceDescriptor(classAverage);

    // Compute class position among peers in the same classSection (or gradeLevel)
    const classPeers = (allStudents || []).filter((st: any) => {
        if (student?.classSection && st?.classSection) {
            return String(st.classSection).trim().toLowerCase() === String(student.classSection).trim().toLowerCase();
        }
        return String(st?.gradeLevel ?? '') === String(student?.gradeLevel ?? '');
    });
    const peersToRank = classPeers.length > 0 ? classPeers : [student].filter(Boolean);
    const peerRankings = peersToRank
        .map((st: any) => {
            const stGrades = (allGrades || []).filter((g: any) => g.studentId === st.id);
            const stStats = computeCorePlusTwoStats(stGrades);
            return { id: st.id, avg: stStats.classAverage, agg: stStats.aggregateSixBest ?? 99 };
        })
        .sort((a: any, b: any) => (b.avg !== a.avg ? b.avg - a.avg : a.agg - b.agg));
    const myRankIdx = peerRankings.findIndex((p: any) => p.id === student?.id);
    const positionLabel =
        myRankIdx >= 0 && grades.length > 0
            ? `${formatOrdinal(myRankIdx + 1)} out of ${peerRankings.length}`
            : `— (of ${peerRankings.length})`;

    // Build full subject list: all required subjects + any extra graded subjects
    const gradeByNormKey = new Map<string, any>();
    for (const g of grades) {
        gradeByNormKey.set(normalizeReportSubjectKey(g.subject), g);
    }
    const displayedRows: { subjectLabel: string; grade: any | null }[] = [];
    const seenNormKeys = new Set<string>();
    for (const subName of REPORT_REQUIRED_SUBJECTS) {
        const nk = normalizeReportSubjectKey(subName);
        seenNormKeys.add(nk);
        displayedRows.push({ subjectLabel: subName, grade: gradeByNormKey.get(nk) || null });
    }
    for (const g of grades) {
        const nk = normalizeReportSubjectKey(g.subject);
        if (!seenNormKeys.has(nk)) {
            seenNormKeys.add(nk);
            displayedRows.push({ subjectLabel: g.subject, grade: g });
        }
    }

    // Conduct, Interest & Teacher Remarks (editable by Principal / Teacher)
    const canEditMeta = hubRole === 'principal' || hubRole === 'teacher';
    const [editingMeta, setEditingMeta] = useState(false);
    const [aiDraftingRemark, setAiDraftingRemark] = useState(false);
    const [conduct, setConduct] = useState(reportMeta?.conduct || 'Satisfactory & Respectful');
    const [interest, setInterest] = useState(reportMeta?.interest || 'Reading, Problem Solving & Group Work');
    const [teacherRemarks, setTeacherRemarks] = useState(
        reportMeta?.teacherRemarks ||
            (classAverage >= 80
                ? 'Excellent performance! Keep up the outstanding dedication.'
                : classAverage >= 60
                ? 'Very good progress. Consistent study will yield even higher results.'
                : classAverage >= 50
                ? 'Fair performance. Encourage more practice across core subjects.'
                : 'Needs closer supervision and extra practice in core subjects.')
    );
    const [savingMeta, setSavingMeta] = useState(false);

    const saveMeta = async (e: FormEvent) => {
        e.preventDefault();
        if (!token || !student?.id) return;
        setSavingMeta(true);
        try {
            await api.post('/api/schoolhub/report-meta/save', {
                token,
                studentId: student.id,
                term: school?.activeTerm || 'Term 1',
                conduct,
                interest,
                teacherRemarks,
            });
            setEditingMeta(false);
            if (onSavedMeta) onSavedMeta();
        } catch {
            // ignore
        } finally {
            setSavingMeta(false);
        }
    };

    const exportCsv = () => {
        const rows = [
            ['Subject', 'CA (40)', 'Exam (60)', 'Total (100)', 'Grade', 'Grade Description', 'Remark'],
            ...displayedRows.map(({ subjectLabel, grade }) => {
                if (!grade) return [subjectLabel, '—', '—', '—', '—', '—', 'Pending'];
                const wg = getWaecGradeInfo(grade.total);
                const pd = getPerformanceDescriptor(grade.total);
                return [subjectLabel, grade.caScore, grade.examScore, grade.total, wg.label, wg.remark, pd.label];
            }),
        ];
        const csv = '\uFEFF' + rows.map((r) => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ReportCard_${String(student?.name || 'Student').replace(/\s+/g, '_')}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    return (
        <div className="report-card-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
            <div className="report-card-print-sheet relative w-full max-w-4xl rounded-2xl bg-white p-5 sm:p-6 shadow-2xl max-h-[94vh] overflow-y-auto space-y-3 print:space-y-2">
                <button
                    type="button"
                    onClick={onClose}
                    className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 print:hidden"
                    title="Close Report Card"
                >
                    <X size={18} />
                </button>

                {/* 1 & 2. Centered Top School Details with Logo, District & Region */}
                <div className="text-center border-b-2 border-[#364c83] pb-2.5 print:pb-2 space-y-0.5">
                    {school?.logoUrl && (
                        <img
                            src={school.logoUrl}
                            alt={school?.name || 'School Logo'}
                            className="h-14 w-14 print:h-12 print:w-12 object-contain mx-auto mb-1"
                        />
                    )}
                    <h2 className="text-lg sm:text-xl print:text-lg font-extrabold uppercase tracking-wide text-[#364c83]">
                        {school?.name || 'School Hub Academy'}
                    </h2>
                    <p className="text-xs print:text-[11px] font-semibold text-slate-700">
                        {[school?.district, school?.region ? `${school.region} Region` : ''].filter(Boolean).join(' · ') || 'Ghana Education Service'}
                        {school?.town ? ` · ${school.town}` : ''}
                    </p>
                    {school?.motto && (
                        <p className="text-[11px] print:text-[10px] italic text-slate-500">&ldquo;{school.motto}&rdquo;</p>
                    )}
                    <div className="pt-1">
                        <span className="inline-block rounded-full bg-[#364c83] px-3.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                            Official Terminal Report Card · {school?.academicYear || '2026/2027'} · {school?.activeTerm || 'Term 1'}
                        </span>
                    </div>
                </div>

                {/* 3 & 4. Student Info, Position Placed, Class Average, Aggregate (6 Best), Vacation & Next Term Dates */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 print:p-2 text-[11px]">
                    <div>
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Student Name</span>
                        <strong className="text-xs text-slate-900">{student?.name}</strong>
                    </div>
                    <div>
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Class</span>
                        <strong className="text-slate-900">{student?.classSection || `Basic ${student?.gradeLevel}`}</strong>
                    </div>
                    <div>
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Position Placed</span>
                        <strong className="text-[#364c83]">{positionLabel}</strong>
                    </div>
                    <div>
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Student Class Avg (Core + 2 Best)</span>
                        <strong className="text-[#364c83]">
                            {classAverage}%{' '}
                            <span className={`ml-1 inline-block rounded-full border px-1.5 py-0 text-[9px] font-bold ${overallPerf.badgeClass}`}>
                                {overallPerf.label}
                            </span>
                        </strong>
                    </div>
                    <div>
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Aggregate (6 Best)</span>
                        <strong className="text-emerald-700">
                            {aggregateSixBest !== null ? `Aggregate ${String(aggregateSixBest).padStart(2, '0')} (${usedCount}/6 subj.)` : '—'}
                        </strong>
                    </div>
                    <div>
                        <span className="text-[9px] font-bold uppercase text-slate-400 block">Term Dates</span>
                        <div className="font-semibold text-slate-800 text-[10px]">
                            Vacation: <strong>{school?.vacationDate || 'TBD'}</strong>
                            <span className="mx-1 text-slate-400">·</span>
                            Next Term: <strong>{school?.nextTermDate || 'TBD'}</strong>
                        </div>
                    </div>
                </div>

                {/* 5, 6, 8. Subject Scores Table (No horizontal scrollbar; fits cleanly on A4) */}
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <table className="w-full table-auto text-left text-[11px] print:text-[10px]">
                        <thead className="bg-[#364c83] text-white">
                            <tr>
                                <th className="px-2.5 py-2 print:py-1.5">Subject</th>
                                <th className="px-2 py-2 print:py-1.5 text-center whitespace-nowrap">CA (40)</th>
                                <th className="px-2 py-2 print:py-1.5 text-center whitespace-nowrap">Exam (60)</th>
                                <th className="px-2 py-2 print:py-1.5 text-center whitespace-nowrap">Total (100)</th>
                                <th className="px-2 py-2 print:py-1.5 text-center whitespace-nowrap">Grade</th>
                                <th className="px-2.5 py-2 print:py-1.5 text-center whitespace-nowrap">Remark</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                            {displayedRows.map(({ subjectLabel, grade }) => {
                                if (!grade) {
                                    return (
                                        <tr key={subjectLabel} className="bg-white text-slate-400">
                                            <td className="px-2.5 py-1.5 print:py-1 font-semibold text-slate-700">{subjectLabel}</td>
                                            <td className="px-2 py-1.5 print:py-1 text-center">—</td>
                                            <td className="px-2 py-1.5 print:py-1 text-center">—</td>
                                            <td className="px-2 py-1.5 print:py-1 text-center">—</td>
                                            <td className="px-2 py-1.5 print:py-1 text-center">—</td>
                                            <td className="px-2.5 py-1.5 print:py-1 text-center italic text-[10px]">Pending</td>
                                        </tr>
                                    );
                                }
                                const wg = getWaecGradeInfo(grade.total);
                                const pd = getPerformanceDescriptor(grade.total);
                                return (
                                    <tr key={grade.id || subjectLabel} className="bg-white">
                                        <td className="px-2.5 py-1.5 print:py-1 font-bold text-slate-900">{subjectLabel}</td>
                                        <td className="px-2 py-1.5 print:py-1 text-center">{grade.caScore}</td>
                                        <td className="px-2 py-1.5 print:py-1 text-center">{grade.examScore}</td>
                                        <td className="px-2 py-1.5 print:py-1 text-center font-bold text-slate-900">{grade.total}%</td>
                                        <td className="px-2 py-1.5 print:py-1 text-center font-bold text-[#364c83] whitespace-nowrap">
                                            {wg.label} <span className="text-[9px] font-normal text-slate-500">({wg.remark})</span>
                                        </td>
                                        <td className="px-2.5 py-1.5 print:py-1 text-center">
                                            <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${pd.badgeClass}`}>
                                                {pd.label}
                                            </span>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>

                {/* 6 & 8. System Grading Scale & Performance Descriptive Remarks Legend */}
                <div className="grid gap-2.5 sm:grid-cols-2 text-[10px] print:text-[9px]">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 print:p-2 space-y-1">
                        <div className="font-bold uppercase tracking-wide text-slate-700">System Grading Scale</div>
                        <div className="grid grid-cols-3 gap-x-2 gap-y-0.5 text-slate-600">
                            {WAEC_GRADE_SCALE.map((w) => (
                                <div key={w.grade}>
                                    <strong>{w.label}:</strong> {w.range} ({w.remark})
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 print:p-2 space-y-1">
                        <div className="font-bold uppercase tracking-wide text-slate-700">Performance Descriptive Remarks</div>
                        <div className="grid grid-cols-2 gap-1 text-slate-700">
                            <div><strong>Advanced:</strong> 80 – 100%</div>
                            <div><strong>Proficient:</strong> 60 – 79%</div>
                            <div><strong>Basic:</strong> 50 – 59%</div>
                            <div><strong>Below Basic:</strong> 0 – 49%</div>
                        </div>
                        <div className="pt-1 text-[9px] text-slate-500 border-t border-slate-200">
                            <strong>Class Average &amp; 6-Best Aggregate:</strong> Calculated from Mathematics, Science, English Language, History + 2 best elective subjects.
                        </div>
                    </div>
                </div>

                {/* 10. Conduct, Interest, Attendance & Teacher Remarks */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 print:p-2 text-[11px] print:text-[10px] space-y-1.5">
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-600">
                            Conduct, Interest, Attendance &amp; Teacher Remarks
                        </span>
                        {canEditMeta && !editingMeta && (
                            <button
                                type="button"
                                onClick={() => setEditingMeta(true)}
                                className="rounded-md border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#364c83] hover:bg-indigo-50 print:hidden"
                            >
                                Edit Remarks
                            </button>
                        )}
                    </div>

                    {editingMeta ? (
                        <form onSubmit={saveMeta} className="space-y-2 print:hidden">
                            <div className="grid gap-2 sm:grid-cols-2">
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Conduct</label>
                                    <input value={conduct} onChange={(e) => setConduct(e.target.value)} className="input bg-white text-xs" />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Interest</label>
                                    <input value={interest} onChange={(e) => setInterest(e.target.value)} className="input bg-white text-xs" />
                                </div>
                            </div>
                            <div>
                                <div className="flex items-center justify-between mb-0.5">
                                    <label className="block text-[10px] font-bold text-slate-500">Class Teacher Remarks</label>
                                    <button
                                        type="button"
                                        disabled={aiDraftingRemark}
                                        onClick={async () => {
                                            setAiDraftingRemark(true);
                                            try {
                                                const subSummary = grades
                                                    .slice(0, 8)
                                                    .map((g: any) => `${g.subject}: ${g.total ?? Number(g.caScore || 0) + Number(g.examScore || 0)}%`)
                                                    .join(', ');
                                                const attPct = attendance.length > 0 ? Math.round((presentDays / attendance.length) * 100) : 100;
                                                const res = await api.post('/api/ai/draft-remark', {
                                                    token,
                                                    studentName: student?.name,
                                                    gradeLevel: student?.classSection || `Basic ${student?.gradeLevel}`,
                                                    classAverage,
                                                    attendanceRate: attPct,
                                                    subjectsSummary: subSummary,
                                                });
                                                if (res.data?.draft) {
                                                    if (res.data.draft.conduct) setConduct(res.data.draft.conduct);
                                                    if (res.data.draft.interest) setInterest(res.data.draft.interest);
                                                    if (res.data.draft.teacherRemarks) setTeacherRemarks(res.data.draft.teacherRemarks);
                                                }
                                            } catch {
                                                // fallback silently keeps existing remark
                                            } finally {
                                                setAiDraftingRemark(false);
                                            }
                                        }}
                                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-[#364c83] hover:bg-indigo-100 disabled:opacity-50"
                                    >
                                        {aiDraftingRemark ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />}
                                        {aiDraftingRemark ? 'Drafting...' : 'AI Draft Remark'}
                                    </button>
                                </div>
                                <input value={teacherRemarks} onChange={(e) => setTeacherRemarks(e.target.value)} className="input bg-white text-xs" />
                            </div>
                            <div className="flex gap-2">
                                <button type="submit" disabled={savingMeta} className="rounded-lg bg-[#364c83] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1f2d57]">
                                    {savingMeta ? 'Saving...' : 'Save Remarks'}
                                </button>
                                <button type="button" onClick={() => setEditingMeta(false)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">
                                    Cancel
                                </button>
                            </div>
                        </form>
                    ) : (
                        <div className="grid gap-1 sm:grid-cols-3">
                            <div><strong>Conduct:</strong> {conduct}</div>
                            <div><strong>Interest:</strong> {interest}</div>
                            <div><strong>Attendance:</strong> {presentDays} / {attendance.length} days present</div>
                            <div className="sm:col-span-3"><strong>Class Teacher&apos;s Remarks:</strong> {teacherRemarks}</div>
                        </div>
                    )}
                </div>

                {/* 11. Class Teacher & Headteacher Signature / Stamp */}
                <div className="grid grid-cols-2 gap-6 pt-3 print:pt-2 text-[11px] print:text-[10px] text-slate-700">
                    <div className="border-t border-dashed border-slate-400 pt-1.5 text-center">
                        <div className="font-bold text-slate-900">Class Teacher&apos;s Signature / Stamp</div>
                        <div className="text-[9px] text-slate-400 mt-0.5">Date: ______________________</div>
                    </div>
                    <div className="border-t border-dashed border-slate-400 pt-1.5 text-center">
                        <div className="font-bold text-slate-900">
                            Headteacher&apos;s Signature / Official Stamp
                            {school?.headteacherName ? ` (${school.headteacherName})` : ''}
                        </div>
                        <div className="text-[9px] text-slate-400 mt-0.5">Date: ______________________</div>
                    </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 print:hidden">
                    <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                        <Download size={13} /> Export CSV
                    </button>
                    <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                        <Printer size={13} /> Print Report Card
                    </button>
                </div>
            </div>
        </div>
    );
}

/* ================================================================== */
/* Printable Digital Receipt Modal                                    */
/* ================================================================== */
function ReceiptModal({ school, invoice, payment, onClose }: any) {
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
                <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                    <div>
                        <h3 className="text-base font-extrabold text-[#364c83]">{school?.name || 'School Hub'}</h3>
                        <p className="text-xs text-slate-500">Official Digital Fee Receipt</p>
                    </div>
                    <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 print:hidden">
                        <X size={18} />
                    </button>
                </div>

                <div className="space-y-2 text-xs">
                    <div className="flex justify-between"><span className="text-slate-500">Receipt No:</span><strong className="font-mono">{payment.receiptNumber}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-500">Invoice No:</span><strong className="font-mono">{invoice.invoiceNumber}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-500">Student:</span><strong>{invoice.studentName}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-500">Class / Term:</span><strong>{invoice.classSection} · {invoice.term}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-500">Payment Method:</span><strong>{payment.method}</strong></div>
                    {payment.reference && <div className="flex justify-between"><span className="text-slate-500">Reference:</span><strong className="font-mono">{payment.reference}</strong></div>}
                    <div className="flex justify-between"><span className="text-slate-500">Date Paid:</span><strong>{fmtDate(payment.paidAt)}</strong></div>
                    <div className="flex justify-between border-t border-slate-200 pt-2 text-sm">
                        <span className="font-bold text-slate-700">Amount Paid:</span>
                        <strong className="text-emerald-700">{fmtMoney(payment.amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-slate-500">Remaining Balance:</span>
                        <strong>{fmtMoney(invoice.balance)}</strong>
                    </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 print:hidden">
                    <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-4 py-2 text-xs font-bold text-white hover:bg-[#1f2d57]">
                        <Printer size={13} /> Print Receipt
                    </button>
                </div>
            </div>
        </div>
    );
}
