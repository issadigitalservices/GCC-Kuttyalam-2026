import { auth, db } from "./firebase-config.js";

import {
    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
    collection,
    doc,
    getDoc,
    getDocs,
    getDocFromCache,
    getDocsFromCache,
    setDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    writeBatch,
    runTransaction
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ==========================================
// GLOBAL VARIABLES
// ==========================================

const $ = id => document.getElementById(id);

let currentUser = null;
let isAdmin = false;

let members = [];
let contributions = [];
let pending = [];
let mahalluPayments = [];

let settings = {
    monthlyRate: 200,
    startYear: 2017,
    cashHolder: "Ahmed Bathisha"
};

const months = [
    "Jan", "Feb", "Mar", "Apr",
    "May", "Jun", "Jul", "Aug",
    "Sep", "Oct", "Nov", "Dec"
];

const currentYear = new Date().getFullYear();

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours soft cache per session
const cacheKey = uid => `gcc_cache_${uid}`;

const money = value =>
    "₹" + Number(value || 0).toLocaleString("en-IN", {
        maximumFractionDigits: 2
    });

const sum = (items, field = "amount") =>
    items.reduce((total, item) =>
        total + Number(item[field] || 0), 0);

const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);

function getMembershipId(member) {
    if (member?.membershipId != null && !Number.isNaN(Number(member.membershipId))) {
        return Number(member.membershipId);
    }
    const match = String(member?.id || "").match(/^m0*(\d+)$/i);
    if (match) {
        return 100 + Number(match[1]);
    }
    if (member?.order != null && Number(member.order) > 0) {
        return 100 + Number(member.order);
    }
    return null;
}

function memberIdLabel(memberOrId) {
    const member = typeof memberOrId === "string"
        ? members.find(m => m.id === memberOrId)
        : memberOrId;
    const mid = getMembershipId(member);
    return mid ? `#${mid}` : "—";
}

function memberName(id) {
    return members.find(m => m.id === id)?.name
        || "Unknown Member";
}

function toast(message) {
    $("toast").textContent = message;
    $("toast").classList.remove("hidden");

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => {
        $("toast").classList.add("hidden");
    }, 3500);
}

function requireAdmin() {
    if (!isAdmin) {
        throw new Error("Admin access required.");
    }
}

async function perform(action) {
    try {
        await action();
    } catch (error) {
        console.error(error);
        toast(error.message || "Operation failed.");
    }
}

function writeSessionCache(uid) {
    if (!uid) return;
    try {
        sessionStorage.setItem(cacheKey(uid), JSON.stringify({
            savedAt: Date.now(),
            isAdmin,
            members,
            contributions,
            pending,
            mahalluPayments,
            settings
        }));
    } catch (_) {
        // Ignore storage quota errors
    }
}

function readSessionCache(uid, allowExpired = false) {
    if (!uid) return null;
    try {
        const raw = sessionStorage.getItem(cacheKey(uid));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!allowExpired && Date.now() - Number(parsed.savedAt || 0) > CACHE_TTL_MS) {
            return null;
        }
        return parsed;
    } catch (_) {
        return null;
    }
}

function clearSessionCache(uid) {
    if (!uid) return;
    try {
        sessionStorage.removeItem(cacheKey(uid));
    } catch (_) {}
}

// ==========================================
// LOGIN & AUTHENTICATION
// ==========================================

$("loginForm").addEventListener("submit", async e => {

    e.preventDefault();

    $("loginBtn").disabled = true;
    $("loginBtn").textContent = "Signing in...";
    $("loginMessage").textContent = "";

    try {

        let loginEmail = $("email").value.trim();

        if (loginEmail.toLowerCase() === "gccktlm") {
            loginEmail = "gccktlm@example.com";
        }

        await signInWithEmailAndPassword(
            auth,
            loginEmail,
            $("password").value
        );

    } catch (error) {

        $("loginMessage").textContent =
            "Unable to sign in. Check email and password.";

        console.error(error);

    } finally {

        $("loginBtn").disabled = false;
        $("loginBtn").textContent = "Sign In";

    }
});

onAuthStateChanged(auth, async user => {

    $("app").classList.add("hidden");

    if (!user) {

        currentUser = null;
        isAdmin = false;

        members = [];
        contributions = [];
        pending = [];
        mahalluPayments = [];

        $("loginPage").classList.remove("hidden");
        return;
    }

    try {

        currentUser = user;

        const cachedSession = readSessionCache(user.uid, false);
        let usedSessionCache = false;

        if (cachedSession && Array.isArray(cachedSession.members)) {
            isAdmin = Boolean(cachedSession.isAdmin);
            members = cachedSession.members;
            contributions = cachedSession.contributions || [];
            pending = cachedSession.pending || [];
            mahalluPayments = cachedSession.mahalluPayments || [];
            settings = { ...settings, ...(cachedSession.settings || {}) };
            usedSessionCache = true;
        } else {
            const adminDoc = await getDoc(doc(db, "admins", user.uid));
            isAdmin = adminDoc.exists();

            if (!isAdmin) {
                const accessDoc = await getDoc(doc(db, "memberAccess", user.uid));
                if (!accessDoc.exists()) {
                    await signOut(auth);
                    $("loginMessage").textContent = "Your account is not approved.";
                    return;
                }
            }

            await loadAllData({ forceServer: false });
        }

        if (auth.currentUser?.uid !== user.uid) {
            return;
        }

        sortMembers();
        initializeYears();
        renderAll();

        $("userRole").textContent =
            isAdmin ? "Administrator" : "Member";

        document.querySelectorAll(".admin-only")
            .forEach(element => {
                element.classList.toggle("hidden", !isAdmin);
            });

        ensureRefreshButton();

        $("loginPage").classList.add("hidden");
        $("app").classList.remove("hidden");

        showPage("dashboard");

        if (usedSessionCache) {
            toast("Loaded from session cache (0 reads). Use Refresh in Admin to sync.");
        }

    } catch (error) {

        const fallback = readSessionCache(user.uid, true);
        if (fallback && Array.isArray(fallback.members)) {
            isAdmin = Boolean(fallback.isAdmin);
            members = fallback.members;
            contributions = fallback.contributions || [];
            pending = fallback.pending || [];
            mahalluPayments = fallback.mahalluPayments || [];
            settings = { ...settings, ...(fallback.settings || {}) };
            sortMembers();
            initializeYears();
            renderAll();
            $("userRole").textContent = isAdmin ? "Administrator (Cached)" : "Member (Cached)";
            document.querySelectorAll(".admin-only").forEach(el => el.classList.toggle("hidden", !isAdmin));
            ensureRefreshButton();
            $("loginPage").classList.add("hidden");
            $("app").classList.remove("hidden");
            showPage("dashboard");
            toast("Quota/network limit: showing cached data.");
            return;
        }

        console.error(error);
        await signOut(auth);
        $("loginMessage").textContent = "Unable to load account. Check Firebase rules or quota.";

    }
});

