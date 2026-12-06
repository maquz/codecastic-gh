import crypto from 'node:crypto';

export type SchoolHubRole = 'principal' | 'teacher' | 'student' | 'parent';

export function isSystemSuperAdmin(u: any): boolean {
    if (!u || typeof u !== 'object') return false;
    const em = String(u.email || '').trim().toLowerCase();
    const role = String(u.role || '').toLowerCase();
    const adminRole = String(u.adminRole || '').toLowerCase();
    return Boolean(
        em === 'anibrikamark@gmail.com' ||
        u.isSuperAdmin ||
        role === 'superadmin' ||
        adminRole === 'superadmin'
    );
}

function normalizeLevelKey(lvl: any): string {
    const s = String(lvl ?? '').trim().toUpperCase();
    if (!s) return '';
    const m = s.match(/^(?:BASIC\s*|B\s*)?([4-9])$/);
    if (m) return m[1];
    const shs = s.match(/^SHS\s*([1-3])$/);
    if (shs) return `SHS ${shs[1]}`;
    return s;
}

function normalizeTermKey(term: any): 'Term 1' | 'Term 2' | 'Term 3' {
    const s = String(term ?? '').trim().toLowerCase();
    if (s === '2' || s === 'term 2' || s === 'second term' || s === 'term2') return 'Term 2';
    if (s === '3' || s === 'term 3' || s === 'third term' || s === 'term3') return 'Term 3';
    return 'Term 1';
}

export function getSchoolHubRole(u: any): SchoolHubRole {
    if (!u || typeof u !== 'object') return 'student';
    const role = String(u.role || '').toLowerCase();
    const accountType = String(u.accountType || '').toLowerCase();
    const adminRole = String(u.adminRole || '').toLowerCase();
    if (
        role === 'school_admin' ||
        role === 'principal' ||
        role === 'admin' ||
        role === 'superadmin' ||
        accountType === 'school_admin' ||
        accountType === 'principal' ||
        adminRole === 'superadmin' ||
        adminRole === 'admin' ||
        Boolean(u.isSuperAdmin)
    ) {
        return 'principal';
    }
    if (
        role === 'teacher' ||
        accountType === 'teacher' ||
        Boolean(u.isTeacher) ||
        u.gradeLevel === 'TEACHER' ||
        Boolean(u.teacherCode) ||
        (Array.isArray(u.assignedSubjects) && u.assignedSubjects.length > 0)
    ) {
        return 'teacher';
    }
    if (role === 'parent' || accountType === 'parent') {
        return 'parent';
    }
    return 'student';
}

function calcGradeMetrics(caScore: number, examScore: number) {
    const ca = Math.max(0, Math.min(40, Number(caScore) || 0));
    const exam = Math.max(0, Math.min(60, Number(examScore) || 0));
    const total = Math.round((ca + exam) * 10) / 10;
    let letter = 'F';
    let gpa = 0.0;
    let remark = 'Needs Improvement';
    if (total >= 80) {
        letter = 'A';
        gpa = 4.0;
        remark = 'Excellent';
    } else if (total >= 70) {
        letter = 'B+';
        gpa = 3.5;
        remark = 'Very Good';
    } else if (total >= 60) {
        letter = 'B';
        gpa = 3.0;
        remark = 'Good';
    } else if (total >= 50) {
        letter = 'C';
        gpa = 2.0;
        remark = 'Credit';
    } else if (total >= 40) {
        letter = 'D';
        gpa = 1.0;
        remark = 'Pass';
    }
    return { caScore: ca, examScore: exam, total, percent: total, letter, gpa, remark };
}

function computeInvoiceStatus(totalAmount: number, amountPaid: number, dueDate?: string): 'Paid' | 'Partial' | 'Overdue' | 'Unpaid' {
    const paid = Number(amountPaid) || 0;
    const total = Number(totalAmount) || 0;
    if (total > 0 && paid >= total) return 'Paid';
    if (paid > 0 && paid < total) return 'Partial';
    if (dueDate) {
        const dueMs = Date.parse(dueDate);
        if (!Number.isNaN(dueMs) && dueMs < Date.now()) return 'Overdue';
    }
    return 'Unpaid';
}

function todayIso(): string {
    return new Date().toISOString().slice(0, 10);
}

export interface SchoolHubDeps {
    db: any;
    json: (data: any, status?: number) => any;
    error: (message: string, status?: number) => any;
    hashPassword: (pw: string) => string;
    publicUser: (u: any) => any;
    getUserByToken: (token: unknown) => Promise<any | null>;
    matchesSchool: (u: any, schoolId?: string, schoolCode?: string, schoolName?: string) => boolean;
    isSuperAdmin?: (code: unknown) => Promise<boolean>;
}

