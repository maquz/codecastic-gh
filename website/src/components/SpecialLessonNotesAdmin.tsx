import { useEffect, useState, useCallback, useMemo } from 'react';
import type { FormEvent, ChangeEvent } from 'react';
import { api } from '../lib/client';
import {
    FileText,
    Upload,
    Trash2,
    Pencil,
    Loader2,
    Sparkles,
    X,
    CheckCircle2,
    Calendar,
    BookOpen,
    GraduationCap,
    Search,
} from 'lucide-react';

const STANDARD_SUBJECTS = [
    'Mathematics',
    'English',
    'Science',
    'Computing',
    'Social Studies',
    'Career Technology',
    'Religious & Moral Education (RME)',
    'History',
    'ICT',
];

const GRADE_LEVELS: { value: string; label: string }[] = [
    { value: 'KG 1', label: 'KG 1' },
    { value: 'KG 2', label: 'KG 2' },
    { value: '1', label: 'Basic 1' },
    { value: '2', label: 'Basic 2' },
    { value: '3', label: 'Basic 3' },
    { value: '4', label: 'Basic 4' },
    { value: '5', label: 'Basic 5' },
    { value: '6', label: 'Basic 6' },
    { value: '7', label: 'Basic 7 (JHS 1)' },
    { value: '8', label: 'Basic 8 (JHS 2)' },
    { value: '9', label: 'Basic 9 (JHS 3)' },
    { value: 'SHS 1', label: 'SHS 1' },
    { value: 'SHS 2', label: 'SHS 2' },
    { value: 'SHS 3', label: 'SHS 3' },
];

const TERMS = ['Term 1', 'Term 2', 'Term 3'] as const;
type TermValue = (typeof TERMS)[number];

type SpecialNote = {
    id: string;
    title: string;
    subject: string;
    gradeLevel: string | number;
    week: string;
    term: TermValue;
    academicYear: string;
    strand: string;
    subStrand: string;
    indicator: string;
    summary: string;
    content: string;
    attachmentName: string;
    fileSize: number;
    hasPdf: boolean;
    uploadedBy: string;
    createdAt: number;
    updatedAt: number;
};

function fmtLevel(lvl: string | number): string {
    const s = String(lvl ?? '').trim();
    return /^\d+$/.test(s) ? `Basic ${s}` : s;
}