$("logoutBtn").addEventListener("click", async () => {

    closeModal();
    clearSessionCache(currentUser?.uid);
    await signOut(auth);

    $("loginForm").reset();
    $("loginMessage").textContent = "";

});

// ==========================================
// NAVIGATION
// ==========================================

document.querySelectorAll(".nav-btn")
    .forEach(button => {
        button.addEventListener("click", () => {
            showPage(button.dataset.page);
        });
    });

function showPage(page) {

    if (page === "admin" && !isAdmin) {
        return;
    }

    document.querySelectorAll(".page")
        .forEach(element => {
            element.classList.remove("active");
        });

    document.querySelectorAll(".nav-btn")
        .forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.page === page
            );
        });

    $(page).classList.add("active");

    const titles = {
        dashboard: "Dashboard",
        members: "Members",
        accounts: "Monthly Accounts",
        pending: "Pending List",
        payments: "Mahallu Payments",
        reports: "Reports",
        admin: "Administration"
    };

    $("pageTitle").textContent = titles[page];
    $("sidebar").classList.remove("open");

    if (page === "reports") {
        renderReport();
    }
}

$("menuBtn").addEventListener("click", () => {
    $("sidebar").classList.toggle("open");
});

// ==========================================
// FIRESTORE DATA (CACHE-FIRST)
// ==========================================

function sortMembers() {
    members.sort((a, b) =>
        (getMembershipId(a) ?? 999999) - (getMembershipId(b) ?? 999999) ||
        Number(a.order || 0) - Number(b.order || 0) ||
        String(a.name || "").localeCompare(String(b.name || ""))
    );
}

async function readCollection(name, forceServer = false) {
    if (!forceServer) {
        try {
            const cachedSnap = await getDocsFromCache(collection(db, name));
            if (!cachedSnap.empty) {
                return cachedSnap.docs.map(item => ({
                    ...item.data(),
                    id: item.id
                }));
            }
        } catch (_) {
            // Cache miss -> fall back to server
        }
    }

    const snapshot = await getDocs(collection(db, name));
    return snapshot.docs.map(item => ({
        ...item.data(),
        id: item.id
    }));
}

async function readGeneralSettings(forceServer = false) {
    const ref = doc(db, "settings", "general");
    if (!forceServer) {
        try {
            const cachedDoc = await getDocFromCache(ref);
            if (cachedDoc.exists()) {
                return cachedDoc.data();
            }
        } catch (_) {}
    }
    const snap = await getDoc(ref);
    return snap.exists() ? snap.data() : null;
}

async function loadAllData({ forceServer = false } = {}) {

    const result = await Promise.all([
        readCollection("members", forceServer),
        readCollection("contributions", forceServer),
        readCollection("pending", forceServer),
        readCollection("mahalluPayments", forceServer),
        readGeneralSettings(forceServer)
    ]);

    members = result[0];
    contributions = result[1];
    pending = result[2];
    mahalluPayments = result[3];

    if (result[4]) {
        settings = {
            ...settings,
            ...result[4]
        };
    }

    sortMembers();
    writeSessionCache(currentUser?.uid);
    initializeYears();
    renderAll();
}

function renderAll() {
    renderDashboard();
    renderMembers();
    renderAccounts();
    renderPending();
    renderPayments();
    renderReport();
}

// ==========================================
// YEAR FILTERS
// ==========================================

function initializeYears() {

    const years = [];

    const lastYear = Math.max(
        currentYear,
        2026,
        ...contributions.map(c => Number(c.year)),
        ...pending.map(p => Number(p.year))
    );

    for (let y = 2017; y <= lastYear; y++) {
        years.push(y);
    }

    ["accountsYear", "pendingYear", "reportYear"].forEach(id => {

        const element = $(id);
        const oldValue = element.value;

        element.innerHTML =
            id === "accountsYear"
                ? ""
                : '<option value="">All Years</option>';

        years.slice().reverse().forEach(year => {
            element.innerHTML += `<option value="${year}">${year}</option>`;
        });

        if ([...element.options].some(option => option.value === oldValue)) {
            element.value = oldValue;
        } else {
            element.value = id === "accountsYear" ? String(currentYear) : "";
        }

    });
}

// ==========================================
// DASHBOARD
// ==========================================

function getTotals() {
    const totalCollection = sum(contributions);
    const totalPaid = sum(mahalluPayments);
    const totalPending = sum(pending);

    const pendingMembers = new Set(
        pending.filter(p => Number(p.amount) > 0).map(p => p.memberId)
    ).size;

    return {
        totalCollection,
        totalPaid,
        totalPending,
        pendingMembers,
        cashBalance: totalCollection - totalPaid
    };
}

function getYearSummary(year) {
    return {
        collection: sum(contributions.filter(c => Number(c.year) === Number(year))),
        pending: sum(pending.filter(p => Number(p.year) === Number(year))),
        paid: sum(mahalluPayments.filter(p => Number(String(p.date || "").slice(0, 4)) === Number(year)))
    };
}

function renderDashboard() {
    const totals = getTotals();

    $("totalCollection").textContent = money(totals.totalCollection);
    $("totalPaid").textContent = money(totals.totalPaid);
    $("cashBalance").textContent = money(totals.cashBalance);
    $("totalPending").textContent = money(totals.totalPending);
    $("totalMembers").textContent = members.length;
    $("pendingMembers").textContent = totals.pendingMembers;

    const lastYear = Math.max(
        currentYear,
        2026,
        ...contributions.map(c => Number(c.year)),
        ...pending.map(p => Number(p.year))
    );

    let html = "";
    for (let year = 2017; year <= lastYear; year++) {
        const data = getYearSummary(year);
        html += `
            <tr>
                <td>${year}</td>
                <td>${money(data.collection)}</td>
                <td>${money(data.pending)}</td>
                <td>${money(data.paid)}</td>
            </tr>
        `;
    }

    html += `
        <tr>
            <th>Total</th>
            <th>${money(totals.totalCollection)}</th>
            <th>${money(totals.totalPending)}</th>
            <th>${money(totals.totalPaid)}</th>
        </tr>
    `;

    $("yearSummaryBody").innerHTML = html;
}

// ==========================================
// MEMBER DIRECTORY & CARD GENERATOR
// ==========================================