export function createSchoolHubRoutes(deps: SchoolHubDeps) {
    const { db, json, error, hashPassword, publicUser, getUserByToken, matchesSchool, isSuperAdmin: checkSuperAdminCode } = deps;

    async function checkSuperAdminAuth(tokenOrPasscode: unknown, user?: any | null): Promise<boolean> {
        if (user && isSystemSuperAdmin(user)) return true;
        if (checkSuperAdminCode && tokenOrPasscode) {
            return await checkSuperAdminCode(tokenOrPasscode);
        }
        return false;
    }

    async function getSchoolActiveTerm(user: any): Promise<'Term 1' | 'Term 2' | 'Term 3'> {
        const { items: schools } = await db.list('schools', { limit: 500 });
        const school = schools.find(
            (s: any) =>
                (user?.schoolId && s.id === user.schoolId) ||
                (user?.schoolCode && String(s.code || '').toUpperCase() === String(user.schoolCode || '').toUpperCase())
        );
        return normalizeTermKey(school?.activeTerm || 'Term 1');
    }

    async function requireAuth(b: any, allowedRoles?: SchoolHubRole[]) {
        const user = await getUserByToken(b?.token);
        if (!user) return { err: error('Not signed in. Please sign in to School Hub.', 401) };
        const hubRole = getSchoolHubRole(user);
        if (allowedRoles && !allowedRoles.includes(hubRole)) {
            return {
                err: error(
                    `Access denied. This action requires ${allowedRoles.join(' or ')} permissions.`,
                    403
                ),
            };
        }
        return { user, hubRole };
    }

    function getLinkedStudentIds(parentUser: any, allUsers: any[]): string[] {
        const explicit = Array.isArray(parentUser.linkedStudentIds)
            ? parentUser.linkedStudentIds.map((x: any) => String(x))
            : [];
        const pEmail = String(parentUser.email || '').trim().toLowerCase();
        const byGuardianEmail = allUsers
            .filter(
                (u: any) =>
                    getSchoolHubRole(u) === 'student' &&
                    pEmail &&
                    String(u.guardianEmail || '').trim().toLowerCase() === pEmail
            )
            .map((u: any) => String(u.id));
        return Array.from(new Set([...explicit, ...byGuardianEmail]));
    }

    function scopeSchoolUsers(allUsers: any[], currentUser: any): any[] {
        const sId = String(currentUser.schoolId || '');
        const sCode = String(currentUser.schoolCode || '');
        const sName = String(currentUser.schoolName || '');
        if (!sId && !sCode && !sName) return allUsers;
        return allUsers.filter((u: any) => matchesSchool(u, sId, sCode, sName));
    }

    function filterBySchool(items: any[], currentUser: any): any[] {
        const sId = String(currentUser.schoolId || '');
        const sCode = String(currentUser.schoolCode || '');
        if (!sId && !sCode) return items;
        return items.filter(
            (item: any) =>
                (sId && String(item.schoolId || '') === sId) ||
                (sCode && String(item.schoolCode || '').toUpperCase() === sCode.toUpperCase())
        );
    }

    return {
        /* ---------------------------------------------------------- */
        /* 0. School Registration & Demo School Bootstrap             */
        /* ---------------------------------------------------------- */
        'POST /api/school/register': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const name = String(b.schoolName || '').trim();
                let code = String(b.schoolCode || '').trim().toUpperCase();
                const region = String(b.region || 'Greater Accra').trim();
                const district = String(b.district || '').trim();
                const town = String(b.town || '').trim();
                const category = String(b.category || 'Combined').trim();
                const adminName = String(b.adminName || 'Principal').trim();
                const email = String(b.adminEmail || '').trim().toLowerCase();
                const password = String(b.adminPassword || '');

                if (!name) return error('School name is required', 400);
                if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    return error('Enter a valid administrator email address', 400);
                }
                if (password.length < 6) return error('Password must be at least 6 characters', 400);

                if (!code) {
                    const clean = name.replace(/[^A-Za-z0-9]/g, '');
                    const prefix = clean.slice(0, 4).toUpperCase() || 'SCH';
                    code = `${prefix}-${Math.floor(100 + Math.random() * 900)}`;
                }

                const { items: users } = await db.list('users', { limit: 10000 });
                if (users.some((u: any) => String(u.email || '').trim().toLowerCase() === email)) {
                    return error('An account with this email already exists. Please sign in.', 409);
                }

                const now = Date.now();
                const schoolId = crypto.randomUUID();
                const schoolRecord = {
                    id: schoolId,
                    name,
                    code,
                    region,
                    district,
                    town,
                    category,
                    adminEmail: email,
                    academicYear: '2026/2027',
                    activeTerm: 'Term 1',
                    motto: 'Excellence in Learning & Character',
                    createdAt: now,
                };
                await db.add('schools', [schoolRecord]);

                const adminId = crypto.randomUUID();
                const userRecord = {
                    id: adminId,
                    name: adminName,
                    email,
                    role: 'school_admin',
                    accountType: 'school_admin',
                    schoolId,
                    schoolName: name,
                    schoolCode: code,
                    gradeLevel: 8,
                    passwordPlain: password,
                    passwordHash: hashPassword(password),
                    createdAt: now,
                };
                await db.add('users', [userRecord]);

                const token = crypto.randomBytes(24).toString('hex');
                await db.add('sessions', [{ userId: adminId, token, createdAt: now }]);

                return json({ ok: true, token, school: schoolRecord, user: publicUser(userRecord) }, 201);
            },
        ],

        'POST /api/schoolhub/demo-bootstrap': [
            async () => {
                const { items: schools } = await db.list('schools', { limit: 500 });
                const { items: users } = await db.list('users', { limit: 10000 });
                const demoCode = 'CMA-2026';
                let school = schools.find((s: any) => String(s.code || '').toUpperCase() === demoCode);
                const now = Date.now();

                if (!school) {
                    school = {
                        id: 'school-demo-cma',
                        name: 'Codecastic Model Academy',
                        code: demoCode,
                        region: 'Greater Accra',
                        district: 'Accra Metropolitan',
                        town: 'Accra',
                        category: 'Basic',
                        adminEmail: 'principal@cma.edu.gh',
                        academicYear: '2026/2027',
                        activeTerm: 'Term 1',
                        motto: 'Innovating Today, Transforming Tomorrow',
                        phone: '+233 30 200 1234',
                        address: 'Independence Ave, Accra',
                        createdAt: now,
                    };
                    await db.add('schools', [school]);
                }

                const ensureUser = async (rec: any) => {
                    const existing = users.find(
                        (u: any) => String(u.email || '').trim().toLowerCase() === rec.email.toLowerCase()
                    );
                    if (existing) return existing;
                    await db.add('users', [rec]);
                    return rec;
                };

                const principal = await ensureUser({
                    id: 'demo-principal-1',
                    name: 'Dr. Kwame Mensah (Principal)',
                    email: 'principal@cma.edu.gh',
                    role: 'school_admin',
                    accountType: 'school_admin',
                    schoolId: school.id,
                    schoolName: school.name,
                    schoolCode: school.code,
                    gradeLevel: 8,
                    phone: '0244-100-001',
                    passwordPlain: 'Demo123#',
                    passwordHash: hashPassword('Demo123#'),
                    createdAt: now,
                });

                const teacher = await ensureUser({
                    id: 'demo-teacher-1',
                    name: 'Ms. Abena Osei',
                    email: 'teacher@cma.edu.gh',
                    role: 'teacher',
                    accountType: 'teacher',
                    isTeacher: true,
                    teacherCode: 'CMA-TCH-01',
                    schoolId: school.id,
                    schoolName: school.name,
                    schoolCode: school.code,
                    gradeLevel: 'TEACHER',
                    assignedSubjects: ['Mathematics', 'Computing', 'Science'],
                    assignedLevels: [7, 8, 9],
                    classSections: ['Basic 8A', 'Basic 9A'],
                    phone: '0244-200-002',
                    passwordPlain: 'Demo123#',
                    passwordHash: hashPassword('Demo123#'),
                    createdAt: now,
                });

                const student1 = await ensureUser({
                    id: 'demo-student-1',
                    name: 'Kofi Boateng',
                    email: 'student@cma.edu.gh',
                    studentCode: 'CMA-001',
                    role: 'student',
                    accountType: 'student',
                    schoolId: school.id,
                    schoolName: school.name,
                    schoolCode: school.code,
                    gradeLevel: 8,
                    classSection: 'Basic 8A',
                    gender: 'Male',
                    dob: '2012-05-14',
                    admissionDate: '2024-09-10',
                    guardianName: 'Mrs. Akosua Boateng',
                    guardianEmail: 'parent@cma.edu.gh',
                    guardianPhone: '0244-300-003',
                    medicalNotes: 'No known allergies. Mild asthma — inhaler kept in bag.',
                    emergencyContact: 'Mr. Yaw Boateng (0244-300-099)',
                    passwordPlain: 'Demo123#',
                    passwordHash: hashPassword('Demo123#'),
                    createdAt: now,
                });

                const student2 = await ensureUser({
                    id: 'demo-student-2',
                    name: 'Ama Boateng',
                    email: 'ama.student@cma.edu.gh',
                    studentCode: 'CMA-002',
                    role: 'student',
                    accountType: 'student',
                    schoolId: school.id,
                    schoolName: school.name,
                    schoolCode: school.code,
                    gradeLevel: 9,
                    classSection: 'Basic 9A',
                    gender: 'Female',
                    dob: '2011-08-22',
                    admissionDate: '2023-09-08',
                    guardianName: 'Mrs. Akosua Boateng',
                    guardianEmail: 'parent@cma.edu.gh',
                    guardianPhone: '0244-300-003',
                    medicalNotes: 'None',
                    emergencyContact: 'Mrs. Akosua Boateng (0244-300-003)',
                    passwordPlain: 'Demo123#',
                    passwordHash: hashPassword('Demo123#'),
                    createdAt: now,
                });

                const parent = await ensureUser({
                    id: 'demo-parent-1',
                    name: 'Mrs. Akosua Boateng',
                    email: 'parent@cma.edu.gh',
                    role: 'parent',
                    accountType: 'parent',
                    schoolId: school.id,
                    schoolName: school.name,
                    schoolCode: school.code,
                    phone: '0244-300-003',
                    linkedStudentIds: [student1.id, student2.id],
                    gradeLevel: 8,
                    passwordPlain: 'Demo123#',
                    passwordHash: hashPassword('Demo123#'),
                    createdAt: now,
                });

                // Seed sample timetable, grades, attendance, fees, materials, announcements if empty for demo school
                const { items: existingTT } = await db.list('schoolhub_timetable', { limit: 100 });
                if (!existingTT.some((t: any) => t.schoolId === school.id)) {
                    await db.add('schoolhub_timetable', [
                        { id: 'tt-1', schoolId: school.id, schoolCode: school.code, day: 'Monday', startTime: '08:00', endTime: '09:00', subject: 'Mathematics', classSection: 'Basic 8A', gradeLevel: 8, teacherId: teacher.id, teacherName: teacher.name, room: 'Room 102', createdAt: now },
                        { id: 'tt-2', schoolId: school.id, schoolCode: school.code, day: 'Monday', startTime: '09:15', endTime: '10:15', subject: 'Computing', classSection: 'Basic 8A', gradeLevel: 8, teacherId: teacher.id, teacherName: teacher.name, room: 'ICT Lab 1', createdAt: now },
                        { id: 'tt-3', schoolId: school.id, schoolCode: school.code, day: 'Tuesday', startTime: '08:00', endTime: '09:00', subject: 'Science', classSection: 'Basic 8A', gradeLevel: 8, teacherId: teacher.id, teacherName: teacher.name, room: 'Science Lab', createdAt: now },
                        { id: 'tt-4', schoolId: school.id, schoolCode: school.code, day: 'Wednesday', startTime: '10:30', endTime: '11:30', subject: 'Mathematics', classSection: 'Basic 9A', gradeLevel: 9, teacherId: teacher.id, teacherName: teacher.name, room: 'Room 201', createdAt: now },
                    ]);
                }

                const { items: existingGrades } = await db.list('schoolhub_grades', { limit: 100 });
                if (!existingGrades.some((g: any) => g.schoolId === school.id)) {
                    await db.add('schoolhub_grades', [
                        { id: 'grd-1', schoolId: school.id, schoolCode: school.code, studentId: student1.id, studentName: student1.name, classSection: 'Basic 8A', gradeLevel: 8, subject: 'Mathematics', term: 'Term 1', academicYear: '2026/2027', ...calcGradeMetrics(34, 51), teacherId: teacher.id, teacherName: teacher.name, comment: 'Strong analytical problem solving.', updatedAt: now },
                        { id: 'grd-2', schoolId: school.id, schoolCode: school.code, studentId: student1.id, studentName: student1.name, classSection: 'Basic 8A', gradeLevel: 8, subject: 'Computing', term: 'Term 1', academicYear: '2026/2027', ...calcGradeMetrics(37, 54), teacherId: teacher.id, teacherName: teacher.name, comment: 'Excellent practical coding skills.', updatedAt: now },
                        { id: 'grd-3', schoolId: school.id, schoolCode: school.code, studentId: student1.id, studentName: student1.name, classSection: 'Basic 8A', gradeLevel: 8, subject: 'Science', term: 'Term 1', academicYear: '2026/2027', ...calcGradeMetrics(29, 44), teacherId: teacher.id, teacherName: teacher.name, comment: 'Good lab participation.', updatedAt: now },
                        { id: 'grd-4', schoolId: school.id, schoolCode: school.code, studentId: student2.id, studentName: student2.name, classSection: 'Basic 9A', gradeLevel: 9, subject: 'Mathematics', term: 'Term 1', academicYear: '2026/2027', ...calcGradeMetrics(36, 52), teacherId: teacher.id, teacherName: teacher.name, comment: 'BECE distinction track.', updatedAt: now },
                    ]);
                }

                const { items: existingAtt } = await db.list('schoolhub_attendance', { limit: 100 });
                if (!existingAtt.some((a: any) => a.schoolId === school.id)) {
                    const today = todayIso();
                    await db.add('schoolhub_attendance', [
                        { id: 'att-1', schoolId: school.id, schoolCode: school.code, date: today, period: 'Full Day', studentId: student1.id, studentName: student1.name, classSection: 'Basic 8A', gradeLevel: 8, status: 'Present', note: '', markedBy: teacher.id, markedByName: teacher.name, createdAt: now },
                        { id: 'att-2', schoolId: school.id, schoolCode: school.code, date: today, period: 'Full Day', studentId: student2.id, studentName: student2.name, classSection: 'Basic 9A', gradeLevel: 9, status: 'Late', note: 'Arrived 10 mins after assembly', markedBy: teacher.id, markedByName: teacher.name, createdAt: now },
                    ]);
                }

                const { items: existingFees } = await db.list('schoolhub_fee_structures', { limit: 100 });
                if (!existingFees.some((f: any) => f.schoolId === school.id)) {
                    await db.add('schoolhub_fee_structures', [
                        { id: 'fs-1', schoolId: school.id, schoolCode: school.code, name: 'Term 1 Tuition Fee', category: 'Tuition', gradeLevel: 'All', term: 'Term 1', amount: 1200, currency: 'GHS', createdAt: now },
                        { id: 'fs-2', schoolId: school.id, schoolCode: school.code, name: 'ICT & Science Lab Levy', category: 'Lab', gradeLevel: 'All', term: 'Term 1', amount: 250, currency: 'GHS', createdAt: now },
                        { id: 'fs-3', schoolId: school.id, schoolCode: school.code, name: 'School Bus Transport', category: 'Transport', gradeLevel: 'All', term: 'Term 1', amount: 400, currency: 'GHS', createdAt: now },
                    ]);
                }

                const { items: existingInv } = await db.list('schoolhub_invoices', { limit: 100 });
                if (!existingInv.some((i: any) => i.schoolId === school.id)) {
                    await db.add('schoolhub_invoices', [
                        {
                            id: 'inv-1',
                            invoiceNumber: 'INV-2026-001',
                            schoolId: school.id,
                            schoolCode: school.code,
                            studentId: student1.id,
                            studentName: student1.name,
                            classSection: 'Basic 8A',
                            term: 'Term 1',
                            academicYear: '2026/2027',
                            items: [
                                { name: 'Term 1 Tuition Fee', category: 'Tuition', amount: 1200 },
                                { name: 'ICT & Science Lab Levy', category: 'Lab', amount: 250 },
                            ],
                            totalAmount: 1450,
                            amountPaid: 1000,
                            balance: 450,
                            status: 'Partial',
                            dueDate: '2026-12-20',
                            payments: [
                                {
                                    id: 'pay-1',
                                    receiptNumber: 'RCP-2026-001',
                                    amount: 1000,
                                    method: 'Mobile Money (MTN MoMo)',
                                    reference: 'MOMO-884120',
                                    paidAt: now - 86400000 * 3,
                                    recordedBy: principal.name,
                                },
                            ],
                            createdAt: now - 86400000 * 7,
                        },
                        {
                            id: 'inv-2',
                            invoiceNumber: 'INV-2026-002',
                            schoolId: school.id,
                            schoolCode: school.code,
                            studentId: student2.id,
                            studentName: student2.name,
                            classSection: 'Basic 9A',
                            term: 'Term 1',
                            academicYear: '2026/2027',
                            items: [
                                { name: 'Term 1 Tuition Fee', category: 'Tuition', amount: 1200 },
                                { name: 'ICT & Science Lab Levy', category: 'Lab', amount: 250 },
                            ],
                            totalAmount: 1450,
                            amountPaid: 1450,
                            balance: 0,
                            status: 'Paid',
                            dueDate: '2026-12-20',
                            payments: [
                                {
                                    id: 'pay-2',
                                    receiptNumber: 'RCP-2026-002',
                                    amount: 1450,
                                    method: 'Bank Transfer',
                                    reference: 'GCB-551903',
                                    paidAt: now - 86400000 * 2,
                                    recordedBy: principal.name,
                                },
                            ],
                            createdAt: now - 86400000 * 7,
                        },
                    ]);
                }

                const { items: existingMat } = await db.list('schoolhub_materials', { limit: 100 });
                if (!existingMat.some((m: any) => m.schoolId === school.id)) {
                    await db.add('schoolhub_materials', [
                        { id: 'mat-1', schoolId: school.id, schoolCode: school.code, type: 'material', title: 'Linear Equations & Algebraic Expressions Notes', subject: 'Mathematics', gradeLevel: 8, classSection: 'Basic 8A', description: 'Step-by-step worked examples for Term 1 midterm prep.', resourceUrl: 'https://codecasticgh.com/exams/basic', authorId: teacher.id, authorName: teacher.name, createdAt: now - 86400000 * 2 },
                        { id: 'mat-2', schoolId: school.id, schoolCode: school.code, type: 'assignment', title: 'Week 5 Computing Practical: HTML Tables & Forms', subject: 'Computing', gradeLevel: 8, classSection: 'Basic 8A', description: 'Build a simple student timetable page using HTML tables and submit your summary or link below.', dueDate: '2026-12-15', maxScore: 20, authorId: teacher.id, authorName: teacher.name, createdAt: now - 86400000 },
                    ]);
                }

                const { items: existingAnn } = await db.list('schoolhub_announcements', { limit: 100 });
                if (!existingAnn.some((a: any) => a.schoolId === school.id)) {
                    await db.add('schoolhub_announcements', [
                        { id: 'ann-1', schoolId: school.id, schoolCode: school.code, title: 'End of Term 1 Examinations Schedule', body: 'Term 1 examinations begin on December 14, 2026. Students are encouraged to practise daily inside ExamHub.', audience: 'All', priority: 'High', authorId: principal.id, authorName: principal.name, authorRole: 'Principal', createdAt: now - 86400000 },
                        { id: 'ann-2', schoolId: school.id, schoolCode: school.code, title: 'PTA Open Day & Report Card Review', body: 'Parents are invited to meet subject teachers on Friday at 2:00 PM in the Main Hall.', audience: 'Parents', priority: 'Normal', authorId: principal.id, authorName: principal.name, authorRole: 'Principal', createdAt: now - 43200000 },
                    ]);
                }

                const { items: existingMsg } = await db.list('schoolhub_messages', { limit: 100 });
                if (!existingMsg.some((m: any) => m.schoolId === school.id)) {
                    await db.add('schoolhub_messages', [
                        { id: 'msg-1', schoolId: school.id, schoolCode: school.code, senderId: teacher.id, senderName: teacher.name, senderRole: 'teacher', recipientId: parent.id, recipientName: parent.name, recipientRole: 'parent', subject: 'Kofi’s Mathematics Progress', body: 'Good afternoon Mrs. Boateng! Kofi performed very well in this week’s algebra quiz (85%). Keep encouraging him!', read: false, createdAt: now - 3600000 * 4 },
                    ]);
                }

                const { items: existingLessons } = await db.list('schoolhub_lessons', { limit: 100 });
                if (!existingLessons.some((l: any) => l.schoolId === school.id)) {
                    await db.add('schoolhub_lessons', [
                        {
                            id: 'les-1',
                            schoolId: school.id,
                            schoolCode: school.code,
                            week: 'Week 5',
                            term: 'Term 1',
                            academicYear: '2026/2027',
                            subject: 'Mathematics',
                            gradeLevel: 8,
                            classSection: 'Basic 8A',
                            strand: 'Algebra',
                            subStrand: 'Linear Equations & Inequalities',
                            indicator: 'B8.2.2.1.1 — Solve linear equations in one variable with rational coefficients',
                            topic: 'Solving Two-Step Linear Equations',
                            duration: '60 mins',
                            objectives: 'By the end of the lesson, learners will be able to balance and solve two-step linear equations and verify their solutions.',
                            tlms: 'Whiteboard, equation balance cards, NaCCA Basic 8 Mathematics textbook, worksheets',
                            activities: '1. Starter (10m): Mental arithmetic recap.\n2. Main Delivery (30m): Guided balance-method examples on board + pair practice.\n3. Plenary (10m): Exit ticket with 3 equations.',
                            assessment: 'Class exercise (5 questions) + peer verification.',
                            homework: 'Complete Exercise 4.2 questions 1–8 in workbook.',
                            status: 'Approved',
                            principalRemarks: 'Well-structured NaCCA-aligned lesson plan. Approved for delivery.',
                            teacherId: teacher.id,
                            teacherName: teacher.name,
                            createdAt: now - 86400000 * 2,
                            updatedAt: now - 86400000,
                        },
                        {
                            id: 'les-2',
                            schoolId: school.id,
                            schoolCode: school.code,
                            week: 'Week 6',
                            term: 'Term 1',
                            academicYear: '2026/2027',
                            subject: 'Computing',
                            gradeLevel: 8,
                            classSection: 'Basic 8A',
                            strand: 'Productivity Software',
                            subStrand: 'Web Technologies & HTML',
                            indicator: 'B8.3.1.1.2 — Create structured web pages using HTML tables and forms',
                            topic: 'Building Class Timetables with HTML Tables',
                            duration: '60 mins',
                            objectives: 'Learners will construct a 5-day school timetable using <table>, <tr>, <th>, and <td> tags.',
                            tlms: 'ICT Lab computers, projector, sample HTML starter file',
                            activities: '1. Recap basic HTML tags (10m).\n2. Live coding demo of table structure (20m).\n3. Hands-on lab building Basic 8A timetable (25m).\n4. Showcase & review (5m).',
                            assessment: 'Practical inspection of each student’s rendered table in browser.',
                            homework: 'Add CSS border styling and submit in Academics → Assignments.',
                            status: 'Submitted',
                            principalRemarks: '',
                            teacherId: teacher.id,
                            teacherName: teacher.name,
                            createdAt: now - 3600000 * 6,
                            updatedAt: now - 3600000 * 6,
                        },
                    ]);
                }

                // Ensure no public demo superadmin account ever exists
                const leftoverDemoSuper = users.find(
                    (u: any) => u.id === 'demo-superadmin-1' || String(u.email || '').toLowerCase() === 'superadmin@codecasticgh.com'
                );
                if (leftoverDemoSuper) {
                    await db.delete('users', [leftoverDemoSuper.id]);
                }

                const { items: existingSpecial } = await db.list('schoolhub_special_lessons', { limit: 100 });
                if (existingSpecial.length === 0) {
                    await db.add('schoolhub_special_lessons', [
                        {
                            id: 'sles-1',
                            title: 'NaCCA Mastery Pack: Linear Equations & Word Problems',
                            subject: 'Mathematics',
                            gradeLevel: 8,
                            week: 'Week 5',
                            term: 'Term 1',
                            strand: 'Algebra',
                            subStrand: 'Linear Equations',
                            indicator: 'B8.2.2.1.1',
                            summary: 'Curated Super Admin lesson guide with worked Ghanaian real-life word problems and differentiation tips.',
                            content: '1. Starter (10 mins): Quick warm-up with inverse operations.\n2. Core Concept (20 mins): Translating market & transport scenarios into two-step equations.\n3. Guided Practice (20 mins): Group problem-solving cards.\n4. Exit Check (10 mins): 3-question mini quiz with immediate feedback.',
                            attachmentName: '',
                            attachmentDataUrl: '',
                            uploadedBy: 'System Super Admin',
                            uploadedById: 'system',
                            createdAt: now - 86400000 * 2,
                            updatedAt: now - 86400000 * 2,
                        },
                        {
                            id: 'sles-2',
                            title: 'BECE Computing Lab Guide: HTML5 Tables, Forms & Semantics',
                            subject: 'Computing',
                            gradeLevel: 9,
                            week: 'Week 6',
                            term: 'Term 1',
                            strand: 'Productivity Software',
                            subStrand: 'Web Technologies',
                            indicator: 'B9.3.1.1.2',
                            summary: 'Special exam-focused lesson note for Basic 9 Computing teachers preparing BECE candidates.',
                            content: '1. Review semantic tags (<header>, <main>, <table>).\n2. Live demonstration of accessible form inputs.\n3. Common BECE theory questions on HTML attributes.\n4. Lab checklist for marking student pages.',
                            attachmentName: '',
                            attachmentDataUrl: '',
                            uploadedBy: 'System Super Admin',
                            uploadedById: 'system',
                            createdAt: now - 86400000,
                            updatedAt: now - 86400000,
                        },
                        {
                            id: 'sles-3',
                            title: 'WASSCE English Essay Structure & Comprehension Strategies',
                            subject: 'English',
                            gradeLevel: 'SHS 1',
                            week: 'Week 4',
                            term: 'Term 1',
                            strand: 'Writing & Composition',
                            subStrand: 'Formal & Argumentative Essays',
                            indicator: 'SHS1.1.2.1',
                            summary: 'Exclusive SHS 1 English teacher pack — only visible to registered SHS 1 English teachers.',
                            content: '1. Thesis statement construction.\n2. Paragraph cohesion and signposting.\n3. WAEC marking scheme breakdown (Content, Organization, Expression, Mechanical Accuracy).',
                            attachmentName: '',
                            attachmentDataUrl: '',
                            uploadedBy: 'System Super Admin',
                            uploadedById: 'system',
                            createdAt: now - 43200000,
                            updatedAt: now - 43200000,
                        },
                    ]);
                }

                return json({
                    ok: true,
                    school,
                    demoAccounts: [
                        { role: 'Principal / School Admin', email: 'principal@cma.edu.gh', password: 'Demo123#' },
                        { role: 'Teacher', email: 'teacher@cma.edu.gh', password: 'Demo123#' },
                        { role: 'Student', email: 'student@cma.edu.gh', password: 'Demo123#' },
                        { role: 'Parent', email: 'parent@cma.edu.gh', password: 'Demo123#' },
                    ],
                });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 1. Dashboard & Analytics (Role-Specific)                   */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/dashboard': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const [
                    { items: allUsers },
                    { items: schools },
                    { items: allAtt },
                    { items: allGrades },
                    { items: allInvoices },
                    { items: allMaterials },
                    { items: allAnnouncements },
                    { items: allMessages },
                    { items: allNotifications },
                    { items: allTimetable },
                ] = await Promise.all([
                    db.list('users', { limit: 10000 }),
                    db.list('schools', { limit: 500 }),
                    db.list('schoolhub_attendance', { limit: 10000 }),
                    db.list('schoolhub_grades', { limit: 10000 }),
                    db.list('schoolhub_invoices', { limit: 10000 }),
                    db.list('schoolhub_materials', { limit: 5000 }),
                    db.list('schoolhub_announcements', { limit: 1000 }),
                    db.list('schoolhub_messages', { limit: 5000 }),
                    db.list('schoolhub_notifications', { limit: 5000 }),
                    db.list('schoolhub_timetable', { limit: 2000 }),
                ]);

                const school =
                    schools.find(
                        (s: any) =>
                            (user.schoolId && s.id === user.schoolId) ||
                            (user.schoolCode && String(s.code || '').toUpperCase() === String(user.schoolCode || '').toUpperCase())
                    ) || null;

                const schoolUsers = scopeSchoolUsers(allUsers, user);
                const students = schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'student');
                const teachers = schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'teacher');
                const parents = schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'parent');

                const att = filterBySchool(allAtt, user);
                const grades = filterBySchool(allGrades, user);
                const invoices = filterBySchool(allInvoices, user);
                const materials = filterBySchool(allMaterials, user);
                const announcements = filterBySchool(allAnnouncements, user)
                    .sort((a: any, c: any) => (c.createdAt || 0) - (a.createdAt || 0));
                const timetable = filterBySchool(allTimetable, user);

                const today = todayIso();
                const todayAtt = att.filter((a: any) => a.date === today);
                const todayPresent = todayAtt.filter((a: any) => a.status === 'Present' || a.status === 'Late').length;
                const attendanceRate = todayAtt.length > 0 ? Math.round((todayPresent / todayAtt.length) * 100) : 100;

                const totalBilled = invoices.reduce((s: number, i: any) => s + (Number(i.totalAmount) || 0), 0);
                const totalCollected = invoices.reduce((s: number, i: any) => s + (Number(i.amountPaid) || 0), 0);
                const feeProgress = totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : 0;
                const overdueCount = invoices.filter((i: any) => computeInvoiceStatus(i.totalAmount, i.amountPaid, i.dueDate) === 'Overdue').length;

                const unreadMessages = allMessages.filter((m: any) => m.recipientId === user.id && !m.read).length;
                const myNotifications = allNotifications
                    .filter((n: any) => n.userId === user.id)
                    .sort((a: any, c: any) => (c.createdAt || 0) - (a.createdAt || 0));

                const visibleAnnouncements = announcements.filter((a: any) => {
                    const aud = String(a.audience || 'All').toLowerCase();
                    if (aud === 'all' || hubRole === 'principal') return true;
                    if (hubRole === 'teacher' && aud === 'teachers') return true;
                    if (hubRole === 'student' && aud === 'students') return true;
                    if (hubRole === 'parent' && aud === 'parents') return true;
                    return false;
                });

                let roleData: any = {};

                if (hubRole === 'principal') {
                    roleData = {
                        totalStudents: students.length,
                        totalTeachers: teachers.length,
                        totalParents: parents.length,
                        attendanceRate,
                        todayMarkedCount: todayAtt.length,
                        totalBilled,
                        totalCollected,
                        outstandingBalance: Math.max(0, totalBilled - totalCollected),
                        feeProgress,
                        overdueCount,
                        totalMaterials: materials.length,
                        totalGrades: grades.length,
                    };
                } else if (hubRole === 'teacher') {
                    const myTimetable = timetable.filter((t: any) => t.teacherId === user.id || (user.assignedSubjects || []).includes(t.subject));
                    const myMaterials = materials.filter((m: any) => m.authorId === user.id);
                    roleData = {
                        assignedSubjects: user.assignedSubjects || [],
                        assignedLevels: user.assignedLevels || [],
                        studentCount: students.length,
                        attendanceRate,
                        todayMarkedCount: todayAtt.length,
                        classesScheduled: myTimetable.length,
                        materialsShared: myMaterials.length,
                        unreadMessages,
                    };
                } else if (hubRole === 'student') {
                    const myAtt = att.filter((a: any) => a.studentId === user.id);
                    const myPresent = myAtt.filter((a: any) => a.status === 'Present' || a.status === 'Late').length;
                    const myGrades = grades.filter((g: any) => g.studentId === user.id);
                    const avgScore = myGrades.length > 0 ? Math.round(myGrades.reduce((s: number, g: any) => s + (Number(g.total) || 0), 0) / myGrades.length) : 0;
                    const gpa = myGrades.length > 0 ? Number((myGrades.reduce((s: number, g: any) => s + (Number(g.gpa) || 0), 0) / myGrades.length).toFixed(2)) : 0;
                    const myAssignments = materials.filter((m: any) => m.type === 'assignment');
                    roleData = {
                        attendanceRate: myAtt.length > 0 ? Math.round((myPresent / myAtt.length) * 100) : 100,
                        attendanceDays: myAtt.length,
                        avgScore,
                        gpa,
                        subjectsGraded: myGrades.length,
                        assignmentsCount: myAssignments.length,
                        materialsCount: materials.filter((m: any) => m.type !== 'assignment').length,
                        scheduleCount: timetable.length,
                    };
                } else if (hubRole === 'parent') {
                    const childIds = getLinkedStudentIds(user, schoolUsers);
                    const children = schoolUsers.filter((u: any) => childIds.includes(String(u.id)));
                    const childSummaries = children.map((child: any) => {
                        const cAtt = att.filter((a: any) => a.studentId === child.id);
                        const cPresent = cAtt.filter((a: any) => a.status === 'Present' || a.status === 'Late').length;
                        const cGrades = grades.filter((g: any) => g.studentId === child.id);
                        const avg = cGrades.length > 0 ? Math.round(cGrades.reduce((s: number, g: any) => s + (Number(g.total) || 0), 0) / cGrades.length) : 0;
                        const gpa = cGrades.length > 0 ? Number((cGrades.reduce((s: number, g: any) => s + (Number(g.gpa) || 0), 0) / cGrades.length).toFixed(2)) : 0;
                        const cInv = invoices.filter((i: any) => i.studentId === child.id);
                        const cBilled = cInv.reduce((s: number, i: any) => s + (Number(i.totalAmount) || 0), 0);
                        const cPaid = cInv.reduce((s: number, i: any) => s + (Number(i.amountPaid) || 0), 0);
                        return {
                            id: child.id,
                            name: child.name,
                            studentCode: child.studentCode || '',
                            gradeLevel: child.gradeLevel,
                            classSection: child.classSection || '',
                            attendanceRate: cAtt.length > 0 ? Math.round((cPresent / cAtt.length) * 100) : 100,
                            avgScore: avg,
                            gpa,
                            feeBalance: Math.max(0, cBilled - cPaid),
                            feeStatus: cBilled === 0 ? 'No Invoice' : cPaid >= cBilled ? 'Paid' : cPaid > 0 ? 'Partial' : 'Unpaid',
                        };
                    });
                    roleData = {
                        childrenCount: children.length,
                        children: childSummaries,
                        unreadAlerts: myNotifications.filter((n: any) => !n.read).length,
                        unreadMessages,
                    };
                }

                return json({
                    ok: true,
                    hubRole,
                    school,
                    metrics: roleData,
                    recentAnnouncements: visibleAnnouncements.slice(0, 5),
                    notifications: myNotifications.slice(0, 10),
                    unreadMessages,
                });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 2. School & Academic Year Setup (Principal Write)          */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/settings/save': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const { items: schools } = await db.list('schools', { limit: 500 });
                const school = schools.find((s: any) => s.id === user.schoolId);
                if (!school) return error('School record not found.', 404);

                const updated = await db.update('schools', school.id, {
                    ...school,
                    name: String(b.name ?? school.name).trim() || school.name,
                    category: String(b.category ?? school.category ?? 'Basic').trim(),
                    academicYear: String(b.academicYear ?? school.academicYear ?? '2026/2027').trim(),
                    activeTerm: String(b.activeTerm ?? school.activeTerm ?? 'Term 1').trim(),
                    motto: String(b.motto ?? school.motto ?? '').trim(),
                    phone: String(b.phone ?? school.phone ?? '').trim(),
                    address: String(b.address ?? school.address ?? '').trim(),
                    region: String(b.region ?? school.region ?? '').trim(),
                    district: String(b.district ?? school.district ?? '').trim(),
                    town: String(b.town ?? school.town ?? '').trim(),
                    updatedAt: Date.now(),
                });
                return json({ ok: true, school: updated });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 3. Student Information System (SIS) & Staff/Parents        */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/sis/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const schoolUsers = scopeSchoolUsers(allUsers, user);

                const sanitize = (u: any) => ({
                    ...publicUser(u),
                    phone: u.phone || '',
                    dob: u.dob || '',
                    address: u.address || '',
                    admissionDate: u.admissionDate || '',
                    guardianName: u.guardianName || '',
                    guardianEmail: u.guardianEmail || '',
                    guardianPhone: u.guardianPhone || '',
                    medicalNotes: u.medicalNotes || '',
                    emergencyContact: u.emergencyContact || '',
                    linkedStudentIds: Array.isArray(u.linkedStudentIds) ? u.linkedStudentIds : [],
                    classSections: Array.isArray(u.classSections) ? u.classSections : [],
                });

                if (hubRole === 'student') {
                    return json({
                        ok: true,
                        students: [sanitize(user)],
                        teachers: schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'teacher').map(sanitize),
                        parents: [],
                    });
                }

                if (hubRole === 'parent') {
                    const childIds = getLinkedStudentIds(user, schoolUsers);
                    return json({
                        ok: true,
                        students: schoolUsers.filter((u: any) => childIds.includes(String(u.id))).map(sanitize),
                        teachers: schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'teacher').map(sanitize),
                        parents: [sanitize(user)],
                    });
                }

                return json({
                    ok: true,
                    students: schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'student').map(sanitize),
                    teachers: schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'teacher').map(sanitize),
                    parents: schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'parent').map(sanitize),
                });
            },
        ],

        'POST /api/schoolhub/sis/admit-student': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const name = String(b.name || '').trim();
                if (!name) return error('Student full name is required', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const schoolUsers = scopeSchoolUsers(allUsers, user);
                const existingStudentCount = schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'student').length;

                const schoolCode = String(user.schoolCode || 'SCH').trim().toUpperCase();
                const studentId = crypto.randomUUID();
                const studentCode =
                    String(b.studentCode || '').trim() ||
                    `${schoolCode}-${String(existingStudentCount + 1).padStart(3, '0')}`;

                const rawEmail = String(b.email || '').trim().toLowerCase();
                const cleanSchool = schoolCode.toLowerCase().replace(/[^a-z0-9]/g, '') || 'sch';
                const email =
                    rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
                        ? rawEmail
                        : `${cleanSchool}.${studentId.slice(0, 6)}@student.codecasticgh.com`;

                const password = String(b.password || '').trim() || 'Student2026#';
                const gradeLevel = /^\d+$/.test(String(b.gradeLevel || '8'))
                    ? Number(b.gradeLevel)
                    : String(b.gradeLevel || 'SHS 1');
                const now = Date.now();

                const guardianEmail = String(b.guardianEmail || '').trim().toLowerCase();
                const guardianName = String(b.guardianName || '').trim();
                const guardianPhone = String(b.guardianPhone || '').trim();

                const studentRecord = {
                    id: studentId,
                    name,
                    email,
                    studentCode,
                    role: 'student',
                    accountType: 'student',
                    schoolId: user.schoolId || '',
                    schoolName: user.schoolName || '',
                    schoolCode,
                    gradeLevel,
                    classSection: String(b.classSection || '').trim() || `Basic ${gradeLevel}A`,
                    gender: String(b.gender || '').trim(),
                    dob: String(b.dob || '').trim(),
                    admissionDate: String(b.admissionDate || todayIso()).trim(),
                    guardianName,
                    guardianEmail,
                    guardianPhone,
                    medicalNotes: String(b.medicalNotes || '').trim(),
                    emergencyContact: String(b.emergencyContact || '').trim(),
                    passwordPlain: password,
                    passwordHash: hashPassword(password),
                    createdAt: now,
                };
                await db.add('users', [studentRecord]);

                // Auto-link or create parent account if guardianEmail is supplied
                let linkedParent: any = null;
                if (guardianEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
                    const existingParent = allUsers.find(
                        (u: any) => String(u.email || '').trim().toLowerCase() === guardianEmail
                    );
                    if (existingParent) {
                        const nextIds = Array.from(
                            new Set([...(Array.isArray(existingParent.linkedStudentIds) ? existingParent.linkedStudentIds : []), studentId])
                        );
                        linkedParent = await db.update('users', existingParent.id, {
                            ...existingParent,
                            linkedStudentIds: nextIds,
                        });
                    } else {
                        const parentPw = 'Parent2026#';
                        linkedParent = {
                            id: crypto.randomUUID(),
                            name: guardianName || `Parent of ${name}`,
                            email: guardianEmail,
                            role: 'parent',
                            accountType: 'parent',
                            schoolId: user.schoolId || '',
                            schoolName: user.schoolName || '',
                            schoolCode,
                            phone: guardianPhone,
                            linkedStudentIds: [studentId],
                            gradeLevel: 8,
                            passwordPlain: parentPw,
                            passwordHash: hashPassword(parentPw),
                            createdAt: now,
                        };
                        await db.add('users', [linkedParent]);
                    }
                }

                return json({ ok: true, student: studentRecord, parent: linkedParent ? publicUser(linkedParent) : null }, 201);
            },
        ],

        'POST /api/schoolhub/sis/update-student': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;

                const studentId = String(b.studentId || '').trim();
                if (!studentId) return error('Student ID is required', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const target = allUsers.find((u: any) => u.id === studentId);
                if (!target) return error('Student not found', 404);

                const updated = await db.update('users', studentId, {
                    ...target,
                    name: String(b.name ?? target.name).trim() || target.name,
                    classSection: String(b.classSection ?? target.classSection ?? '').trim(),
                    gradeLevel: b.gradeLevel !== undefined
                        ? (/^\d+$/.test(String(b.gradeLevel)) ? Number(b.gradeLevel) : String(b.gradeLevel))
                        : target.gradeLevel,
                    gender: String(b.gender ?? target.gender ?? '').trim(),
                    dob: String(b.dob ?? target.dob ?? '').trim(),
                    guardianName: String(b.guardianName ?? target.guardianName ?? '').trim(),
                    guardianEmail: String(b.guardianEmail ?? target.guardianEmail ?? '').trim().toLowerCase(),
                    guardianPhone: String(b.guardianPhone ?? target.guardianPhone ?? '').trim(),
                    medicalNotes: String(b.medicalNotes ?? target.medicalNotes ?? '').trim(),
                    emergencyContact: String(b.emergencyContact ?? target.emergencyContact ?? '').trim(),
                    updatedAt: Date.now(),
                });
                return json({ ok: true, student: updated });
            },
        ],

        'POST /api/schoolhub/sis/add-staff': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const name = String(b.name || '').trim();
                const email = String(b.email || '').trim().toLowerCase();
                if (!name) return error('Teacher full name is required', 400);
                if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error('Valid email is required', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                if (allUsers.some((u: any) => String(u.email || '').trim().toLowerCase() === email)) {
                    return error('An account with this email already exists', 409);
                }

                const password = String(b.password || '').trim() || 'Teacher2026#';
                const schoolCode = String(user.schoolCode || 'SCH').trim().toUpperCase();
                const teacherRecord = {
                    id: crypto.randomUUID(),
                    name,
                    email,
                    role: 'teacher',
                    accountType: 'teacher',
                    isTeacher: true,
                    teacherCode: `${schoolCode}-TCH-${Math.floor(10 + Math.random() * 89)}`,
                    schoolId: user.schoolId || '',
                    schoolName: user.schoolName || '',
                    schoolCode,
                    gradeLevel: 'TEACHER',
                    phone: String(b.phone || '').trim(),
                    assignedSubjects: Array.isArray(b.assignedSubjects) ? b.assignedSubjects : [],
                    assignedLevels: Array.isArray(b.assignedLevels) ? b.assignedLevels : [],
                    classSections: Array.isArray(b.classSections) ? b.classSections : [],
                    passwordPlain: password,
                    passwordHash: hashPassword(password),
                    createdAt: Date.now(),
                };
                await db.add('users', [teacherRecord]);
                return json({ ok: true, teacher: publicUser(teacherRecord) }, 201);
            },
        ],

        'POST /api/schoolhub/sis/add-parent': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const name = String(b.name || '').trim();
                const email = String(b.email || '').trim().toLowerCase();
                if (!name) return error('Parent full name is required', 400);
                if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error('Valid email is required', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                if (allUsers.some((u: any) => String(u.email || '').trim().toLowerCase() === email)) {
                    return error('An account with this email already exists', 409);
                }

                const password = String(b.password || '').trim() || 'Parent2026#';
                const linkedStudentIds = Array.isArray(b.linkedStudentIds) ? b.linkedStudentIds.map(String) : [];
                const parentRecord = {
                    id: crypto.randomUUID(),
                    name,
                    email,
                    role: 'parent',
                    accountType: 'parent',
                    schoolId: user.schoolId || '',
                    schoolName: user.schoolName || '',
                    schoolCode: user.schoolCode || '',
                    phone: String(b.phone || '').trim(),
                    linkedStudentIds,
                    gradeLevel: 8,
                    passwordPlain: password,
                    passwordHash: hashPassword(password),
                    createdAt: Date.now(),
                };
                await db.add('users', [parentRecord]);
                return json({ ok: true, parent: publicUser(parentRecord) }, 201);
            },
        ],

        /* ---------------------------------------------------------- */
        /* 4. Attendance Tracking & Automated Parent Notifications    */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/attendance/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items: allAtt } = await db.list('schoolhub_attendance', { limit: 10000 });
                let records = filterBySchool(allAtt, user);

                if (hubRole === 'student') {
                    records = records.filter((r: any) => r.studentId === user.id);
                } else if (hubRole === 'parent') {
                    const { items: allUsers } = await db.list('users', { limit: 10000 });
                    const childIds = getLinkedStudentIds(user, scopeSchoolUsers(allUsers, user));
                    records = records.filter((r: any) => childIds.includes(String(r.studentId)));
                }

                if (b.date) records = records.filter((r: any) => r.date === String(b.date));
                if (b.studentId) records = records.filter((r: any) => r.studentId === String(b.studentId));
                if (b.classSection && b.classSection !== 'all') {
                    records = records.filter((r: any) => String(r.classSection || '') === String(b.classSection));
                }

                records.sort((a: any, c: any) => String(c.date || '').localeCompare(String(a.date || '')) || (c.createdAt || 0) - (a.createdAt || 0));
                return json({ ok: true, records });
            },
        ],

        'POST /api/schoolhub/attendance/mark': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const date = String(b.date || todayIso()).trim();
                const period = String(b.period || 'Full Day').trim();
                const entries = Array.isArray(b.entries) ? b.entries : [];
                if (entries.length === 0) return error('No attendance entries provided', 400);

                const { items: allAtt } = await db.list('schoolhub_attendance', { limit: 10000 });
                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const schoolUsers = scopeSchoolUsers(allUsers, user);
                const parents = schoolUsers.filter((u: any) => getSchoolHubRole(u) === 'parent');

                const now = Date.now();
                let savedCount = 0;
                let notificationsSent = 0;

                for (const entry of entries) {
                    const studentId = String(entry.studentId || '').trim();
                    const status = ['Present', 'Absent', 'Late', 'Excused'].includes(entry.status) ? entry.status : 'Present';
                    const note = String(entry.note || '').trim();
                    const student = schoolUsers.find((u: any) => u.id === studentId);
                    if (!student) continue;

                    const existing = allAtt.find(
                        (a: any) => a.studentId === studentId && a.date === date && a.period === period
                    );
                    const rec = {
                        id: existing?.id || crypto.randomUUID(),
                        schoolId: user.schoolId || '',
                        schoolCode: user.schoolCode || '',
                        date,
                        period,
                        studentId,
                        studentName: student.name,
                        classSection: student.classSection || '',
                        gradeLevel: student.gradeLevel,
                        status,
                        note,
                        markedBy: user.id,
                        markedByName: user.name,
                        createdAt: existing?.createdAt || now,
                        updatedAt: now,
                    };

                    if (existing) {
                        await db.update('schoolhub_attendance', existing.id, rec);
                    } else {
                        await db.add('schoolhub_attendance', [rec]);
                    }
                    savedCount++;

                    // Automated parent notification for Absent or Late
                    if (status === 'Absent' || status === 'Late') {
                        const matchedParents = parents.filter((p: any) =>
                            getLinkedStudentIds(p, schoolUsers).includes(studentId)
                        );
                        for (const p of matchedParents) {
                            await db.add('schoolhub_notifications', [
                                {
                                    id: crypto.randomUUID(),
                                    schoolId: user.schoolId || '',
                                    schoolCode: user.schoolCode || '',
                                    userId: p.id,
                                    type: 'attendance',
                                    title: `Attendance Alert: ${student.name} marked ${status}`,
                                    message: `${student.name} (${student.classSection || ''}) was marked ${status} on ${date} (${period}) by ${user.name}.${note ? ` Note: ${note}` : ''}`,
                                    read: false,
                                    createdAt: now,
                                },
                            ]);
                            notificationsSent++;
                        }
                    }
                }

                return json({ ok: true, savedCount, notificationsSent });
            },
        ],

        'POST /api/schoolhub/notifications/read': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user } = auth;
                const { items } = await db.list('schoolhub_notifications', { limit: 5000 });
                const mine = items.filter((n: any) => n.userId === user.id && !n.read);
                for (const n of mine) {
                    await db.update('schoolhub_notifications', n.id, { ...n, read: true });
                }
                return json({ ok: true });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 5. Academics: Timetable, Gradebook, Materials & Assignments*/
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/timetable/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { items } = await db.list('schoolhub_timetable', { limit: 2000 });
                const list = filterBySchool(items, auth.user);
                return json({ ok: true, timetable: list });
            },
        ],

        'POST /api/schoolhub/timetable/save': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const day = String(b.day || 'Monday').trim();
                const startTime = String(b.startTime || '08:00').trim();
                const endTime = String(b.endTime || '09:00').trim();
                const subject = String(b.subject || '').trim();
                const classSection = String(b.classSection || '').trim();
                if (!subject || !classSection) return error('Subject and class/section are required', 400);

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    day,
                    startTime,
                    endTime,
                    subject,
                    classSection,
                    gradeLevel: b.gradeLevel || 8,
                    teacherId: b.teacherId || user.id,
                    teacherName: String(b.teacherName || user.name).trim(),
                    room: String(b.room || 'Classroom').trim(),
                    createdAt: Date.now(),
                };
                await db.add('schoolhub_timetable', [rec]);
                return json({ ok: true, entry: rec }, 201);
            },
        ],

        'POST /api/schoolhub/timetable/delete': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                if (!b.id) return error('Entry ID is required', 400);
                await db.delete('schoolhub_timetable', [String(b.id)]);
                return json({ ok: true });
            },
        ],

        'POST /api/schoolhub/grades/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items: allGrades } = await db.list('schoolhub_grades', { limit: 10000 });
                let list = filterBySchool(allGrades, user);

                if (hubRole === 'student') {
                    list = list.filter((g: any) => g.studentId === user.id);
                } else if (hubRole === 'parent') {
                    const { items: allUsers } = await db.list('users', { limit: 10000 });
                    const childIds = getLinkedStudentIds(user, scopeSchoolUsers(allUsers, user));
                    list = list.filter((g: any) => childIds.includes(String(g.studentId)));
                }

                if (b.studentId) list = list.filter((g: any) => g.studentId === String(b.studentId));
                if (b.term && b.term !== 'all') list = list.filter((g: any) => g.term === String(b.term));

                return json({ ok: true, grades: list });
            },
        ],

        'POST /api/schoolhub/grades/save': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const studentId = String(b.studentId || '').trim();
                const subject = String(b.subject || '').trim();
                const term = String(b.term || 'Term 1').trim();
                const academicYear = String(b.academicYear || '2026/2027').trim();
                if (!studentId || !subject) return error('Student and subject are required', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const student = allUsers.find((u: any) => u.id === studentId);
                if (!student) return error('Student not found', 404);

                const metrics = calcGradeMetrics(Number(b.caScore || 0), Number(b.examScore || 0));
                const { items: allGrades } = await db.list('schoolhub_grades', { limit: 10000 });
                const existing = allGrades.find(
                    (g: any) => g.studentId === studentId && g.subject === subject && g.term === term && g.academicYear === academicYear
                );

                const rec = {
                    id: existing?.id || crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    studentId,
                    studentName: student.name,
                    classSection: student.classSection || '',
                    gradeLevel: student.gradeLevel,
                    subject,
                    term,
                    academicYear,
                    ...metrics,
                    teacherId: user.id,
                    teacherName: user.name,
                    comment: String(b.comment || '').trim(),
                    updatedAt: Date.now(),
                };

                if (existing) {
                    await db.update('schoolhub_grades', existing.id, rec);
                } else {
                    await db.add('schoolhub_grades', [rec]);
                }

                return json({ ok: true, grade: rec });
            },
        ],

        'POST /api/schoolhub/materials/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { items: allMat } = await db.list('schoolhub_materials', { limit: 5000 });
                const { items: allSub } = await db.list('schoolhub_submissions', { limit: 10000 });
                const materials = filterBySchool(allMat, auth.user).sort((a: any, c: any) => (c.createdAt || 0) - (a.createdAt || 0));
                let submissions = filterBySchool(allSub, auth.user);
                if (auth.hubRole === 'student') {
                    submissions = submissions.filter((s: any) => s.studentId === auth.user.id);
                }
                return json({ ok: true, materials, submissions });
            },
        ],

        'POST /api/schoolhub/materials/add': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const title = String(b.title || '').trim();
                const subject = String(b.subject || '').trim();
                if (!title || !subject) return error('Title and subject are required', 400);

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    type: b.type === 'assignment' ? 'assignment' : 'material',
                    title,
                    subject,
                    gradeLevel: b.gradeLevel || 8,
                    classSection: String(b.classSection || 'All Classes').trim(),
                    description: String(b.description || '').trim(),
                    resourceUrl: String(b.resourceUrl || '').trim(),
                    dueDate: String(b.dueDate || '').trim(),
                    maxScore: Number(b.maxScore || 20),
                    authorId: user.id,
                    authorName: user.name,
                    createdAt: Date.now(),
                };
                await db.add('schoolhub_materials', [rec]);
                return json({ ok: true, material: rec }, 201);
            },
        ],

        'POST /api/schoolhub/materials/delete': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                if (!b.id) return error('ID is required', 400);
                await db.delete('schoolhub_materials', [String(b.id)]);
                return json({ ok: true });
            },
        ],

        'POST /api/schoolhub/assignments/submit': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['student']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const assignmentId = String(b.assignmentId || '').trim();
                const content = String(b.content || '').trim();
                if (!assignmentId || !content) return error('Assignment ID and submission response are required', 400);

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    assignmentId,
                    studentId: user.id,
                    studentName: user.name,
                    classSection: user.classSection || '',
                    content,
                    attachmentUrl: String(b.attachmentUrl || '').trim(),
                    score: null,
                    feedback: '',
                    submittedAt: Date.now(),
                };
                await db.add('schoolhub_submissions', [rec]);
                return json({ ok: true, submission: rec }, 201);
            },
        ],

        'POST /api/schoolhub/assignments/grade': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;

                const submissionId = String(b.submissionId || '').trim();
                const { items } = await db.list('schoolhub_submissions', { limit: 10000 });
                const sub = items.find((s: any) => s.id === submissionId);
                if (!sub) return error('Submission not found', 404);

                const updated = await db.update('schoolhub_submissions', submissionId, {
                    ...sub,
                    score: Number(b.score ?? 0),
                    feedback: String(b.feedback || '').trim(),
                    gradedBy: auth.user.name,
                    gradedAt: Date.now(),
                });
                return json({ ok: true, submission: updated });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 6. Fee & Finance Management (Strict RBAC: No Teachers)     */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/fees/overview': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'parent', 'student']);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items: allStructs } = await db.list('schoolhub_fee_structures', { limit: 2000 });
                const { items: allInv } = await db.list('schoolhub_invoices', { limit: 10000 });

                const structures = filterBySchool(allStructs, user);
                let invoices = filterBySchool(allInv, user).map((inv: any) => ({
                    ...inv,
                    status: computeInvoiceStatus(inv.totalAmount, inv.amountPaid, inv.dueDate),
                    balance: Math.max(0, (Number(inv.totalAmount) || 0) - (Number(inv.amountPaid) || 0)),
                }));

                if (hubRole === 'student') {
                    invoices = invoices.filter((i: any) => i.studentId === user.id);
                } else if (hubRole === 'parent') {
                    const { items: allUsers } = await db.list('users', { limit: 10000 });
                    const childIds = getLinkedStudentIds(user, scopeSchoolUsers(allUsers, user));
                    invoices = invoices.filter((i: any) => childIds.includes(String(i.studentId)));
                }

                invoices.sort((a: any, c: any) => (c.createdAt || 0) - (a.createdAt || 0));
                const totalBilled = invoices.reduce((s: number, i: any) => s + (Number(i.totalAmount) || 0), 0);
                const totalCollected = invoices.reduce((s: number, i: any) => s + (Number(i.amountPaid) || 0), 0);

                return json({
                    ok: true,
                    structures,
                    invoices,
                    summary: {
                        totalBilled,
                        totalCollected,
                        outstanding: Math.max(0, totalBilled - totalCollected),
                        paidCount: invoices.filter((i: any) => i.status === 'Paid').length,
                        partialCount: invoices.filter((i: any) => i.status === 'Partial').length,
                        overdueCount: invoices.filter((i: any) => i.status === 'Overdue').length,
                    },
                });
            },
        ],

        'POST /api/schoolhub/fees/structures/save': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const name = String(b.name || '').trim();
                const amount = Number(b.amount || 0);
                if (!name || amount <= 0) return error('Fee item name and valid positive amount are required', 400);

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    name,
                    category: String(b.category || 'Tuition').trim(),
                    gradeLevel: String(b.gradeLevel || 'All').trim(),
                    term: String(b.term || 'Term 1').trim(),
                    amount,
                    currency: 'GHS',
                    createdAt: Date.now(),
                };
                await db.add('schoolhub_fee_structures', [rec]);
                return json({ ok: true, structure: rec }, 201);
            },
        ],

        'POST /api/schoolhub/fees/invoices/generate': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const studentId = String(b.studentId || '').trim();
                const term = String(b.term || 'Term 1').trim();
                const academicYear = String(b.academicYear || '2026/2027').trim();
                const dueDate = String(b.dueDate || '').trim();
                const items = Array.isArray(b.items) ? b.items : [];
                if (!studentId || items.length === 0) return error('Select a student and at least one fee item', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const student = allUsers.find((u: any) => u.id === studentId);
                if (!student) return error('Student not found', 404);

                const totalAmount = items.reduce((s: number, it: any) => s + (Number(it.amount) || 0), 0);
                const now = Date.now();
                const invoice = {
                    id: crypto.randomUUID(),
                    invoiceNumber: `INV-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`,
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    studentId,
                    studentName: student.name,
                    classSection: student.classSection || '',
                    term,
                    academicYear,
                    items,
                    totalAmount,
                    amountPaid: 0,
                    balance: totalAmount,
                    status: computeInvoiceStatus(totalAmount, 0, dueDate),
                    dueDate,
                    payments: [],
                    createdAt: now,
                };
                await db.add('schoolhub_invoices', [invoice]);
                return json({ ok: true, invoice }, 201);
            },
        ],

        'POST /api/schoolhub/fees/payments/record': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const invoiceId = String(b.invoiceId || '').trim();
                const amount = Number(b.amount || 0);
                if (!invoiceId || amount <= 0) return error('Invoice and valid payment amount are required', 400);

                const { items: allInv } = await db.list('schoolhub_invoices', { limit: 10000 });
                const inv = allInv.find((i: any) => i.id === invoiceId);
                if (!inv) return error('Invoice not found', 404);

                const payment = {
                    id: crypto.randomUUID(),
                    receiptNumber: `RCP-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`,
                    amount,
                    method: String(b.method || 'Cash').trim(),
                    reference: String(b.reference || '').trim(),
                    paidAt: Date.now(),
                    recordedBy: user.name,
                };

                const nextPaid = (Number(inv.amountPaid) || 0) + amount;
                const nextBalance = Math.max(0, (Number(inv.totalAmount) || 0) - nextPaid);
                const nextStatus = computeInvoiceStatus(inv.totalAmount, nextPaid, inv.dueDate);

                const updated = await db.update('schoolhub_invoices', invoiceId, {
                    ...inv,
                    amountPaid: nextPaid,
                    balance: nextBalance,
                    status: nextStatus,
                    payments: [...(Array.isArray(inv.payments) ? inv.payments : []), payment],
                });

                return json({ ok: true, invoice: updated, receipt: payment });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 7. Communication Hub (Notice Board & Direct Messaging)     */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/announcements/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items } = await db.list('schoolhub_announcements', { limit: 1000 });
                const list = filterBySchool(items, user)
                    .filter((a: any) => {
                        const aud = String(a.audience || 'All').toLowerCase();
                        if (aud === 'all' || hubRole === 'principal') return true;
                        if (hubRole === 'teacher' && aud === 'teachers') return true;
                        if (hubRole === 'student' && aud === 'students') return true;
                        if (hubRole === 'parent' && aud === 'parents') return true;
                        return false;
                    })
                    .sort((a: any, c: any) => (c.createdAt || 0) - (a.createdAt || 0));

                return json({ ok: true, announcements: list });
            },
        ],

        'POST /api/schoolhub/announcements/create': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const title = String(b.title || '').trim();
                const body = String(b.body || '').trim();
                if (!title || !body) return error('Announcement title and message are required', 400);

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    title,
                    body,
                    audience: String(b.audience || 'All').trim(),
                    priority: String(b.priority || 'Normal').trim(),
                    authorId: user.id,
                    authorName: user.name,
                    authorRole: hubRole === 'principal' ? 'Principal' : 'Teacher',
                    createdAt: Date.now(),
                };
                await db.add('schoolhub_announcements', [rec]);
                return json({ ok: true, announcement: rec }, 201);
            },
        ],

        'POST /api/schoolhub/announcements/delete': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                if (!b.id) return error('Announcement ID is required', 400);
                await db.delete('schoolhub_announcements', [String(b.id)]);
                return json({ ok: true });
            },
        ],

        'POST /api/schoolhub/messages/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher', 'parent']);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items: allMsg } = await db.list('schoolhub_messages', { limit: 5000 });
                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const schoolUsers = scopeSchoolUsers(allUsers, user);

                const messages = allMsg
                    .filter((m: any) => m.senderId === user.id || m.recipientId === user.id)
                    .sort((a: any, c: any) => (c.createdAt || 0) - (a.createdAt || 0));

                // Mark incoming messages as read when opened
                for (const m of messages) {
                    if (m.recipientId === user.id && !m.read) {
                        await db.update('schoolhub_messages', m.id, { ...m, read: true });
                    }
                }

                const contacts = schoolUsers
                    .filter((u: any) => {
                        if (u.id === user.id) return false;
                        const r = getSchoolHubRole(u);
                        if (hubRole === 'principal') return r === 'teacher' || r === 'parent';
                        if (hubRole === 'teacher') return r === 'parent' || r === 'principal';
                        if (hubRole === 'parent') return r === 'teacher' || r === 'principal';
                        return false;
                    })
                    .map((u: any) => ({
                        id: u.id,
                        name: u.name,
                        email: u.email,
                        role: getSchoolHubRole(u),
                    }));

                return json({ ok: true, messages, contacts });
            },
        ],

        'POST /api/schoolhub/messages/send': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher', 'parent']);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const recipientId = String(b.recipientId || '').trim();
                const subject = String(b.subject || 'School Hub Message').trim();
                const body = String(b.body || '').trim();
                if (!recipientId || !body) return error('Recipient and message text are required', 400);

                const { items: allUsers } = await db.list('users', { limit: 10000 });
                const recipient = allUsers.find((u: any) => u.id === recipientId);
                if (!recipient) return error('Recipient not found', 404);

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    senderId: user.id,
                    senderName: user.name,
                    senderRole: hubRole,
                    recipientId: recipient.id,
                    recipientName: recipient.name,
                    recipientRole: getSchoolHubRole(recipient),
                    subject,
                    body,
                    read: false,
                    createdAt: Date.now(),
                };
                await db.add('schoolhub_messages', [rec]);
                return json({ ok: true, message: rec }, 201);
            },
        ],

        /* ---------------------------------------------------------- */
        /* 8. Lesson Hub (Weekly Lesson Plans, Notes & Approvals)     */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/lessons/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b);
                if (auth.err) return auth.err;
                const { user, hubRole } = auth;

                const { items } = await db.list('schoolhub_lessons', { limit: 5000 });
                let list = filterBySchool(items, user);

                if (hubRole === 'student') {
                    list = list.filter((l: any) => l.status === 'Approved' || l.status === 'Published');
                }

                list.sort((a: any, c: any) => (c.updatedAt || c.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
                return json({ ok: true, lessons: list });
            },
        ],

        'POST /api/schoolhub/lessons/save': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                const { user } = auth;

                const topic = String(b.topic || '').trim();
                const subject = String(b.subject || '').trim();
                if (!topic || !subject) return error('Lesson topic and subject are required', 400);

                const now = Date.now();
                const status = ['Draft', 'Submitted', 'Approved', 'Published'].includes(b.status) ? b.status : 'Submitted';

                if (b.id) {
                    const { items } = await db.list('schoolhub_lessons', { limit: 5000 });
                    const existing = items.find((l: any) => l.id === String(b.id));
                    if (!existing) return error('Lesson plan not found', 404);
                    const updated = await db.update('schoolhub_lessons', existing.id, {
                        ...existing,
                        week: String(b.week ?? existing.week ?? 'Week 1').trim(),
                        term: String(b.term ?? existing.term ?? 'Term 1').trim(),
                        academicYear: String(b.academicYear ?? existing.academicYear ?? '2026/2027').trim(),
                        subject,
                        gradeLevel: b.gradeLevel ?? existing.gradeLevel ?? 8,
                        classSection: String(b.classSection ?? existing.classSection ?? '').trim(),
                        strand: String(b.strand ?? existing.strand ?? '').trim(),
                        subStrand: String(b.subStrand ?? existing.subStrand ?? '').trim(),
                        indicator: String(b.indicator ?? existing.indicator ?? '').trim(),
                        topic,
                        duration: String(b.duration ?? existing.duration ?? '60 mins').trim(),
                        objectives: String(b.objectives ?? existing.objectives ?? '').trim(),
                        tlms: String(b.tlms ?? existing.tlms ?? '').trim(),
                        activities: String(b.activities ?? existing.activities ?? '').trim(),
                        assessment: String(b.assessment ?? existing.assessment ?? '').trim(),
                        homework: String(b.homework ?? existing.homework ?? '').trim(),
                        status,
                        updatedAt: now,
                    });
                    return json({ ok: true, lesson: updated });
                }

                const rec = {
                    id: crypto.randomUUID(),
                    schoolId: user.schoolId || '',
                    schoolCode: user.schoolCode || '',
                    week: String(b.week || 'Week 1').trim(),
                    term: String(b.term || 'Term 1').trim(),
                    academicYear: String(b.academicYear || '2026/2027').trim(),
                    subject,
                    gradeLevel: b.gradeLevel || 8,
                    classSection: String(b.classSection || 'Basic 8A').trim(),
                    strand: String(b.strand || '').trim(),
                    subStrand: String(b.subStrand || '').trim(),
                    indicator: String(b.indicator || '').trim(),
                    topic,
                    duration: String(b.duration || '60 mins').trim(),
                    objectives: String(b.objectives || '').trim(),
                    tlms: String(b.tlms || '').trim(),
                    activities: String(b.activities || '').trim(),
                    assessment: String(b.assessment || '').trim(),
                    homework: String(b.homework || '').trim(),
                    status,
                    principalRemarks: '',
                    teacherId: user.id,
                    teacherName: user.name,
                    createdAt: now,
                    updatedAt: now,
                };
                await db.add('schoolhub_lessons', [rec]);
                return json({ ok: true, lesson: rec }, 201);
            },
        ],

        'POST /api/schoolhub/lessons/approve': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal']);
                if (auth.err) return auth.err;
                const id = String(b.id || '').trim();
                if (!id) return error('Lesson ID is required', 400);
                const { items } = await db.list('schoolhub_lessons', { limit: 5000 });
                const existing = items.find((l: any) => l.id === id);
                if (!existing) return error('Lesson plan not found', 404);
                const nextStatus = b.status === 'Revision Requested' ? 'Revision Requested' : 'Approved';
                const updated = await db.update('schoolhub_lessons', id, {
                    ...existing,
                    status: nextStatus,
                    principalRemarks: String(b.principalRemarks || '').trim(),
                    approvedBy: auth.user.name,
                    updatedAt: Date.now(),
                });
                return json({ ok: true, lesson: updated });
            },
        ],

        'POST /api/schoolhub/lessons/delete': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const auth = await requireAuth(b, ['principal', 'teacher']);
                if (auth.err) return auth.err;
                if (!b.id) return error('Lesson ID is required', 400);
                await db.delete('schoolhub_lessons', [String(b.id)]);
                return json({ ok: true });
            },
        ],

        /* ---------------------------------------------------------- */
        /* 9. Super Admin Special Lesson Notes (Grade+Subject+Term)   */
        /* ---------------------------------------------------------- */
        'POST /api/schoolhub/special-lessons/list': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const authKey = b.token || b.passcode;
                const user = await getUserByToken(authKey);
                const isSuper = await checkSuperAdminAuth(authKey, user);

                if (!isSuper && !user) {
                    return error('Not signed in. Please sign in to access Special Lesson Notes.', 401);
                }

                const hubRole = user ? getSchoolHubRole(user) : 'student';
                if (!isSuper && hubRole !== 'teacher') {
                    return json({ ok: true, notes: [], isSuperAdmin: false, activeTerm: null });
                }

                const { items } = await db.list('schoolhub_special_lessons', { limit: 5000 });
                let notes = [...items];
                let activeTerm: 'Term 1' | 'Term 2' | 'Term 3' | null = null;

                if (!isSuper && user) {
                    // Strictly filter to teacher's registered subjects, grade levels, AND school's active academic term ONLY
                    activeTerm = await getSchoolActiveTerm(user);
                    const teacherSubjects = (Array.isArray(user.assignedSubjects) ? user.assignedSubjects : [])
                        .map((s: any) => String(s || '').trim().toLowerCase())
                        .filter(Boolean);
                    const teacherLevels = (Array.isArray(user.assignedLevels) ? user.assignedLevels : [])
                        .map((l: any) => normalizeLevelKey(l))
                        .filter(Boolean);

                    notes = notes.filter((n: any) => {
                        const nSubj = String(n.subject || '').trim().toLowerCase();
                        const nLvl = normalizeLevelKey(n.gradeLevel);
                        const nTerm = normalizeTermKey(n.term);
                        return teacherSubjects.includes(nSubj) && teacherLevels.includes(nLvl) && nTerm === activeTerm;
                    });
                }

                notes.sort((a: any, c: any) => (c.updatedAt || c.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

                const termCounts = { 'Term 1': 0, 'Term 2': 0, 'Term 3': 0 };
                for (const n of notes) {
                    const tk = normalizeTermKey(n.term);
                    termCounts[tk]++;
                }

                // Strip raw PDF bytes from JSON list so materials cannot be downloaded from API responses
                const safeNotes = notes.map((n: any) => ({
                    id: n.id,
                    title: n.title,
                    subject: n.subject,
                    gradeLevel: n.gradeLevel,
                    week: n.week || 'Week 1',
                    term: normalizeTermKey(n.term),
                    academicYear: n.academicYear || '2026/2027',
                    strand: n.strand || '',
                    subStrand: n.subStrand || '',
                    indicator: n.indicator || '',
                    summary: n.summary || '',
                    content: n.content || '',
                    attachmentName: n.attachmentName || '',
                    fileSize: n.fileSize || 0,
                    hasPdf: Boolean(n.attachmentDataUrl),
                    uploadedBy: n.uploadedBy || 'System Super Admin',
                    createdAt: n.createdAt,
                    updatedAt: n.updatedAt,
                }));

                return json({
                    ok: true,
                    notes: safeNotes,
                    termCounts,
                    activeTerm,
                    isSuperAdmin: isSuper,
                    assignedSubjects: Array.isArray(user?.assignedSubjects) ? user.assignedSubjects : [],
                    assignedLevels: Array.isArray(user?.assignedLevels) ? user.assignedLevels : [],
                });
            },
        ],

        'GET /api/schoolhub/special-lessons/view': [
            async (ctx: any) => {
                const authKey = String(ctx.query?.token || ctx.query?.passcode || '').trim();
                const id = String(ctx.query?.id || '').trim();
                if (!authKey || !id) return error('Missing auth token or note ID', 400);

                const user = await getUserByToken(authKey);
                const isSuper = await checkSuperAdminAuth(authKey, user);
                if (!isSuper && !user) return error('Not signed in', 401);

                const hubRole = user ? getSchoolHubRole(user) : 'student';
                if (!isSuper && hubRole !== 'teacher') {
                    return error('Access denied', 403);
                }

                const { items } = await db.list('schoolhub_special_lessons', { limit: 5000 });
                const note = items.find((n: any) => n.id === id);
                if (!note || !note.attachmentDataUrl) return error('PDF material not found', 404);

                if (!isSuper && user) {
                    const activeTerm = await getSchoolActiveTerm(user);
                    const teacherSubjects = (Array.isArray(user.assignedSubjects) ? user.assignedSubjects : [])
                        .map((s: any) => String(s || '').trim().toLowerCase())
                        .filter(Boolean);
                    const teacherLevels = (Array.isArray(user.assignedLevels) ? user.assignedLevels : [])
                        .map((l: any) => normalizeLevelKey(l))
                        .filter(Boolean);
                    const nSubj = String(note.subject || '').trim().toLowerCase();
                    const nLvl = normalizeLevelKey(note.gradeLevel);
                    const nTerm = normalizeTermKey(note.term);
                    if (!teacherSubjects.includes(nSubj) || !teacherLevels.includes(nLvl) || nTerm !== activeTerm) {
                        return error('Access denied. This PDF is outside your assigned subject, grade level, or active school term.', 403);
                    }
                }

                const dataUrl = String(note.attachmentDataUrl || '');
                const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
                const pdfBuf = Buffer.from(base64Part, 'base64');

                return {
                    status: 200,
                    body: {},
                    rawBuffer: pdfBuf,
                    contentType: 'application/pdf',
                    headers: {
                        'Content-Disposition': 'inline',
                        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
                        'X-Content-Type-Options': 'nosniff',
                    },
                };
            },
        ],

        'POST /api/schoolhub/special-lessons/save': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const authKey = b.token || b.passcode;
                const user = await getUserByToken(authKey);
                const isSuper = await checkSuperAdminAuth(authKey, user);

                if (!isSuper) {
                    return error('Access denied. Only System Super Admins can upload Special Lesson Notes.', 403);
                }

                const title = String(b.title || '').trim();
                const subject = String(b.subject || '').trim();
                const rawLevel = b.gradeLevel;
                const attachmentName = String(b.attachmentName || '').trim();
                const attachmentDataUrl = String(b.attachmentDataUrl || '').trim();
                if (!title || !subject || rawLevel === undefined || rawLevel === null || String(rawLevel).trim() === '') {
                    return error('Title, subject, and grade level are required', 400);
                }
                if (!attachmentDataUrl) {
                    return error('Please upload a PDF material file for this Special Lesson Note.', 400);
                }
                if (!attachmentDataUrl.startsWith('data:application/pdf') && !attachmentName.toLowerCase().endsWith('.pdf')) {
                    return error('Only PDF (.pdf) files are allowed for Special Lesson Notes.', 400);
                }

                const gradeLevel = /^\d+$/.test(String(rawLevel).trim())
                    ? Number(String(rawLevel).trim())
                    : String(rawLevel).trim();

                const now = Date.now();
                const rec = {
                    id: crypto.randomUUID(),
                    title,
                    subject,
                    gradeLevel,
                    week: String(b.week || 'Week 1').trim(),
                    term: normalizeTermKey(b.term),
                    academicYear: String(b.academicYear || '2026/2027').trim(),
                    strand: String(b.strand || '').trim(),
                    subStrand: String(b.subStrand || '').trim(),
                    indicator: String(b.indicator || '').trim(),
                    summary: String(b.summary || '').trim(),
                    content: String(b.content || '').trim(),
                    attachmentName: attachmentName || `${title.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`,
                    attachmentDataUrl,
                    fileSize: Number(b.fileSize || 0),
                    uploadedBy: user?.name || 'System Super Admin',
                    uploadedById: user?.id || 'superadmin',
                    createdAt: now,
                    updatedAt: now,
                };
                await db.add('schoolhub_special_lessons', [rec]);
                return json({ ok: true, note: { ...rec, attachmentDataUrl: undefined, hasPdf: true } }, 201);
            },
        ],

        'POST /api/schoolhub/special-lessons/update': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const authKey = b.token || b.passcode;
                const user = await getUserByToken(authKey);
                const isSuper = await checkSuperAdminAuth(authKey, user);

                if (!isSuper) {
                    return error('Access denied. Only System Super Admins can update Special Lesson Notes.', 403);
                }

                const id = String(b.id || '').trim();
                if (!id) return error('Note ID is required', 400);

                const { items } = await db.list('schoolhub_special_lessons', { limit: 5000 });
                const existing = items.find((n: any) => n.id === id);
                if (!existing) return error('Special Lesson Note not found', 404);

                const newAttachmentDataUrl = String(b.attachmentDataUrl || '').trim();
                const newAttachmentName = String(b.attachmentName || '').trim();
                if (newAttachmentDataUrl && !newAttachmentDataUrl.startsWith('data:application/pdf') && !newAttachmentName.toLowerCase().endsWith('.pdf')) {
                    return error('Only PDF (.pdf) files are allowed.', 400);
                }

                const rawLevel = b.gradeLevel !== undefined ? b.gradeLevel : existing.gradeLevel;
                const gradeLevel = /^\d+$/.test(String(rawLevel).trim())
                    ? Number(String(rawLevel).trim())
                    : String(rawLevel).trim();

                const updated = await db.update('schoolhub_special_lessons', id, {
                    ...existing,
                    title: String(b.title ?? existing.title).trim() || existing.title,
                    subject: String(b.subject ?? existing.subject).trim() || existing.subject,
                    gradeLevel,
                    week: String(b.week ?? existing.week ?? 'Week 1').trim(),
                    term: normalizeTermKey(b.term ?? existing.term),
                    academicYear: String(b.academicYear ?? existing.academicYear ?? '2026/2027').trim(),
                    strand: String(b.strand ?? existing.strand ?? '').trim(),
                    subStrand: String(b.subStrand ?? existing.subStrand ?? '').trim(),
                    indicator: String(b.indicator ?? existing.indicator ?? '').trim(),
                    summary: String(b.summary ?? existing.summary ?? '').trim(),
                    content: String(b.content ?? existing.content ?? '').trim(),
                    attachmentName: newAttachmentDataUrl ? (newAttachmentName || existing.attachmentName) : existing.attachmentName,
                    attachmentDataUrl: newAttachmentDataUrl || existing.attachmentDataUrl,
                    fileSize: newAttachmentDataUrl ? Number(b.fileSize || 0) : (existing.fileSize || 0),
                    updatedAt: Date.now(),
                });

                return json({ ok: true, note: { ...updated, attachmentDataUrl: undefined, hasPdf: Boolean(updated?.attachmentDataUrl) } });
            },
        ],

        'POST /api/schoolhub/special-lessons/delete': [
            async (ctx: any) => {
                const b = (ctx.body || {}) as any;
                const authKey = b.token || b.passcode;
                const user = await getUserByToken(authKey);
                const isSuper = await checkSuperAdminAuth(authKey, user);
                if (!isSuper) {
                    return error('Access denied. Only System Super Admins can delete Special Lesson Notes.', 403);
                }
                if (!b.id) return error('Note ID is required', 400);
                await db.delete('schoolhub_special_lessons', [String(b.id)]);
                return json({ ok: true });
            },
        ],
    };
}