function fmtBytes(bytes: number): string {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function SpecialLessonNotesAdmin({
    code,
    token,
    subjects,
    flash,
}: {
    code: string;
    token?: string;
    subjects: { id: string; name: string }[];
    flash: (ok: boolean, text: string) => void;
}) {
    const authKey = token || code;

    const subjectOptions = useMemo(() => {
        const names = new Set<string>(STANDARD_SUBJECTS);
        for (const s of subjects || []) {
            if (s?.name && !s.name.toLowerCase().includes('professional studies')) {
                names.add(s.name);
            }
        }
        return Array.from(names);
    }, [subjects]);

    const [notes, setNotes] = useState<SpecialNote[]>([]);
    const [termCounts, setTermCounts] = useState<Record<TermValue, number>>({
        'Term 1': 0,
        'Term 2': 0,
        'Term 3': 0,
    });
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    // Filters
    const [filterTerm, setFilterTerm] = useState<'All' | TermValue>('All');
    const [filterLevel, setFilterLevel] = useState<string>('All');
    const [filterSubject, setFilterSubject] = useState<string>('All');
    const [search, setSearch] = useState('');

    // Upload / Edit Form State
    const [editingId, setEditingId] = useState<string | null>(null);
    const [title, setTitle] = useState('');
    const [term, setTerm] = useState<TermValue>('Term 1');
    const [academicYear, setAcademicYear] = useState('2026/2027');
    const [gradeLevel, setGradeLevel] = useState('8');
    const [subject, setSubject] = useState('Mathematics');
    const [week, setWeek] = useState('Week 1');
    const [strand, setStrand] = useState('');
    const [subStrand, setSubStrand] = useState('');
    const [indicator, setIndicator] = useState('');
    const [summary, setSummary] = useState('');
    const [content, setContent] = useState('');
    const [fileName, setFileName] = useState('');
    const [fileSize, setFileSize] = useState(0);
    const [fileDataUrl, setFileDataUrl] = useState('');

    // Protected Preview Modal
    const [previewNote, setPreviewNote] = useState<SpecialNote | null>(null);

    const loadNotes = useCallback(async () => {
        setLoading(true);
        try {
            const res = await api.post('/api/schoolhub/special-lessons/list', {
                token: authKey,
                passcode: code,
            });
            setNotes(res.data.notes || []);
            if (res.data.termCounts) {
                setTermCounts(res.data.termCounts);
            }
        } catch (err: any) {
            flash(false, err?.response?.data?.error || 'Could not load Special Lesson Notes.');
        } finally {
            setLoading(false);
        }
    }, [authKey, code, flash]);

    useEffect(() => {
        loadNotes();
    }, [loadNotes]);

    useEffect(() => {
        if (!previewNote) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'p')) {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [previewNote]);

    const resetForm = () => {
        setEditingId(null);
        setTitle('');
        setStrand('');
        setSubStrand('');
        setIndicator('');
        setSummary('');
        setContent('');
        setFileName('');
        setFileSize(0);
        setFileDataUrl('');
    };

    const startEdit = (n: SpecialNote) => {
        setEditingId(n.id);
        setTitle(n.title);
        setTerm(n.term);
        setAcademicYear(n.academicYear || '2026/2027');
        setGradeLevel(String(n.gradeLevel));
        setSubject(n.subject);
        setWeek(n.week || 'Week 1');
        setStrand(n.strand || '');
        setSubStrand(n.subStrand || '');
        setIndicator(n.indicator || '');
        setSummary(n.summary || '');
        setContent(n.content || '');
        setFileName(n.attachmentName || '');
        setFileSize(n.fileSize || 0);
        setFileDataUrl('');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handlePdfSelect = (e: ChangeEvent<HTMLInputElement>) => {
        const f = e.target.files?.[0];
        if (!f) {
            setFileName('');
            setFileSize(0);
            setFileDataUrl('');
            return;
        }
        if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
            flash(false, 'Only PDF (.pdf) files are allowed.');
            e.target.value = '';
            return;
        }
        if (f.size > 12 * 1024 * 1024) {
            flash(false, 'PDF file exceeds 12MB limit.');
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            setFileName(f.name);
            setFileSize(f.size);
            setFileDataUrl(typeof reader.result === 'string' ? reader.result : '');
        };
        reader.readAsDataURL(f);
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!editingId && !fileDataUrl) {
            flash(false, 'Please upload a PDF (.pdf) file for this Special Lesson Note.');
            return;
        }
        setBusy(true);
        try {
            if (editingId) {
                await api.post('/api/schoolhub/special-lessons/update', {
                    token: authKey,
                    passcode: code,
                    id: editingId,
                    title,
                    term,
                    academicYear,
                    gradeLevel,
                    subject,
                    week,
                    strand,
                    subStrand,
                    indicator,
                    summary,
                    content,
                    ...(fileDataUrl ? { attachmentName: fileName, attachmentDataUrl: fileDataUrl, fileSize } : {}),
                });
                flash(true, `Updated "${title}" (${term} · ${fmtLevel(gradeLevel)} · ${subject}).`);
            } else {
                await api.post('/api/schoolhub/special-lessons/save', {
                    token: authKey,
                    passcode: code,
                    title,
                    term,
                    academicYear,
                    gradeLevel,
                    subject,
                    week,
                    strand,
                    subStrand,
                    indicator,
                    summary,
                    content,
                    attachmentName: fileName,
                    attachmentDataUrl: fileDataUrl,
                    fileSize,
                });
                flash(true, `Published PDF Lesson Note for ${term} · ${fmtLevel(gradeLevel)} · ${subject}!`);
            }
            resetForm();
            await loadNotes();
        } catch (err: any) {
            flash(false, err?.response?.data?.error || 'Could not save Special Lesson Note.');
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (n: SpecialNote) => {
        if (!window.confirm(`Delete "${n.title}" (${n.term} · ${fmtLevel(n.gradeLevel)} · ${n.subject})?`)) return;
        setBusy(true);
        try {
            await api.post('/api/schoolhub/special-lessons/delete', {
                token: authKey,
                passcode: code,
                id: n.id,
            });
            if (editingId === n.id) resetForm();
            flash(true, 'Special Lesson Note deleted.');
            await loadNotes();
        } catch (err: any) {
            flash(false, err?.response?.data?.error || 'Could not delete note.');
        } finally {
            setBusy(false);
        }
    };

    const filteredNotes = useMemo(() => {
        return notes.filter((n) => {
            if (filterTerm !== 'All' && n.term !== filterTerm) return false;
            if (filterLevel !== 'All' && String(n.gradeLevel) !== filterLevel) return false;
            if (filterSubject !== 'All' && n.subject !== filterSubject) return false;
            if (search.trim()) {
                const hay = `${n.title} ${n.subject} ${n.strand} ${n.subStrand} ${n.indicator} ${n.week} ${n.attachmentName}`.toLowerCase();
                if (!hay.includes(search.trim().toLowerCase())) return false;
            }
            return true;
        });
    }, [notes, filterTerm, filterLevel, filterSubject, search]);

    return (
        <div className="space-y-6">
            {/* Header & Termly Coverage Stats */}
            <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#364c83]">
                            <Sparkles size={11} /> System Super Admin Only
                        </span>
                        <h2 className="mt-1.5 text-lg font-extrabold text-slate-900">
                            Special Lesson Notes Vault (PDF · By Grade, Subject &amp; Term)
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-600 max-w-3xl">
                            Upload protected PDF lesson notes organized across all <strong>3 academic terms</strong>. Registered teachers automatically see <strong>only</strong> notes matching their assigned <strong>Subject</strong>, <strong>Grade Level</strong>, and their school&apos;s <strong>Active Academic Term</strong> — strictly view-only with downloading disabled.
                        </p>
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <button
                        type="button"
                        onClick={() => setFilterTerm('All')}
                        className={`rounded-xl border p-3.5 text-left transition ${
                            filterTerm === 'All'
                                ? 'border-[#364c83] bg-indigo-50/70 ring-1 ring-[#364c83]'
                                : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                        }`}
                    >
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">All Terms</div>
                        <div className="mt-1 text-2xl font-extrabold text-[#364c83]">{notes.length}</div>
                        <div className="text-[11px] text-slate-500">Total uploaded PDF notes</div>
                    </button>
                    {TERMS.map((t) => (
                        <button
                            key={t}
                            type="button"
                            onClick={() => setFilterTerm(t)}
                            className={`rounded-xl border p-3.5 text-left transition ${
                                filterTerm === t
                                    ? 'border-[#364c83] bg-indigo-50/70 ring-1 ring-[#364c83]'
                                    : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                            }`}
                        >
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t}</span>
                                <Calendar size={13} className="text-[#364c83]" />
                            </div>
                            <div className="mt-1 text-2xl font-extrabold text-slate-900">{termCounts[t] ?? 0}</div>
                            <div className="text-[11px] text-slate-500">Unlocked when school sets {t}</div>
                        </button>
                    ))}
                </div>
            </section>

            {/* Upload / Edit Form */}
            <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                        <Upload size={15} className="text-[#364c83]" />
                        {editingId ? 'Edit Special PDF Lesson Note' : 'Upload New Special PDF Lesson Note'}
                    </h3>
                    {editingId && (
                        <button
                            type="button"
                            onClick={resetForm}
                            className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline"
                        >
                            Cancel Editing
                        </button>
                    )}
                </div>

                {/* Primary Classification: Term, Grade Level, Subject, Week, Academic Year */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Academic Term *</label>
                        <select value={term} onChange={(e) => setTerm(e.target.value as TermValue)} className="input font-semibold text-[#364c83]">
                            {TERMS.map((t) => (
                                <option key={t} value={t}>{t}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Grade Level *</label>
                        <select value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)} className="input">
                            {GRADE_LEVELS.map((g) => (
                                <option key={g.value} value={g.value}>{g.label}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Subject *</label>
                        <select value={subject} onChange={(e) => setSubject(e.target.value)} className="input">
                            {subjectOptions.map((s) => (
                                <option key={s} value={s}>{s}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Week</label>
                        <select value={week} onChange={(e) => setWeek(e.target.value)} className="input">
                            {Array.from({ length: 14 }, (_, i) => `Week ${i + 1}`).map((w) => (
                                <option key={w} value={w}>{w}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Academic Year</label>
                        <input value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} placeholder="2026/2027" className="input" />
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Lesson Note Title *</label>
                        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Week 3: Fractions, Decimals & Percentages" className="input" />
                    </div>
                    <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Strand</label>
                        <input value={strand} onChange={(e) => setStrand(e.target.value)} placeholder="e.g. Number" className="input" />
                    </div>
                    <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Sub-Strand / Indicator</label>
                        <input value={indicator} onChange={(e) => setIndicator(e.target.value)} placeholder="e.g. B8.1.2.1.1" className="input" />
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <label className="block text-[11px] font-bold text-[#364c83] mb-1">
                            PDF Material {editingId ? '(Optional — upload to replace existing PDF)' : '* (.pdf only, max 12MB)'}
                        </label>
                        <input
                            required={!editingId}
                            type="file"
                            accept="application/pdf,.pdf"
                            onChange={handlePdfSelect}
                            className="input text-xs"
                        />
                        {fileName && (
                            <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 size={12} /> {fileName} {fileSize ? `(${fmtBytes(fileSize)})` : ''}
                            </span>
                        )}
                    </div>
                    <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Short Summary for Teachers</label>
                        <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Brief overview of what this PDF lesson note covers..." className="input" />
                    </div>
                </div>

                <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Optional Accompanying Teacher Notes</label>
                    <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={2} placeholder="Optional delivery notes or starter instructions..." className="input" />
                </div>

                <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                        View-only delivery: teachers can read this PDF in-portal during <strong>{term}</strong> only — downloading &amp; printing are disabled.
                    </span>
                    <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#364c83] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1f2d57] disabled:opacity-50"
                    >
                        {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                        {editingId ? 'Save Changes' : `Upload to ${term}`}
                    </button>
                </div>
            </form>

            {/* Filterable Termly Library */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-extrabold text-slate-900">
                        Uploaded Special Lesson Notes ({filteredNotes.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Search title, strand..."
                                className="input !pl-8 !py-1.5 !w-44 text-xs"
                            />
                        </div>
                        <select value={filterTerm} onChange={(e) => setFilterTerm(e.target.value as any)} className="input !w-auto !py-1.5 text-xs">
                            <option value="All">All 3 Terms</option>
                            {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                        <select value={filterLevel} onChange={(e) => setFilterLevel(e.target.value)} className="input !w-auto !py-1.5 text-xs">
                            <option value="All">All Grade Levels</option>
                            {GRADE_LEVELS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                        </select>
                        <select value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)} className="input !w-auto !py-1.5 text-xs">
                            <option value="All">All Subjects</option>
                            {subjectOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                    </div>
                </div>

                {loading ? (
                    <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                        <Loader2 size={16} className="animate-spin" /> Loading lesson notes...
                    </div>
                ) : filteredNotes.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                        No Special Lesson Notes match this filter yet. Use the upload form above to add PDF notes.
                    </div>
                ) : (
                    <div className="space-y-2.5">
                        {filteredNotes.map((n) => (
                            <div key={n.id} className="rounded-xl border border-slate-200 p-4 hover:border-indigo-300 transition">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="space-y-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="rounded-full bg-[#364c83] px-2.5 py-0.5 text-[10px] font-bold text-white">
                                                {n.term}
                                            </span>
                                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                                <GraduationCap size={11} /> {fmtLevel(n.gradeLevel)}
                                            </span>
                                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-[#364c83]">
                                                <BookOpen size={11} /> {n.subject}
                                            </span>
                                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                                {n.week} · {n.academicYear}
                                            </span>
                                            {n.hasPdf && (
                                                <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                                    PDF · View-Only
                                                </span>
                                            )}
                                        </div>
                                        <h4 className="text-sm font-extrabold text-slate-900">{n.title}</h4>
                                        <div className="text-[11px] text-slate-500">
                                            {n.attachmentName ? `File: ${n.attachmentName}${n.fileSize ? ` (${fmtBytes(n.fileSize)})` : ''}` : 'Text Note'}
                                            {n.strand ? ` · Strand: ${n.strand}` : ''}
                                            {n.indicator ? ` · Indicator: ${n.indicator}` : ''}
                                        </div>
                                        {n.summary && <p className="text-xs text-slate-600">{n.summary}</p>}
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => setPreviewNote(n)}
                                            className="inline-flex items-center gap-1 rounded-lg bg-[#364c83] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1f2d57]"
                                        >
                                            <FileText size={12} /> {n.hasPdf ? 'Preview PDF' : 'View Note'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => startEdit(n)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                        >
                                            <Pencil size={12} /> Edit
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(n)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                                        >
                                            <Trash2 size={12} /> Delete
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {/* Protected Preview Modal */}
            {previewNote && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 select-none print:hidden"
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <div className="w-full max-w-4xl rounded-2xl bg-white p-5 sm:p-6 shadow-2xl max-h-[92vh] flex flex-col gap-3">
                        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                            <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded-full bg-[#364c83] px-2 py-0.5 text-[10px] font-bold text-white">{previewNote.term}</span>
                                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                        {fmtLevel(previewNote.gradeLevel)} · {previewNote.subject}
                                    </span>
                                    <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                        Protected View-Only · Downloading Disabled
                                    </span>
                                </div>
                                <h3 className="mt-1 text-base font-extrabold text-slate-900">{previewNote.title}</h3>
                            </div>
                            <button type="button" onClick={() => setPreviewNote(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                                <X size={18} />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto space-y-3 text-xs">
                            {previewNote.hasPdf && (
                                <div className="relative rounded-xl border border-slate-300 bg-slate-100 overflow-hidden" style={{ height: '60vh' }}>
                                    <iframe
                                        title={previewNote.title}
                                        src={`/api/schoolhub/special-lessons/view?id=${encodeURIComponent(previewNote.id)}&token=${encodeURIComponent(authKey)}#toolbar=0&navpanes=0&scrollbar=1`}
                                        className="h-full w-full border-0"
                                    />
                                </div>
                            )}
                            {previewNote.content && (
                                <div className="whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-800">
                                    {previewNote.content}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