function getMemberStats(member) {
    const entries = contributions
        .filter(c => c.memberId === member.id)
        .sort((a, b) =>
            String(b.date || "").localeCompare(String(a.date || "")) ||
            (Number(b.year || 0) * 100 + Number(b.month || 0)) -
            (Number(a.year || 0) * 100 + Number(a.month || 0))
        );

    const totalPaid = sum(entries);

    const pendingTill2026 = sum(
        pending.filter(p => p.memberId === member.id && Number(p.year) <= 2026)
    );

    const last = entries[0];
    let lastAmount = "—";
    let lastDate = "No payments";

    if (last) {
        if (last.date) {
            const sameDateEntries = entries.filter(e => e.date === last.date);
            lastAmount = money(sum(sameDateEntries));
            lastDate = String(last.date).split("-").reverse().join("-");
        } else {
            lastAmount = money(last.amount);
            lastDate = `${months[(last.month || 1) - 1]} ${last.year}`;
        }
    }

    return { totalPaid, pendingTill2026, lastDate, lastAmount };
}

function renderMembers() {
    const search = $("memberSearch").value.trim().toLowerCase();
    const status = $("memberStatus").value;

    const filtered = members.filter(member => {
        const mid = String(getMembershipId(member) ?? "");
        const matchesSearch =
            !search ||
            String(member.name || "").toLowerCase().includes(search) ||
            mid.includes(search.replace(/^#/, ""));

        return matchesSearch && (!status || member.status === status);
    });

    $("membersBody").innerHTML = filtered.map(member => {
        const stats = getMemberStats(member);
        const midLabel = memberIdLabel(member);

        return `
            <tr>
                <td><strong>${escapeHTML(midLabel)}</strong></td>
                <td>${escapeHTML(member.name)}</td>
                <td>${escapeHTML(member.status)}</td>
                <td>${money(stats.totalPaid)}</td>
                <td>${money(stats.pendingTill2026)}</td>
                <td style="display:flex;gap:6px;flex-wrap:wrap">
                    <button data-action="memberCard" data-id="${escapeHTML(member.id)}">Card</button>
                    ${isAdmin ? `<button data-action="editMember" data-id="${escapeHTML(member.id)}">Edit</button>` : ""}
                </td>
            </tr>
        `;
    }).join("") || `<tr><td colspan="6">No members found.</td></tr>`;
}

$("memberSearch").addEventListener("input", renderMembers);
$("memberStatus").addEventListener("change", renderMembers);
$("addMemberBtn").addEventListener("click", () => memberForm());

function memberForm(id = null) {
    requireAdmin();

    const member = members.find(m => m.id === id);
    const currentMid = member ? getMembershipId(member) : null;

    openModal(
        member ? "Edit Member" : "Add Member",
        `
        <form id="memberForm">
            <label>GCC Membership ID (Starts at 101)</label>
            <input type="number" name="membershipId" min="101" step="1"
                placeholder="Auto-assigned starting 101" value="${escapeHTML(currentMid ?? "")}">

            <label>Member Name</label>
            <input name="name" required value="${escapeHTML(member?.name || "")}">

            <label>Status</label>
            <select name="status">
                ${["Active", "Exit", "Closed"].map(s => `
                    <option value="${s}" ${member?.status === s ? "selected" : ""}>${s}</option>
                `).join("")}
            </select>

            <label>Monthly Contribution</label>
            <input type="number" name="rate" min="0" step="0.01" required
                value="${Number(member?.monthlyRate ?? settings.monthlyRate)}">

            <label>Joining Date (if known)</label>
            <input type="date" name="joinDate" value="${escapeHTML(member?.joinDate || "")}">

            <label>Remarks</label>
            <input name="remarks" value="${escapeHTML(member?.remarks || "")}">

            <button type="submit">Save Member</button>
        </form>
        `
    );

    bindForm("memberForm", async form => {
        const name = form.get("name").trim().toUpperCase();
        if (!name) throw new Error("Enter member name.");

        const requestedIdRaw = form.get("membershipId").trim();
        const membershipId = requestedIdRaw ? Number(requestedIdRaw) : null;

        if (membershipId !== null && (!Number.isInteger(membershipId) || membershipId < 101)) {
            throw new Error("Membership ID must be an integer >= 101.");
        }

        const baseData = {
            name,
            status: form.get("status"),
            monthlyRate: Number(form.get("rate")),
            joinDate: form.get("joinDate"),
            remarks: form.get("remarks").trim()
        };

        if (member) {
            const finalMid = membershipId ?? currentMid ?? (100 + Number(member.order || 1));
            const updatedFields = {
                ...baseData,
                membershipId: finalMid,
                order: member.order ?? (finalMid - 100)
            };
            await updateDoc(doc(db, "members", id), updatedFields);
            members = members.map(m => m.id === id ? { ...m, ...updatedFields } : m);
        } else {
            const counterRef = doc(db, "counters", "members");
            const maxExistingId = Math.max(100, ...members.map(m => getMembershipId(m) || 0));
            let createdDoc = null;

            await runTransaction(db, async tx => {
                const snap = await tx.get(counterRef);
                const nextCounter = snap.exists() && Number(snap.data().nextId) >= 101
                    ? Number(snap.data().nextId)
                    : maxExistingId + 1;

                const assignedId = membershipId ?? nextCounter;
                const newDocRef = doc(collection(db, "members"));
                createdDoc = {
                    id: newDocRef.id,
                    ...baseData,
                    membershipId: assignedId,
                    order: assignedId - 100
                };

                tx.set(newDocRef, {
                    ...baseData,
                    membershipId: assignedId,
                    order: assignedId - 100
                });

                tx.set(counterRef, {
                    nextId: Math.max(nextCounter, assignedId + 1)
                }, { merge: true });
            });

            if (createdDoc) members.push(createdDoc);
        }

        await saved("Member saved successfully.");
    });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function openMemberCardModal(memberId, autoCaption = "") {
    const member = members.find(m => m.id === memberId);
    if (!member) return;

    const mid = getMembershipId(member);
    const gccIdText = mid ? `#${mid}` : member.id;
    const stats = getMemberStats(member);

    const shareCaption = autoCaption || (
        `*GCC KUTTYALAM KOOTAYMA*\n` +
        `GCC ID: ${gccIdText}\n` +
        `Name: ${member.name}\n` +
        `Total Paid: ${money(stats.totalPaid)}\n` +
        `Pending (Till Dec 2026): ${money(stats.pendingTill2026)}\n` +
        `Last Paid: ${stats.lastAmount} (${stats.lastDate})`
    );

    openModal(`Membership Card - ${escapeHTML(member.name)}`, `
        <canvas id="cardCanvas" width="1100" height="660"
            style="width:100%;border-radius:14px;border:1px solid #cbd5e1;background:#043c35"></canvas>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
            <button id="shareCardBtn" type="button" style="background:#16a34a">
                Share Card to WhatsApp
            </button>
            <button id="downloadCardBtn" type="button">
                Download Card PNG
            </button>
            <button id="copyCaptionBtn" type="button" style="background:#475569">
                Copy Text
            </button>
        </div>
    `);

    const canvas = $("cardCanvas");
    const ctx = canvas.getContext("2d");

    const bg = ctx.createLinearGradient(0, 0, 1100, 660);
    bg.addColorStop(0, "#032f2a");
    bg.addColorStop(0.55, "#075e54");
    bg.addColorStop(1, "#0b9380");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1100, 660);

    ctx.save();
    ctx.globalAlpha = 0.10;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(1030, 80, 190, 0, Math.PI * 2);
    ctx.arc(90, 590, 160, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = "#ffffff";
    drawRoundedRect(ctx, 34, 34, 1032, 592, 26);
    ctx.fill();

    const headerGrad = ctx.createLinearGradient(34, 34, 1066, 170);
    headerGrad.addColorStop(0, "#043c35");
    headerGrad.addColorStop(1, "#075e54");
    ctx.fillStyle = headerGrad;
    drawRoundedRect(ctx, 34, 34, 1032, 134, 26);
    ctx.fill();
    ctx.fillRect(34, 132, 1032, 36);

    ctx.fillStyle = "#d4af37";
    ctx.fillRect(34, 168, 1032, 6);

    ctx.fillStyle = "#e1f4ee";
    ctx.beginPath();
    ctx.arc(96, 100, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#06443e";
    ctx.font = "bold 22px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("GCC", 96, 108);
    ctx.textAlign = "left";

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText("GCC KUTTYALAM KOOTAYMA", 150, 94);
    ctx.fillStyle = "#d5eee8";
    ctx.font = "18px Arial, sans-serif";
    ctx.fillText("Official Member Statement Card  •  Since July 2017", 150, 128);

    ctx.fillStyle = "#fef9e7";
    drawRoundedRect(ctx, 765, 62, 268, 76, 16);
    ctx.fill();
    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = "#7c5800";
    ctx.font = "bold 14px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("GCC ID", 899, 89);
    ctx.fillStyle = "#043c35";
    ctx.font = "bold 32px Arial, sans-serif";
    ctx.fillText(gccIdText, 899, 125);
    ctx.textAlign = "left";

    ctx.save();
    ctx.globalAlpha = 0.035;
    ctx.fillStyle = "#075e54";
    ctx.font = "bold 96px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("GCC KUTTYALAM", 550, 415);
    ctx.restore();

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 40px Arial, sans-serif";
    ctx.fillText(member.name || "MEMBER", 72, 236, 760);

    const statusText = String(member.status || "ACTIVE").toUpperCase();
    const isActive = statusText === "ACTIVE";
    ctx.fillStyle = isActive ? "#dcfce7" : "#fee2e2";
    drawRoundedRect(ctx, 855, 200, 178, 46, 23);
    ctx.fill();
    ctx.fillStyle = isActive ? "#166534" : "#991b1b";
    ctx.font = "bold 18px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(statusText, 944, 230);
    ctx.textAlign = "left";

    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(72, 274);
    ctx.lineTo(1028, 274);
    ctx.stroke();

    const cards = [
        {
            title: "TOTAL PAID",
            value: money(stats.totalPaid),
            sub: "All recorded contributions",
            accent: "#16a34a",
            bg: "#f0fdf4",
            border: "#bbf7d0"
        },
        {
            title: "PENDING (TILL DEC 2026)",
            value: money(stats.pendingTill2026),
            sub: stats.pendingTill2026 > 0 ? "Outstanding balance" : "Cleared",
            accent: stats.pendingTill2026 > 0 ? "#dc2626" : "#075e54",
            bg: stats.pendingTill2026 > 0 ? "#fef2f2" : "#f0fdfa",
            border: stats.pendingTill2026 > 0 ? "#fecaca" : "#99f6e4"
        },
        {
            title: "LAST PAID",
            value: stats.lastAmount,
            sub: `Date: ${stats.lastDate}`,
            accent: "#0284c7",
            bg: "#f0f9ff",
            border: "#bae6fd"
        }
    ];

    cards.forEach((box, idx) => {
        const x = 72 + idx * 326;
        const y = 304;
        const w = 304;
        const h = 176;

        ctx.fillStyle = box.bg;
        drawRoundedRect(ctx, x, y, w, h, 18);
        ctx.fill();
        ctx.strokeStyle = box.border;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = box.accent;
        drawRoundedRect(ctx, x, y, 8, h, 4);
        ctx.fill();

        ctx.fillStyle = "#475569";
        ctx.font = "bold 16px Arial, sans-serif";
        ctx.fillText(box.title, x + 26, y + 42);

        ctx.fillStyle = box.accent;
        ctx.font = "bold 34px Arial, sans-serif";
        ctx.fillText(box.value, x + 26, y + 98, w - 46);

        ctx.fillStyle = "#64748b";
        ctx.font = "18px Arial, sans-serif";
        ctx.fillText(box.sub, x + 26, y + 144, w - 46);
    });

    ctx.fillStyle = "#f8fafc";
    drawRoundedRect(ctx, 72, 506, 956, 56, 12);
    ctx.fill();
    ctx.fillStyle = "#334155";
    ctx.font = "20px Arial, sans-serif";
    ctx.fillText(`Remarks: ${member.remarks || "—"}`, 92, 541, 916);

    ctx.fillStyle = "#64748b";
    ctx.font = "16px Arial, sans-serif";
    ctx.fillText(`Ref: ${member.id}`, 72, 598);
    ctx.textAlign = "right";
    ctx.fillText(`Generated: ${today()}`, 1028, 598);
    ctx.textAlign = "left";

    const safeName = String(member.name || "Member").trim().replace(/[^A-Za-z0-9_-]+/g, "_");
    const filename = `GCC-Card-${mid || member.id}-${safeName}.png`;

    $("downloadCardBtn").addEventListener("click", () => {
        const link = document.createElement("a");
        link.download = filename;
        link.href = canvas.toDataURL("image/png");
        link.click();
    });

    $("copyCaptionBtn").addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(shareCaption);
            toast("Card text copied!");
        } catch {
            toast("Unable to copy text.");
        }
    });

    $("shareCardBtn").addEventListener("click", () => {
        canvas.toBlob(async blob => {
            if (!blob) return;
            const file = new File([blob], filename, { type: "image/png" });

            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                try {
                    await navigator.share({
                        files: [file],
                        title: `GCC Card - ${member.name}`,
                        text: shareCaption
                    });
                    return;
                } catch (err) {
                    if (err?.name === "AbortError") return;
                }
            }

            const link = document.createElement("a");
            link.download = filename;
            link.href = canvas.toDataURL("image/png");
            link.click();

            try {
                await navigator.clipboard.writeText(shareCaption);
                toast("Image downloaded & text copied. Paste in WhatsApp group.");
            } catch {
                toast("Image downloaded. Share it in your WhatsApp group.");
            }
        }, "image/png");
    });
}

// ==========================================
// MONTHLY ACCOUNTS
// ==========================================

function renderAccounts() {
    const year = Number($("accountsYear").value);
    const search = $("accountsSearch").value.trim().toLowerCase();

    const filtered = members.filter(m => {
        const mid = String(getMembershipId(m) ?? "");
        return !search ||
            String(m.name || "").toLowerCase().includes(search) ||
            mid.includes(search.replace(/^#/, ""));
    });

    const yearEntries = contributions.filter(c => Number(c.year) === year);
    let html = "";

    filtered.forEach(member => {
        const entries = yearEntries.filter(c => c.memberId === member.id);
        const cells = months.map((month, index) => {
            const amount = sum(entries.filter(c => Number(c.month) === index + 1));
            return `<td>${amount ? money(amount) : "—"}</td>`;
        }).join("");

        html += `
            <tr>
                <td>
                    <strong>${escapeHTML(memberIdLabel(member))}</strong>
                    ${escapeHTML(member.name)}
                    ${isAdmin ? `<button data-action="memberEntries" data-id="${escapeHTML(member.id)}">Entries</button>` : ""}
                </td>
                ${cells}
                <td><strong>${money(sum(entries))}</strong></td>
            </tr>
        `;
    });

    const visibleIds = new Set(filtered.map(m => m.id));
    const visibleEntries = yearEntries.filter(c => visibleIds.has(c.memberId));

    html += `
        <tr>
            <th>Total</th>
            ${months.map((month, index) => `
                <th>${money(sum(visibleEntries.filter(c => Number(c.month) === index + 1)))}</th>
            `).join("")}
            <th>${money(sum(visibleEntries))}</th>
        </tr>
    `;

    $("accountsBody").innerHTML = html;
}

$("accountsYear").addEventListener("change", renderAccounts);
$("accountsSearch").addEventListener("input", renderAccounts);

function memberOptions(selected = "") {
    return members.map(member => `
        <option value="${escapeHTML(member.id)}" ${member.id === selected ? "selected" : ""}>
            ${escapeHTML(memberIdLabel(member))} - ${escapeHTML(member.name)}
        </option>
    `).join("");
}

$("addContributionBtn").addEventListener("click", () => contributionForm());

function contributionForm() {
    requireAdmin();

    if (!members.length) {
        toast("Add members first.");
        return;
    }

    const defaultYear = Number($("accountsYear").value || currentYear);

    openModal("Contribution Payment", `
        <form id="contributionForm">
            <label>Member</label>
            <select name="memberId" id="paymentMember" required>${memberOptions()}</select>

            <label>Contribution Year</label>
            <input type="number" name="year" id="paymentYear" min="2017" max="2100" required value="${defaultYear}">

            <label>From Month</label>
            <select name="fromMonth" id="paymentFromMonth">
                ${months.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("")}
            </select>

            <label>To Month</label>
            <select name="toMonth" id="paymentToMonth">
                ${months.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("")}
            </select>

            <label>Amount Per Month</label>
            <input type="number" name="amount" id="paymentRate" min="0.01" step="0.01" required
                value="${Number(members[0]?.monthlyRate ?? settings.monthlyRate)}">

            <label>Payment Date</label>
            <input type="date" name="date" required value="${today()}">

            <label>Reduce Existing Pending By (Auto-calculated)</label>
            <input type="number" name="reducePending" id="reducePendingInput" min="0" step="0.01" value="0" required>

            <p id="pendingHint" style="margin-bottom:15px;color:#64748b">
                Checking existing pending for selected member and year...
            </p>

            <label>Remarks</label>
            <input name="remarks">

            <button type="submit">Save Payment</button>
        </form>
    `);

    const memberEl = $("paymentMember");
    const yearEl = $("paymentYear");
    const fromEl = $("paymentFromMonth");
    const toEl = $("paymentToMonth");
    const rateEl = $("paymentRate");
    const reduceEl = $("reducePendingInput");
    const hintEl = $("pendingHint");

    function syncPendingReduction(updateRate = false) {
        const member = members.find(m => m.id === memberEl.value);
        if (updateRate) rateEl.value = member?.monthlyRate ?? settings.monthlyRate;

        const year = Number(yearEl.value);
        const from = Number(fromEl.value);
        const to = Number(toEl.value);
        const amount = Number(rateEl.value || 0);

        const monthsCount = to >= from ? (to - from + 1) : 0;
        const paymentTotal = Math.round(amount * monthsCount * 100) / 100;

        const existingDue = sum(
            pending.filter(p => p.memberId === memberEl.value && Number(p.year) === year)
        );

        const autoReduce = Math.max(0, Math.min(paymentTotal, existingDue));
        reduceEl.value = autoReduce;
        hintEl.textContent =
            `Pending for ${year}: ${money(existingDue)} • ` +
            `Payment total: ${money(paymentTotal)} • ` +
            `Auto-deducting: ${money(autoReduce)} (set 0 for advance/extra).`;
    }

    memberEl.addEventListener("change", () => syncPendingReduction(true));
    yearEl.addEventListener("input", () => syncPendingReduction(false));
    fromEl.addEventListener("change", () => syncPendingReduction(false));
    toEl.addEventListener("change", () => syncPendingReduction(false));
    rateEl.addEventListener("input", () => syncPendingReduction(false));
    syncPendingReduction(false);

    bindForm("contributionForm", async form => {
        const memberId = form.get("memberId");
        const year = Number(form.get("year"));
        const from = Number(form.get("fromMonth"));
        const to = Number(form.get("toMonth"));
        const amount = Number(form.get("amount"));
        const reduction = Number(form.get("reducePending"));
        const date = form.get("date");
        const remarks = form.get("remarks");

        if (to < from) throw new Error("Invalid month range.");
        if (year === 2017 && from < 7) throw new Error("Accounts started in July 2017.");

        const total = amount * (to - from + 1);
        if (reduction < 0 || reduction > total) throw new Error("Invalid pending reduction.");

        const duplicate = contributions.some(c =>
            c.memberId === memberId && Number(c.year) === year &&
            Number(c.month) >= from && Number(c.month) <= to
        );

        if (duplicate && !confirm("Some selected months already contain payments. Add additional payment?")) {
            return;
        }

        const pendingId = `${memberId}_${year}`;
        const pendingRef = doc(db, "pending", pendingId);
        const entryRefs = [];

        for (let month = from; month <= to; month++) {
            entryRefs.push({ month, ref: doc(collection(db, "contributions")) });
        }

        let newPendingAmount = null;

        await runTransaction(db, async transaction => {
            let due = 0;

            if (reduction > 0) {
                const snapshot = await transaction.get(pendingRef);
                due = snapshot.exists() ? Number(snapshot.data().amount) : 0;
                if (reduction > due) throw new Error("Reduction exceeds existing pending.");
            }

            entryRefs.forEach(({ month, ref }, index) => {
                const allocatedReduction = Math.min(amount, Math.max(0, reduction - index * amount));
                transaction.set(ref, {
                    memberId, year, month, amount, date, remarks,
                    pendingReduction: allocatedReduction
                });
            });

            if (reduction > 0) {
                newPendingAmount = Math.round((due - reduction) * 100) / 100;
                transaction.set(pendingRef, { memberId, year, amount: newPendingAmount }, { merge: true });
            }
        });

        entryRefs.forEach(({ month, ref }, index) => {
            const allocatedReduction = Math.min(amount, Math.max(0, reduction - index * amount));
            contributions.push({
                id: ref.id, memberId, year, month, amount, date, remarks,
                pendingReduction: allocatedReduction
            });
        });

        if (reduction > 0 && newPendingAmount !== null) {
            const idx = pending.findIndex(p => p.id === pendingId);
            if (idx >= 0) pending[idx] = { ...pending[idx], amount: newPendingAmount };
            else pending.push({ id: pendingId, memberId, year, amount: newPendingAmount });
        }

        await saved("Payment saved and pending updated.");
        openMemberCardModal(memberId);
    });
}

function showMemberEntries(memberId) {
    requireAdmin();

    const year = Number($("accountsYear").value);
    const entries = contributions
        .filter(c => c.memberId === memberId && Number(c.year) === year)
        .sort((a, b) => a.month - b.month);

    openModal(
        `${memberIdLabel(memberId)} ${memberName(memberId)} - ${year}`,
        `
        <div class="table-wrap">
            <table>
                <thead>
                    <tr><th>Month</th><th>Amount</th><th>Action</th></tr>
                </thead>
                <tbody>
                    ${entries.map(entry => `
                        <tr>
                            <td>${months[entry.month - 1]}</td>
                            <td>${money(entry.amount)}</td>
                            <td>
                                <button data-action="deleteContribution" data-id="${escapeHTML(entry.id)}">Delete</button>
                            </td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>
        <p style="margin-top:15px">
            To correct an entry, delete it and enter the correct payment again.
        </p>
        `
    );
}

async function deleteContribution(id) {
    requireAdmin();
    if (!confirm("Delete this payment entry?")) return;

    let deletedMeta = null;
    let restoredAmount = null;

    await runTransaction(db, async transaction => {
        const entryRef = doc(db, "contributions", id);
        const snapshot = await transaction.get(entryRef);
        if (!snapshot.exists()) return;

        const entry = snapshot.data();
        deletedMeta = entry;
        const reduction = Number(entry.pendingReduction || 0);

        if (reduction > 0) {
            const pendingRef = doc(db, "pending", `${entry.memberId}_${entry.year}`);
            const dueDoc = await transaction.get(pendingRef);
            const due = dueDoc.exists() ? Number(dueDoc.data().amount) : 0;
            restoredAmount = Math.round((due + reduction) * 100) / 100;
            transaction.set(pendingRef, {
                memberId: entry.memberId,
                year: entry.year,
                amount: restoredAmount
            }, { merge: true });
        }

        transaction.delete(entryRef);
    });

    contributions = contributions.filter(c => c.id !== id);
    if (deletedMeta && restoredAmount !== null) {
        const pendingId = `${deletedMeta.memberId}_${deletedMeta.year}`;
        const idx = pending.findIndex(p => p.id === pendingId);
        if (idx >= 0) pending[idx] = { ...pending[idx], amount: restoredAmount };
    }

    await saved("Payment deleted.");
}

// ==========================================
// PENDING LIST
// ==========================================

function getFilteredPending() {
    const year = $("pendingYear").value;
    const search = $("pendingSearch").value.trim().toLowerCase();

    return pending.filter(p => {
        const member = members.find(m => m.id === p.memberId);
        const mid = String(getMembershipId(member) ?? "");
        const matchesSearch =
            !search ||
            memberName(p.memberId).toLowerCase().includes(search) ||
            mid.includes(search.replace(/^#/, ""));

        return Number(p.amount) > 0 && (!year || Number(p.year) === Number(year)) && matchesSearch;
    });
}

function renderPending() {
    const entries = getFilteredPending();
    const grouped = new Map();

    entries.forEach(entry => {
        const key = entry.memberId;
        if (!grouped.has(key)) grouped.set(key, { memberId: key, amount: 0, years: [] });
        const item = grouped.get(key);
        item.amount += Number(entry.amount);
        item.years.push(entry.year);
    });

    const rows = [...grouped.values()].sort((a, b) => b.amount - a.amount);

    $("pendingBody").innerHTML = rows.map(item => `
        <tr>
            <td><strong>${escapeHTML(memberIdLabel(item.memberId))}</strong></td>
            <td>${escapeHTML(memberName(item.memberId))}</td>
            <td>${item.years.sort((a, b) => a - b).join(", ")}</td>
            <td>${money(item.amount)}</td>
            <td><button data-action="pendingDetails" data-id="${escapeHTML(item.memberId)}">Details</button></td>
        </tr>
    `).join("") + `
        <tr>
            <th colspan="3">Total Pending</th>
            <th>${money(sum(rows))}</th>
            <th></th>
        </tr>
    `;

    if (isAdmin && !$("addPendingBtn")) {
        const button = document.createElement("button");
        button.id = "addPendingBtn";
        button.className = "admin-only";
        button.textContent = "+ Set Pending";
        button.addEventListener("click", () => pendingForm());
        $("exportPendingBtn").after(button);
    }
}

$("pendingSearch").addEventListener("input", renderPending);
$("pendingYear").addEventListener("change", renderPending);

function pendingDetails(memberId) {
    const entries = pending
        .filter(p => p.memberId === memberId && Number(p.amount) > 0)
        .sort((a, b) => a.year - b.year);

    openModal(`${memberIdLabel(memberId)} ${memberName(memberId)}`, `
        <div class="table-wrap">
            <table>
                <thead>
                    <tr><th>Year</th><th>Pending</th>${isAdmin ? "<th>Action</th>" : ""}</tr>
                </thead>
                <tbody>
                    ${entries.map(p => `
                        <tr>
                            <td>${p.year}</td>
                            <td>${money(p.amount)}</td>
                            ${isAdmin ? `<td><button data-action="editPending" data-id="${escapeHTML(p.id)}">Edit</button></td>` : ""}
                        </tr>
                    `).join("")}
                    <tr>
                        <th>Total</th>
                        <th>${money(sum(entries))}</th>
                        ${isAdmin ? "<th></th>" : ""}
                    </tr>
                </tbody>
            </table>
        </div>
    `);
}

function pendingForm(id = null) {
    requireAdmin();
    if (!members.length) {
        toast("Add members first.");
        return;
    }

    const entry = pending.find(p => p.id === id);

    openModal("Set Outstanding Balance", `
        <form id="pendingForm">
            <label>Member</label>
            <select name="memberId" ${entry ? "disabled" : ""}>${memberOptions(entry?.memberId)}</select>

            <label>Year</label>
            <input type="number" name="year" min="2017" max="2100" required ${entry ? "readonly" : ""}
                value="${Number(entry?.year || currentYear)}">

            <label>Total Pending for Selected Year</label>
            <input type="number" name="amount" min="0" step="0.01" required value="${Number(entry?.amount || 0)}">

            <p style="margin-bottom:15px;color:#64748b">
                This replaces the outstanding balance for the selected member and year.
            </p>

            <button type="submit">Save Pending</button>
        </form>
    `);

    bindForm("pendingForm", async form => {
        const memberId = entry?.memberId || form.get("memberId");
        const year = Number(form.get("year"));
        const amount = Number(form.get("amount"));
        const key = `${memberId}_${year}`;

        await setDoc(doc(db, "pending", key), { memberId, year, amount }, { merge: true });

        const idx = pending.findIndex(p => p.id === key);
        if (idx >= 0) pending[idx] = { ...pending[idx], memberId, year, amount };
        else pending.push({ id: key, memberId, year, amount });

        await saved("Pending balance updated.");
    });
}

// ==========================================
// MAHALLU PAYMENTS
// ==========================================

function renderPayments() {
    const entries = [...mahalluPayments].sort(
        (a, b) => String(a.date || "").localeCompare(String(b.date || ""))
    );

    $("paymentsBody").innerHTML = entries.map((entry, index) => `
        <tr>
            <td>${index + 1}</td>
            <td>${escapeHTML(String(entry.date || "").split("-").reverse().join("-"))}</td>
            <td>${money(entry.amount)}</td>
            <td>${escapeHTML(entry.remarks || "")}</td>
            <td>
                ${isAdmin ? `
                    <button data-action="editMahallu" data-id="${escapeHTML(entry.id)}">Edit</button>
                    <button data-action="deleteMahallu" data-id="${escapeHTML(entry.id)}">Delete</button>
                ` : "—"}
            </td>
        </tr>
    `).join("") + `
        <tr>
            <th colspan="2">Total Paid</th>
            <th>${money(sum(entries))}</th>
            <th colspan="2"></th>
        </tr>
    `;
}

$("addMahalluPaymentBtn").addEventListener("click", () => mahalluForm());

function mahalluForm(id = null) {
    requireAdmin();
    const entry = mahalluPayments.find(p => p.id === id);

    openModal(
        entry ? "Edit Mahallu Payment" : "Add Mahallu Payment",
        `
        <form id="mahalluForm">
            <label>Payment Date</label>
            <input type="date" name="date" required value="${escapeHTML(entry?.date || today())}">

            <label>Amount Paid</label>
            <input type="number" name="amount" min="0.01" step="0.01" required value="${Number(entry?.amount || 0)}">

            <label>Remarks / Reference</label>
            <input name="remarks" value="${escapeHTML(entry?.remarks || "")}">

            <button type="submit">Save Payment</button>
        </form>
        `
    );

    bindForm("mahalluForm", async form => {
        const data = {
            date: form.get("date"),
            amount: Number(form.get("amount")),
            remarks: form.get("remarks")
        };

        if (entry) {
            await updateDoc(doc(db, "mahalluPayments", id), data);
            mahalluPayments = mahalluPayments.map(p => p.id === id ? { ...p, ...data } : p);
        } else {
            const ref = await addDoc(collection(db, "mahalluPayments"), data);
            mahalluPayments.push({ id: ref.id, ...data });
        }

        await saved("Mahallu payment saved.");
    });
}

async function deleteMahallu(id) {
    requireAdmin();
    if (!confirm("Delete this Mahallu payment?")) return;

    await deleteDoc(doc(db, "mahalluPayments", id));
    mahalluPayments = mahalluPayments.filter(p => p.id !== id);
    await saved("Mahallu payment deleted.");
}

// ==========================================
// REPORTS
// ==========================================

function reportData() {
    const year = $("reportYear").value;

    if (!year) {
        const totals = getTotals();
        return {
            title: "Consolidated Financial Report",
            period: "July 2017 onwards",
            opening: 0,
            collection: totals.totalCollection,
            paid: totals.totalPaid,
            pending: totals.totalPending,
            closing: totals.cashBalance
        };
    }

    const selected = getYearSummary(year);
    const opening = sum(contributions.filter(c => Number(c.year) < Number(year))) -
        sum(mahalluPayments.filter(p => Number(String(p.date || "").slice(0, 4)) < Number(year)));

    return {
        title: "Annual Financial Report",
        period: year,
        opening,
        collection: selected.collection,
        paid: selected.paid,
        pending: selected.pending,
        closing: opening + selected.collection - selected.paid
    };
}

function renderReport() {
    const data = reportData();

    $("reportContent").innerHTML = `
        <div style="text-align:center;margin:25px 0">
            <h2>GCC KUTTYALAM KOOTAYMA</h2>
            <h3 style="margin-top:10px">${data.title}</h3>
            <p>${data.period}</p>
        </div>

        <div class="table-wrap">
            <table>
                <tbody>
                    <tr><td>Opening Cash Balance</td><td>${money(data.opening)}</td></tr>
                    <tr><td>Total Collection</td><td>${money(data.collection)}</td></tr>
                    <tr><td>Paid to Mahallu</td><td>${money(data.paid)}</td></tr>
                    <tr><th>Closing Cash Balance</th><th>${money(data.closing)}</th></tr>
                    <tr><td>Current Outstanding for Selected Period</td><td>${money(data.pending)}</td></tr>
                </tbody>
            </table>
        </div>

        <p style="margin-top:20px;color:#64748b">
            Collections are grouped by contribution year. Outstanding balances are current recorded dues.
        </p>

        <p style="margin-top:15px">Cash Custodian: ${escapeHTML(settings.cashHolder)}</p>
    `;
}

$("generateReportBtn").addEventListener("click", renderReport);
$("reportYear").addEventListener("change", renderReport);
$("printReportBtn").addEventListener("click", () => {
    renderReport();
    window.print();
});

// ==========================================
// CSV EXPORT
// ==========================================

function exportCSV(filename, rows) {
    const csv = rows.map(row =>
        row.map(value => {
            let text = String(value ?? "");
            if (/^[=+\-@\t\r]/.test(text) && typeof value !== "number") text = "'" + text;
            return '"' + text.replace(/"/g, '""') + '"';
        }).join(",")
    ).join("\r\n");

    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("exportPendingBtn").addEventListener("click", () => {
    const rows = [["Member ID", "Member Name", "Year", "Pending Amount"]];
    const entries = getFilteredPending();

    entries.forEach(entry => {
        const member = members.find(m => m.id === entry.memberId);
        rows.push([getMembershipId(member) ?? entry.memberId, memberName(entry.memberId), entry.year, Number(entry.amount)]);
    });

    rows.push(["Total", "", "", sum(entries)]);
    exportCSV("GCC-Pending-Report.csv", rows);
});

$("exportReportBtn").addEventListener("click", () => {
    const data = reportData();
    exportCSV("GCC-Financial-Report.csv", [
        ["GCC KUTTYALAM KOOTAYMA"],
        ["Period", data.period],
        ["Opening Balance", data.opening],
        ["Collection", data.collection],
        ["Paid to Mahallu", data.paid],
        ["Closing Balance", data.closing],
        ["Current Outstanding", data.pending]
    ]);
});

// ==========================================
// ADMIN - MEMBER ACCESS, SYNC & REFRESH
// ==========================================

function ensureRefreshButton() {
    if (isAdmin && !$("refreshServerBtn") && $("syncIdsBtn")) {
        const btn = document.createElement("button");
        btn.id = "refreshServerBtn";
        btn.type = "button";
        btn.textContent = "Refresh From Server";
        btn.addEventListener("click", () => perform(async () => {
            requireAdmin();
            await loadAllData({ forceServer: true });
            toast("Synced latest data from Firestore.");
        }));
        $("syncIdsBtn").after(btn);
    }
}

$("syncIdsBtn").addEventListener("click", () => {
    perform(async () => {
        requireAdmin();
        if (!confirm("Save membershipId starting from 101 on all members and update counters/members?")) return;

        const sorted = [...members].sort((a, b) =>
            Number(a.order || 0) - Number(b.order || 0) ||
            String(a.id).localeCompare(String(b.id))
        );

        const batch = writeBatch(db);
        let nextId = 101;

        sorted.forEach((member, idx) => {
            const match = String(member.id || "").match(/^m0*(\d+)$/i);
            const assignedId = match ? 100 + Number(match[1]) : (101 + idx);
            batch.set(doc(db, "members", member.id), { membershipId: assignedId }, { merge: true });
            member.membershipId = assignedId;
            if (assignedId >= nextId) nextId = assignedId + 1;
        });

        batch.set(doc(db, "counters", "members"), { nextId }, { merge: true });
        await batch.commit();
        await saved(`Synced ${sorted.length} member IDs (next ID: ${nextId}).`);
    });
});

$("manageAccessBtn").addEventListener("click", () => perform(manageAccess));

async function manageAccess() {
    requireAdmin();
    const access = await readCollection("memberAccess", false);

    $("adminContent").innerHTML = `
        <div style="margin-top:25px">
            <h3>Approved Member Accounts</h3>
            <form id="accessForm">
                <div class="filters">
                    <input name="uid" placeholder="Firebase User UID" required>
                    <input name="name" placeholder="Account Name" required>
                    <button type="submit">Approve Access</button>
                </div>
            </form>
            <div class="table-wrap">
                <table>
                    <thead><tr><th>Name</th><th>UID</th><th>Action</th></tr></thead>
                    <tbody>
                        ${access.map(item => `
                            <tr>
                                <td>${escapeHTML(item.name)}</td>
                                <td>${escapeHTML(item.id)}</td>
                                <td><button data-action="removeAccess" data-id="${escapeHTML(item.id)}">Revoke</button></td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    bindForm("accessForm", async form => {
        const uid = form.get("uid").trim();
        if (!uid || uid.includes("/")) throw new Error("Invalid UID.");
        await setDoc(doc(db, "memberAccess", uid), { name: form.get("name").trim() });
        toast("Member access approved.");
        await manageAccess();
    });
}

async function removeAccess(uid) {
    requireAdmin();
    if (!confirm("Revoke member access?")) return;
    await deleteDoc(doc(db, "memberAccess", uid));
    toast("Access revoked.");
    await manageAccess();
}

// ==========================================
// ADMIN - SETTINGS
// ==========================================

$("settingsBtn").addEventListener("click", () => {
    requireAdmin();

    openModal("Contribution Settings", `
        <form id="settingsForm">
            <label>Default Monthly Contribution</label>
            <input type="number" name="rate" min="0" step="0.01" required value="${Number(settings.monthlyRate)}">

            <label>Cash Custodian</label>
            <input name="cashHolder" required value="${escapeHTML(settings.cashHolder)}">

            <button type="submit">Save Settings</button>
        </form>
    `);

    bindForm("settingsForm", async form => {
        const nextSettings = {
            monthlyRate: Number(form.get("rate")),
            cashHolder: form.get("cashHolder").trim(),
            startYear: 2017
        };
        await setDoc(doc(db, "settings", "general"), nextSettings, { merge: true });
        settings = { ...settings, ...nextSettings };
        await saved("Settings updated.");
    });
});

// ==========================================
// HISTORICAL IMPORT
// ==========================================

$("importDataBtn").addEventListener("click", () => {
    requireAdmin();
    window.location.href = "import.html";
});

// ==========================================
// MODAL & FORM HELPERS
// ==========================================

function openModal(title, content) {
    $("modalTitle").textContent = title;
    $("modalContent").innerHTML = content;
    $("modal").classList.remove("hidden");
}

function closeModal() {
    $("modal").classList.add("hidden");
    $("modalContent").innerHTML = "";
}

$("closeModal").addEventListener("click", closeModal);
$("modal").addEventListener("click", e => {
    if (e.target === $("modal")) closeModal();
});

function bindForm(id, action) {
    $(id).addEventListener("submit", async e => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const button = form.querySelector('button[type="submit"]');
        if (button) button.disabled = true;

        try {
            requireAdmin();
            await action(data);
        } catch (error) {
            console.error(error);
            toast(error.message || "Unable to save.");
        } finally {
            if (button) button.disabled = false;
        }
    });
}

async function saved(message) {
    closeModal();
    sortMembers();
    writeSessionCache(currentUser?.uid);
    initializeYears();
    renderAll();
    ensureRefreshButton();
    toast(message);
}

function today() {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

// ==========================================
// TABLE ACTION BUTTONS
// ==========================================

document.addEventListener("click", e => {
    const button = e.target.closest("[data-action]");
    if (!button) return;

    const id = button.dataset.id;
    const action = button.dataset.action;

    const actions = {
        memberCard: () => openMemberCardModal(id),
        editMember: () => memberForm(id),
        memberEntries: () => showMemberEntries(id),
        deleteContribution: () => deleteContribution(id),
        pendingDetails: () => pendingDetails(id),
        editPending: () => pendingForm(id),
        editMahallu: () => mahalluForm(id),
        deleteMahallu: () => deleteMahallu(id),
        removeAccess: () => removeAccess(id)
    };

    if (actions[action]) perform(actions[action]);
});